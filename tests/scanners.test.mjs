import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeGitleaks, normalizeOsv, normalizeSemgrep, runScanners } from '../tools/lib/scanners.mjs';
import { runCmd } from '../tools/lib/run.mjs';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8'));

test('normalizeGitleaks: high/high, không lộ secret', () => {
  const f = normalizeGitleaks(fx('scan-gitleaks.json'));
  assert.equal(f.length, 2);
  assert.deepEqual(f[0], { tool: 'gitleaks', rule: 'stripe-access-token', file: 'b.js', line: 2, severity: 'high', confidence: 'high', key: 'sec:gitleaks:stripe-access-token:b.js:2' });
  assert.equal(f[1].file, 'sub/a.js');
  assert.ok(!JSON.stringify(f).includes('REDACTED'));
});

test('normalizeOsv: map CVSS, thiếu điểm => medium', () => {
  const f = normalizeOsv(fx('scan-osv.json'));
  const sev = Object.fromEntries(f.map((x) => [x.rule, x.severity]));
  assert.deepEqual(sev, { 'GHSA-29mw-wpgm-hmr9': 'medium', 'GHSA-35jh-r3h4-6jhm': 'critical', 'GHSA-x5rq-j2xg-h7qm': 'high', 'GHSA-nonum-0000-0000': 'medium' });
  assert.ok(f.every((x) => x.confidence === 'high' && x.tool === 'osv' && x.file === 'C:/proj/package-lock.json'));
});

test('normalizeSemgrep: ERROR/WARNING/INFO', () => {
  const f = normalizeSemgrep(fx('scan-semgrep.json'));
  assert.deepEqual(f.map((x) => x.severity), ['medium', 'high', 'low']);
  assert.ok(f.every((x) => x.confidence === 'medium'));
  assert.equal(f[1].file, 'src/db.js');
  assert.equal(f[1].line, 7);
});

const proj = () => {
  const d = mkdtempSync(join(tmpdir(), 'scan Kế toán-'));
  mkdirSync(join(d, '.team'));
  writeFileSync(join(d, '.team', 'security-findings.json'), '[]'); // lượt săn đã chạy, sạch
  return d;
};
const noTools = { PATH: '' };

test('runScanners: PATH không có tool => 3 lỗi (osv chỉ khi có lockfile)', async () => {
  const d = proj();
  writeFileSync(join(d, 'package-lock.json'), '{}');
  const r = await runScanners(d, { env: noTools });
  assert.deepEqual(r.errors.map((e) => e.tool).sort(), ['gitleaks', 'osv', 'semgrep']);
  assert.deepEqual(r.findings, []);
});

test('runScanners: không lockfile => osv bỏ qua, không lỗi', async () => {
  const r = await runScanners(proj(), { env: noTools });
  assert.deepEqual(r.errors.map((e) => e.tool).sort(), ['gitleaks', 'semgrep']);
});

test('triage: false_positive có lý do được gắn; thiếu lý do thì không', async () => {
  const d = proj();
  const mkf = (line) => ({ tool: 'llm', rule: 'r', file: 'a.js', line, severity: 'high', confidence: 'high' });
  writeFileSync(join(d, '.team', 'security-findings.json'), JSON.stringify([mkf(1), mkf(2)]));
  writeFileSync(join(d, '.team', 'security-triage.json'), JSON.stringify([
    { key: 'sec:llm:r:a.js:1', verdict: 'false_positive', reason: 'test fixture' },
    { key: 'sec:llm:r:a.js:2', verdict: 'false_positive', reason: '  ' },
  ]));
  const r = await runScanners(d, { env: noTools });
  const [a, b] = r.findings;
  assert.equal(a.verdict, 'false_positive');
  assert.equal(a.reason, 'test fixture');
  assert.equal(b.verdict, undefined);
});

test('security-findings.json hỏng => lỗi llm; triage hỏng => lỗi triage', async () => {
  const d = proj();
  writeFileSync(join(d, '.team', 'security-findings.json'), '{oops');
  writeFileSync(join(d, '.team', 'security-triage.json'), '[');
  const r = await runScanners(d, { env: noTools });
  const tools = r.errors.map((e) => e.tool);
  assert.ok(tools.includes('llm') && tools.includes('triage'));
});

test('runCmd: ENOENT không throw, timeout giết process', async () => {
  const a = await runCmd(['definitely-not-a-cmd-xyz'], {});
  assert.equal(a.code, null);
  assert.ok(a.err);
  const t = Date.now();
  const b = await runCmd([process.execPath, '-e', 'setTimeout(()=>{},60000)'], { timeoutSec: 1 });
  assert.equal(b.timedOut, true);
  assert.ok(Date.now() - t < 10000);
  const c = await runCmd('echo hi', {});
  assert.equal(c.code, 0);
  assert.match(c.out, /hi/);
});

// ---- fix round 1 ----
import { relative } from 'node:path';
import { writeFileSync as wf, readFileSync as rf } from 'node:fs';
const fake = (map) => async (cmd, o) => {
  const r = map[cmd[0]]?.(cmd, o) ?? { code: 0, timedOut: false, out: '', err: '' };
  if (cmd[0] === 'gitleaks' && r.report !== undefined) wf(cmd[cmd.indexOf('--report-path') + 1], r.report);
  return { code: 0, timedOut: false, out: '', err: '', ...r };
};
const okAll = { gitleaks: () => ({ report: '[]' }), osv: () => ({ out: '{"results":[]}' }), 'osv-scanner': () => ({ out: '{"results":[]}' }), semgrep: () => ({ out: '{"results":[],"errors":[]}' }) };
const lockProj = () => { const d = proj(); wf(join(d, 'package-lock.json'), '{}'); return d; };
const errOf = (r, t) => r.errors.find((e) => e.tool === t);

