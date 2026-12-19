import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { crawl } from '../.agents/skills/seo-geo/scripts/crawl.mjs';

const origin = 'https://demo.example';
const publicIp = '93.184.216.34';
const page = body => ({body, type:'text/html'});
const redirect = location => ({status:302, location});
const link = path => '<a href="' + path + '">link</a>';

async function visit(routes, config = {}) {
  const calls = [];
  let now = 0;
  const result = await crawl(origin, {
    wait: async ms => { now += ms; },
    lookup: async () => [publicIp],
    request(options, callback) {
      const {path, hostname, servername, headers, signal} = options;
      calls.push({path, hostname, servername, host:headers.host, now});
      const {status = 200, type = 'text/plain', body = '', location} = routes[path] ?? {status:404};
      const res = body instanceof Readable ? body : Readable.from([Buffer.from(body)]);
      res.statusCode = status;
      res.headers = { 'content-type':type, location };
      signal.addEventListener('abort', () => res.destroy());
      queueMicrotask(() => callback(res));
      return new EventEmitter();
    },
    ...config,
  });
  return {result, calls};
}

test('feature AC-05 chỉ phân tích HTML tĩnh cùng origin, theo chiều rộng và đối chiếu sitemap', async () => {
  const meta = '<title>Demo</title><meta name="description" content="Same">';
  const {calls,result} = await visit({
    '/robots.txt':{body:'User-agent: *\nDisallow: /secret\nSitemap: /map.xml'},
    '/map.xml':{type:'application/xml',body:'<urlset><url><loc>/only</loc></url><url><loc>/b</loc></url></urlset>'},
    '/':page(meta + ['/a#1','/a','/b','/secret','//external.example','https://x:y@demo.example/'].map(link).join('') +
      '<script>document.title="bad"</script><img src="/bad"><iframe src="/bad"></iframe>'),
    '/a':page(meta + '<meta name="robots" content="noindex"><link rel="canonical" href="c">' + link('/gone')),
    '/b':page(link('/gone')),
    '/gone':{status:410},
  });
  assert.deepEqual(calls.map(x => x.path), ['/robots.txt','/map.xml','/','/a','/b','/gone']);
  assert.deepEqual(calls.map(x => x.now), [0,1000,2000,3000,4000,5000]);
  assert.ok(calls.every(c => c.hostname === publicIp && c.host === 'demo.example' && c.servername === 'demo.example'));
  assert.equal(result.pages[1].canonical, origin + '/c');
  assert.equal(result.pages[1].indexable, false);
  assert.equal(result.pages[0].indexable, true);
  assert.equal(result.pages[0].title, 'Demo');
  assert.deepEqual(result.duplicates.title, [[origin+'/',origin+'/a']]);
  assert.deepEqual(result.duplicates.description, [[origin+'/',origin+'/a']]);
  assert.deepEqual(result.sitemapOnly, [origin+'/only']);
  assert.equal(result.brokenLinks.length, 2);
  assert.equal(result.errors.find(x => x.status === 410).depth, 2);
  assert.ok(result.skipped.some(x => x.url === origin+'/secret'));
});

test('feature AC-05 CLI từ chối URL không công khai, userinfo và giao thức khác', () => {
  for (const url of ['file:///a','http://a:password@demo.example','http://127.1','http://[::ffff:127.0.0.1]','http://[fc00::1]']) {
    const proc = spawnSync(process.execPath, ['.agents/skills/seo-geo/scripts/crawl.mjs',url], {encoding:'utf8'});
    assert.equal(proc.status, 1);
    assert.doesNotMatch(proc.stderr + proc.stdout, /password/);
  }
});

test('feature AC-05 kiểm DNS mọi lượt, cả kết quả trộn IP riêng và redirect đổi DNS', async () => {
  for (const address of ['192.168.1.1','169.254.169.254','100.64.2.1','::1','::ffff:7f00:1','fe80::1','2001:db8::1']) {
    let n = 0;
    const {calls,result} = await visit({'/robots.txt':redirect('/next')}, {
      lookup:async () => ++n === 1 ? [publicIp] : [publicIp,address],
    });
    assert.equal(calls.length, 1);
    assert.equal(result.pages.length, 0);
    assert.ok(result.errors.length);
  }
});

