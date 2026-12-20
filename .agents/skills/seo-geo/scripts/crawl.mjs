// node crawl.mjs https://example.org/
import { localUrl, download, networkLimits } from './public-http.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collect } from './page-signals.mjs';
import { renderPage } from './render.mjs';
import { checkSchema } from './schema-checks.mjs';
import { parseRobotsTxt, evaluateBotAccess } from '../upstream/ai-seo/scripts/check-ai-crawlers.mjs';

const bot = 'AgentTeamSEO';
const limits = {pages:50, requests:100, ...networkLimits, intervalMs:1000, maxLinks:2000, urls:10000};

function normalizeEscapes(path) {
  return path.replace(/[^\x21-\x7e]+/gu, encodeURIComponent).replace(/%[a-f0-9]{2}/gi, code => {
    const char = String.fromCharCode(parseInt(code.slice(1),16));
    return /^[a-z0-9._~-]$/i.test(char) ? char : code.toUpperCase();
  });
}

function parseSitemap(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  const index = root.localName === 'sitemapindex';
  if ((!index && root.localName !== 'urlset') || doc.querySelector('parsererror')) return null;
  const locations = [];
  for (const item of root.children) {
    if (item.localName !== (index ? 'sitemap' : 'url')) return null;
    const loc = [...item.children].find(el => el.localName === 'loc' && el.namespaceURI === root.namespaceURI);
    if (!loc?.textContent.trim() || loc.children.length) return null;
    locations.push(loc.textContent.trim());
  }
  return {index,locations};
}

function allowed(groups, url) {
  const path = url.pathname + url.search;
  try {
    return [...new Set([normalizeEscapes(path), decodeURI(path), decodeURIComponent(path)])].every(p =>
      evaluateBotAccess(groups,bot,p).status === 'allowed');
  } catch {
    return false;
  }
}

function duplicates(pages, field) {
  const groups = new Map();
  for (const page of pages) {
    const value = page[field]?.trim();
    if (!value) continue;
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(page.url);
  }
  return [...groups.values()].filter(urls => urls.length > 1);
}

// Mỗi dòng X-Robots-Tag bắt đầu lại ở phạm vi chung. Dấu phẩy có thể nối nhiều quy tắc cùng bot.
function blocksGooglebot(line) {
  let applies = true;
  return line.toLowerCase().split(',').some(part => {
    const prefix = /^\s*([\w*-]+)\s*:\s*/.exec(part);
    if (prefix && !['max-snippet','max-image-preview','max-video-preview','unavailable_after'].includes(prefix[1])) {
      applies = ['googlebot','*'].includes(prefix[1]);
      part = part.slice(prefix[0].length);
    }
    if (part.includes(':')) return false;
    return applies && /(?:^|\s)(?:noindex|none)(?:\s|$)/.test(part);
  });
}

