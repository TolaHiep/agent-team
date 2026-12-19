import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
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
      <link rel="canonical" href="here"><meta name="robots" content="noindex">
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
