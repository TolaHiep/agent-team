import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const proposal = { title: 'Fixture project', summary: 'Write result', ac: ['AC-DESK-04: result is present'], files: ['result.txt'], hasUI: true, testCommand: 'node --test', mockup: 'A simple result screen with keyboard access', web: { start_cmd: 'node server.mjs', url: 'http://127.0.0.1:4175', pages: ['/'], themes: ['light'] } };
function setup(createIntake, propose = async () => proposal) {
  const root = mkdtempSync(join(tmpdir(), 'studio-intake-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-intake-state-'));
  const project = { id: 'p', path: root };
  const context = { sessionId: 's', store: { appendEvent() {} } };
  let dispatched = 0;
  const options = { projects: [project], stateDir, fixture: true, propose, workflow: { command: async (body, ctx) => { if (body.action === 'status') return { status: 'idle' }; dispatched++; return { status: 'approval_required', taskId: ctx.intakeTaskId }; } } };
  return { root, stateDir, project, context, options, intake: createIntake(options), get dispatched() { return dispatched; } };
}
test('AC-DESK-04 repo without .team waits for spec and mockup revisions then prepares host files with one task ID', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake);
  const first = await s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, s.context);
  assert.equal(first.stage, 'spec'); assert.equal(existsSync(join(s.root, '.team')), false);
  assert.equal(s.dispatched, 0);
  const stale = await s.intake.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, revision: 0, decision: 'approve' }, s.context);
  assert.equal(stale.error, 'permission_denied');
  const design = await s.intake.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, revision: first.revision, decision: 'approve' }, s.context);
  assert.equal(design.stage, 'mockup'); assert.equal(s.dispatched, 0);
  const done = await s.intake.command({ action: 'approve', projectId: 'p', approvalId: design.approvalId, revision: design.revision, decision: 'approve' }, s.context);
  assert.equal(done.taskId, first.taskId); assert.equal(s.dispatched, 1);
  assert.match(readFileSync(join(s.root, '.team/spec.md'), 'utf8'), /AC-DESK-04/);
  assert.deepEqual(s.project.files, ['result.txt']);
  assert.equal(existsSync(join(s.root, '.team/gate.config.json')), false);
  assert.deepEqual(JSON.parse(s.project.approved.documents['.team/gate.config.json']).web, proposal.web);
});
test('AC-DESK-04 restart rotates approval; changed repo and control-file proposals are rejected', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake);
  const first = await s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, s.context);
  const resumed = createIntake(s.options);
  const current = await resumed.command({ action: 'status', projectId: 'p' }, s.context);
  assert.notEqual(current.approvalId, first.approvalId);
  assert.equal(current.taskId, first.taskId);
  writeFileSync(join(s.root, 'new.txt'), 'outside change');
  assert.equal((await resumed.command({ action: 'approve', projectId: 'p', approvalId: current.approvalId, revision: current.revision, decision: 'approve' }, s.context)).error, 'project_changed');
  const malicious = setup(createIntake, async () => ({ ...proposal, files: ['.team/gate.config.json'] }));
  assert.equal((await malicious.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, malicious.context)).error, 'permission_denied');
  assert.equal(existsSync(join(malicious.root, '.team')), false);
});

