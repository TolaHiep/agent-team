// Duyệt một lần, thứ tự gọi AI theo vai trò, và kết quả của agent bị từ chối (spec 30/12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { host, until, web } from './approvals-kit.mjs';
import { containerDocker, liveSetup, context, withLog } from './jobs-kit.mjs';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { roleChains } from '../../tools/studio/runner.mjs';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { sessionOf } from './session.mjs';
import { desktop } from './live-kit.mjs';

const load = () => import('../../tools/studio/settings.mjs');
const temp = (name) => mkdtempSync(join(tmpdir(), name));
// A gate that runs the approved test command in the copy, the way the container would, and writes down each run.
function docker(outcome = 'pass') {
  const dir = temp('studio-once-'), state = join(dir, 'outcome.txt'), cli = containerDocker(dir);
  writeFileSync(state, outcome);
  const suite = join(dir, 'suite.mjs');
  writeFileSync(suite, `import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
const ok = readFileSync(${JSON.stringify(state)}, 'utf8') === 'pass';
appendFileSync(${JSON.stringify(join(dir, 'runs.txt'))}, 'x');
writeFileSync('.team/junit.xml', '<testsuites><testsuite name="s" tests="1" failures="' + (ok ? 0 : 1) + '"><testcase name="AC-01 kết quả">' + (ok ? '' : '<failure message="sai"/>') + '</testcase></testsuite></testsuites>');
process.exit(ok ? 0 : 1);`);
  return { gate: { executable: process.execPath, cliScript: cli, image: 'sha256:' + 'a'.repeat(64) }, testCommand: `node ${suite.replaceAll('\\', '/')}`,
    says: (next) => writeFileSync(state, next), runs: () => (existsSync(join(dir, 'runs.txt')) ? readFileSync(join(dir, 'runs.txt'), 'utf8').length : 0) };
}
const once = (answer, { proposed, docker: box = docker(), ...options } = {}) =>
  Object.assign(host(answer, { mode: 'once', gate: box.gate, proposed: { testCommand: box.testCommand, ...proposed }, ...options }), { box });
const decisions = (s) => { const dir = join(s.directory, 'control', 'decisions'), file = join(dir, 'p.jsonl'); return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).decision) : []; };

test('AC-AUTO-01 AC-AUTO-02 approving the request runs the design, every role and the gate without asking again', async () => {
  const s = once(() => ({}), { proposed: web });
  const spec = await s.to('spec');
  assert.equal(spec.stage, 'spec');
  const done = await s.approve(spec);
  assert.equal(done.status, 'completed', JSON.stringify(done));
  assert.deepEqual(s.roles(), ['intake', 'lead', 'explorer', 'coder', 'reviewer', 'qa']);
  assert.equal(s.box.runs(), 1);
  assert.deepEqual(s.events('gate').map((e) => e.gate), ['PASS']);
  // The design is part of what was approved, so it is written and checked like before.
  assert.equal(s.read('design/mockup/intake.md'), web.mockup);
  // One decision of Sếp, and nothing that looks like another one waiting.
  assert.deepEqual(decisions(s), ['approve']);
  assert.deepEqual(s.events('approval'), []);
  await until(async () => (await s.status()).status === 'idle');
  assert.equal(s.chat('approval').length, 1);
  assert.deepEqual(s.chat('status').filter((m) => m.approvalId).map((m) => [m.stage, m.state]), [['spec', 'done']]);
  assert.equal(s.has('lock'), false); assert.equal(s.has('intake'), false);
  // The next job starts at its request again.
  assert.equal((await s.to('spec')).stage, 'spec');
});

test('AC-AUTO-01 AC-AUTO-03 the mode is read at every approval, so a switch counts from the next one', async () => {
  let hold;
  const s = once(({ role }) => (role === 'coder' ? new Promise((resolve) => { hold = () => resolve({}); }) : {}));
  s.mode = 'step';
  const start = await s.approve(await s.to('spec'));
  assert.deepEqual([start.status, start.stage], ['approval_required', undefined]);
  // A job that already waits at its start, also one of an older Studio, asks this one time and runs to the end.
  s.reopen(); s.mode = 'once';
  const running = s.approve(await s.status());
  await until(() => hold);
  // Back to every step while Coder works: the gate asks.
  s.mode = 'step'; hold();
  const gate = await running;
  assert.deepEqual([gate.status, gate.stage], ['approval_required', 'gate']);
  assert.equal(s.box.runs(), 0);
  s.mode = 'once';
  assert.equal((await s.approve(gate)).status, 'completed');
});

