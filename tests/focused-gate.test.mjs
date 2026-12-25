import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runGate } from '../tools/gate.mjs';
import { setState } from '../tools/set-state.mjs';
import { assertGatePassed } from '../tools/lib/state.mjs';

const scan = async () => ({ findings: [], errors: [] });
const params = { route: 'ui-minor', scope: 'focused', phase: 5, phaseId: 'test', scan };
const results = { format: 'junit', path: '.team/focused.xml' };
const wanted = ['AC-FOCUS-01', 'AC-FOCUS-02'];
const keys = (r) => r.issues.map((i) => i.key);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'focused-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'repo');
  const put = (name, body) => fs.writeFileSync(path.join(project, name), body);
  const get = (name) => fs.readFileSync(path.join(project, name), 'utf8');
  fs.mkdirSync(path.join(project, '.team'), { recursive: true });
  put('.team/spec.md', '- AC-FOCUS-01 [P0]: Chọn kiểm tra.\n- AC-FOCUS-02 [P3]: Kiểm tra hồi quy.\n- AC-88 [P0]: Ngoài phạm vi.\n');
  put('selected.test.cjs', `
    const { test } = require('node:test');
    test('AC-FOCUS-01 test được chọn', () => {});
    test('AC-FOCUS-02 kiểm tra hồi quy', () => {});
  `);
  put('full.cjs', "require('node:fs').writeFileSync('.team/full-was-run', 'yes')");
  const focused = { test_cmd: 'node --test --test-reporter=junit --test-reporter-destination=.team/focused.xml selected.test.cjs', results, acs: wanted, timeout_sec: 30 };
  const config = (overrides = {}, top = {}) => put('.team/gate.config.json', JSON.stringify({ profile: 'web', test_cmd: 'node full.cjs', docs: ['README.md'], focused: { ...focused, ...overrides }, ...top }));
  config();
  const notFull = () => assert.equal(fs.existsSync(path.join(project, '.team/full-was-run')), false);
  const invoke = (script, args = [], input) => {
    const file = fileURLToPath(new URL(`../tools/${script}`, import.meta.url));
    return spawnSync(process.execPath, [file, ...args], {
      input, encoding: 'utf8', env: { ...process.env, AGENT_TEAM_ROOT: root, AGENT_TEAM_SESSION: 'focused-fixture' },
    });
  };
  const state = (...args) => setState(root, args, 'focused-fixture');
  const init = (phase = 4) => state(`project_path=${project}`, 'route=ui-minor', `phase=${phase}`, 'scope=focused');
  return { project, put, get, config, notFull, invoke, state, init };
}

test('AC-FOCUS-01 gate pha 5 giới hạn AC, báo phạm vi và không chạy kiểm định toàn phần', async (t) => {
  const f = fixture(t);
  f.put('.team/spec.md', `${f.get('.team/spec.md')}- AC-88 [P0]: Trùng mã ngoài phạm vi.\n`);
  let calls = 0;
  const excluded = async () => { calls++; throw new Error('global check called'); };
  const r = await runGate(f.project, { ...params, scan: excluded, audit: excluded });
  assert.equal(r.decision, 'PASS', JSON.stringify(r));
  const report = JSON.parse(f.get('.team/gate-report.json'));
  assert.equal(report.scope, 'focused');
  assert.deepEqual(report.acs, wanted);
  assert.match(report.notes.join(' '), /bảo mật/);
  assert.equal(calls, 0);
  f.notFull();
});

test('AC-FOCUS-02 mọi AC đã chọn phải được phủ, kể cả P3', async (t) => {
  const f = fixture(t);
  f.put('selected.test.cjs', "require('node:test').test('AC-FOCUS-01', () => {})");
  const r = await runGate(f.project, params);
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('ac:AC-FOCUS-02'));
});

test('AC-FOCUS-02 thiếu hoặc sai cấu hình dừng trước khi chạy và kết quả cũ không thể cho PASS', async (t) => {
  const f = fixture(t);
  for (const options of [{ results: [] }, { results: { ...results, format: 'invalid' } }, { acs: [] }, { acs: ['AC-99'] }, { timeout_sec: 0 }]) {
    f.config({ ...options, test_cmd: 'node full.cjs' });
    const r = await runGate(f.project, params);
    assert.equal(r.decision, 'FAIL', JSON.stringify(options));
    f.notFull();
  }
  f.config({ test_cmd: 'node --version' });
  f.put(results.path, '<testcase name="AC-FOCUS-01"/><testcase name="AC-FOCUS-02"/>');
  const r = await runGate(f.project, params);
  assert.ok(keys(r).includes('run:no-results'));
});

