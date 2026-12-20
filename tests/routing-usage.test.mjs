import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../tools/routing-usage.mjs', import.meta.url));
const selector = fileURLToPath(new URL('../tools/select-model.mjs', import.meta.url));
const project = 'demo';
const task = { role: 'reviewer', id: 'job', specialty: 'code', risk: 'low', difficulty: 'medium', context: 'short' };
const spawn = { model: 'model-v1', reasoning_effort: 'medium', fork_turns: 'none' };
const request = { project, task, agentPath: '/root/inspect', selection: { spawn, attempt: 1 } };
const snapshot = (n) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: {
  input_tokens: 8 * n, cached_input_tokens: n, output_tokens: 2 * n, reasoning_output_tokens: n, total_tokens: 10 * n,
} } } });

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'usage-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  function run(cmd, data = {}) {
    const args = cmd === 'select' ? [selector] : [cli, ...cmd.split(' ')];
    const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', input: JSON.stringify(data),
      env: { ...process.env, CODEX_HOME: cwd, CODEX_THREAD_ID: parent.id } });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function thread(meta = {}) {
    const id = randomUUID();
    const day = join('2026', '12', '19');
    const file = join(cwd, 'sessions', day, 'rollout-2026-12-19T01-00-00-' + id + '.jsonl');
    mkdirSync(dirname(file), { recursive: true });
    const add = (...events) => events.forEach(event =>
      appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), ...event }) + '\n'));
    add({ type: 'session_meta', payload: { id, base_instructions: 'secret-prompt', ...meta } });
    function turn(n, complete = true, settings = {}) {
      const turn_id = randomUUID();
      add({ type: 'event_msg', payload: { type: 'task_started', turn_id } },
        { type: 'turn_context', payload: { turn_id, model: spawn.model, effort: 'medium', ...settings } },
        snapshot(n), snapshot(n));
      if (complete) add({ type: 'event_msg', payload: { type: 'task_complete', turn_id, last_agent_message: 'secret-output' } });
      return turn_id;
    }
    return { id, add, turn, file };
  }
  const parent = thread();
  parent.turn(1, false);
  function child(path = request.agentPath, override = {}) {
    const link = { parent_thread_id: parent.id, agent_path: path, agent_role: 'reviewer' };
    return thread({ ...link, session_id: parent.id, source: { subagent: { thread_spawn: link } }, ...override });
  }
  return { run, child, parent, cwd };
}

test('AC-ROUTE-02 AC-ROUTE-05 chỉ đọc tên UUID, chỉ xuất metadata đối chiếu', t => {
  const { cwd, run, child } = workspace(t);
  const id = run('start', { ...request, benchmark: 'full' }).run;
  const agent = child();
  agent.turn(2);
  const row = run('finish', { run: id, childId: agent.id, success: true, answer: 'B:18:20' });
  const dir = join(cwd, '.state', 'model-routing', 'usage');
  writeFileSync(join(dir,'other.json'), JSON.stringify(row));
  assert.equal(run('report', { project }).projects[0].totalTokens, 20);
  const [entry] = run('benchmark', { project }).unpaired;
  assert.equal(entry.child.total_tokens, 20);
  assert.equal(entry.parentStart, undefined);
  assert.equal(entry.agentPath, undefined);
});

test('AC-ROUTE-02 sổ đo từ chối bản ghi sai cấu trúc, số đếm hoặc mã lượt', t => {
  const { cwd, run, child } = workspace(t);
  const id = run('start', request).run;
  const agent = child();
  agent.turn(2);
  const row = run('finish', { run: id, childId: agent.id, success: true });
  const file = join(cwd,'.state','model-routing','usage',id+'.json');
  for (const change of [{ run: randomUUID() }, { owner: 'x' }, { success: 1 }, { reason: 'secret' },
    { extra:'secret' }, { child:{...row.child,total_tokens:99} }, { child:{...row.child,cached_input_tokens:20} },
    { parentStart:{...row.parentStart,counts:{...row.parentStart.counts,prompt:'secret'}} }]) {
    writeFileSync(file, JSON.stringify({...row,...change}));
    assert.equal(run('report', { project }).reason,'format');
  }
});

test('AC-ROUTE-02 cả finish và report từ chối tệp sổ đo có liên kết cứng', t => {
  const { cwd, run } = workspace(t);
  const id = run('start', request).run;
  linkSync(join(cwd,'.state','model-routing','usage',id+'.json'),join(cwd,'copy'));
  assert.equal(run('report', { project }).reason,'link');
  assert.equal(run('finish',{ run:id, childId:randomUUID(), success:true }).reason,'link');
});