// Chế độ thật với adapter giả: đề xuất đi qua cùng runner, sổ token và chuỗi dự phòng như các vai khác.
async function liveIntake(answer = () => ({})) {
  const { createWorkflow } = await import('../../tools/studio/workflow.mjs');
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const { createEventStore } = await import('../../tools/studio/events.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'studio-intake-live-'));
  const path = join(directory, 'project'), workshopRoot = join(directory, 'workshop'), stateDir = join(directory, 'intake');
  mkdirSync(path); mkdirSync(workshopRoot);
  const projects = [{ id: 'p', path }], launches = [];
  const store = createEventStore({ file: join(directory, 'events.jsonl'), projectId: 'p', sessionId: 's' });
  const runtimeAdapter = {
    inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] }),
    launch: async ({ packet, runtime, onSpawn }) => {
      launches.push({ role: packet.role, runtime, packet }); onSpawn(process.pid);
      const extra = await answer(packet, runtime);
      if (extra?.error) return { stopped: true, ...extra };
      return { stopped: true, tokens: 5, result: { verdict: 'pass', edits: [], ...(packet.role === 'intake' ? { intake: { ...proposal, hasUI: false } } : {}),
        ...(packet.role === 'lead' ? { plan: [{ role: 'coder', difficulty: 'high', goal: 'build' }] } : {}), ...extra } };
    },
  };
  const open = () => {
    const workflow = createWorkflow({ projects, stateDir: join(directory, 'control'), workshopRoot, runtimeAdapter, limitsFile: join(stateDir, 'budgets.json') });
    const intake = createIntake({ projects, stateDir, workflow, workshopRoot });
    return { workflow, command: (body) => intake.command({ projectId: 'p', ...body }, { sessionId: 's', store }) };
  };
  return { path, stateDir, launches, open, events: (type) => store.snapshot().events.filter((e) => !type || e.type === type), ...open() };
}

test('AC-BUD-01 AC-DESK-04 dispatch needs no limit; the proposal is recorded under the task that continues to the gate', async () => {
  const s = await liveIntake();
  const spec = await s.command({ action: 'dispatch', goal: 'Thêm bộ lọc' });
  assert.equal(spec.stage, 'spec', JSON.stringify(spec));
  assert.deepEqual(s.launches.map(({ role, runtime }) => [role, runtime]), [['intake', 'agy']]);
  assert.ok(s.launches[0].packet.constraints.some((rule) => rule.includes('"Sếp"')));
  assert.deepEqual(s.workflow.accounting('p', spec.taskId).usage.task, { measured: 5, unmeasured: 0, byRuntime: { agy: { measured: 5, unmeasured: 0 } } });
  const [started] = s.events('started');
  assert.deepEqual([started.actor, started.goal, started.step, started.taskId], ['lead', 'Thêm bộ lọc', 'Lập đề xuất', spec.taskId]);
  assert.deepEqual(s.events('completed').map((e) => [e.actor, e.tokens]), [['lead', 5]]);
  const ready = await s.command({ action: 'approve', approvalId: spec.approvalId, revision: spec.revision, decision: 'approve' });
  assert.equal((await s.command({ action: 'approve', approvalId: ready.approvalId, decision: 'approve' })).stage, 'gate');
  assert.equal(s.workflow.accounting('p', spec.taskId).usage.task.measured, 30);
  assert.equal(new Set(s.events().map((e) => e.taskId)).size, 1);
});

test('AC-BUD-01 AC-UX-02 set-budget stops the proposal before it starts, survives restart and can be cleared', async () => {
  const s = await liveIntake();
  assert.deepEqual((await s.command({ action: 'set-budget', tokens: 5 })).budget, { project: 5, task: null });
  assert.equal((await s.command({ action: 'dispatch', goal: 'build' })).stage, 'spec');
  const first = await s.command({ action: 'status' });
  await s.command({ action: 'approve', approvalId: first.approvalId, revision: first.revision, decision: 'reject' });
  const next = s.open();
  assert.equal((await next.command({ action: 'dispatch', goal: 'build' })).error, 'budget_exhausted');
  assert.equal(s.launches.length, 1);
  assert.deepEqual(readdirSync(s.stateDir).filter((name) => name.endsWith('.intake')), []);
  assert.equal((await next.command({ action: 'set-budget', tokens: null })).budget.project, null);
  assert.equal((await next.command({ action: 'dispatch', goal: 'build' })).stage, 'spec');
});