export async function crawl(input, options = {}) {
  const start = localUrl(input);
  if (!start) throw new Error('URL');
  const report = {limits, requests:0, pages:[], errors:[], skipped:[], redirects:[], brokenLinks:[],
    duplicates:{}, sitemapOnly:[], remaining:1, truncated:false, scope:'Mẫu URL cùng origin, các trang JS có thể chỉ render được một phần.'};
  const {pages,errors,skipped} = report;
  let groups = [];
  async function load(url, depth, kind, signal) {
    for (let step = 0; step <= 5; step++) {
      if (signal?.aborted) return null;
      const record = {url:url.href,depth,kind};
      if (report.requests >= limits.requests) {
        report.truncated = true;
        skipped.push({...record, reason:'limit'});
        return null;
      }
      if (kind !== 'robots' && !allowed(groups,url)) {
        skipped.push({...record, reason:'robots'});
        return null;
      }
      let response;
      try {
        if (report.requests) await (options.wait ?? sleep)(limits.intervalMs,undefined,{signal});
        if (signal?.aborted) return null;
        report.requests++;
        response = await download(url,{...options,signal});
      } catch (e) {
        if (signal?.aborted) return null;
        errors.push({...record,error:['DNS/IP','timeout','size','encoding'].includes(e.message) ? e.message : 'network'});
        return null;
      }
      if (signal?.aborted) return null;
      const {status,headers} = response;
      if (![301,302,303,307,308].includes(status)) return {...response,url};
      const next = localUrl(headers.location,url);
      if (!next || step === 5) {
        errors.push({...record,status,error:'redirect'});
        return null;
      }
      report.redirects.push({...record,status,to:next.href});
      url = next;
    }
  }

  const robots = await load(new URL('/robots.txt',start),null,'robots');
  if (!robots) return report;
  const absent = [404,410].includes(robots.status);
  const rules = absent ? '' : robots.body;
  if (!absent && (robots.status !== 200 || !/^text\/plain\b/i.test(robots.headers['content-type'])
      || /^\s*</.test(rules) || rules.includes('\uFFFD') || rules.includes('\0'))) {
    errors.push({url:robots.url.href,status:robots.status,error:'robots'});
    return report;
  }
  groups = parseRobotsTxt(rules);
  const directives = rules.replace(/#[^\r\n]*/g,'').trim();
  if (!groups.length && directives && !directives.split(/[\r\n]+/).every(line => /^\s*(sitemap\s*:|$)/i.test(line))) {
    errors.push({url:robots.url.href,error:'robots'});
    return report;
  }
  for (const group of groups) {
    for (const rule of group.rules) rule.pattern = normalizeEscapes(rule.pattern);
  }
  const maps = new Set();
  for (const match of rules.matchAll(/^[ \t]*sitemap:[ \t]*([^\s#]+)/gim)) {
    const map = localUrl(match[1], start);
    if (map) maps.add(map.href);
    if (maps.size >= limits.urls) { report.truncated = true; break; }
  }
  if (!maps.size) maps.add(start.origin + '/sitemap.xml');
  const sitemap = new Set();
  const queue = new Map([[start.href,{depth:0, sources:new Set()}]]);
  const visited = new Set();
  let browser, parser;
  async function parseOffline(fn, input) {
    if (!browser) {
      browser = await chromium.launch();
      parser = await browser.newPage({offline:true,javaScriptEnabled:false,serviceWorkers:'block'});
      await parser.route('**/*', route => route.abort());
    }
    return parser.evaluate(fn,input);
  }
  let checked = 0;
  try {
    for (const href of maps) {
      if (report.requests >= limits.requests) { report.truncated = true; break; }
      const map = await load(new URL(href),null,'sitemap');
      if (!map) continue;
      const parsed = map.status === 200 && await parseOffline(parseSitemap,map.body);
      if (!parsed) {
        errors.push({url:map.url.href,status:map.status,error:'sitemap'});
        continue;
      }
      for (const location of parsed.locations) {
        const target = localUrl(location,map.url);
        if (target) (parsed.index ? maps : sitemap).add(target.href);
        if (maps.size + sitemap.size >= limits.urls) { report.truncated = true; break; }
      }
    }

    for (const [href,entry] of queue) {
      const {depth} = entry;
      if (report.requests >= limits.requests || pages.length >= limits.pages) break;
      checked++;
      if (visited.has(href)) continue;
      const response = await load(new URL(href),depth,'page');
      if (!response) continue;
      const {url,headers,body,status} = response;
      if (status < 200 || status >= 300) {
        errors.push({url:url.href,depth,status,error:'http'});
        entry.broken = status;
        continue;
      }
      if (!/^text\/html\b/i.test(headers['content-type'])) {
        skipped.push({url:url.href,reason:'type'});
        continue;
      }
      if (visited.has(url.href)) continue;
      visited.add(url.href);
      const parse = html=>parseOffline(collect,{html,url:url.href,maxLinks:limits.maxLinks});
      let snapshot = await parse(body);
      let render = null;
      if (options.render || snapshot.needsRender) {
        const summary = s=>({title:s.title,description:s.description,canonical:s.canonical,robotsMeta:s.robotsMeta,
          googlebotMeta:s.googlebotMeta,textLength:s.visibleText.length,links:s.links});
        const before=summary(snapshot);
        const rendered=await renderPage(response,(target,signal)=>load(target,depth,'resource',signal),options.timeoutMs ?? limits.timeoutMs);
        if (rendered.html) snapshot=await parse(rendered.html);
        render={before,after:rendered.html ? summary(snapshot) : null,partial:rendered.partial};
      }
      const {links,truncated,visibleText,jsonBlocks,needsRender,...signals} = snapshot;
      const schema = checkSchema(jsonBlocks,visibleText);
      const xRobotsTag = headers['x-robots-tag'] ?? null;
      const rules = response.robotsHeaders ?? [xRobotsTag ?? ''];
      const indexable = ![signals.robotsMeta, signals.googlebotMeta, ...rules].some(blocksGooglebot);
      pages.push({url:url.href,depth,status,...signals,xRobotsTag,indexable,indexed:null,render,schema,
        internalLinks:[...new Set(links.map(v=>localUrl(v,url)?.href).filter(Boolean))]});
      report.truncated ||= truncated;
      for (const value of links) {
        const target = localUrl(value,url);
        if (!target) continue;
        if (queue.size >= limits.urls) { report.truncated = true; break; }
        if (!queue.has(target.href)) queue.set(target.href,{depth:depth+1,sources:new Set()});
        queue.get(target.href).sources.add(url.href);
      }
    }
  } finally {
    await browser?.close();
  }
  report.remaining = queue.size - checked;
  for (const [to,{sources,broken}] of queue) {
    if (broken) for (const from of sources) report.brokenLinks.push({from,to,status:broken});
  }
  report.truncated ||= !!report.remaining;
  report.sitemapOnly = [...sitemap].filter(url => !queue.has(url) && !visited.has(url));
  for (const field of ['title','description']) report.duplicates[field] = duplicates(pages,field);
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const report = await crawl(process.argv[2],{render:process.argv.includes('--render')});
    console.log(JSON.stringify(report,null,2));
    if (!report.pages.length) process.exitCode = 1;
  } catch {
    console.error('Không thể khảo sát. Kiểm tra URL HTTP(S) công khai và cài đặt Chromium.');
    process.exitCode = 1;
  }
}