test('I1: dir tương đối được resolve', async () => {
  const d = proj();
  let seen;
  await runScanners(relative(process.cwd(), d), { run: fake({ gitleaks: (c, o) => { seen = [c, o]; return { report: '[]' }; } }) });
  assert.equal(seen[1].cwd, d);
  assert.equal(seen[0][seen[0].indexOf('--source') + 1], d);
  assert.ok(seen[0].includes('--redact'));
});

test('I1: thiếu report gitleaks => lỗi kèm stderr', async () => {
  const r = await runScanners(proj(), { run: fake({ ...okAll, gitleaks: () => ({ err: 'boom-xyz' }) }) });
  assert.match(errOf(r, 'gitleaks').msg, /boom-xyz/);
});

test('I2: osv 128 "No package sources found" => sạch; 128 khác => lỗi', async () => {
  const d = lockProj();
  const a = await runScanners(d, { run: fake({ ...okAll, 'osv-scanner': () => ({ code: 128, err: 'No package sources found, --help for usage' }) }) });
  assert.deepEqual(a.errors, []);
  const b = await runScanners(d, { run: fake({ ...okAll, 'osv-scanner': () => ({ code: 128, err: 'other' }) }) });
  assert.equal(errOf(b, 'osv').tool, 'osv');
});

test('I3: severity semgrep lạ => high', () => {
  const mkr = (s) => ({ check_id: 'r', path: 'a', start: { line: 1 }, extra: { severity: s } });
  const f = normalizeSemgrep({ results: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'ERROR', 'WARNING', 'INFO', 'WAT', undefined].map(mkr) });
  assert.deepEqual(f.map((x) => x.severity), ['critical', 'high', 'medium', 'low', 'high', 'medium', 'low', 'high', 'high']);
  assert.equal(normalizeSemgrep({ results: [{ check_id: 'r', path: 'a', extra: { severity: 'INFO' } }] })[0].line, 0);
});

test('I4: finding llm chỉ giữ trường whitelist, key tự dựng', async () => {
  const d = proj();
  wf(join(d, '.team', 'security-findings.json'), '\ufeff' + JSON.stringify([{ tool: 'x', rule: 'r', file: 'a\\b.js', line: 3, severity: 'high', confidence: 'low', message: 'm', snippet: 'SECRET', key: 'evil' }]));
  const r = await runScanners(d, { run: fake(okAll) });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.findings, [{ tool: 'llm', rule: 'r', file: 'a/b.js', line: 3, severity: 'high', confidence: 'low', message: 'm', key: 'sec:llm:r:a/b.js:3' }]);
});

test('I5: nhánh fail-closed', async () => {
  const d = lockProj();
  const run = (m) => runScanners(d, { run: fake({ ...okAll, ...m }) });
  assert.match(errOf(await run({ gitleaks: () => ({ code: 2, report: '[]' }) }), 'gitleaks').msg, /2/);
  assert.match(errOf(await run({ semgrep: () => ({ code: 2 }) }), 'semgrep').msg, /2/);
  assert.match(errOf(await run({ semgrep: () => ({ code: null, timedOut: true }) }), 'semgrep').msg, /thời gian/);
  assert.ok(errOf(await run({ 'osv-scanner': () => ({ out: 'garbage' }) }), 'osv'));
  assert.ok(errOf(await run({ gitleaks: () => ({ report: 'garbage' }) }), 'gitleaks'));
  assert.ok(errOf(await run({ semgrep: () => ({ out: '{"errors":[]}' }) }), 'semgrep'));
  assert.match(errOf(await run({ semgrep: () => ({ out: '{"results":[],"errors":[{"level":"error","message":"hỏng"}]}' }) }), 'semgrep').msg, /hỏng/);
  assert.deepEqual((await run({})).errors, []);
});

// ---- final fix ----
import { rmSync } from 'node:fs';
test('final I1: thiếu security-findings.json => lỗi llm (lượt săn chưa chạy)', async () => {
  const d = proj();
  rmSync(join(d, '.team', 'security-findings.json'));
  const r = await runScanners(d, { run: fake(okAll) });
  assert.match(errOf(r, 'llm').msg, /chưa có \.team\/security-findings\.json — lượt săn chưa chạy/);
});

test('final I2: deadline chặn timeout từng bước; hết hạn thì bỏ bước với lỗi', async () => {
  const d = lockProj();
  const seen = [];
  const run = async (cmd, o) => { seen.push([cmd[0], o.timeoutSec]); return { code: 0, timedOut: false, out: '{"results":[],"errors":[]}', err: '' }; };
  const r1 = await runScanners(d, { run, timeoutSec: 300, deadline: Date.now() + 3000 });
  assert.ok(seen.length && seen.every(([, t]) => t > 0 && t <= 3), JSON.stringify(seen));
  seen.length = 0;
  const r2 = await runScanners(d, { run, deadline: Date.now() - 1 });
  assert.deepEqual(seen, []);
  for (const t of ['gitleaks', 'osv', 'semgrep', 'llm']) assert.match(errOf(r2, t).msg, /hết ngân sách thời gian/);
  assert.ok(!errOf(r1, 'osv'));
});