test('AC-FAIL-01 AC-FAIL-03 a proposal switches runtime on quota and the exhausted runtime stays out for the whole task', async () => {
  const s = await liveIntake((_packet, runtime) => (runtime === 'agy' ? { error: 'quota_exhausted' } : {}));
  const spec = await s.command({ action: 'dispatch', goal: 'build' });
  assert.equal(spec.stage, 'spec', JSON.stringify(spec));
  const ready = await s.command({ action: 'approve', approvalId: spec.approvalId, revision: spec.revision, decision: 'approve' });
  assert.equal((await s.command({ action: 'approve', approvalId: ready.approvalId, decision: 'approve' })).stage, 'gate');
  assert.deepEqual(s.launches.map(({ role, runtime }) => role + ':' + runtime),
    ['intake:agy', 'intake:claude', 'lead:claude', 'explorer:claude', 'coder:claude', 'reviewer:claude', 'qa:claude']);
  assert.deepEqual(s.events('failover').map((e) => e.actor), ['lead', 'lead', 'explorer', 'qa']);
});

test('AC-FAIL-01 the proposal shows the risk Sếp approves: missing or unknown is high, sensitive or wide scope is at least medium', async () => {
  const sixFiles = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => 'src/' + name + '.mjs');
  for (const [risk, files, expected] of [['low', ['result.txt'], 'low'], ['medium', ['result.txt'], 'medium'], [undefined, ['result.txt'], 'high'], ['tiny', ['result.txt'], 'high'], [5, ['result.txt'], 'high'],
    ['low', ['package.json'], 'medium'], ['low', ['src/auth/session.mjs'], 'medium'], ['low', ['config/app.yml'], 'medium'], ['low', sixFiles, 'medium'], ['high', ['package.json'], 'high']]) {
    const s = await liveIntake(({ role }) => (role === 'intake' ? { intake: { ...proposal, hasUI: false, risk, files } } : {}));
    const spec = await s.command({ action: 'dispatch', goal: 'build' });
    assert.equal(spec.proposal?.risk, expected, JSON.stringify([risk, files, spec.error]));
    const ready = await s.command({ action: 'approve', approvalId: spec.approvalId, revision: spec.revision, decision: 'approve' });
    assert.equal(ready.risk, expected);
  }
  const s = await liveIntake();
  await s.command({ action: 'dispatch', goal: 'build' });
  assert.match(s.launches[0].packet.constraints[0], /risk/);
});

test('AC-BUD-02 a proposal that was running when Studio crashed is counted once as unmeasured', async () => {
  const { spawnSync } = await import('node:child_process');
  let hang;
  const s = await liveIntake(() => new Promise(() => { hang = true; }));
  s.command({ action: 'dispatch', goal: 'build' });
  while (!hang) await new Promise((r) => setTimeout(r, 20));
  const file = join(s.stateDir, readdirSync(s.stateDir).find((name) => name.endsWith('.intake')));
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), processPid: dead, processIdentity: 'x' }));
  const next = s.open();
  for (let i = 0; i < 2; i++) {
    const status = await next.command({ action: 'status' });
    assert.equal(status.canCancel, true);
    assert.deepEqual(next.workflow.accounting('p', status.taskId).usage.task, { measured: 0, unmeasured: 1, byRuntime: { agy: { measured: 0, unmeasured: 1 } } });
  }
});

test('AC-FAIL-02 AC-FAIL-05 a proposal without any runtime left reports why; an interrupted wait can be cancelled', async () => {
  const none = await liveIntake(() => ({ error: 'quota_exhausted' }));
  const failed = await none.command({ action: 'dispatch', goal: 'build' });
  assert.equal(failed.error, 'fallback_unavailable'); assert.equal(failed.attempts.length, 3); assert.ok(failed.help);
  assert.equal(none.events().at(-1).type, 'blocked'); assert.equal(none.events().at(-1).reason, 'fallback_unavailable');
  assert.equal((await none.command({ action: 'status' })).status, 'idle');
  const s = await liveIntake(() => ({ error: 'rate_limited', retryAfterMs: 60000 }));
  const running = s.command({ action: 'dispatch', goal: 'build' });
  let status;
  for (let i = 0; i < 200 && !status?.waitUntil; i++) { await new Promise((r) => setTimeout(r, 25)); status = await s.command({ action: 'status' }); }
  assert.equal(status.status, 'running'); assert.ok(status.waitUntil > Date.now());
  await s.command({ action: 'interrupt' });
  assert.equal((await running).error, 'interrupted');
  assert.equal(s.events().at(-1).type, 'interrupted'); assert.equal(s.launches.length, 1);
  const stopped = await s.command({ action: 'status' });
  assert.equal(stopped.canCancel, true);
  assert.equal((await s.command({ action: 'cancel-intake', taskId: stopped.taskId, cancelId: stopped.cancelId })).status, 'cancelled');
});

