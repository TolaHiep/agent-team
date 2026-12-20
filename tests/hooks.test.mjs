import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { decideStop, formatHookOutput } from '../tools/lib/decide-stop.mjs';

const S = (o = {}) => ({ project_path: 'x', route: 'feature', phase: 4, waiting_user: false, rounds: {}, max_rounds: 5, ...o });
const FAIL = { decision: 'FAIL', issues: [{ key: 'a', msg: 'lỗi A' }] };

test('feature AC-04 Stop phân biệt tư vấn với hồ sơ chính thức kể cả khi thiếu mode', () => {
  assert.equal(run(setup({route:'seo',phase:0}).ws).stdout, '');
  const result = run(setup({route:'seo',phase:6,phaseId:'fresh'}).ws);
  assert.match(result.stdout, /seo_mode/);
  assert.equal(JSON.parse(result.stdout).decision, 'block');
});

test('decideStop: mọi nhánh', () => {
  assert.equal(decideStop(null, FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ waiting_user: true }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ route: 'explore' }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ route: 'seo' }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ route: 'bậy' }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ phase: 3 }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S({ phase: 'x' }), FAIL, 1).action, 'allow');
  assert.equal(decideStop(S(), { decision: 'PASS', issues: [] }, 1).action, 'allow');
  const b = decideStop(S(), FAIL, 5);
  assert.equal(b.action, 'block');
  assert.match(b.reason, /Gate FAIL \(vòng 5\/5\): lỗi A/);
  assert.equal(decideStop(S(), FAIL, 6).action, 'attention');
});

test('formatHookOutput: 4 agent', () => {
  const b = { action: 'block', reason: 'r' };
  const k = (a) => JSON.parse(formatHookOutput(a, b)).decision;
  assert.deepEqual(['claude', 'codex', 'gemini', 'antigravity'].map(k), ['block', 'block', 'deny', 'continue']);
  assert.equal(formatHookOutput('claude', { action: 'allow', reason: '' }), null);
  assert.equal(formatHookOutput('claude', { action: 'attention', reason: '' }), null);
});

const HOOK = path.resolve('tools/hooks/stop.mjs');
function setup(stateOver, failing = true) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-'));
  fs.cpSync(path.resolve('tests/fixtures/proj-node'), proj, { recursive: true });
  if (failing) fs.appendFileSync(path.join(proj, 'ac.test.js'), "\ntest('AC-03 hỏng', () => assert.equal(1, 2));\n");
  fs.mkdirSync(path.join(proj, '.team'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.team', 'gate.config.json'), JSON.stringify({ test_cmd: 'node --test', timeout_sec: 60 }));
  fs.mkdirSync(path.join(ws, '.state'));
  fs.writeFileSync(path.join(ws, '.state', 'active.json'), JSON.stringify(S({ project_path: proj, ...stateOver })));
  return { ws, proj };
}
function run(ws) {
  const env = { ...process.env, AGENT_TEAM_ROOT: ws }; delete env.NODE_TEST_CONTEXT;
  return spawnSync('node', [HOOK], { input: '{}', env, encoding: 'utf8', timeout: 120000 });
}

test('AC-05 stop.mjs chặn khi mất dự án cần gate', () => {
  const {ws} = setup({project_path:path.join(os.tmpdir(),'missing-project-'+Date.now())});
  assert.equal(JSON.parse(run(ws).stdout).decision,'block');
});

test('AC-05 stop.mjs: state hỏng -> exit 0, block, stderr nhắc state', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  fs.mkdirSync(path.join(ws, '.state'));
  fs.writeFileSync(path.join(ws, '.state', 'active.json'), '{hỏng');
  const r = run(ws);
  assert.equal(r.status, 0); assert.equal(JSON.parse(r.stdout).decision, 'block'); assert.match(r.stderr, /state/);
});

test('stop.mjs: gate FAIL -> block và tăng vòng', () => {
  const { ws } = setup({});
  const r = run(ws);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).decision, 'block');
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws, '.state', 'active.json'), 'utf8')).rounds['4'], 1);
});

test('stop.mjs: quá số vòng -> ATTENTION.md, stdout rỗng', () => {
  const { ws, proj } = setup({ max_rounds: 1, rounds: { 4: 1 } });
  const r = run(ws);
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
  assert.ok(fs.existsSync(path.join(proj, 'ATTENTION.md')));
});

test('stop.mjs: waiting_user -> cho dừng', () => {
  const { ws } = setup({ waiting_user: true });
  const r = run(ws);
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
});

test('decideStop: max_rounds/round không hợp lệ', () => {
  assert.equal(decideStop(S({ max_rounds: 'x' }), FAIL, 5).action, 'block'); // mặc định 5
  assert.equal(decideStop(S({ max_rounds: 'x' }), FAIL, 6).action, 'attention');
  assert.equal(decideStop(S(), FAIL, NaN).action, 'attention');
  assert.equal(decideStop(S(), FAIL, '1').action, 'attention');
});

test('stop.mjs: gate ném lỗi -> block run:gate-crash', () => {
  const { ws } = setup({});
  const crash = path.join(ws, 'crash.mjs');
  fs.writeFileSync(crash, 'export async function runGate(){ throw new Error("boom"); }');
  const env = { ...process.env, AGENT_TEAM_ROOT: ws, AGENT_TEAM_GATE: crash, NODE_TEST_CONTEXT: 'child-v8' }; // AGENT_TEAM_GATE chỉ có hiệu lực khi chạy trong node --test
  const r = spawnSync('node', [HOOK], { input: '{}', env, encoding: 'utf8' });
  assert.match(JSON.parse(r.stdout).reason, /boom/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws, '.state', 'active.json'), 'utf8')).rounds['4'], 1);
});

