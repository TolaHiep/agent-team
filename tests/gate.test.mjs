import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runGate } from "../tools/gate.mjs";
import { startServer } from '../tools/lib/run.mjs';

const FIX = path.resolve('tests/fixtures/proj-node');
const proj = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  fs.cpSync(FIX, d, { recursive: true });
  return d;
};
const setCfg = (d, patch) => {
  const f = path.join(d, '.team', 'gate.config.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...patch }));
};
// node --test cha đặt NODE_TEST_CONTEXT, làm 'node --test' con không in kết quả
const env = (() => { const e = { ...process.env, AGENT_TEAM_ROOT:fs.mkdtempSync(path.join(os.tmpdir(),'gate-ws-')) }; delete e.NODE_TEST_CONTEXT; delete e.CODEX_THREAD_ID; delete e.CLAUDE_CODE_SESSION_ID; delete e.AGENT_TEAM_SESSION; return e; })();
const keys = (r) => r.issues.map((i) => i.key);
const breakTest = (d) => fs.writeFileSync(path.join(d, 'ac.test.js'),
  "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('AC-01 cộng hai số', () => assert.equal(1, 2));\ntest('AC-02 nối chuỗi', () => {});\n");
const fakeScan = async () => ({ findings: [], errors: [] });

test('AC-COMPAT-02 pha 5 sang 6 chưa thể kết luận tài liệu mới thiếu, vẫn nhận diện phát hiện bảo mật mới', async () => {
  const d = proj();
  const opts = {env,route:'feature',scan:fakeScan};
  setCfg(d,{docs:['README.md']});
  await runGate(d,{...opts,phase:5,baseline:true});
  const file = path.join(d,'.team/baseline.json');
  const original = fs.readFileSync(file,'utf8');
  const scan = async () => ({errors:[],findings:[{key:'sec:semgrep:r',severity:'high',confidence:'high'}]});
  const r = await runGate(d,{...opts,phase:6,scan});
  assert.equal(r.decision,'FAIL');
  assert.ok(keys(r).includes('docs:README.md'));
  assert.deepEqual(r.baselineComparison.added,['sec:semgrep:r']);
  assert.ok(r.baselineComparison.unknown.includes('docs:README.md'));
  assert.equal(fs.readFileSync(file,'utf8'),original);
});

test('AC-COMPAT-02 pha 4 chưa quét bảo mật, thiếu hoặc lệch báo cáo cũng chưa xác định', async () => {
  const d = proj();
  const opts = {env,route:'feature',phase:5};
  await runGate(d,{...opts,phase:4,baseline:true});
  const scan = async () => ({errors:[],findings:[{key:'sec:semgrep:r',severity:'high',confidence:'high'}]});
  const report = path.join(d,'.team/baseline-report.json');
  const saved = JSON.parse(fs.readFileSync(report,'utf8'));
  for (const value of [saved, {...saved,phase:5,route:'bugfix'}, {...saved,phase:5,baselineDigest:'bad'}, null]) {
    fs.writeFileSync(report,JSON.stringify(value));
    const r = await runGate(d,{...opts,scan});
    assert.deepEqual(r.baselineComparison.unknown,['sec:semgrep:r']);
    assert.deepEqual(r.baselineComparison.added,[]);
  }
});

test('AC-COMPAT-02 pha 4 chỉ báo chưa xác định cho dữ liệu pha sau, baseline nguyên vẹn', async () => {
  const d = proj();
  const file = path.join(d,'.team/baseline.json');
  const raw = '["sec:old", "ui:C2", "docs:a.md", "test-fail:fixed"]\n';
  fs.writeFileSync(file,raw);
  const r = await runGate(d,{env,phase:4,route:'feature'});
  assert.equal(r.decision,'PASS');
  assert.deepEqual(r.issues,[]);
  const report = JSON.parse(fs.readFileSync(path.join(d,'.team/gate-report.json'),'utf8'));
  assert.deepEqual(report.baselineComparison.unknown,['sec:old','ui:C2','docs:a.md']);
  assert.deepEqual(report.baselineComparison.absent,['test-fail:fixed']);
  assert.equal(fs.readFileSync(file,'utf8'),raw);
});

test('AC-02 baseline không cấp giấy thông hành', async () => {
  const d = proj();
  await runGate(d, {env, phase: 4, route: 'feature', baseline: true});
  assert.ok(!fs.existsSync(path.join(d, '.team/gate-report.json')));
  assert.ok(fs.existsSync(path.join(d, '.team/baseline-report.json')));
});

test('AC-03 giả định ngoài mô hình không hạ phát hiện', async () => {
  const d = proj();
  const scan = async () => ({ findings: [{ tool: 'llm', rule: 'r', file: 'a.js', line: 1, severity: 'high', confidence: 'high' }], errors: [] });
  for (const [body,expected] of [['## Docs\n- X (giả định)', 'FAIL'], ['### Assets\n- X (giả định)', 'PASS']]) {
    fs.writeFileSync(path.join(d,'.team/plan.md'), '## Mô hình đe doạ\n' + body);
    assert.equal((await runGate(d,{env,phase:5,route:'feature',scan})).decision, expected);
  }
});

test('AC-04 pha 4 chạy unit riêng, pha 5 đòi đủ UAT', async () => {
  const d = proj();
  const {test_cmd, results} = JSON.parse(fs.readFileSync(path.join(d,'.team/gate.config.json')));
  setCfg(d,{phase4:{test_cmd,results},test_cmd:'node -e "process.exit(1)"',results:[results,{format:'junit',path:'.team/uat.xml'}]});
  assert.equal((await runGate(d,{env,phase:4,route:'feature'})).decision,'PASS');
  assert.ok(keys(await runGate(d,{env,phase:5,route:'feature',scan:fakeScan})).includes('run:no-results'));
});

test('AC-06 tuyến docs chặn khi thiếu danh sách hoặc khai sai kiểu', async () => {
  const d = proj();
  for (const docs of [undefined, null, 'README.md', {}]) {
    setCfg(d, { docs });
    const r = await runGate(d, { env, phase: 6, route: 'docs' });
    assert.equal(r.decision, 'FAIL');
    assert.ok(keys(r).includes('tool:docs-missing'));
  }
});

test('AC-06 docs không chấp nhận thư mục hoặc file trắng', async () => {
  const d = proj();
  setCfg(d,{docs:['.team','empty.md']});
  fs.writeFileSync(path.join(d,'empty.md'),'  ');
  const r = await runGate(d,{env,phase:6,route:'docs'});
  for (const key of ['docs:.team','docs:empty.md']) assert.ok(keys(r).includes(key));
});

test('pha 4: PASS và ghi gate-report.json', async () => {
  const d = proj();
  const r = await runGate(d, { env, phase: 4, route: 'feature' });
  assert.equal(r.decision, 'PASS', JSON.stringify(r));
  const rep = JSON.parse(fs.readFileSync(path.join(d, '.team', 'gate-report.json'), 'utf8'));
  assert.equal(rep.decision, 'PASS');
  assert.equal(rep.phase, 4);
  assert.ok(!Number.isNaN(Date.parse(rep.at)));
});

test('một test fail: FAIL', async () => {
  const d = proj(); breakTest(d);
  const r = await runGate(d, { env, phase: 4, route: 'feature' });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).some((k) => k.startsWith('test-fail:')));
});

