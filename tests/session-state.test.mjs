// State theo phiên: nhiều phiên chạy song song không ghi đè nhau, một dự án chỉ một phiên còn sống giữ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sessionId, stateFile, readState, writeState, bumpRound, findOwner, hookState } from '../tools/lib/state.mjs';
import { setState } from '../tools/set-state.mjs';
import { attachRepo, createProject } from '../tools/new-project.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const S = (o = {}) => ({ project_path: tmp('pr-'), route: 'feature', phase: 4, waiting_user: false, rounds: {}, max_rounds: 5, ...o });
const DEAD = 2 ** 22 + 12345; // pid gần như chắc không tồn tại

test('sessionId: AGENT_TEAM_SESSION trước CLAUDE_CODE_SESSION_ID, lọc ký tự lạ, rỗng thì null', () => {
  assert.equal(sessionId({ AGENT_TEAM_SESSION: 'a', CLAUDE_CODE_SESSION_ID: 'b' }), 'a');
  assert.equal(sessionId({ CLAUDE_CODE_SESSION_ID: '../x y-1' }), 'xy-1');
  assert.equal(sessionId({CODEX_THREAD_ID:'codex-test'}),'codex-test');
  assert.equal(sessionId({}), null);
  assert.equal(sessionId({ CLAUDE_CODE_SESSION_ID: '../' }), null);
});

test('hai phiên ghi hai file riêng, không đụng active.json; pid được lưu và giữ qua bumpRound', () => {
  const root = tmp('ws-');
  writeState(root, S({ phase: 4 }), 'p1', { CLAUDE_PID: '111' });
  writeState(root, S({ phase: 6 }), 'p2', {});
  assert.equal(readState(root, 'p1').phase, 4);
  assert.equal(readState(root, 'p2').phase, 6);
  assert.equal(readState(root, 'p1').pid, 111);
  assert.equal(readState(root), null);
  bumpRound(root, 4, 'p1');
  assert.equal(readState(root, 'p1').rounds['4'], 1);
  assert.equal(readState(root, 'p1').pid, 111);
  assert.equal(readState(root, 'p2').rounds['4'], undefined);
});

test('findOwner: phiên khác còn sống giữ cùng dự án ở tuyến có gate mới tính', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root, S({ project_path: proj }), 'live', { CLAUDE_PID: String(process.pid) });
  assert.equal(findOwner(root, proj, 'me').session, 'live');
  assert.equal(findOwner(root, proj.toUpperCase(), 'me')?.session, process.platform === 'win32' ? 'live' : undefined);
  assert.equal(findOwner(root, proj, 'live'), null, 'chính mình không tính');
  assert.equal(findOwner(root, tmp('pr-'), 'me'), null, 'dự án khác');
  writeState(root, S({ project_path: proj }), 'live', { CLAUDE_PID: String(DEAD) });
  assert.equal(findOwner(root, proj, 'me'), null, 'phiên đã chết');
  writeState(root, S({ project_path: proj, route: 'explore' }), 'live', { CLAUDE_PID: String(process.pid) });
  assert.equal(findOwner(root, proj, 'me'), null, 'tuyến không gate');
});

test('findOwner: file không pid (active.json) còn tính trong 2 giờ, quá thì bỏ', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root, S({ project_path: proj }));
  assert.equal(findOwner(root, proj, 'me').session, 'active.json');
  assert.equal(findOwner(root, proj, 'me', Date.now() + 3 * 3600 * 1000), null);
});

test('setState: phiên thứ hai không nhận được dự án phiên kia đang giữ; takeover=true thì được; dự án khác thì tự do', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root, S({ project_path: proj }), 'A', { CLAUDE_PID: String(process.pid) });
  assert.throws(() => setState(root, [`project_path=${proj}`, 'route=bugfix', 'phase=0'], 'B'), /phiên khác giữ/);
  assert.equal(readState(root, 'B'), null, 'không ghi gì khi bị từ chối');
  const other = tmp('pr-');
  setState(root, [`project_path=${other}`, 'route=bugfix', 'phase=0'], 'B');
  assert.equal(readState(root, 'A').project_path, proj, 'phiên A không bị ghi đè');
  setState(root, [`project_path=${proj}`, 'route=explore', 'phase=0'], 'C');
  setState(root, [`project_path=${proj}`, 'route=bugfix', 'phase=0', 'takeover=true'], 'D');
  assert.equal(readState(root, 'D').project_path, proj);
});

test('attachRepo: từ chối repo phiên khác đang giữ, nhận khi --takeover', () => {
  const root = tmp('ws-');
  const repo = tmp('repo-');
  spawnSync('git', ['init'], { cwd: repo });
  writeState(root, S({ project_path: repo }), 'A', { CLAUDE_PID: String(process.pid) });
  assert.throws(() => attachRepo({ path: repo, route: 'bugfix', workshop: root, sid: 'B' }), /phiên khác giữ/);
  attachRepo({ path: repo, route: 'bugfix', workshop: root, sid: 'B', takeover: true });
  assert.equal(readState(root, 'B').route, 'bugfix');
});