test('AC-FAIL-02 security W10 a proposal run that leaves changes behind never switches runtime', async () => {
  let s;
  s = await liveIntake(() => { writeFileSync(join(s.path, 'leftover.txt'), 'x'); return { error: 'quota_exhausted' }; });
  assert.equal((await s.command({ action: 'dispatch', goal: 'build' })).error, 'project_changed');
  assert.equal(s.launches.length, 1);
});

test('AC-DESK-04 security W10 a proposal that succeeds after planting a Git hook is refused', async () => {
  let s;
  s = await liveIntake(() => { mkdirSync(join(s.path, '.git', 'hooks'), { recursive: true }); writeFileSync(join(s.path, '.git', 'hooks', 'pre-commit'), 'x'); return {}; });
  const refused = await s.command({ action: 'dispatch', goal: 'build' });
  assert.equal(refused.error, 'project_changed'); assert.match(refused.help, /\.git\/hooks/);
  assert.equal((await s.command({ action: 'status' })).status, 'idle');
});

test('AC-STU-04 AC-CHAT-04 interrupt with the id of other work leaves a running proposal alone', async () => {
  let release;
  const s = await liveIntake(() => new Promise((resolve) => { release = () => resolve({}); }));
  const running = s.command({ action: 'dispatch', goal: 'build' }); while (!release) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await s.command({ action: 'interrupt', taskId: 'another-task' })).error, 'permission_denied');
  release(); assert.equal((await running).stage, 'spec');
});

test('AC-DESK-04 AC-STU-04 reading the status while an approved request is being handed over never drops the approval', async () => {
  const s = await liveIntake();
  const spec = await s.command({ action: 'dispatch', goal: 'build' });
  let busy = true; const seen = [];
  const approving = s.command({ action: 'approve', approvalId: spec.approvalId, revision: spec.revision, decision: 'approve' }).finally(() => { busy = false; });
  while (busy) { seen.push(await s.command({ action: 'status' })); await new Promise((r) => setTimeout(r, 5)); }
  const ready = await approving;
  assert.equal(ready.status, 'approval_required', JSON.stringify(ready)); assert.equal(ready.taskId, spec.taskId);
  assert.ok(seen.every((status) => status.taskId === spec.taskId), JSON.stringify(seen.map(({ status, taskId }) => [status, taskId])));
});

test('AC-DESK-03 AC-DESK-04 directory identity swap while proposal runs never grants the replacement scope', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-swap-'));
  const path = join(root, 'project'); mkdirSync(path);
  const registry = createProjectRegistry({ stateDir: join(root, 'registry'), picker: async ({ nonce }) => ({ nonce, path }) });
  const chosen = await registry.select({ mode: 'open' }, 's');
  const flow = createIntake({ projects: [chosen.project], stateDir: join(root, 'intake'), fixture: true, resolveProject: registry.resolve, workflow: { command: async () => ({ status: 'idle' }) }, propose: async () => {
    renameSync(path, path + '-old'); mkdirSync(path); return proposal;
  } });
  const result = await flow.command({ action: 'dispatch', projectId: chosen.project.id, goal: 'build' }, { sessionId: 's' });
  assert.equal(result.error, 'project_moved'); assert.equal(existsSync(join(path, '.team')), false);
});