test('AC-FOCUS-02 lỗi và skip trong phạm vi không được che bởi baseline cũ', async (t) => {
  const f = fixture(t);
  f.put('selected.test.cjs', `
    const { test } = require('node:test');
    test.skip('AC-FOCUS-01 skipped', () => {});
    test('AC-FOCUS-02 failed', () => { throw new Error('fixture fail'); });
  `);
  const first = await runGate(f.project, params);
  assert.ok(keys(first).some((key) => key.startsWith('test-fail:')));
  assert.ok(keys(first).some((key) => key.startsWith('test-skip:')));
  const baseline = JSON.stringify(keys(first));
  f.put('.team/baseline.json', baseline);
  assert.deepEqual(keys(await runGate(f.project, params)), keys(first));
  assert.equal(f.get('.team/baseline.json'), baseline);
});

test('AC-FOCUS-01 đổi scope đổi phaseId, báo cáo không chuyển qua phạm vi khác', async (t) => {
  const f = fixture(t);
  const original = f.init();
  assert.equal(original.scope, 'focused');
  assert.throws(() => f.state('phase=6'), /pha 5/);
  await runGate(f.project, { ...original, scan });
  assertGatePassed(original);
  const full = f.state('scope=full');
  assert.notEqual(original.phaseId, full.phaseId);
  assert.throws(() => assertGatePassed({ ...full, phaseId: original.phaseId }), /chưa PASS/);
  assert.throws(() => f.state('phase=5'), /chưa PASS/);
  assert.throws(() => f.state('route=feature', 'phase=3', 'scope=focused'), /focused/);
  f.state('phase=3', 'scope=focused');
  assert.equal(f.state('route=bugfix').scope ?? 'full', 'full');
});

test('AC-FOCUS-02 CLI và hooks dùng đúng lệnh pha 4 và chặn khi kết quả thiếu', (t) => {
  const f = fixture(t);
  f.init();
  f.config({ test_cmd: 'node full.cjs', phase4: { test_cmd: 'node --test --test-reporter=junit --test-reporter-destination=.team/focused.xml selected.test.cjs', results } });
  assert.equal(f.invoke('hooks/subagent-stop.mjs', [], '{"agent_type":"coder"}').stdout, '');
  const cli = f.invoke('gate.mjs', [f.project]);
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  assert.equal(JSON.parse(f.get('.team/gate-report.json')).scope, 'focused');
  assert.equal(f.invoke('hooks/stop.mjs', [], '{}').stdout, '');
  assert.notEqual(f.invoke('gate.mjs', [f.project, '--phase', '5']).status, 0);
  f.config({ results: [] });
  for (const [script, input] of [['hooks/stop.mjs', '{}'], ['hooks/subagent-stop.mjs', '{"agent_type":"coder"}']]) {
    assert.equal(JSON.parse(f.invoke(script, [], input).stdout).decision, 'block');
  }
  f.notFull();
});

test('AC-FOCUS-01 pha 6 chỉ kiểm tài liệu sau PASS pha 5', (t) => {
  const f = fixture(t);
  f.init(5);
  assert.throws(() => f.state('phase=6'), /chưa PASS/);
  assert.throws(() => f.state('phase=6', 'force=true'), /chưa PASS/);
  assert.equal(f.invoke('gate.mjs', [f.project]).status, 0);
  f.state('phase=6');
  f.config({ test_cmd: 'node full.cjs' });
  assert.equal(f.invoke('gate.mjs', [f.project]).status, 1);
  f.put('README.md', 'Tài liệu bàn giao');
  f.put('.team/report.md', 'Kết quả kiểm chứng');
  assert.equal(f.invoke('gate.mjs', [f.project]).status, 0);
  assert.equal(f.state('phase=7').phase, 7);
  f.notFull();
});

test('AC-FOCUS-01 scope không hợp lệ không gọi lệnh full và baseline dùng đường riêng', async (t) => {
  const f = fixture(t);
  f.init();
  assert.throws(() => f.state('scope=bad', 'scope=focused'), /scope/);
  for (const overrides of [{ scope: 'bad' }, { route: 'feature' }, { baseline: true }]) {
    await assert.rejects(runGate(f.project, { ...params, ...overrides }), /scope|baseline|focused/);
    f.notFull();
  }
  assert.equal(f.invoke('gate.mjs', [f.project, '--phase', '4', '--route', 'ui-minor', '--baseline']).status, 0);
  assert.equal(f.get('.team/full-was-run'), 'yes');
  assert.equal(JSON.parse(f.get('.team/baseline-report.json')).scope, 'full');
  assert.throws(() => f.get('.team/gate-report.json'), /ENOENT/);
});
