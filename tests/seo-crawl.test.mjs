import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { crawl } from '../.agents/skills/seo-geo/scripts/crawl.mjs';
import { renderPage } from '../.agents/skills/seo-geo/scripts/render.mjs';
import { checkSchema } from '../.agents/skills/seo-geo/scripts/schema-checks.mjs';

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
      res.headers = { 'content-type':type, location, ...routes[path]?.headers };
      res.headersDistinct = routes[path]?.headersDistinct;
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

test('AC-PZERO-02 xét mọi chỉ thị chung và Googlebot, bỏ qua chỉ thị bot khác', async () => {
  const header = value => ({...page(''), headers:{'x-robots-tag':value}});
  const {result} = await visit({
    '/':page(['meta','other','mixed','general','duplicate','image','preview'].map(p=>link('/'+p)).join('')),
    '/meta':page('<meta name="robots" content="index"><meta name="Googlebot" content="index"><meta name="googlebot" content="NOINDEX">'),
    '/other':header('bingbot: nofollow, noindex'),
    '/mixed':header('Bingbot: index, Googlebot: none'),
    '/general':{...header('Googlebot: index'),body:'<meta name="robots" content="none">'},
    '/duplicate':{...header('bingbot: index, noindex'),headersDistinct:{'x-robots-tag':['bingbot: index','noindex']}},
    '/image':header('googlebot-image: noindex'),
    '/preview':header('max-image-preview: none'),
  });
  assert.deepEqual(result.pages.map(p=>p.indexable), [true,false,true,false,false,false,true,true]);
  assert.ok(result.pages.every(p=>p.indexed === null));
  assert.equal(result.pages[1].googlebotMeta, 'index,NOINDEX');
});

test('AC-SEO-01 trình duyệt từ chối DOM vượt 2 MiB UTF-8 sau render', async () => {
  const body = '<body><script>document.body.append("ệ".repeat(750000)); TextEncoder.prototype.encode=()=>new Uint8Array(); window.globalThis={}</script>';
  const rendered = await renderPage({url:new URL(origin),body}, async()=>null, 15000);
  assert.deepEqual(rendered,{html:null,partial:true,reason:'render-size'});
});

test('AC-SEO-02 chỉ kiểm mỗi loại JSON-LD một lần trên cùng đối tượng', () => {
  const block = JSON.stringify({'@type':['Product','Product','Offer']});
  assert.deepEqual(checkSchema([block,block],'').map(r=>r.type),['Product','Offer','Product','Offer']);
});

test('AC-SEO-02 chặn số phép kiểm, lỗi breadcrumb và tổng kết quả theo trang', () => {
  for (const blocks of [
    [JSON.stringify({'@type':'BreadcrumbList',itemListElement:Array(500).fill({})})],
    [JSON.stringify(Array(5000).fill({'@type':'Unknown'}))],
    Array(600).fill('{"@type":"Organization","name":"A","logo":"L","url":"U"}'),
  ]) {
    const result = checkSchema(blocks,'A');
    assert.equal(result.at(-1)?.error,'schema-limit');
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 65536);
    assert.ok(result.reduce((n,row)=>n+(row.required?.length??0),0)<=256);
  }
});

test('AC-SEO-01 render tự động dùng cùng bộ tải và báo phần thiếu khi tài nguyên bị chặn', async () => {
  const {calls,result} = await visit({
    '/robots.txt':{body:'User-agent: *\nDisallow: /private'},
    '/':page('<main></main><script src="/app.js"></script><script src="/deny"></script><script src="https://cdn.example/x.js"></script>'),
    '/app.js':{type:'application/javascript',body:'document.title="Ready";document.querySelector("main").innerHTML=\'<a href="/next">Next</a>\''},
    '/deny':redirect('/private'),
    '/next':page('Next'),
  });
  const [first, next] = result.pages;
  assert.equal(first.title,'Ready');
  assert.equal(first.render.before.title,null);
  assert.equal(first.render.after.textLength,4);
  assert.equal(first.render.partial,true);
  assert.equal(next.depth,1);
  assert.deepEqual(calls.map(r=>r.path),['/robots.txt','/sitemap.xml','/','/app.js','/deny','/next']);
  assert.equal(result.requests,6);
});