test('AC-ROUTE-02 không ghi qua liên kết thư mục sổ đo', t => {
  const { cwd, run } = workspace(t);
  const dir = join(cwd,'elsewhere');
  mkdirSync(dir);
  symlinkSync(dir,join(cwd,'.state'),'junction');
  assert.equal(run('start', request).reason,'link');
  assert.deepEqual(readdirSync(dir),[]);
});

test('AC-ROUTE-03 gói chỉ giữ trường cần, đổi tệp, cấu hình, quyền hay mục tiêu buộc đọc lại', (t) => {
  const { cwd, run } = workspace(t);
  writeFileSync(join(cwd, 'sample'), 'v1');
  const packet = { goal: 'fix', constraints: ['offline'], files: ['sample'], ac: ['AC-01'], commands: ['npm test'],
    relevant: ['line 1'], secret: 'secret-prompt' };
  const input = { project, task, packet, config: { dryRun: true }, permissions: ['read'], budget: { task: 1, project: 2 }, estimate: 5 };
  const first = run('select', input);
  assert.ok(first.fingerprint);
  assert.equal(first.packet.goal, 'fix');
  assert.equal(first.packet.secret, undefined);
  assert.equal(first.budget.warnings.length, 2);
  assert.equal(first.budget.measured.task, null);
  const check = extra => run('select', { ...input, analysis: { fingerprint: first.fingerprint, ref: 'A1' }, ...extra }).reuse;
  assert.equal(check(), 'A1');
  assert.equal(check({ config: {} }), null);
  assert.equal(check({ permissions: [] }), null);
  assert.equal(check({ packet: { ...packet, goal: 'review' } }), null);
  writeFileSync(join(cwd, 'sample'), 'v2');
  assert.equal(check(), null);
  assert.equal(check({ packet: { ...packet, files: ['absent'] } }), null);
});

test('AC-ROUTE-02 AC-ROUTE-03 AC-ROUTE-04 tách cha, tiếp tục đúng mốc, tính cả lượt thất bại, ngân sách và giá', (t) => {
  const { cwd, run, parent, child } = workspace(t);
  const first = run('start', request);
  const agent = child();
  agent.turn(4);
  parent.add(snapshot(3));
  const end = { run: first.run, childId: agent.id, success: false };
  const result = run('finish', end);
  assert.equal(result.child.total_tokens, 40);
  assert.equal(result.parent.total_tokens, 20);
  assert.equal(run('finish', end).reason, 'duplicate');
  const next = run('start', { ...request, childId: agent.id, budget: { task: 40, project: 45 }, estimate: 6 });
  assert.equal(next.budget.measured.task, 40);
  assert.equal(next.budget.warnings.length, 2);
  agent.turn(6);
  parent.add(snapshot(4));
  const last = run('finish', { run: next.run, childId: agent.id, success: true });
  assert.deepEqual(last.child, { input_tokens: 16, output_tokens: 4, cached_input_tokens: 2, reasoning_output_tokens: 2, total_tokens: 20 });
  const [group] = run('report', { project }).groups;
  assert.equal(group.totalTokens, 60);
  assert.equal(group.tokensPerSuccess, 60);
  assert.equal(group.firstPassRate, 0);
  assert.equal(group.tasks, 1);
  assert.equal(group.revisions, 1);
  assert.ok(group.durationMs >= 0);
  assert.equal(group.costPerSuccess, null);
  const price = { model: spawn.model, unit: 'USD/1M', source: 'vendor', from: '2025-01-01', to: '2035-01-01',
    input: 2, cached: 1, output: 4 };
  const cost = extra => run('report', { project, prices: [{ ...price, ...extra }] }).groups[0].costPerSuccess;
  assert.equal(cost(), 138 / 1e6);
  for (const extra of [{ source: '' }, { to: '2025-02-02' }, { unit: 'USD' }, { model: 'v2' }, { cached: null }]) assert.equal(cost(extra), null);
  const dir = join(cwd, '.state', 'model-routing');
  for (const entry of readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.json'))) {
    const content = readFileSync(join(dir, entry), 'utf8');
    assert.equal(content.includes(cwd) || content.includes('secret-'), false);
  }
});

