import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readState, writeState } from '../tools/lib/state.mjs';

const CLI = fileURLToPath(new URL('../tools/set-state.mjs', import.meta.url));
const base = { project_path: 'C:\\x', route: 'feature', phase: 3, waiting_user: true, rounds: { 3: 2, 4: 5, sub4: 3 }, max_rounds: 5 };

function ws(state = base) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'setstate-'));
  if (state) writeState(root, structuredClone(state));
  return root;
}
// Bỏ mã phiên của phiên đang chạy test: các test này kiểm file chung active.json.
const baseEnv = () => { const e = { ...process.env }; delete e.CLAUDE_CODE_SESSION_ID; delete e.AGENT_TEAM_SESSION; delete e.CODEX_THREAD_ID; return e; };
const run = (root, ...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...baseEnv(), AGENT_TEAM_ROOT: root } });

test('đặt phase và waiting_user qua CLI, readState thấy giá trị mới', () => {
  const root = ws();
  const r = run(root, 'phase=5', 'waiting_user=false');
  assert.equal(r.status, 0, r.stderr);
  const s = readState(root);
  assert.equal(s.phase, 5);
  assert.equal(s.waiting_user, false);
});

test('đổi phase thì reset rounds[pha mới] và rounds[sub+pha mới], giữ pha khác', () => {
  const root = ws();
  assert.equal(run(root, 'phase=4').status, 0);
  const s = readState(root);
  assert.equal(s.rounds['4'], 0);
  assert.equal(s.rounds.sub4, 0);
  assert.equal(s.rounds['3'], 2);
});

test('đặt lại cùng phase không reset rounds', () => {
  const root = ws({ ...base, phase: 4 });
  assert.equal(run(root, 'phase=4').status, 0);
  assert.equal(readState(root).rounds['4'], 5);
});

test('key lạ: exit 1, state giữ nguyên dù có cặp hợp lệ đi trước', () => {
  const root = ws();
  const r = run(root, 'phase=6', 'foo=1');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /foo/);
  assert.deepEqual(readState(root), JSON.parse(JSON.stringify(base)));
});

test('giá trị sai: route lạ, phase ngoài 0–7, boolean lỏng, max_rounds 0', () => {
  for (const a of ['route=xyz', 'phase=8', 'phase=-1', 'phase=1.5', 'waiting_user=yes', 'max_rounds=0', 'phase=', 'phase']) {
    const root = ws();
    const r = run(root, a);
    assert.equal(r.status, 1, a);
    assert.ok(r.stderr.trim(), a);
    assert.deepEqual(readState(root), JSON.parse(JSON.stringify(base)), a);
  }
});

test('project_path phải là thư mục có thật, lưu dạng tuyệt đối', () => {
  const root = ws();
  assert.equal(run(root, `project_path=${path.join(root, 'không-có')}`).status, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dự án '));
  assert.equal(run(root, `project_path=${dir}`, 'route=bugfix', 'max_rounds=3').status, 0);
  const s = readState(root);
  assert.equal(s.project_path, path.resolve(dir));
  assert.equal(s.route, 'bugfix');
  assert.equal(s.max_rounds, 3);
});

test('không có file state: exit 1', () => {
  const root = ws(null);
  const r = run(root, 'phase=1');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Không có dự án/);
});

test('không có tham số: exit 1', () => {
  assert.equal(run(ws()).status, 1);
});

test('chưa có state: đủ project_path+route+phase thì tạo state mới', () => {
  const root = ws(null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo không git '));
  const r = run(root, `project_path=${dir}`, 'route=explore', 'phase=0');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readState(root), { project_path: path.resolve(dir), route: 'explore', phase: 0, waiting_user: false, rounds: {}, max_rounds: 5 });
});