test('AC-SEO-01 chỉ định render cả khi trang có nội dung', async () => {
  const routes = {'/':page('<main>Available</main><script>document.title="Rendered"</script>')};
  assert.equal((await visit(routes)).result.pages[0].title,null);
  const first = (await visit(routes,{render:true})).result.pages[0];
  assert.equal(first.title,'Rendered');
  assert.equal(first.render.partial,false);
});

test('AC-SEO-02 kiểm bảy loại JSON-LD lồng nhau, phân biệt khuyến nghị và dữ liệu lệch', async () => {
  const graph = [{'@type':'Product',name:'Wrong',offers:{'@type':'Offer',price:0}},
    {'@type':'Article'},{'@type':'Organization'},{'@type':'Review'},
    {'@type':'BreadcrumbList'},{'@type':'LocalBusiness'}];
  const {result} = await visit({'/':page('<main>Real price 0</main><script type="application/ld+json">'+JSON.stringify([{'@graph':graph}])+'</script>')});
  const checks = result.pages[0].schema;
  assert.equal(checks.length,7);
  assert.ok(checks.every(c=>c.source.startsWith('https://developers.google.com/search/docs/appearance/structured-data/')));
  const item = type=>checks.find(c=>c.type===type);
  assert.deepEqual(item('Product').mismatch,['name']);
  assert.deepEqual(item('Offer').required,[]);
  assert.ok(item('Offer').recommended.includes('priceCurrency'));
  assert.deepEqual(item('Article').required,[]);
  assert.ok(item('Article').recommended.includes('headline'));
  assert.deepEqual(item('Organization').required,[]);
  assert.ok(item('LocalBusiness').required.includes('address'));
  assert.ok(item('Review').required.includes('author'));
  assert.ok(item('BreadcrumbList').required.includes('itemListElement'));
});

test('AC-SEO-01 dùng chung ngân sách URL, tần suất và kiểm DNS cho script render', async () => {
  const paths=Array.from({length:102},(_,i)=>'/app'+i+'.js');
  const routes=Object.fromEntries(paths.map(path=>[path,{type:'application/javascript',body:'void 0'}]));
  const {result,calls}=await visit({...routes,'/':page('<main></main>'+paths.map(src=>'<script src="'+src+'"></script>').join(''))});
  assert.equal(result.requests,100);
  assert.equal(calls.length,100);
  assert.equal(result.pages[0].render.partial,true);
  assert.ok(calls.every((call,i)=>call.now===i*1000 && call.hostname===publicIp));
  let count=0;
  const denied=await visit({'/':page('<main></main><script src="/app.js"></script>')},{lookup:async()=>[++count===4?'127.0.0.1':publicIp]});
  assert.equal(denied.calls.length,3);
  assert.equal(denied.result.pages[0].render.partial,true);
  assert.ok(denied.result.errors.some(e=>e.kind==='resource' && e.error==='DNS/IP'));
});

test('AC-SEO-01 giữ HTML tĩnh khi hết thời gian render', async () => {
  const {result}=await visit({'/':page('<title>Raw</title><script src="/slow.js"></script>'),
    '/slow.js':{type:'application/javascript',body:new Readable({read(){}})}},{render:true,timeoutMs:150});
  assert.equal(result.pages[0].title,'Raw');
  assert.equal(result.pages[0].render.partial,true);
  assert.equal(result.pages[0].render.after,null);
});

test('AC-SEO-02 loại giá sai, breadcrumb hỏng và giữ JSON-LD sai cú pháp trong báo cáo', async () => {
  const graph=[{'@type':'Offer',price:-1},{'@type':'BreadcrumbList',itemListElement:[{position:1}]},
    {'@type':'Product',name:12,offers:'untyped'},{'@type':'LocalBusiness',name:'Shop',address:42}];
  const {result}=await visit({'/':page('<main>Shop</main><script type="application/ld+json">'+JSON.stringify(graph)+'</script><script type="application/ld+json">{</script>')});
  const out=result.pages[0].schema;
  assert.ok(out.find(n=>n.type==='Offer').required.includes('price'));
  assert.ok(out.find(n=>n.type==='Product').required.includes('name'));
  assert.ok(out.find(n=>n.type==='LocalBusiness').required.includes('address'));
  assert.ok(out.find(n=>n.type==='BreadcrumbList').required.includes('itemListElement'));
  assert.ok(out.some(n=>n.error==='json-syntax'));
});