test('AC-ROUTE-02 từ chối liên kết sai, giảm, thiếu lượt, log hỏng, sai ID và nhập chéo', (t) => {
  const { run, child, parent } = workspace(t);
  for (const [override, reason] of [
    [{ parent_thread_id: randomUUID() }, 'link'], [{ id: parent.id }, 'link'], [{ agent_role: 'coder' }, 'link'],
    [{ source: {} }, 'link'], [{ agent_path: '/root/wrong' }, 'link'],
  ]) {
    const { run: id } = run('start', request);
    const agent = child(undefined, override);
    agent.turn(4);
    assert.equal(run('finish', { run: id, childId: agent.id, success: true }).reason, reason);
  }
  const start = () => run('start', request).run;
  const finish = (runId, childId) => run('finish', { run: runId, childId, success: true });
  assert.equal(finish(start(), randomUUID()).reason, 'missing');
  assert.equal(finish(start(), '../secret').reason, 'identity');
  const id = start();
  const agent = child();
  agent.turn(2, false);
  assert.equal(finish(id, agent.id).reason, 'incomplete');
  agent.add(snapshot(1));
  assert.equal(finish(id, agent.id).reason, 'decreased');
  appendFileSync(agent.file, 'secret-output\n');
  const other = start();
  const bad = child();
  appendFileSync(bad.file, 'secret-output\n');
  assert.equal(finish(other, bad.id).reason, 'format');
  const x = start(), y = run('start', { ...request, task: { ...task, id: 'job2' } }).run;
  const valid = child();
  valid.turn(5);
  assert.equal(finish(x, valid.id).child.total_tokens, 50);
  assert.equal(finish(y, valid.id).reason, 'duplicate');
});

test('AC-ROUTE-05 chấm cùng AC, báo cả tăng token và trượt, không ghép lệch effort', (t) => {
  const { run, child } = workspace(t);
  for (const specialty of ['code', 'data']) {
    const full = run('fixture ' + specialty + ' full');
    const compact = run('fixture ' + specialty + ' compact');
    assert.deepEqual(full.packet.ac, compact.packet.ac);
    assert.ok(JSON.stringify(full).length > JSON.stringify(compact).length * 3);
    for (const benchmark of ['full', 'compact']) {
      const id = specialty + benchmark;
      const agentPath = '/root/' + id;
      const start = run('start', { ...request, agentPath, task: { ...task, id, specialty }, benchmark });
      const agent = child(agentPath);
      agent.turn(benchmark === 'full' ? 2 : 3);
      const answer = specialty === 'code' ? 'B:18:20' : benchmark === 'full' ? '3:12:25' : 'wrong';
      run('finish', { run: start.run, childId: agent.id, answer, success: true });
    }
  }
  const result = run('benchmark', { project });
  assert.equal(result.pairs.length, 2);
  const code = result.pairs.find(g => g.specialty === 'code');
  assert.equal(code.deltaTokens, 10);
  assert.equal(code.qualified, true);
  assert.equal(result.pairs.find(g => g.specialty === 'data').qualified, false);
});

test('AC-ROUTE-02 AC-ROUTE-04 thiếu mốc hoặc đổi schema phải báo chưa đo, không đọc tệp không có quyền', t => {
  const { run, child, cwd } = workspace(t);
  const id = run('start', request).run;
  const agent = child();
  const turn_id = agent.turn(1, false);
  agent.add({ type: 'event_msg', payload: { type: 'token_count', info: {} } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id } });
  assert.equal(run('finish', { run: id, childId: agent.id, success: true }).reason, 'format');
  const report = run('report', { project }).groups[0];
  assert.equal(report.totalTokens, null);
  assert.ok(report.missing.includes('format'));
  const blocked = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + dirname(cli), cli, 'start'], {
    cwd, encoding: 'utf8', input: JSON.stringify(request), env: { ...process.env, CODEX_HOME: cwd, CODEX_THREAD_ID: randomUUID() },
  });
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.equal(JSON.parse(blocked.stdout).reason, 'permission');
});

test('AC-ROUTE-02 AC-ROUTE-05 không ghép nhầm lựa chọn, mốc cha chồng, hoặc quyền khác nhau', t => {
  const { run, child, parent } = workspace(t);
  const a = run('start', { ...request, benchmark: 'full' });
  const b = run('start', { ...request, benchmark: 'compact', agentPath: '/root/b', task: { ...task, id: 'b' } });
  const left = child(), right = child('/root/b');
  left.turn(3);
  right.turn(2, true, { sandbox_policy: { net: true } });
  parent.add(snapshot(2));
  const finish = (item, agent) => run('finish', { run: item.run, childId: agent.id, success: true, answer: 'B:18:20' });
  assert.equal(finish(a, left).parent.total_tokens, 10);
  assert.equal(finish(b, right).parentReason, 'overlap');
  assert.equal(run('benchmark', { project }).pairs.length, 0);
  const c = run('start', request);
  const wrong = child();
  wrong.turn(2, true, { effort: 'low' });
  assert.equal(finish(c, wrong).reason, 'selection');
});