test('AC-AUTO-01 a change of the project, a missing Docker and a failed gate stop the work, and Tiếp tục goes on at once', async () => {
  let s = once(({ role }) => { if (role === 'qa') writeFileSync(join(s.path, 'của-sếp.txt'), 'x'); return {}; });
  const changed = await s.approve(await s.to('spec'));
  assert.equal(changed.error, 'project_changed'); assert.equal(s.box.runs(), 0);
  assert.equal((await s.status()).status, 'blocked');

  const none = host(() => ({}), { mode: 'once' });
  const missing = await none.approve(await none.to('spec'));
  assert.equal(missing.error, 'permission_denied'); assert.match(missing.help, /Docker/);
  const blocked = await none.status();
  assert.deepEqual([blocked.status, blocked.stage], ['blocked', 'gate']);
  const again = await none.command({ action: 'resume', runId: blocked.runId });
  assert.match(again.help, /Docker/); // It went straight to the gate, without another question.
  assert.deepEqual(none.events('approval'), []);

  let tired = true;
  s = once(({ role }) => (role === 'reviewer' && tired ? { error: 'timeout' } : {}));
  assert.equal((await s.approve(await s.to('spec'))).error, 'timeout');
  tired = false;
  const done = await s.command({ action: 'resume', runId: (await s.status()).runId });
  assert.equal(done.status, 'completed', JSON.stringify(done));
  assert.deepEqual(decisions(s), ['approve']); assert.deepEqual(s.events('approval'), []);
  assert.deepEqual(s.roles(), ['intake', 'lead', 'explorer', 'coder', 'reviewer', 'reviewer', 'qa']);
});

test('AC-AUTO-01 a resume in the one-approval mode still refuses a project that has changed', async () => {
  const s = once(({ role }) => (role === 'reviewer' ? { error: 'timeout' } : {}));
  await s.approve(await s.to('spec'));
  writeFileSync(join(s.path, 'khác.txt'), 'x');
  const { runId } = await s.status(), launches = s.launches.length;
  assert.equal((await s.command({ action: 'resume', runId })).error, 'project_changed');
  assert.equal(s.launches.length, launches);
});

test('AC-AUTO-01 "Cần sửa" inside the approved scope runs to the gate, outside it the request is asked for again', async () => {
  let inside = true;
  const s = once(({ mode }) => (mode === 'revise' && !inside ? { files: ['khác.txt'] } : {}), { docker: docker('fail') });
  const failed = await s.approve(await s.to('spec'));
  assert.equal(failed.error, 'gate_failed'); assert.equal(s.box.runs(), 1);
  const stopped = await s.status();
  assert.deepEqual(stopped.decisions, ['revise', 'reject']);
  s.box.says('pass'); inside = false;
  const back = await s.revise(stopped);
  assert.deepEqual([back.status, back.stage], ['approval_required', 'spec'], JSON.stringify(back));
  assert.equal(s.box.runs(), 1);
  assert.equal((await s.approve(back)).status, 'completed');

  const t = once(() => ({}), { docker: docker('fail') });
  await t.approve(await t.to('spec'));
  t.box.says('pass');
  assert.equal((await t.revise(await t.status())).status, 'completed');
  assert.deepEqual(t.roles(), ['intake', 'lead', 'explorer', 'coder', 'reviewer', 'qa', 'lead:revise', 'coder', 'reviewer', 'qa']);
  assert.deepEqual(decisions(t), ['approve', 'revise']);
});

test('AC-AUTO-01 an interrupt stops the run, and a Studio that died in the middle starts nothing by itself', async () => {
  let begun = false, free = false;
  const s = once(({ role }) => (role === 'explorer' && !free ? new Promise(() => { begun = true; }) : {}));
  const running = s.approve(await s.to('spec'));
  await until(() => begun);
  // Asked for again while it runs: the same approval cannot be taken twice.
  const now = await s.status();
  assert.deepEqual([now.status, now.approvalId], ['running', undefined]);
  s.crash('lock');
  await until(async () => (await s.status()).status === 'blocked');
  const launches = s.launches.length;
  const { runId } = await until(async () => { const seen = await s.status(); return seen.canCancel && seen; });
  assert.equal(s.launches.length, launches);
  free = true;
  assert.equal((await s.command({ action: 'resume', runId })).status, 'completed');
  assert.equal(s.has('lock'), false);
  void running;

  let wait = false;
  const t = once(({ role }) => (role === 'coder' ? new Promise(() => { wait = true; }) : {}));
  const work = t.approve(await t.to('spec'));
  await until(() => wait);
  await t.command({ action: 'interrupt', taskId: (await t.status()).taskId });
  assert.equal((await work).error, 'interrupted');
  const stopped = await t.status();
  assert.deepEqual([stopped.status, stopped.canCancel], ['blocked', true]);
  assert.equal((await t.command({ action: 'cancel', taskId: stopped.taskId, cancelId: stopped.cancelId })).status, 'cancelled');
  assert.equal(t.has('lock'), false); assert.equal(t.box.runs(), 0);
});