test('test treo: run:test-timeout và không còn process mồ côi', async () => {
  const d = proj();
  setCfg(d, {
    test_cmd: `node -e "require('fs').writeFileSync('pid.txt', String(process.pid)); setTimeout(()=>{},99999)"`,
    timeout_sec: 2,
  });
  const r = await runGate(d, { env, phase: 4, route: 'feature' });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('run:test-timeout'));
  const pid = Number(fs.readFileSync(path.join(d, 'pid.txt'), 'utf8'));
  assert.throws(() => process.kill(pid, 0), (e) => e.code === 'ESRCH');
});

test('thiếu config: run:no-config; test_cmd rỗng: run:test-cmd; file kết quả hỏng: run:bad-results', async () => {
  let d = proj(); fs.rmSync(path.join(d, '.team', 'gate.config.json'));
  assert.ok(keys(await runGate(d, { env, phase: 4, route: 'feature' })).includes('run:no-config'));
  d = proj(); setCfg(d, { test_cmd: '' });
  assert.ok(keys(await runGate(d, { env, phase: 4, route: 'feature' })).includes('run:test-cmd'));
  d = proj(); setCfg(d, { test_cmd: `node -e "require('fs').writeFileSync('.team/junit.xml','<testcase name=\\"x\\">')"` });
  assert.ok(keys(await runGate(d, { env, phase: 4, route: 'feature' })).includes('run:bad-results'));
});