test('stop.mjs: thiếu thư mục dự án -> block + stderr', () => {
  const { ws } = setup({ project_path: path.join(os.tmpdir(), 'khong-ton-tai-xyz') });
  const r = run(ws);
  assert.equal(JSON.parse(r.stdout).decision, 'block'); assert.match(r.stderr, /dự án/);
});

test('stop.mjs: --agent lạ -> định dạng claude + cảnh báo; gemini -> deny', () => {
  const { ws } = setup({});
  const env = { ...process.env, AGENT_TEAM_ROOT: ws }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [HOOK, '--agent', 'lạ'], { input: '{}', env, encoding: 'utf8' });
  assert.equal(JSON.parse(r.stdout).decision, 'block'); assert.match(r.stderr, /agent/);
  const g = setup({});
  env.AGENT_TEAM_ROOT = g.ws;
  assert.equal(JSON.parse(spawnSync('node', [HOOK, '--agent', 'gemini'], { input: '{}', env, encoding: 'utf8' }).stdout).decision, 'deny');
});

test('stop.mjs: ATTENTION.md có lỗi + đường dẫn report; vòng sau không chạy lại', () => {
  const { ws, proj } = setup({ max_rounds: 1, rounds: { 4: 1 } });
  run(ws);
  const a = fs.readFileSync(path.join(proj, 'ATTENTION.md'), 'utf8');
  assert.match(a, /gate-report\.json/); assert.match(a, /- /);
  fs.rmSync(path.join(proj, 'ATTENTION.md'));
  run(ws); // rounds = 2 > 1 -> allow ngay
  assert.ok(!fs.existsSync(path.join(proj, 'ATTENTION.md')));
});

const SUB = path.resolve('tools/hooks/subagent-stop.mjs');
function runSub(ws, input) {
  const env = { ...process.env, AGENT_TEAM_ROOT: ws }; delete env.NODE_TEST_CONTEXT;
  return spawnSync('node', [SUB], { input: JSON.stringify(input), env, encoding: 'utf8', timeout: 120000 });
}
test('subagent-stop: coder + test đỏ -> block; đếm vòng', () => {
  const { ws } = setup({});
  const r = runSub(ws, { agent_type: 'Coder' });
  assert.match(JSON.parse(r.stdout).reason, /test chưa xanh/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws, '.state', 'active.json'), 'utf8')).rounds.sub4, 1);
});
test('subagent-stop: không phải coder / đủ vòng / tuyến không gate -> allow', () => {
  assert.equal(runSub(setup({}).ws, { agent_type: 'reviewer' }).stdout, '');
  const a = runSub(setup({ rounds: { sub4: 5 } }).ws, { agent_type: 'coder' });
  assert.equal(a.stdout, ''); assert.match(a.stderr, /cho phép dừng/);
  assert.equal(runSub(setup({ route: 'explore' }).ws, { agent_type: 'coder' }).stdout, '');
});

// ---- final fix ----
test('final M3: AGENT_TEAM_GATE bị bỏ qua ngoài node --test; gợi ý chạy lại trỏ tools/gate.mjs thật', () => {
  const { ws } = setup({});
  const crash = path.join(ws, 'crash.mjs');
  fs.writeFileSync(crash, 'export async function runGate(){ throw new Error("boom"); }');
  const env = { ...process.env, AGENT_TEAM_ROOT: ws, AGENT_TEAM_GATE: crash }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [HOOK], { input: '{}', env, encoding: 'utf8', timeout: 120000 });
  const reason = JSON.parse(r.stdout).reason;
  assert.doesNotMatch(reason, /boom/);
  assert.ok(reason.includes(path.resolve('tools/gate.mjs')), reason);
});

test('final I2: hook thoát ngay dù gate để lại timer/tiến trình treo', () => {
  const { ws } = setup({});
  const hang = path.join(ws, 'hang.mjs');
  fs.writeFileSync(hang, 'export async function runGate(){ setInterval(() => {}, 1000); return { decision: "FAIL", issues: [{ key: "x", msg: "y" }] }; }');
  const env = { ...process.env, AGENT_TEAM_ROOT: ws, AGENT_TEAM_GATE: hang, NODE_TEST_CONTEXT: 'child-v8' };
  const r = spawnSync('node', [HOOK], { input: '{}', env, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, String(r.error));
  assert.equal(JSON.parse(r.stdout).decision, 'block');
});

test('AC-PZERO-06 cấu hình hỏng hoặc thiếu test_cmd vẫn giới hạn số lần chặn coder', () => {
  for (const config of ['{','{}','{"phase4":{"test_cmd":" "}}']) {
    const {ws,proj} = setup({max_rounds:1});
    fs.writeFileSync(path.join(proj,'.team','gate.config.json'),config);
    const invoke = () => runSub(ws,{agent_type:'coder'});
    assert.equal(JSON.parse(invoke().stdout).decision,'block');
    assert.equal(invoke().stdout,'');
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws,'.state','active.json'))).rounds.sub4,1);
  }
});