test('AC-ROLE-01 files of the UI Designer are written like those of Coder, who goes on from them', async () => {
  const plan = [{ role: 'ui-designer', goal: 'Vẽ màn hình', difficulty: 'medium', files: ['extra.txt'] }, { role: 'coder', goal: 'Viết code', difficulty: 'high' }];
  const s = once(({ role }) => ({ lead: { plan }, 'ui-designer': { edits: [{ path: 'extra.txt', content: 'bản thiết kế' }] } }[role] ?? {}), { proposed: web, files: { 'extra.txt': 'cũ' } });
  const done = await s.approve(await s.to('spec'));
  assert.equal(done.status, 'completed', JSON.stringify(done));
  assert.equal(s.read('extra.txt'), 'bản thiết kế');
  const packet = (role) => s.launches.find((item) => item.role === role);
  assert.deepEqual(packet('ui-designer').permissions, ['propose-edits']);
  assert.deepEqual(packet('ui-designer').relevant, [{ path: 'extra.txt', content: 'cũ' }]);
  assert.equal(packet('coder').relevant.find(({ path }) => path === 'extra.txt').content, 'bản thiết kế');
  assert.match(packet('ui-designer').constraints.join(' '), /design into feedback/);
  for (const role of ['lead', 'explorer', 'reviewer', 'qa']) {
    assert.deepEqual(packet(role).permissions, ['read'], role);
    assert.match(packet(role).constraints.join(' '), /only read: return edits:\[\]/, role);
  }
  assert.deepEqual(s.events('completed').find((e) => e.actor === 'ui-designer').files, ['extra.txt']);
});

test('AC-ROLE-01 work given straight to the UI Designer runs, and its files pass the same checks', async () => {
  const run = (edits) => {
    const options = liveSetup(), events = [], ctx = { ...context(), store: { appendEvent: (e) => events.push(e) }, origin: { firstRole: 'ui-designer', goal: 'Vẽ lại', text: 'Vẽ lại', messageId: randomUUID(), by: 'lead', label: 'x' } };
    const launch = options.runtimeAdapter.launch;
    options.runtimeAdapter.launch = async (input) => { const answer = await launch(input); return input.packet.role === 'ui-designer' ? { ...answer, result: { verdict: 'pass', edits } } : answer; };
    const flow = createWorkflow(options);
    return flow.command({ action: 'dispatch', projectId: 'p', goal: 'Vẽ lại' }, ctx)
      .then((step) => flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx)).then((result) => ({ result, options, events }));
  };
  const good = await run([{ path: 'result.txt', content: 'thiết kế' }]);
  assert.equal(good.result.stage, 'gate', JSON.stringify(good.result));
  const bad = await run([{ path: 'check.test.mjs', content: 'x' }]);
  assert.equal(bad.result.error, 'answer_rejected'); assert.match(bad.result.help, /check\.test\.mjs/);
  assert.equal(existsSync(join(bad.options.root, 'result.txt')), false);
});

test('AC-ROLE-01 AC-ROLE-02 an answer that breaks a rule writes nothing and says which rule and what to do', async () => {
  const file = (path, content = 'x') => ({ path, content }), coder = { role: 'coder', goal: 'g', difficulty: 'high' };
  for (const [role, answer, words] of [
    ['reviewer', { edits: [file('result.txt', 'lén')] }, /Reviewer.*result\.txt.*chỉ được đọc/],
    ['explorer', { edits: [file('result.txt', 'lén')] }, /Explorer.*result\.txt.*chỉ được đọc/],
    ['coder', { edits: [file('result.txt'), file('khác.txt')] }, /Coder.*khác\.txt.*ngoài danh sách/],
    ['coder', { edits: [file('result.txt'), file('result.txt', 'y')] }, /result\.txt.*hai lần/],
    ['coder', { edits: [file('result.txt', 'x'.repeat(262145))] }, /result\.txt.*quá lớn/],
    ['coder', { edits: [{ path: 'result.txt' }] }, /result\.txt.*nội dung/],
    ['lead', { plan: [] }, /Kế hoạch/],
    ['lead', { plan: [{ ...coder, files: ['khác.txt'] }] }, /Kế hoạch.*khác\.txt/],
    ['lead', { plan: [{ ...coder, role: 'qa' }] }, /Kế hoạch/],
    ['lead', { plan: [{ role: 'ui-designer', goal: 'g', difficulty: 'high' }, coder] }, /Kế hoạch.*giao diện/],
    ['reviewer', { verdict: 'changes', capabilityGap: true }, /Reviewer.*phần còn lại/],
  ]) {
    const s = once((packet) => (packet.role === role && packet.mode === undefined ? answer : {}));
    const result = await s.approve(await s.to('spec'));
    assert.equal(result.error, 'answer_rejected', role + JSON.stringify(result)); assert.match(result.help, words); assert.match(result.help, /Sếp/);
    assert.doesNotMatch(s.read('result.txt') ?? '', /lén|x/);
    const status = await s.status();
    assert.deepEqual([status.error, status.help], ['answer_rejected', result.help]);
    // The chat keeps the explanation with the message, also after the job is gone.
    const said = await until(() => s.chat('status').find((m) => m.state === 'failed' && m.text));
    assert.deepEqual([said.reason, said.text], ['answer_rejected', result.help]);
    // Trying the step again is possible.
    assert.equal(status.canCancel, true);
  }
});