test('feature AC-05 lỗi robots, redirect ngoài origin, kích thước hoặc timeout phải dừng trước khi tải trang', async () => {
  for (const robots of [{status:503}, {status:403}, redirect('//other.example'), {body:'x'.repeat(2**21+1)},
    {type:'text/html',body:'<h1>blocked</h1>'}, {body:new Readable({read(){}})}]) {
    const {calls,result} = await visit({'/robots.txt':robots},{timeoutMs:50});
    assert.equal(calls.length, 1);
    assert.equal(result.pages.length, 0);
    assert.ok(result.errors.length);
  }
  const {calls,result} = await visit({}, {timeoutMs:25,lookup:() => new Promise(() => {})});
  assert.equal(calls.length, 0);
  assert.match(result.errors[0].error,/timeout/i);
  assert.equal((await visit({})).result.limits.timeoutMs, 15000);
});

test('feature AC-05 redirect trang và sitemap phải qua robots, chặn đường dẫn mã hoá', async () => {
  const {calls} = await visit({
    '/robots.txt': {body:'User-agent: *\nDisallow: /blocked'},
    '/sitemap.xml':redirect('/blocked/sitemap'),
    '/':page(link('/go')+link('/%62locked')+link('/away')),
    '/go':redirect('/blocked/private'),
    '/away':redirect('https://other.example/'),
  });
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt','/sitemap.xml','/','/go','/away']);
});

test('feature AC-05 chặn robots không đọc được, đối chiếu mã hoá và liên kết đến lỗi đã gặp', async () => {
  const invalid = await visit({'/robots.txt':{body:'Access denied'}});
  assert.equal(invalid.calls.length,1);
  const {calls,result} = await visit({
    '/robots.txt':{body:'User-agent: *\nDisallow: /%62locked'},
    '/':page(link('/gone')+link('/late')+link('/blocked')),
    '/late':page(link('/gone')+'<link rel="canonical" href="https://user:password@demo.example/">'),
  });
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt','/sitemap.xml','/','/gone','/late']);
  assert.deepEqual(result.brokenLinks.map(x => x.from),[origin+'/',origin+'/late']);
  assert.doesNotMatch(JSON.stringify(result),/password/);
});

test('feature AC-05 chuẩn hoá quy tắc robots có dấu xen kẽ khoảng trắng mã hoá', async () => {
  const {calls} = await visit({
    '/robots.txt':{body:'User-agent: *\nDisallow: /café%20demo'},
    '/':redirect('/caf%C3%A9%20demo'),
  });
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt','/sitemap.xml','/']);
});

test('feature AC-05 XML đọc CDATA, chỉ lấy loc của URL, báo sitemap hỏng hay có DTD', async () => {
  const {result} = await visit({
    '/sitemap.xml':{body:'<sitemapindex><sitemap><loc>/a</loc></sitemap><sitemap><loc>/b</loc></sitemap><sitemap><loc>/c</loc></sitemap></sitemapindex>'},
    '/a':{body:'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc><![CDATA[https://demo.example/only]]></loc></url></urlset>'},
    '/b':{body:'<urlset><url><loc>/bad</loc></url>'},
    '/c':{body:'<!DOCTYPE urlset><urlset><url><loc>/bad2</loc></url></urlset>'},
  });
  assert.deepEqual(result.sitemapOnly,[origin+'/only']);
  assert.deepEqual(result.errors.filter(e => e.error === 'sitemap').map(e => e.url),[origin+'/b',origin+'/c']);
});

test('feature AC-05 50 trang hoặc 100 lượt gồm robots, sitemap, redirect, lỗi và báo phần chưa kiểm', async () => {
  const links = Array.from({length:120}, (_,i) => '/' + i);
  const pages = {'/':page(links.map(link).join(''))};
  const {result,calls} = await visit({...pages, ...Object.fromEntries(links.map(path => [path,page('ok')]))});
  assert.equal(result.pages.length,50);
  assert.equal(calls.length,52);
  assert.equal(result.remaining,71);
  const errors = await visit({...pages,'/0':redirect('/gone')});
  assert.equal(errors.calls.length,100);
  assert.equal(errors.result.remaining,24);
  assert.equal(errors.result.requests,100);
});