test('AC-SEO-02 đối chiếu số tiền trọn vẹn và bỏ nội dung ẩn inline',async()=>{
  const json=[{'@type':'Offer',price:19},{'@type':'Product',name:'Discontinued'}];
  const {result}=await visit({'/':page('<main>Tea 190 USD <span style="display: none">Discontinued</span></main><script type="application/ld+json">'+JSON.stringify(json)+'</script>')});
  const out=result.pages[0].schema;
  assert.deepEqual(out.find(x=>x.type==='Offer').mismatch,['price']);
  assert.deepEqual(out.find(x=>x.type==='Product').mismatch,['name']);
});

test('AC-SEO-02 đối chiếu giá lồng trong Offer với giá hiện trên trang',async()=>{
  const graph=[{'@type':'Offer',priceSpecification:{price:80}},{'@type':'Offer',price:120,priceSpecification:{price:80}}];
  const {result}=await visit({'/':page('<main>120 USD</main><script type="application/ld+json">'+JSON.stringify(graph)+'</script>')});
  assert.deepEqual(result.pages[0].schema.map(row=>row.mismatch).sort((x,y)=>x.length-y.length),[[],['price']]);
});

test('AC-SEO-01 deadline render huỷ bước redirect đang chờ và giữ HTML tĩnh',{timeout:15000},async t=>{
  const timeoutMs = 2000;
  t.mock.timers.enable({apis:['setTimeout']});
  const redirectWait = Promise.withResolvers();
  const release = Promise.withResolvers();
  let waits=0, resumed=false;
  const pending=visit({
    '/':page('<title>Static</title><main></main><script src="/asset.js"></script>'),
    '/asset.js':redirect('/late.js'),'/late.js':{type:'application/javascript',body:'document.title="Late"'},
  },{timeoutMs,wait:async(_ms,_value,{signal})=>{
    if (++waits!==4) return;
    redirectWait.resolve(signal);
    await release.promise;
    resumed=true;
  }});
  let completed;
  try {
    const signal = await Promise.race([redirectWait.promise,pending.then(()=>{
      assert.fail('fixture phải đạt bước chờ redirect');
    })]);
    t.mock.timers.tick(timeoutMs - 1);
    assert.equal(signal.aborted,false);
    t.mock.timers.tick(1);
    assert.equal(signal.reason?.message,'timeout');
    completed=await pending;
    assert.equal(resumed,false,'crawl phải trả trước khi bước chờ hoàn tất');
  } finally { release.resolve(); }
  await new Promise(resolve=>setImmediate(resolve));
  const {result,calls}=completed;
  assert.deepEqual(calls.map(row=>row.path),['/robots.txt','/sitemap.xml','/','/asset.js']);
  assert.equal(result.requests,4);
  assert.equal(result.pages[0].title,'Static');
  assert.equal(result.pages[0].render.partial,true);
});

test('AC-SEO-01 abort truyền đến bộ phân giải DNS và chặn request kế tiếp',async()=>{
  const {download}=await import('../.agents/skills/seo-geo/scripts/public-http.mjs');
  const stop=new AbortController();
  let dnsSignal,release,calls=0;
  const result=download(new URL(origin),{signal:stop.signal,timeoutMs:200,
    lookup:(_host,signal)=>{dnsSignal=signal;return new Promise(resolve=>{release=resolve;});},
    request:()=>{calls++;throw new Error('unexpected request');}});
  stop.abort(new Error('timeout'));
  release([publicIp]);
  await assert.rejects(result,/timeout/);
  assert.equal(dnsSignal.aborted,true);
  assert.equal(calls,0);
});
