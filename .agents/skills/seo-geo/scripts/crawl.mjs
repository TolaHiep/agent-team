// node crawl.mjs https://example.org/
import { Resolver } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collect } from './page-signals.mjs';
import { parseRobotsTxt, evaluateBotAccess } from '../upstream/ai-seo/scripts/check-ai-crawlers.mjs';

const bot = 'AgentTeamSEO';
const limits = {pages:50, requests:100, timeoutMs:15000, intervalMs:1000, bytes:2**21, maxLinks:2000, urls:10000};
const blocked = new BlockList();
for (const subnet of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/3','2001::/23','2001:db8::/32','2002::/16','3fff::/20',
]) {
  const [ip, prefix] = subnet.split('/');
  blocked.addSubnet(ip, Number(prefix), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');

function isPublic(ip) {
  if (isIP(ip) === 4) return !blocked.check(ip);
  return isIP(ip) === 6 && !ip.includes('%') && globalV6.check(ip,'ipv6') && !blocked.check(ip,'ipv6');
}

function localUrl(value, base) {
  if (!value || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  url.hash = '';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.href.length > 4096 || (base && url.origin !== base.origin)) return null;
  return url;
}

async function resolveHost(host, signal) {
  const resolver = new Resolver();
  signal.addEventListener('abort', () => resolver.cancel(), {once:true});
  const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  return answers.flatMap(a => a.value ?? []);
}

async function download(url, {lookup = resolveHost, request, timeoutMs = limits.timeoutMs}) {
  const controller = new AbortController();
  const {signal} = controller;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
      controller.abort();
    }, timeoutMs);
  });
  try {
    const host = url.hostname.replace(/^\[|\]$/g,'');
    const ips = isIP(host) ? [host] : await Promise.race([lookup(host, signal), deadline]);
    if (!ips.length || !ips.every(isPublic)) throw new Error('DNS/IP');
    // Kết nối thẳng IP đã kiểm, giữ hostname gốc cho Host và chứng chỉ TLS.
    const get = request ?? (url.protocol === 'https:' ? httpsGet : httpGet);
    const res = await Promise.race([new Promise((resolve,reject) => {
      get({
        hostname:ips[0], servername:isIP(host) ? undefined : host, port:url.port || undefined,
        path:url.pathname + url.search, signal, agent:false,
        headers:{host:url.host, 'user-agent':bot + '/1.0', 'accept-encoding':'identity'},
      }, resolve).once('error', reject);
    }), deadline]);
    const {statusCode:status, headers} = res;
    if (status < 200 || status >= 300) {
      res.destroy();
      return {status,headers};
    }
    if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
      res.destroy();
      throw new Error('encoding');
    }
    const read = async () => {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of res) {
        bytes += chunk.length;
        if (bytes > limits.bytes) throw new Error('size');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString('utf8');
    };
    return {status, headers, body:await Promise.race([read(), deadline])};
  } finally {
    clearTimeout(timer);
  }
}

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

export async function crawl(input, options = {}) {
  const start = localUrl(input);
  if (!start) throw new Error('URL');
  const report = {limits, requests:0, pages:[], errors:[], skipped:[], redirects:[], brokenLinks:[],
    duplicates:{}, sitemapOnly:[], remaining:1, truncated:false, scope:'Chỉ HTML tĩnh trong mẫu cùng origin.'};
  const {pages,errors,skipped} = report;
  let groups = [];
  async function load(url, depth, kind) {
    for (let step = 0; step <= 5; step++) {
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
      if (report.requests++) await (options.wait ?? sleep)(limits.intervalMs);
      let response;
      try {
        response = await download(url,options);
      } catch (e) {
        errors.push({...record,error:['DNS/IP','timeout','size','encoding'].includes(e.message) ? e.message : 'network'});
        return null;
      }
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
      const {links,truncated,...signals} = await parseOffline(collect,{html:body,url:url.href,maxLinks:limits.maxLinks});
      const xRobotsTag = headers['x-robots-tag'] ?? null;
      const indexable = !/\b(noindex|none)\b/i.test(signals.robotsMeta + ',' + xRobotsTag);
      pages.push({url:url.href,depth,status,...signals,xRobotsTag,indexable});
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
    const report = await crawl(process.argv[2]);
    console.log(JSON.stringify(report,null,2));
    if (!report.pages.length) process.exitCode = 1;
  } catch {
    console.error('Không thể khảo sát. Kiểm tra URL HTTP(S) công khai và cài đặt Chromium.');
    process.exitCode = 1;
  }
}