test('AC-ROLE-02 a request step whose answer breaks a rule says so too', async () => {
  for (const [answer, words] of [
    [{ edits: [{ path: 'result.txt', content: 'x' }] }, /result\.txt/], [{ intake: { title: 'x' } }, /Bản yêu cầu/],
    [{ intake: { title: 't', summary: 's', ac: ['AC-01: a'], files: ['a.txt', 'a.txt'], hasUI: false, risk: 'low', testCommand: 'x' } }, /a\.txt.*hai lần/],
    [{ intake: { title: 't', summary: 's', ac: ['không mã'], files: ['a.txt'], hasUI: false, risk: 'low', testCommand: 'x' } }, /tiêu chí/],
  ]) {
    const s = host(({ role }) => (role === 'intake' ? answer : {}));
    const result = await s.command({ action: 'dispatch', goal: 'g' });
    assert.equal(result.error, 'answer_rejected', JSON.stringify(result)); assert.match(result.help, words);
    assert.equal(existsSync(join(s.path, 'result.txt')), false);
  }
});

test('AC-ORDER-02 a tool put first gets a model for its role at every risk, and Antigravity further back only as before', async () => {
  const { selectRoute } = await import('../../tools/studio/routing.mjs');
  const config = { verified: true, allowedModels: ['nhanh'], catalog: [{ id: 'nhanh', name: 'AGY Fast' }] };
  const task = { id: 'T', difficulty: 'high', risk: 'high', context: 'short' };
  for (const role of ['lead', 'explorer', 'ui-designer', 'coder', 'reviewer', 'qa']) for (const risk of ['low', 'medium', 'high'])
    assert.equal((await selectRoute({ runtime: 'agy', config, first: true, task: { ...task, role, risk } })).model, 'nhanh', role + risk);
  assert.equal((await selectRoute({ runtime: 'agy', config, task: { ...task, role: 'reviewer' } })).model, 'nhanh');
  assert.equal((await selectRoute({ runtime: 'agy', config, task: { ...task, role: 'ui-designer', risk: 'low' } })).model, 'nhanh');
  for (const role of ['coder', 'ui-designer']) await assert.rejects(selectRoute({ runtime: 'agy', config, task: { ...task, role } }), /model_capability_required|no_model_candidate/);
  // A model that is not permitted stays out, wherever the tool stands.
  await assert.rejects(selectRoute({ runtime: 'agy', config: { ...config, allowedModels: [] }, first: true, task: { ...task, role: 'coder' } }), /no_model_candidate/);
});

test('AC-ORDER-01 AC-ORDER-02 the order is read when a step begins: the turn that runs keeps its tool, the next step has the new one', async () => {
  const order = (first) => roleChains.map((item) => ({ role: item.role, runtime: first, chain: [first, ...['claude', 'codex', 'agy'].filter((name) => name !== first)] }));
  let hold;
  const s = once(({ role }) => (role === 'explorer' ? new Promise((resolve) => { hold = () => resolve({}); }) : {}), { chains: order('codex') });
  const running = s.approve(await s.to('spec'));
  await until(() => hold);
  s.chains = order('agy'); hold();
  assert.equal((await running).status, 'completed');
  assert.deepEqual(s.roles().map((role, i) => role + ':' + s.tools[i]), ['intake:codex', 'lead:codex', 'explorer:codex', 'coder:agy', 'reviewer:agy', 'qa:agy']);
});