test('hookState: Claude chỉ đọc file của đúng phiên; không có thì bỏ qua active.json (trừ state smoke); công cụ khác rơi về active.json', () => {
  const root = tmp('ws-');
  writeState(root, S({ phase: 5 }));
  writeState(root, S({ phase: 4 }), 'mine', {});
  assert.equal(hookState(root, { session_id: 'mine' }, 'claude', {}).state.phase, 4);
  assert.equal(hookState(root, { session_id: 'other' }, 'claude', {}).state, null);
  assert.equal(hookState(root, { session_id: 'other' }, 'codex', {}).state.phase, 5);
  assert.equal(hookState(root, {}, 'codex', {CODEX_THREAD_ID:'mine'}).state.phase, 4);
  assert.equal(hookState(root, {}, 'codex', {CODEX_THREAD_ID:'idle'}).state, null);
  assert.equal(hookState(root, { session_id: 'codex-id' }, 'codex', { AGENT_TEAM_SESSION: 'mine' }).state.phase, 4, 'Codex đặt AGENT_TEAM_SESSION');
  assert.equal(hookState(root, {}, 'claude', {}).state.phase, 5, 'không có session_id: hành vi cũ');
  writeState(root, S({ phase: 5, smoke: true }));
  assert.equal(hookState(root, { session_id: 'other' }, 'claude', {}).state.smoke, true);
});

test('AC-05 hook Codex ưu tiên cấu hình tường minh rồi phiên cha rồi mã luồng', () => {
  const root = tmp('ws-');
  for (const id of ['parent','child','override']) writeState(root,S(),id,{});
  const env = {CODEX_THREAD_ID:'child'};
  assert.equal(hookState(root,{session_id:'parent'},'codex',env).sid,'parent');
  assert.equal(hookState(root,{session_id:'absent'},'codex',env).sid,'child');
  assert.equal(hookState(root,{session_id:'parent'},'codex',{...env,AGENT_TEAM_SESSION:'override'}).sid,'override');
});

test('stop.mjs: chỉ chặn phiên đang giữ dự án, phiên khác dừng tự do', () => {
  const ws = tmp('ws-');
  const proj = tmp('pr-');
  fs.cpSync(path.resolve('tests/fixtures/proj-node'), proj, { recursive: true });
  fs.appendFileSync(path.join(proj, 'ac.test.js'), "\ntest('AC-03 hỏng', () => assert.equal(1, 2));\n");
  fs.mkdirSync(path.join(proj, '.team'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.team', 'gate.config.json'), JSON.stringify({ test_cmd: 'node --test', timeout_sec: 60 }));
  writeState(ws, S({ project_path: proj }), 'busy', {});
  const env = { ...process.env, AGENT_TEAM_ROOT: ws }; delete env.NODE_TEST_CONTEXT;
  const run = (sid) => spawnSync('node', [path.resolve('tools/hooks/stop.mjs'), '--agent', 'claude'], { input: JSON.stringify({ session_id: sid }), env, encoding: 'utf8', timeout: 120000 });
  const free = run('idle');
  assert.equal(free.status, 0); assert.equal(free.stdout, '');
  const busy = run('busy');
  assert.equal(JSON.parse(busy.stdout).decision, 'block');
  assert.equal(readState(ws, 'busy').rounds['4'], 1);
  assert.ok(!fs.existsSync(stateFile(ws, null)));
});

test('setState: phiên cũ (state ở active.json) quay lại thì nhận state về phiên, xoá active.json', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root, S({ project_path: proj, phase: 1, waiting_user: true }));
  const s = setState(root, ['waiting_user=false'], 'resumed');
  assert.equal(s.project_path, proj);
  assert.equal(readState(root, 'resumed').phase, 1);
  assert.equal(readState(root, 'resumed').waiting_user, false);
  assert.equal(readState(root), null, 'active.json đã chuyển đi');
});

test('setState: không nhận active.json khi phiên khác còn sống giữ dự án đó', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root, S({ project_path: proj }));
  writeState(root, S({ project_path: proj }), 'live', { CLAUDE_PID: String(process.pid) });
  assert.throws(() => setState(root, ['waiting_user=false'], 'other'), /Không có dự án đang chạy/);
  assert.ok(readState(root), 'active.json giữ nguyên');
});

test('AC-PZERO-06 kiểm chủ dự án khi chuyển từ explore sang bugfix mà không nhập lại đường dẫn', () => {
  const root = tmp('ws-');
  const proj = tmp('pr-');
  writeState(root,S({project_path:proj}),'owner');
  setState(root,['project_path='+proj,'route=explore','phase=0'],'other');
  assert.throws(()=>setState(root,['route=bugfix'],'other'),/phiên khác giữ/);
  assert.equal(readState(root,'other').route,'explore');
});

for (const mode of ['new','attach']) {
  test('AC-PZERO-06 '+mode+' kiểm PASS của lượt đang giữ trước mọi ghi chép', () => {
    const workshop = tmp('ws-');
    const project = tmp('pr-');
    const dir = path.join(workshop,'new');
    const sid = 'active';
    const team = path.join(project,'.team');
    fs.mkdirSync(team);
    const state = S({project_path:project, phase:6, route:'seo', seo_mode:'A', phaseId:'current'});
    writeState(workshop,state,sid);
    const report = fields => fs.writeFileSync(path.join(team,'gate-report.json'),JSON.stringify({
      decision:'PASS',phase:6,route:'seo',seo_mode:'A',phaseId:'current',...fields,
    }));
    if (mode==='attach') assert.equal(spawnSync('git',['init',dir]).status,0);
    const run = () => mode==='attach'
      ? attachRepo({path:dir,workshop,sid,route:'feature',takeover:true})
      : createProject({name:'new',kind:'personal',roots:{personal:workshop},workshop,sid,route:'feature'});
    for (const invalid of [{decision:'FAIL'},{phaseId:'old'},{seo_mode:'B'}]) {
      report(invalid);
      assert.throws(run,/PASS/);
      assert.equal(readState(workshop,sid).phaseId,'current');
      assert.equal(fs.existsSync(path.join(dir,'.team')),false);
      if (mode==='new') assert.equal(fs.existsSync(dir),false);
    }
    report({});
    assert.equal(run(),dir);
    assert.equal(readState(workshop,sid).phase,0);
  });
}