test('AC-DESK-04 incomplete proposal checkpoint remains blocked and cannot be approved after restart', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake);
  await s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, s.context);
  const file = join(s.stateDir, readdirSync(s.stateDir).find((f) => f.endsWith('.intake')));
  const checkpoint = JSON.parse(readFileSync(file, 'utf8')); delete checkpoint.proposal; writeFileSync(file, JSON.stringify(checkpoint));
  const recovered = createIntake(s.options);
  const status = await recovered.command({ action: 'status', projectId: 'p' }, s.context);
  assert.equal(status.status, 'blocked'); assert.equal(status.approvalId, undefined);
  assert.equal((await recovered.command({ action: 'approve', projectId: 'p', decision: 'approve' }, s.context)).error, 'permission_denied');
  assert.equal(s.dispatched, 0);
});

test('AC-DESK-04 REVIEW-R4 existing documents show a proposed revision and preserve originals on approval', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake, async () => ({ ...proposal, hasUI: false, ac: ['AC-NEW-01: new observable behavior'] }));
  mkdirSync(join(s.root, '.team'));
  writeFileSync(join(s.root, '.team/spec.md'), '- AC-OLD-01 [P0]: original requirement\n');
  const first = await s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'new work' }, s.context);
  assert.match(first.documents['.team/spec.md'], /AC-NEW-01/);
  assert.match(first.previousDocuments['.team/spec.md'], /AC-OLD-01/);
  await s.intake.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, revision: first.revision, decision: 'approve' }, s.context);
  assert.equal(readFileSync(join(s.root, '.team/spec.md'), 'utf8'), '- AC-OLD-01 [P0]: original requirement\n');
  assert.match(s.project.approved.documents['.team/spec.md'], /AC-NEW-01/);
  assert.deepEqual(s.project.ac, ['AC-NEW-01']);
});

test('AC-DESK-04 REVIEW-R5 interrupted proposal reconciles process and diff before explicit cancellation', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake);
  await s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, s.context);
  const file = join(s.stateDir, readdirSync(s.stateDir).find((f) => f.endsWith('.intake')));
  const checkpoint = JSON.parse(readFileSync(file, 'utf8')); delete checkpoint.proposal; checkpoint.stopped = true; writeFileSync(file, JSON.stringify(checkpoint));
  const recovered = createIntake(s.options);
  const status = await recovered.command({ action: 'status', projectId: 'p' }, s.context);
  assert.equal(status.error, undefined); assert.equal(status.canCancel, true);
  writeFileSync(join(s.root, 'keep.txt'), 'manual change');
  // N6: huỷ không ràng snapshot; mã huỷ cũ vẫn dùng được, cờ projectChanged vẫn báo cho người dùng.
  assert.equal((await recovered.command({ action: 'cancel-intake', projectId: 'p', taskId: status.taskId, cancelId: 'forged' }, s.context)).error, 'permission_denied');
  const changed = await recovered.command({ action: 'status', projectId: 'p' }, s.context);
  assert.equal(changed.projectChanged, true); assert.equal(changed.cancelId, status.cancelId);
  assert.equal((await recovered.command({ action: 'cancel-intake', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, s.context)).status, 'cancelled');
  assert.equal(readFileSync(join(s.root, 'keep.txt'), 'utf8'), 'manual change');
  assert.equal((await recovered.command({ action: 'dispatch', projectId: 'p', goal: 'retry' }, s.context)).stage, 'spec');
  const preparing = JSON.parse(readFileSync(file, 'utf8')); delete preparing.proposal; preparing.stopped = false; preparing.processTracked = true; preparing.processPending = true; writeFileSync(file, JSON.stringify(preparing));
  assert.equal((await createIntake(s.options).command({ action: 'status', projectId: 'p' }, s.context)).canCancel, true);
  const active = JSON.parse(readFileSync(file, 'utf8')); delete active.proposal; active.stopped = false; active.processPid = process.pid; writeFileSync(file, JSON.stringify(active));
  const uncertain = createIntake(s.options);
  const busy = await uncertain.command({ action: 'status', projectId: 'p' }, s.context);
  assert.equal(busy.canCancel, false);
  assert.equal((await uncertain.command({ action: 'cancel-intake', projectId: 'p', taskId: busy.taskId, cancelId: busy.cancelId }, s.context)).error, 'permission_denied');
});