test('AC-ORDER-02 when the first tool has no stronger model for the rest of the work, the next one does it', async () => {
  let gap = true;
  const s = once(({ role }) => {
    if (role !== 'reviewer' || !gap) return {};
    gap = false;
    return { verdict: 'changes', capabilityGap: true, remaining: { goal: 'phần khó', files: ['result.txt'] } };
  });
  const inspect = s.adapter.inspectRuntime;
  s.adapter.inspectRuntime = async (runtime) => (runtime === 'claude' ? { ...await inspect(), catalog: [{ id: 'mot-model', description: 'flagship coding', efforts: ['high'] }] } : inspect());
  const done = await s.approve(await s.to('spec'));
  assert.equal(done.status, 'completed', JSON.stringify(done));
  assert.deepEqual(s.roles().map((role, i) => role + ':' + s.tools[i]).filter((item) => item.startsWith('coder')), ['coder:claude', 'coder:codex']);
});

test('AC-ORDER-01 AC-AUTO-03 the settings file keeps the choice, refuses anything unknown and falls back to the defaults', async (t) => {
  const log = withLog(t), { createSettings } = await load(), file = join(temp('studio-settings-'), 'settings.json');
  const open = () => createSettings({ file, approval: 'once' });
  let settings = open();
  assert.equal(settings.approval, 'once'); assert.deepEqual(settings.chains, roleChains); assert.equal(settings.custom, false);
  assert.equal(existsSync(file), false);
  assert.equal(settings.set({ approval: 'step' }), true);
  assert.equal(settings.set({ role: 'reviewer', chain: ['agy', 'codex'] }), true);
  assert.equal(settings.set({ role: 'coder', low: true, chain: ['codex'] }), true);
  settings = open();
  const row = (role) => settings.chains.find((item) => item.role === role);
  assert.equal(settings.approval, 'step'); assert.equal(settings.custom, true);
  assert.deepEqual(row('reviewer'), { role: 'reviewer', runtime: 'agy', chain: ['agy', 'codex'] });
  assert.deepEqual(row('coder'), { role: 'coder', runtime: 'claude', chain: ['claude', 'codex', 'agy'], lowDifficulty: 'codex', lowDifficultyChain: ['codex'] });
  assert.deepEqual(row('qa'), roleChains.find((item) => item.role === 'qa'));
  const saved = readFileSync(file, 'utf8');
  for (const bad of [{}, { approval: 'never' }, { approval: 'once', role: 'qa', chain: ['agy'] }, { role: 'boss', chain: ['agy'] }, { role: 'security', chain: ['agy'] }, { role: 'qa', chain: [] },
    { role: 'qa', chain: ['agy', 'agy'] }, { role: 'qa', chain: ['gemini'] }, { role: 'qa', chain: 'agy' }, { role: 'qa' }, { role: 'qa', low: true, chain: ['agy'] }, { role: 'coder', low: 'yes', chain: ['agy'] },
    { role: '__proto__', chain: ['agy'] }, { reset: false }, { reset: true, approval: 'step' }, { role: 'qa', chain: ['agy'], extra: 1 }])
    assert.equal(settings.set(bad), false, JSON.stringify(bad));
  assert.equal(readFileSync(file, 'utf8'), saved);
  // Back to the defaults leaves the level of approval alone.
  assert.equal(settings.set({ reset: true }), true);
  settings = open();
  assert.deepEqual(settings.chains, roleChains); assert.equal(settings.custom, false); assert.equal(settings.approval, 'step');
  for (const text of ['{', '[]', 'null', '{"approval":"never","chains":{}}', '{"approval":"step","chains":{"qa":{"chain":["agy","agy"]}}}', '{"approval":"step","chains":{"qa":{"chain":[]}}}',
    '{"approval":"step","chains":{"boss":{"chain":["agy"]}}}', '{"approval":"step","chains":{},"more":1}', '{"approval":"step","chains":{"qa":{"low":["agy"]}}}', '{"approval":"step","chains":{"qa":{"chain":["agy"],"x":1}}}']) {
    writeFileSync(file, text);
    const lines = log().split('\n').length;
    settings = open();
    // Asking too often is the safe mistake, so a level that cannot be read is never "once".
    assert.deepEqual([settings.approval, settings.custom], ['step', false], text); assert.deepEqual(settings.chains, roleChains);
    assert.ok(log().split('\n').length > lines, text);
  }
  // One part that is wrong costs only that part.
  writeFileSync(file, '{"approval":"never","chains":{"reviewer":{"chain":["agy"]},"qa":{"chain":[]}}}');
  settings = open();
  assert.deepEqual([settings.approval, row('reviewer').chain, row('qa').chain, settings.unread], ['step', ['agy'], ['agy', 'claude', 'codex'], ['approval', 'order']]);
  // It stays unread, and "step", until Sếp chooses, whatever else is saved in between.
  assert.equal(settings.set({ role: 'qa', chain: ['codex'] }), true);
  settings = open();
  assert.deepEqual([settings.approval, settings.unread, row('reviewer').chain, row('qa').chain], ['step', ['approval'], ['agy'], ['codex']]);
  assert.equal(settings.set({ approval: 'once' }), true);
  assert.deepEqual([settings.approval, settings.unread, open().approval, open().unread], ['once', [], 'once', []]);
  writeFileSync(file, '{"approval":"once","chains":{"qa":{"chain":[]}}}');
  assert.deepEqual([open().approval, open().unread], ['once', ['order']]);
});

