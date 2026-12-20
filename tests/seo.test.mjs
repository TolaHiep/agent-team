import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runAudit, formatReport } from '../.agents/skills/seo-geo/upstream/ai-seo/scripts/check-ai-crawlers.mjs';

test('AC-07 HTML thô dùng cùng response và URL cuối, giữ robots trước JS', async t => {
  let visits = 0;
  const server = createServer((req, res) => {
    if (req.url === '/') return res.writeHead(302, { location:'/vi/page' }).end();
    if (req.url !== '/vi/page') return res.writeHead(404).end();
    visits++;
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'}).end(`
      <link rel="canonical" href="here"><meta name="robots" content="noindex"><meta name="Googlebot" content="none">
      <a href="http://${req.headers.host}@other.invalid">External</a><a href="/">Home</a>
      <script>document.querySelector('meta').content='index'</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const {stdout} = await promisify(execFile)(process.execPath, ['.agents/skills/seo-geo/scripts/page-signals.mjs',url,'--raw']);
  const report = JSON.parse(stdout);
  assert.equal(visits, 1);
  assert.equal(report.rawHtml.canonical,url + '/vi/here');
  assert.equal(report.rawHtml.robotsMeta,'noindex');
  assert.equal(report.rendered.robotsMeta,'index');
  assert.equal(report.rawHtml.googlebotMeta,'none');
  assert.equal(report.rendered.googlebotMeta,'none');
  assert.equal(report.rendered.links.internal,1);
});

test('AC-08 probe lỗi mạng hoặc 403 không kết luận bot thật bị WAF chặn', async () => {
  const opts = { url:'https://example.invalid', bots:['OAI-SearchBot'], probe:true, robotsFile:'robots.txt', timeoutMs:1000 };
  for (const status of [0,403]) {
    const report = await runAudit(opts, {
      readFileImpl: () => '',
      fetchImpl: async () => {
        if (!status) throw new Error('offline');
        return new Response('denied',{status});
      },
    });
    assert.equal(report.results[0].discrepancy, status === 403);
    assert.doesNotMatch(formatReport(report),/blocked\/challenged at HTTP layer/);
  }
});

const probeOptions = {url:'https://example.invalid', bots:['Googlebot'], probe:true, timeoutMs:100};

test('AC-PZERO-04 robots và probe ghim IP, kiểm lại DNS sau mỗi redirect', async t => {
  t.mock.method(globalThis,'fetch',async () => new Response(''));
  const calls = [];
  let n = 0;
  const result = await runAudit(probeOptions, {
    lookup:async () => ++n % 2 ? ['93.184.216.34'] : ['93.184.216.34','127.0.0.1'],
    request(options, callback) {
      calls.push([options.hostname,options.servername,options.headers.host,options.path,options.agent]);
      callback(Object.assign(Readable.from([]),{statusCode:302,headers:{location:'/next'}}));
      return new EventEmitter();
    },
  });
  assert.deepEqual(calls,['/robots.txt','/'].map(path=>['93.184.216.34','example.invalid','example.invalid',path,false]));
  assert.match(result.robots.error,/DNS/);
  assert.match(result.results[0].probe.error,/DNS/);
});

test('AC-PZERO-04 robots và probe giới hạn timeout DNS, không kết nối IP riêng', async t => {
  t.mock.method(globalThis,'fetch',async () => new Response(''));
  for (const [url,error] of [['http://[::1]',/DNS/],[probeOptions.url,/timeout/]]) {
    const result = await runAudit({...probeOptions, url, timeoutMs:15}, {
      lookup:()=>new Promise(()=>{}), request:()=>assert.fail('Unexpected request'),
    });
    assert.match(result.robots.error,error);
    assert.match(result.results[0].probe.error,error);
  }
});

test('AC-PZERO-04 cả robots và probe từ chối redirect sang origin khác', async () => {
  const result = await runAudit(probeOptions, {
    fetchImpl:async () => new Response(null,{status:302,headers:{location:'https://other.invalid/'}}),
  });
  assert.match(result.robots.error,/redirect/i);
  assert.match(result.results[0].probe.error,/redirect/i);
});

test('AC-PZERO-04 từ chối giao thức lạ, thông tin đăng nhập và URL probe khác origin trước khi tải', async () => {
  for (const fields of [{url:'ftp://example.invalid'}, {url:'https://user:pass@example.invalid'},
    {probeUrl:'file:///private'}, {probeUrl:'https://different.invalid/'}]) {
    await assert.rejects(runAudit({...probeOptions,...fields}, {
      fetchImpl: async () => new Response(''),
    }), /URL/);
  }
});