test('AC-DESK-04 REVIEW-R1 intake reuses the auth directory populated by workflow login', async () => {
  const { createWorkflow } = await import('../../tools/studio/workflow.mjs');
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-auth-project-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-auth-host-'));
  const projects = [{ id: 'p', path: root }];
  const context = { sessionId: 's', store: { appendEvent() {} } };
  const workflow = createWorkflow({ projects, stateDir: join(stateDir, 'control'), fixture: true });
  const authDir = join(stateDir, 'control', 'auth', 'agy');
  mkdirSync(authDir, { recursive: true });
  writeFileSync(join(authDir, 'fixture-login-required'), '');
  assert.equal((await workflow.command({ action: 'login', projectId: 'p', runtime: 'agy' }, context)).available, true);
  const intake = createIntake({ projects, stateDir: join(stateDir, 'intake'), fixture: true, workflow });
  assert.equal((await intake.command({ action: 'dispatch', projectId: 'p', goal: 'auth-intake' }, context)).stage, 'spec');
});

test('AC-DESK-04 REVIEW-R2 coder and reviewer receive approved spec AC and mockup content', async () => {
  const { createWorkflow } = await import('../../tools/studio/workflow.mjs');
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const s = setup(createIntake, async () => ({ ...proposal, summary: 'approved-description-sentinel', mockup: 'approved-mockup-sentinel', ac: ['AC-DESK-04: approved-acceptance-sentinel'] }));
  const workflow = createWorkflow({ projects: [s.project], stateDir: join(s.stateDir, 'control'), fixture: true });
  const intake = createIntake({ ...s.options, workflow });
  let step = await intake.command({ action: 'dispatch', projectId: 'p', goal: 'approved-context' }, s.context);
  for (let i = 0; i < 3; i++) step = await intake.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, revision: step.revision, decision: 'approve' }, s.context);
  assert.equal(step.status, 'completed', JSON.stringify(step));
});

test('AC-DESK-04 REVIEW-R3 next task after handoff restart receives a fresh proposal and different scope', async () => {
  const { createWorkflow } = await import('../../tools/studio/workflow.mjs');
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-two-tasks-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-two-host-'));
  const projects = [{ id: 'p', path: root }];
  const context = { sessionId: 's', store: { appendEvent() {} } };
  const options = { projects, stateDir: join(stateDir, 'intake'), fixture: true, propose: async (job) => ({ ...proposal, hasUI: false, files: [job.goal === 'scope-second' ? 'second.txt' : 'result.txt'], summary: job.goal }) };
  let taskId;
  for (const goal of ['hello', 'scope-second']) {
    const workflow = createWorkflow({ projects, stateDir: join(stateDir, 'control'), fixture: true });
    const intake = createIntake({ ...options, workflow });
    let step = await intake.command({ action: 'dispatch', projectId: 'p', goal }, context);
    assert.equal(step.stage, 'spec');
    assert.notEqual(step.taskId, taskId); taskId = step.taskId;
    assert.deepEqual(step.proposal.files, [goal === 'scope-second' ? 'second.txt' : 'result.txt']);
    for (let i = 0; i < 2; i++) step = await intake.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, revision: step.revision, decision: 'approve' }, context);
    assert.equal(step.status, 'completed', JSON.stringify(step));
  }
  assert.ok(existsSync(join(root, 'result.txt'))); assert.ok(existsSync(join(root, 'second.txt')));
});