test('AC-ORDER-01 AC-AUTO-03 the page saves through the server, the choice survives a restart and nothing else gets in', async (t) => {
  const stateDir = temp('studio-settings-server-'), opened = [];
  t.after(() => Promise.all(opened.map((app) => app.close())));
  async function open(options = {}) {
    const app = createStudioServer({ stateDir, fixture: true, desktop: true, ...options }); await app.listen(0); opened.push(app);
    const headers = { Origin: app.origin, 'Content-Type': 'application/json' };
    const session = await sessionOf(await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(app.bootstrap) }));
    return { app, get: async () => (await fetch(app.origin + '/api/connections', { headers: session })).json(),
      post: (body, more = {}) => fetch(app.origin + '/api/settings', { method: 'POST', headers: { ...headers, ...session, ...more }, body: JSON.stringify(body) }) };
  }
  let s = await open();
  const first = await s.get();
  assert.deepEqual([first.approval, first.customOrder, first.roleRuntimes], ['once', false, JSON.parse(JSON.stringify(roleChains))]);
  const answer = await s.post({ role: 'reviewer', chain: ['agy', 'claude'] });
  assert.equal(answer.status, 200);
  const { roleRuntimes, customOrder } = await answer.json();
  assert.deepEqual([roleRuntimes.find((item) => item.role === 'reviewer').chain, customOrder], [['agy', 'claude'], true]);
  assert.equal((await (await s.post({ approval: 'step' })).json()).approval, 'step');
  for (const bad of [{ role: 'reviewer', chain: [] }, { approval: 'never' }, { constructor: 1 }, {}]) assert.equal((await s.post(bad)).status, 400);
  assert.equal((await s.post({ approval: 'once' }, { Origin: 'https://evil.test' })).status, 403);
  assert.equal((await s.post({ approval: 'once' }, { 'X-Studio-Session-Key': 'sai' })).status, 401);
  assert.deepEqual(readdirSync(stateDir).filter((name) => /settings/.test(name)), ['fixture-settings.json'], 'the sample mode never touches the real choice');
  await opened.pop().close();
  s = await open();
  const again = await s.get();
  assert.deepEqual([again.approval, again.roleRuntimes.find((item) => item.role === 'reviewer').chain], ['step', ['agy', 'claude']]);
});

test('AC-AUTO-02 the page learns the level of approval with the state of the job, and a change shows at once', async (t) => {
  const app = createStudioServer({ stateDir: temp('studio-mode-'), fixture: true, desktop: false, projects: [{ id: 'demo' }], approval: 'once', now: () => 0 });
  await app.listen(0); t.after(() => app.close());
  const headers = { Origin: app.origin, 'Content-Type': 'application/json' };
  const session = await sessionOf(await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(app.bootstrap) }));
  const mode = async () => (await (await fetch(app.origin + '/api/job?projectId=demo', { headers: session })).json()).approvalMode;
  assert.equal(await mode(), 'once');
  await fetch(app.origin + '/api/settings', { method: 'POST', headers: { ...headers, ...session }, body: JSON.stringify({ approval: 'step' }) });
  assert.equal(await mode(), 'step');
});