test('file kết quả cũ không che test không chạy', async () => {
  const d = proj();
  await runGate(d, { env, phase: 4, route: 'feature' }); // tạo junit.xml
  setCfg(d, { test_cmd: 'node -e "process.exit(3)"' });
  const r = await runGate(d, { env, phase: 4, route: 'feature' });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('run:no-results') && keys(r).includes('run:test-cmd'));
});

test('startServer: lệnh thoát ngay thì ném lỗi nhanh', async () => {
  const t = Date.now();
  await assert.rejects(startServer('node -e "process.exit(1)"', 'http://127.0.0.1:59871/', { timeoutSec: 60 }));
  assert.ok(Date.now() - t < 30000);
});

test('startServer: cổng đã bị chiếm', async () => {
  const http = await import('node:http');
  const s = http.createServer((q, r) => r.end('ok'));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/`;
  try { await assert.rejects(startServer('node -e "setTimeout(()=>{},9999)"', url), /cổng đã bị chiếm/); }
  finally { s.close(); }
});

test('startServer: lên được rồi stop() giết hẳn', async () => {
  const code = `require('fs').writeFileSync('spid.txt',String(process.pid));require('http').createServer((q,r)=>r.end('ok')).listen(59872,'127.0.0.1')`;
  const d = proj();
  const srv = await startServer(`node -e "${code}"`, 'http://127.0.0.1:59872/', { cwd: d, timeoutSec: 20 });
  const pid = Number(fs.readFileSync(path.join(d, 'spid.txt'), 'utf8'));
  await srv.stop();
  assert.throws(() => process.kill(pid, 0), (e) => e.code === 'ESRCH');
});

test('web: server không lên thì run:web-start', async () => {
  const d = proj();
  setCfg(d, { profile: 'web', web: { start_cmd: 'node -e "process.exit(1)"', url: 'http://127.0.0.1:59873/', pages: ['/'] } });
  const r = await runGate(d, { env, phase: 5, route: 'feature', scan: fakeScan });
  assert.ok(keys(r).includes('run:web-start'));
});

test('web: themes/viewports trong config truyền xuống audit; sai dạng thì run:web-themes', async () => {
  const d = proj();
  const code = `require('http').createServer((q,r)=>r.end('ok')).listen(59875,'127.0.0.1')`;
  const web = { start_cmd: `node -e "${code}"`, url: 'http://127.0.0.1:59875/', pages: ['/'] };
  setCfg(d, { profile: 'web', web: { ...web, themes: ['light'], viewports: ['360x740'] } });
  let got;
  await runGate(d, { env, phase: 5, route: 'ui-major', scan: fakeScan, audit: async (o) => { got = o; return []; } });
  assert.deepEqual([got.themes, got.viewports], [['light'], ['360x740']]);
  setCfg(d, { profile: 'web', web: { ...web, themes: ['tối'] } });
  assert.ok(keys(await runGate(d, { env, phase: 5, route: 'ui-major', scan: fakeScan, audit: async () => [] })).includes('run:web-themes'));
});

test('web: audit được gọi, ui lỗi thì FAIL, audit ném thì run:ui-audit', async () => {
  const d = proj();
  const code = `require('http').createServer((q,r)=>r.end('ok')).listen(59874,'127.0.0.1')`;
  setCfg(d, { profile: 'web', web: { start_cmd: `node -e "${code}"`, url: 'http://127.0.0.1:59874/', pages: ['/'] } });
  const bad = async () => [{ check: 'C1', page: '/', viewport: '320x640', theme: 'light', pass: false, detail: 'x' }];
  assert.ok(keys(await runGate(d, { env, phase: 5, route: 'ui-major', scan: fakeScan, audit: bad })).includes('ui:C1:/:320x640:light'));
  const boom = async () => { throw new Error('nổ'); };
  assert.ok(keys(await runGate(d, { env, phase: 5, route: 'ui-major', scan: fakeScan, audit: boom })).includes('run:ui-audit'));
});

test('pha 5 với scan giả: PASS; scan ném thì tool:scanners; pha 6 thiếu docs', async () => {
  let d = proj();
  assert.equal((await runGate(d, { env, phase: 5, route: 'feature', scan: fakeScan })).decision, 'PASS');
  assert.ok(keys(await runGate(d, { env, phase: 5, route: 'feature', scan: async () => { throw new Error('x'); } })).includes('tool:scanners'));
  setCfg(d, { docs: ['README.md'] });
  assert.ok(keys(await runGate(d, { env, phase: 6, route: 'feature', scan: fakeScan })).includes('docs:README.md'));
  const sec = { findings: [{ tool: 'llm', rule: 'r', file: 'a.js', line: 1, severity: 'high', confidence: 'high' }], errors: [] };
  fs.writeFileSync(path.join(d, '.team', 'plan.md'), '## Mô hình đe dọa\n- Asset (giả định)');
  const r = await runGate(d, { env, phase: 5, route: 'feature', scan: async () => sec });
  assert.equal(r.decision, 'PASS');
});

test('--baseline rồi chạy lại khi test vẫn fail: PASS', async () => {
  const d = proj(); breakTest(d);
  assert.equal((await runGate(d, { env, phase: 4, route: 'feature' })).decision, 'FAIL');
  assert.equal((await runGate(d, { env, phase: 4, route: 'feature', baseline: true })).decision, 'PASS');
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, '.team', 'baseline.json'), 'utf8')).length > 0);
  assert.equal((await runGate(d, { env, phase: 4, route: 'feature' })).decision, 'PASS');
});

test('CLI: mã thoát 0/1/2', () => {
  const run = (...a) => spawnSync(process.execPath, ['tools/gate.mjs', ...a], { encoding: 'utf8', env }).status;
  const d = proj();
  assert.equal(run(d, '--phase', '4', '--route', 'feature'), 0);
  breakTest(d);
  assert.equal(run(d, '--phase', '4', '--route', 'feature'), 1);
  assert.equal(run(), 2);
});

test('smoke: scanner thật trên fixture', { timeout: 300000 }, async () => {
  const d = proj();
  const r = await runGate(d, { env, phase: 5, route: 'feature' });
  assert.ok(['PASS', 'FAIL'].includes(r.decision));
  assert.ok(fs.existsSync(path.join(d, '.team', 'gate-report.json')));
});

test('test_cmd thoát khác 0 dù mọi test pass: run:test-cmd', async () => {
  const d = proj();
  setCfg(d, { test_cmd: 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml && exit 1' });
  const r = await runGate(d, { env, phase: 4, route: 'feature' });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('run:test-cmd'));
});

test('hết ngân sách thời gian: run:gate-timeout và server đã dừng', async () => {
  const d = proj();
  const code = `require('fs').writeFileSync('spid.txt',String(process.pid));require('http').createServer((q,r)=>r.end('ok')).listen(59875,'127.0.0.1')`;
  setCfg(d, { profile: 'web', web: { start_cmd: `node -e "${code}"`, url: 'http://127.0.0.1:59875/', pages: ['/'] } });
  const slow = () => new Promise((r) => setTimeout(() => r([]), 30000).unref());
  const t = Date.now();
  const r = await runGate(d, { env, phase: 5, route: 'ui-major', deadlineSec: 4, scan: fakeScan, audit: slow });
  assert.ok(Date.now() - t < 15000);
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('run:gate-timeout'));
  assert.throws(() => process.kill(Number(fs.readFileSync(path.join(d, 'spid.txt'), 'utf8')), 0), (e) => e.code === 'ESRCH');
});

test('hết ngân sách ở bước quét: run:gate-timeout', async () => {
  const d = proj();
  const r = await runGate(d, { env, phase: 5, route: 'feature', deadlineSec: 2, scan: () => new Promise(() => {}) });
  assert.ok(keys(r).includes('run:gate-timeout'));
});

test('results.path là thư mục hoặc nằm ngoài dự án: run:bad-results, không xoá ngoài dự án', async () => {
  const d = proj();
  const outside = path.join(os.tmpdir(), `outside-${process.pid}.xml`);
  fs.writeFileSync(outside, 'x');
  for (const p of ['.team', outside]) {
    setCfg(d, { results: { format: 'junit', path: p } });
    assert.ok(keys(await runGate(d, { env, phase: 4, route: 'feature' })).includes('run:bad-results'));
  }
  assert.ok(fs.existsSync(outside));
});

test('CLI: lấy phase/route từ state; project_path lệch thì mã 2', async () => {
  const { writeState } = await import('../tools/lib/state.mjs');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  const d = proj();
  const run = () => spawnSync(process.execPath, ['tools/gate.mjs', d], { encoding: 'utf8', env: { ...env, AGENT_TEAM_ROOT: ws } }).status;
  writeState(ws, { project_path: d, route: 'feature', phase: 4, phaseId:'current' });
  assert.equal(run(), 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d,'.team/gate-report.json'))).phaseId, 'current');
  writeState(ws, { project_path: path.join(d, 'khac'), route: 'feature', phase: 4 });
  assert.equal(run(), 2);
});

// ---- final fix ----
import { runScanners } from '../tools/lib/scanners.mjs';

test('AC-COMPAT-02 OSV bỏ quét thì khóa cũ chưa xác định, quét sạch thì khóa vắng', async () => {
  const d = proj();
  const key = 'sec:osv:TEST:package-lock.json:demo@1.0.0';
  const baselineFile = path.join(d, '.team/baseline.json');
  const lockfile = path.join(d, 'package-lock.json');
  fs.writeFileSync(path.join(d, '.team/security-findings.json'), '[]');
  fs.writeFileSync(baselineFile, JSON.stringify([key]));
  let noSources = true;
  const scannerRuns = [];
  const run = async cmd => {
    scannerRuns.push(cmd[0]);
    if (cmd[0] === 'gitleaks') fs.writeFileSync(cmd[cmd.indexOf('--report-path') + 1], '[]');
    if (cmd[0] === 'osv-scanner' && noSources) return { code:128, err:'No package sources found', out:'' };
    return { code:0, err:'', out:'{"results":[]}' };
  };
  const opts = { env, phase:5, route:'feature', scan:(dir,o) => runScanners(dir,{ ...o, run }) };
  const checks = [
    { prepare() {}, scanned:false, bucket:'unknown' },
    { prepare() { fs.writeFileSync(lockfile,'{}'); }, scanned:true, bucket:'unknown' },
    { prepare() { noSources = false; }, scanned:true, bucket:'absent' },
  ];
  for (const { prepare, scanned, bucket } of checks) {
    prepare();
    scannerRuns.length = 0;
    const result = await runGate(d,opts);
    assert.equal(scannerRuns.includes('osv-scanner'),scanned);
    assert.equal(result.decision,'PASS');
    assert.deepEqual(result.issues,[]);
    assert.deepEqual(result.baselineComparison[bucket],[key]);
    assert.deepEqual(result.baselineComparison[bucket === 'unknown' ? 'absent' : 'unknown'],[]);
  }
  assert.equal(fs.readFileSync(baselineFile,'utf8'),JSON.stringify([key]));
});

test('final I2: deadline 3s, quét giả 3 bước × 6s: gate về ≈3s, timeout từng bước ≤ phần còn lại', async () => {
  const d = proj();
  const seen = [];
  const slowRun = async (cmd, o) => {
    seen.push(o.timeoutSec);
    const wait = Math.min(6, o.timeoutSec);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return { code: wait < 6 ? null : 0, timedOut: wait < 6, out: '{"results":[],"errors":[]}', err: '' };
  };
  fs.writeFileSync(path.join(d, 'package-lock.json'), '{}');
  const t = Date.now();
  const r = await runGate(d, { env, phase: 5, route: 'feature', deadlineSec: 3, scan: (dir, o) => runScanners(dir, { ...o, run: slowRun }) });
  const ms = Date.now() - t;
  assert.ok(ms < 5500, `gate chạy ${ms}ms`);
  assert.ok(seen.length >= 1 && seen.every((s) => s > 0 && s <= 3), JSON.stringify(seen));
  assert.equal(r.decision, 'FAIL');
});

test('final I2: hết ngân sách trước bước quét/web: run:gate-timeout, không gọi scan, không bật server', async () => {
  const d = proj();
  setCfg(d, { profile: 'web', web: { start_cmd: 'node -e "process.exit(1)"', url: 'http://127.0.0.1:59876/', pages: ['/'] } });
  let called = false;
  const r = await runGate(d, { env, phase: 5, route: 'feature', deadlineSec: 0, scan: async () => { called = true; return { findings: [], errors: [] }; } });
  assert.equal(called, false);
  assert.ok(keys(r).includes('run:gate-timeout'));
  assert.ok(!keys(r).includes('run:web-start'), JSON.stringify(keys(r)));
});

test('final I2: audit bị bỏ khi hết ngân sách thì nhận tín hiệu huỷ', async () => {
  const d = proj();
  const code = `require('http').createServer((q,r)=>r.end('ok')).listen(59877,'127.0.0.1')`;
  setCfg(d, { profile: 'web', web: { start_cmd: `node -e "${code}"`, url: 'http://127.0.0.1:59877/', pages: ['/'] } });
  let sig;
  const hang = ({ signal }) => { sig = signal; return new Promise(() => {}); };
  const r = await runGate(d, { env, phase: 5, route: 'ui-major', deadlineSec: 4, scan: fakeScan, audit: hang });
  assert.ok(keys(r).includes('run:gate-timeout'));
  assert.equal(sig?.aborted, true);
});

test('final I3: results là mảng: đọc cả hai file junit; thiếu một file thì run:no-results', async () => {
  const d = proj();
  fs.writeFileSync(path.join(d, 'mk.cjs'), `const fs=require('fs');fs.writeFileSync('.team/a.xml','<testsuite><testcase name="AC-01 a"/></testsuite>');if(!process.argv[2])fs.writeFileSync('.team/b.xml','<testsuite><testcase name="AC-02 b"><failure/></testcase></testsuite>');`);
  const results = [{ format: 'junit', path: '.team/a.xml' }, { format: 'junit', path: '.team/b.xml' }];
  setCfg(d, { test_cmd: 'node mk.cjs', results });
  let k = keys(await runGate(d, { env, phase: 4, route: 'feature' }));
  assert.ok(k.includes('test-fail:AC-02 b') && !k.includes('run:no-results'), JSON.stringify(k));
  setCfg(d, { test_cmd: 'node mk.cjs only-a' });
  k = keys(await runGate(d, { env, phase: 4, route: 'feature' }));
  assert.ok(k.includes('run:no-results'), JSON.stringify(k));
  setCfg(d, { results: [{ format: 'junit', path: '.team/a.xml' }, { format: 'junit' }] });
  assert.ok(keys(await runGate(d, { env, phase: 4, route: 'feature' })).includes('run:bad-results'));
});

test('final I6: --baseline khi đã có baseline.json: ném lỗi, CLI mã 2', async () => {
  const d = proj();
  fs.writeFileSync(path.join(d, '.team', 'baseline.json'), '[]');
  await assert.rejects(runGate(d, { env, phase: 4, route: 'feature', baseline: true }), /baseline đã có; xoá tay nếu người dùng đồng ý/);
  assert.equal(spawnSync(process.execPath, ['tools/gate.mjs', d, '--phase', '4', '--route', 'feature', '--baseline'], { encoding: 'utf8', env }).status, 2);
});

test('final M2: web.pages rỗng hoặc không phải mảng: run:web-pages', async () => {
  const d = proj();
  for (const pages of [[], undefined, '/']) {
    setCfg(d, { profile: 'web', web: { start_cmd: 'node -e "process.exit(1)"', url: 'http://127.0.0.1:59878/', pages } });
    const k = keys(await runGate(d, { env, phase: 5, route: 'feature', scan: fakeScan }));
    assert.ok(k.includes('run:web-pages') && !k.includes('run:web-start'), JSON.stringify(k));
  }
});

test('final M5: pha 6 tuyến có test thiếu .team/report.md: docs:.team/report.md; tuyến docs thì không', async () => {
  const d = proj();
  setCfg(d, { docs: [] });
  assert.ok(keys(await runGate(d, { env, phase: 6, route: 'feature', scan: fakeScan })).includes('docs:.team/report.md'));
  assert.ok(!keys(await runGate(d, { env, phase: 6, route: 'docs' })).includes('docs:.team/report.md'));
  fs.writeFileSync(path.join(d, '.team', 'report.md'), '# báo cáo');
  assert.equal((await runGate(d, { env, phase: 6, route: 'feature', scan: fakeScan })).decision, 'PASS');
});

test('AC-PZERO-05 mã trùng chặn gate và có thông báo trong báo cáo', async () => {
  const d = proj();
  fs.writeFileSync(path.join(d,'.team','spec.md'),'- AC-01 [P0]: a\n- AC-01 [P1]: b');
  const out = await runGate(d,{env,phase:5,route:'feature',scan:fakeScan});
  assert.equal(out.decision,'FAIL');
  assert.ok(out.issues.some(i=>/trùng.*AC-01/i.test(i.msg)));
});

test('AC-PZERO-07 chỉ dọn ảnh gate, giữ ảnh app và mockup cả khi thư mục cha có dấu dọn cũ', async () => {
  const d = proj();
  const root = path.join(d,'.team','ui-audit');
  for (const folder of ['','mockup','app','gate']) {
    const dir = path.join(root,folder);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'.ui-audit-out'),'');
    fs.writeFileSync(path.join(dir,'old.png'),'old');
  }
  const web = {start_cmd:'node -e "require(\'http\').createServer((q,r)=>r.end()).listen(59876,\'127.0.0.1\')"',
    url:'http://127.0.0.1:59876/',pages:['/']};
  setCfg(d,{profile:'web',web});
  let target;
  const report = await runGate(d,{env,phase:5,route:'feature',scan:fakeScan,audit:async ({outDir})=>{target=outDir;return [];}});
  assert.equal(report.decision,'PASS',JSON.stringify(report.issues));
  assert.equal(target,path.join(root,'gate'));
  assert.equal(fs.existsSync(path.join(target,'old.png')),false);
  for (const folder of ['app','mockup']) assert.equal(fs.readFileSync(path.join(root,folder,'old.png'),'utf8'),'old');
});