test('chưa có state: thiếu một trong project_path/route/phase thì exit 1, không tạo file', () => {
  const root = ws(null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
  assert.equal(run(root, `project_path=${dir}`, 'route=explore').status, 1);
  assert.equal(readState(root), null);
});

test('reset_rounds=true đặt lại vòng của pha hiện tại, giữ pha khác', () => {
  const root = ws({ ...base, phase: 4 });
  assert.equal(run(root, 'reset_rounds=true').status, 0);
  const s = readState(root);
  assert.equal(s.rounds['4'], 0);
  assert.equal(s.rounds.sub4, 0);
  assert.equal(s.rounds['3'], 2);
  assert.equal(run(root, 'reset_rounds=yes').status, 1);
});

test('state hỏng: exit 1, file giữ nguyên', () => {
  const root = ws(null);
  fs.mkdirSync(path.join(root, '.state'));
  fs.writeFileSync(path.join(root, '.state', 'active.json'), '{hỏng');
  const r = run(root, 'phase=1');
  assert.equal(r.status, 1);
  assert.ok(r.stderr.trim());
  assert.equal(fs.readFileSync(path.join(root, '.state', 'active.json'), 'utf8'), '{hỏng');
});

test('đổi dự án (project_path hoặc route khác): rounds về {}, max_rounds 5, waiting_user false', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'A-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'B-'));
  const root = ws({ project_path: a, route: 'feature', phase: 4, waiting_user: true, rounds: { 4: 3, sub4: 2 }, max_rounds: 3 });
  assert.equal(run(root, `project_path=${b}`, 'route=bugfix', 'phase=4', 'force=true').status, 0);
  const {phaseId, ...state} = readState(root);
  assert.match(phaseId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(state, { project_path: path.resolve(b), route: 'bugfix', phase: 4, waiting_user: false, rounds: {}, max_rounds: 5 });
  // chỉ đổi route, giữ max_rounds/waiting_user nếu truyền
  assert.equal(run(root, 'route=feature', 'max_rounds=2', 'waiting_user=true', 'force=true').status, 0);
  const s = readState(root);
  assert.deepEqual([s.rounds, s.max_rounds, s.waiting_user], [{}, 2, true]);
});

test('cùng dự án (khác hoa thường trên Windows): giữ rounds', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'A-'));
  const root = ws({ project_path: a, route: 'feature', phase: 4, waiting_user: false, rounds: { 4: 3 }, max_rounds: 3 });
  const same = process.platform === 'win32' ? a.toUpperCase() : a;
  assert.equal(run(root, `project_path=${same}`, 'route=feature').status, 0);
  assert.equal(readState(root).rounds['4'], 3);
  assert.equal(readState(root).max_rounds, 3);
});

// ---- final fix ----
const proj45 = (report) => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-'));
  fs.mkdirSync(path.join(p, '.team'));
  if (report) fs.writeFileSync(path.join(p, '.team', 'gate-report.json'), JSON.stringify({phaseId:'current', ...report}));
  return p;
};
const at = (p, phase, route = 'feature') => ws({ project_path: p, route, phase, phaseId:'current', waiting_user: false, rounds: {}, max_rounds: 5 });

test('final I5: pha 4–6 chưa PASS: từ chối lên pha / đổi tuyến / đổi dự án, state giữ nguyên', () => {
  const p = proj45({ decision: 'FAIL', phase: 4, route: 'feature' });
  const other = proj45();
  for (const args of [['phase=5'], ['route=bugfix'], [`project_path=${other}`]]) {
    const root = at(p, 4);
    const r = run(root, ...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /gate/);
    assert.equal(readState(root).phase, 4);
  }
  // PASS của pha/tuyến khác không tính
  const q = proj45({ decision: 'PASS', phase: 5, route: 'feature' });
  assert.equal(run(at(q, 4), 'phase=5').status, 1);
});

test('AC-02 phiên cũ được hướng dẫn nhận mã lượt trước khi lên pha', () => {
  const root = ws({...base, project_path:proj45(), phase:4});
  const r = run(root,'phase=5');
  assert.equal(r.status,1);
  assert.match(r.stderr,/node tools\/set-state.mjs phase=4/);
  assert.equal(run(root,'phase=4').status,0);
  assert.ok(readState(root).phaseId);
});

test('AC-02 vào lại pha 4 từ chối PASS cũ', () => {
  const p = proj45();
  const root = at(p,3);
  assert.equal(run(root,'phase=4').status,0);
  const phaseId = readState(root).phaseId;
  fs.writeFileSync(path.join(p,'.team/gate-report.json'),JSON.stringify({decision:'PASS',phase:4,route:'feature',phaseId}));
  assert.equal(run(root,'phase=3').status,0);
  assert.equal(run(root,'phase=4').status,0);
  assert.equal(run(root,'phase=5').status,1);
});

test('final I5: PASS cùng pha+tuyến, force=true, hoặc hạ pha thì cho qua', () => {
  const p = proj45({ decision: 'PASS', phase: 4, route: 'feature' });
  assert.equal(run(at(p, 4), 'phase=5').status, 0);
  const f = proj45();
  assert.equal(run(at(f, 5), 'phase=6', 'force=true').status, 0);
  assert.equal(run(at(f, 5), 'phase=2').status, 0);
  assert.equal(run(at(f, 6), 'waiting_user=true').status, 0);
  assert.equal(run(at(f, 3), 'phase=4').status, 0);
  assert.equal(run(at(f, 5), 'force=yes').status, 1);
});

test('final I1: vào pha 5 thì xoá security-findings/triage cũ; ở lại pha 5 thì giữ', () => {
  const p = proj45({ decision: 'PASS', phase: 4, route: 'feature' });
  const fp = path.join(p, '.team', 'security-findings.json'), tp = path.join(p, '.team', 'security-triage.json');
  fs.writeFileSync(fp, '[]'); fs.writeFileSync(tp, '[]');
  const root = at(p, 4);
  assert.equal(run(root, 'phase=5').status, 0);
  assert.ok(!fs.existsSync(fp) && !fs.existsSync(tp));
  fs.writeFileSync(fp, '[]');
  assert.equal(run(root, 'waiting_user=true').status, 0);
  assert.ok(fs.existsSync(fp));
});