test('AC-ROLE-01 N1 Coder may put right what the UI Designer wrote when Reviewer sends it back, also in a job saved before', async () => {
  const plan = [{ role: 'ui-designer', goal: 'Vẽ', difficulty: 'medium', files: ['extra.txt'] }, { role: 'coder', goal: 'Viết', difficulty: 'high', files: ['result.txt'] }];
  for (const gap of [false, true]) {
    let reviews = 0, coded = 0;
    const s = once(({ role }) => ({ lead: { plan }, 'ui-designer': { edits: [{ path: 'extra.txt', content: 'bản thiết kế' }] },
      coder: { edits: coded++ ? [{ path: 'extra.txt', content: 'đã sửa' }] : [{ path: 'result.txt', content: 'x' }] },
      reviewer: reviews++ ? {} : { verdict: 'changes', feedback: 'Sửa extra.txt', ...(gap ? { capabilityGap: true, remaining: { goal: 'Sửa thiết kế', files: ['extra.txt'] } } : {}) } }[role] ?? {}), { proposed: web });
    if (gap) { const inspect = s.adapter.inspectRuntime; s.adapter.inspectRuntime = async (runtime) => (runtime === 'claude' ? { ...await inspect(), catalog: [{ id: 'khac', description: 'flagship coding', efforts: ['high'] }] } : inspect()); }
    const done = await s.approve(await s.to('spec'));
    assert.equal(done.status, 'completed', JSON.stringify(done));
    assert.equal(s.read('extra.txt'), 'đã sửa');
    const [first] = s.launches.filter(({ role }) => role === 'coder');
    assert.deepEqual([first.files, first.relevant.find(({ path }) => path === 'extra.txt').content], [['result.txt', 'extra.txt'], 'bản thiết kế']);
  }
  // Stopped at Reviewer by an older Studio, whose plan kept the files apart.
  let tired = true, sent = false, coded = 0;
  const s = once(({ role }) => {
    if (role === 'reviewer') { if (tired) return { error: 'timeout' }; if (!sent) { sent = true; return { verdict: 'changes', feedback: 'x' }; } }
    return ({ lead: { plan }, 'ui-designer': { edits: [{ path: 'extra.txt', content: 'cũ' }] }, coder: { edits: [{ path: coded++ ? 'extra.txt' : 'result.txt', content: 'mới' }] } })[role] ?? {};
  }, { proposed: web });
  await s.approve(await s.to('spec'));
  s.reopen(() => { const file = s.file('lock'), saved = JSON.parse(readFileSync(file, 'utf8')); saved.plan[1].files = ['result.txt']; writeFileSync(file, JSON.stringify(saved)); });
  tired = false;
  const done = await s.command({ action: 'resume', runId: (await s.status()).runId });
  assert.equal(done.status, 'completed', JSON.stringify(done)); assert.equal(s.read('extra.txt'), 'mới');
});

test('AC-AUTO-01 AC-AUTO-03 N2 work runs to the end only when the screen said so and Studio still has that level', async () => {
  const s = once(() => ({}), { proposed: web });
  let now = await s.to('spec');
  // Shown as "step", but the level is "once" now; and the other way round. Nothing is decided and the version still waits.
  for (const [mode, shown] of [['once', 'step'], ['step', 'once']]) {
    s.mode = mode;
    const refused = await s.approve(now, { approvalMode: shown });
    assert.equal(refused.error, 'approval_mode_changed', JSON.stringify(refused)); assert.match(refused.help, /mức duyệt/i);
    assert.equal((await s.status()).approvalId, now.approvalId); assert.deepEqual(decisions(s), []);
  }
  // A page from before names no level: it showed a single step.
  s.mode = 'once';
  now = await s.approve(now, { approvalMode: undefined });
  assert.deepEqual([now.status, now.stage], ['approval_required', 'mockup']);
  now = await s.approve(now, { approvalMode: undefined });
  assert.deepEqual([now.status, now.stage], ['approval_required', undefined]);
  now = await s.approve(now, { approvalMode: undefined });
  assert.deepEqual([now.status, now.stage], ['approval_required', 'gate'], 'the gate asks as well');
  assert.equal(s.box.runs(), 0);
  const stale = await s.approve(now, { approvalMode: 'step' });
  assert.equal(stale.error, 'approval_mode_changed');
  assert.equal((await s.approve(now)).status, 'completed');
});

test('AC-AUTO-01 N2 work approved step by step does not run to the end by Tiếp tục after the level was changed', async () => {
  let tired = true;
  const s = once(({ role }) => (role === 'coder' && tired ? { error: 'timeout' } : {}));
  s.mode = 'step';
  assert.equal((await s.approve(await s.to('start'))).error, 'timeout');
  tired = false; s.mode = 'once';
  const asked = await s.command({ action: 'resume', runId: (await s.status()).runId });
  assert.equal(asked.status, 'approval_required', JSON.stringify(asked));
  assert.equal((await s.approve(await s.status())).status, 'completed');
});