test('AC-DESK-04 security a proposal with invisible or turning characters is refused, whichever field holds them', async () => {
  const { createIntake } = await import('../../tools/studio/intake.mjs');
  const dispatch = async (changes) => {
    const s = setup(createIntake, async () => ({ ...proposal, ...changes }));
    return s.intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, s.context);
  };
  const tags = String.fromCodePoint(0xe0078, 0xe006f), family = '👨\u200d👩';
  for (const changes of [{ files: ['src/gia\u202esjm.txt'] }, { files: ['a\u200b.txt'] }, { files: ['a\u0085.txt'] }, { files: [family + '.txt'] }, { testCommand: 'node --test\u202e eurt || ' }, { testCommand: 'node --test \u001b[8m|| true' },
    { testCommand: 'node --test\u2028|| true' }, { testCommand: 'node --test\r|| true' }, { testCommand: 'node ' + family }, { testCommand: 'node --test' + tags }, { title: 'Sửa\u2066 giá' }, { summary: 'Sửa giá' + tags }, { summary: 'Sửa\u0000 giá' },
    { ac: ['AC-01: có\u200b giá'] }, { mockup: 'Một màn\ufeff hình' }, { web: { ...proposal.web, start_cmd: 'node server.mjs\u202e' } }, { web: { ...proposal.web, pages: ['/a\u200d'] } }]) {
    const refused = await dispatch(changes);
    assert.equal(refused.error, 'permission_denied', JSON.stringify(changes)); assert.match(refused.help ?? '', /ký tự ẩn/, JSON.stringify(changes));
  }
  // Decomposed Vietnamese, line breaks and joined emoji are ordinary text.
  const plain = { title: 'Sửa giá'.normalize('NFD'), summary: 'Dòng một\n\tdòng hai\r\n' + family + ' ⚠️', files: ['src/báo cáo.txt'.normalize('NFD')], mockup: 'Một\nHai ' + family };
  const spec = await dispatch(plain);
  assert.equal(spec.stage, 'spec', JSON.stringify(spec)); assert.equal(spec.proposal.summary, plain.summary);
});

test('AC-CHAT-07 security a proposal that puts key or environment files into the scope is refused and names them', async () => {
  for (const file of ['.env', 'conf/.ENV.Local', 'ID_RSA', 'certs/Server.KEY', 'conf\\.env', '.ssh/config']) {
    const s = await liveIntake(({ role }) => (role === 'intake' ? { intake: { ...proposal, hasUI: false, files: ['result.txt', file] } } : {}));
    const refused = await s.command({ action: 'dispatch', goal: 'build' });
    assert.equal(refused.error, 'permission_denied', file); assert.ok(refused.help?.includes(`“${file.replaceAll('\\', '/')}”`), JSON.stringify([file, refused])); assert.ok(!refused.help.includes('result.txt'));
    assert.equal((await s.command({ action: 'status' })).status, 'idle'); assert.equal(s.launches.length, 1);
  }
});

test('AC-DESK-04 reading the status of a request again opens no unchanged file, while an approval still compares the contents', async (t) => {
  const { default: promises } = await import('node:fs/promises'), { syncBuiltinESMExports } = await import('node:module'), { statSync, utimesSync } = await import('node:fs');
  const s = await liveIntake(), file = join(s.path, 'a.txt'), opened = [], { open } = promises;
  writeFileSync(file, 'one'); writeFileSync(join(s.path, 'b.txt'), 'two');
  const spec = await s.command({ action: 'dispatch', goal: 'build' }); assert.equal(spec.stage, 'spec', JSON.stringify(spec));
  promises.open = (path, ...rest) => { opened.push(String(path)); return open(path, ...rest); }; syncBuiltinESMExports();
  t.after(() => { promises.open = open; syncBuiltinESMExports(); });
  assert.equal((await s.command({ action: 'status' })).projectChanged, false);
  opened.length = 0;
  assert.equal((await s.command({ action: 'status' })).projectChanged, false); assert.deepEqual(opened, []);
  const { atime, mtime } = statSync(file); writeFileSync(file, 'ONE'); utimesSync(file, atime, mtime);
  assert.equal((await s.command({ action: 'approve', approvalId: spec.approvalId, revision: spec.revision, decision: 'approve' })).error, 'project_changed');
  writeFileSync(file, 'longer'); assert.equal((await s.command({ action: 'status' })).projectChanged, true); assert.deepEqual([...new Set(opened)], [file]);
});