test('AC-ROUTE-04 tính tổng một việc qua hai model, gồm cả lần trượt và đúng đơn giá từng lượt', t => {
  const { run, child } = workspace(t);
  for (const [attempt, model, amount] of [[1, 'model-v1', 8], [2, 'model-v2', 2]]) {
    const agentPath = '/root/try' + attempt;
    const item = run('start', { ...request, agentPath, selection: { spawn: { ...spawn, model }, attempt } });
    const agent = child(agentPath);
    agent.turn(amount, true, { model });
    run('finish', { run: item.run, childId: agent.id, success: attempt === 2 });
  }
  const prices = [1, 2].map(n => ({ model: 'model-v' + n, unit: 'USD/1M', source: 'vendor',
    from: '2025-01-01', to: '2035-01-01', input: n, cached: n, output: n }));
  const result = run('report', { project, prices });
  assert.equal(result.groups.length, 2);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].task, task.id);
  for (const summary of [result.tasks[0], result.projects[0]]) {
    assert.equal(summary.tasks, 1);
    assert.equal(summary.successful, 1);
    assert.equal(summary.firstPassRate, 0);
    assert.equal(summary.revisions, 1);
    assert.equal(summary.totalTokens, 100);
    assert.equal(summary.tokensPerSuccess, 100);
    assert.equal(summary.totalCost, 120 / 1e6);
    assert.equal(summary.costPerSuccess, 120 / 1e6);
  }
  assert.equal(run('report', { project, prices: prices.slice(1) }).projects[0].totalCost, null);
  run('start', { ...request, task: { ...task, id: 'interrupted' } });
  const partial = run('report', { project, prices }).projects[0];
  assert.equal(partial.totalTokens, null);
  assert.equal(partial.measuredTokens, 100);
  assert.equal(partial.unmeasured, 1);
  assert.ok(partial.missing.includes('incomplete'));
});

test('AC-ROUTE-05 giữ cặp cũ, tách các lần đo lặp và ghi nhận lượt gián đoạn', t => {
  const { run, child } = workspace(t);
  for (const pairId of [undefined, 'pair-1', 'pair-2']) {
    for (const benchmark of ['full', 'compact']) {
      const id = (pairId || 'old') + benchmark;
      const agentPath = '/root/' + id;
      const item = run('start', { ...request, agentPath, task: { ...task, id }, benchmark, pairId });
      const agent = child(agentPath);
      agent.turn(3);
      run('finish', { run: item.run, childId: agent.id, success: true, answer: 'B:18:20' });
    }
  }
  run('start', { ...request, benchmark: 'compact', pairId: 'interrupted' });
  const result = run('benchmark', { project });
  assert.deepEqual(result.pairs.map(p => p.pairId ?? 'old').sort(), ['old', 'pair-1', 'pair-2']);
  assert.equal(result.unpaired.length, 1);
  assert.equal(result.unpaired[0].reason, 'incomplete');
  assert.equal(run('start', { ...request, benchmark: 'compact', pairId: '../bad' }).reason, 'format');
});

test('AC-ROUTE-05 chỉ dùng số đo cùng điều kiện để xếp ứng viên đủ năng lực', t => {
  const { run, child } = workspace(t);
  const catalog = ['model-v1', 'model-v2'].map(id => ({ id, description: 'General-purpose coding', efforts: ['medium'] }));
  const select = (extra = {}) => run('select', { project, task, catalog, adapter: 'codex', ...extra });
  for (const specialty of ['code', 'data']) for (const { id: model } of catalog) {
    assert.equal(select().evidence, undefined);
    for (const benchmark of ['full', 'compact']) {
      const id = model + specialty + benchmark;
      const agentPath = '/root/' + id;
      const item = run('start', { ...request, agentPath, task: { ...task, id, specialty }, benchmark,
        selection: { spawn: { ...spawn, model }, attempt: 1 } });
      const agent = child(agentPath);
      agent.turn(model === 'model-v1' ? 3 : 2, true, { model });
      const answer = specialty === 'code' ? 'B:18:20' : '3:12:25';
      assert.equal(run('finish', { run: item.run, childId: agent.id, success: true, answer }).success, true);
    }
  }
  assert.equal(select().evidence, 'benchmark');
  assert.equal(select().spawn.model, 'model-v2');
  assert.equal(select({ allowedModels: ['model-v1'] }).spawn.model, 'model-v1');
  assert.equal(select({ task: { ...task, risk: 'high' } }).spawn.model, undefined);
  assert.equal(select({ permissions: ['write'] }).evidence, undefined);
});