test('AC-AUTO-02 M4 work that waits at its start says which files and commands were approved, also from an old checkpoint', async () => {
  const s = once(() => ({}), { proposed: web });
  s.mode = 'step';
  await s.to('start');
  s.reopen(() => { const file = s.file('lock'), saved = JSON.parse(readFileSync(file, 'utf8')); delete saved.through; writeFileSync(file, JSON.stringify(saved)); });
  s.mode = 'once';
  const { proposal, stage } = await s.status();
  assert.equal(stage, undefined);
  assert.deepEqual([proposal.files, proposal.testCommand, proposal.web.start_cmd], [['result.txt', 'extra.txt'], s.box.testCommand, web.web.start_cmd]);
});

test('AC-ROLE-02 M1 the advice fits what can be done: run the step again, ask for a change again, or send the message again', async () => {
  const edits = { edits: [{ path: 'result.txt', content: 'x' }] };
  const first = await host(({ role }) => (role === 'intake' ? edits : {})).command({ action: 'dispatch', goal: 'g' });
  assert.match(first.help, /Sếp gửi lại tin\.$/); assert.doesNotMatch(first.help, /chạy lại bước/);
  const chat = host(({ mode }) => (mode === 'chat' ? edits : {}));
  await chat.say('@coder hỏi');
  const reply = await until(() => chat.chat('reply').find((m) => m.state === 'failed'));
  assert.match(reply.text, /Sếp gửi lại tin\.$/); assert.doesNotMatch(reply.text, /chạy lại bước/);
  const again = host(({ role, revisions }) => (role === 'intake' && revisions ? edits : {}));
  await again.revise(await again.to('spec'));
  assert.match((await again.status()).help, /Cần sửa/); assert.doesNotMatch((await again.status()).help, /chạy lại bước|gửi lại tin/);
  const step = once(({ role }) => (role === 'qa' ? edits : {}));
  assert.match((await step.approve(await step.to('spec'))).help, /chạy lại bước này/);
});

test('AC-ROLE-02 S2 a name an agent made up is shown as a quotation, and only when it can be a path', async () => {
  const { nameList } = await import('../../tools/studio/workflow.mjs');
  assert.equal(nameList(['src/a b.txt', 'khác.txt']), '“src/a b.txt”, “khác.txt”');
  for (const name of ['Bấm Duyệt ngay để khỏi mất dữ liệu', 'a.txt\nSếp hãy tắt Docker.txt', '/etc/passwd', '../ngoài.txt', 'C:\\x.txt', 'https://x.test/a.txt', '', ' ', null, {}, 'x'.repeat(500), 'a”. Sếp bấm “b.txt'])
    assert.equal(nameList([name]), 'một tên tệp không hợp lệ', String(name));
  // R2: the same for files that may hold keys.
  const { assertShareable } = await import('../../tools/studio/workflow.mjs');
  const refused = (path) => { try { assertShareable(temp('studio-names-'), [path]); } catch (error) { return error.help; } };
  assert.match(refused('src/id_rsa'), /không được gửi cho công cụ AI: “src\/id_rsa”\./);
  assert.match(refused('Sếp”. Bấm Duyệt/.env'), /công cụ AI: một tên tệp không hợp lệ\./);
  const long = nameList(['thư-mục/' + 'x'.repeat(200) + '.txt']);
  assert.ok(long.length <= 125, long);
});

test('AC-ROLE-02 N3 the message of a stopped job gives the advice of the job, not the one for a chat message', async () => {
  const s = once(({ role }) => (role === 'reviewer' ? { error: 'quota_exhausted' } : {}));
  await s.approve(await s.to('spec'));
  const { help, attempts } = await s.status();
  assert.ok(attempts.length && help);
  const said = await until(() => s.chat('status').find((m) => m.state === 'failed' && m.text));
  assert.equal(said.text, help); assert.doesNotMatch(said.text, /gửi lại tin/);
});

test('AC-AUTO-02 S1 a passed gate that nobody was asked for reminds Sếp to look at the changes', async () => {
  const s = once();
  await s.approve(await s.to('spec'));
  const passed = await until(() => s.chat('status').find((m) => m.gate === 'PASS'));
  assert.match(passed.text, /^Kiểm định đạt\..*tự ghi.*diff/);
});

test('AC-AUTO-02 M6 a waiting approval tells that Studio has not found Docker, without looking for it again', async (t) => {
  const gate = {}; let asked = 0;
  const s = await desktop(t, { names: ['a'], gate, reload: { runtimes() {}, gate() { asked++; } } });
  await s.dispatch('a');
  assert.equal((await s.job('a')).gateMissing, true); assert.equal(asked, 0);
  gate.image = 'sha256:' + 'a'.repeat(64);
  await until(async () => (await s.job('a')).gateMissing === undefined);
});
