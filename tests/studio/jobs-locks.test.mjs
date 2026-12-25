// Hồi quy công việc: khoá, chủ sở hữu và PID.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createWorkflow, snapshot } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { context, setup, proposal, liveSetup, lockOf, spawn, processIdentity, lockPath, deadPid, unrelatedProcess, withLog, pendingHandoff } from './jobs-kit.mjs';

test('AC-STU-04 N11 stale recovery claim from a crashed process does not lock recovery forever', async () => {
  const options = liveSetup(), ctx = context();
  await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const lock = lockOf(options);
  const job = JSON.parse(readFileSync(lock, 'utf8'));
  Object.assign(job, { inFlight: true, stopped: false, stage: 'gate', ownerIdentity: 'previous-process', processTracked: true, processPid: null });
  writeFileSync(lock, JSON.stringify(job));
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(lock + '.recover', JSON.stringify({ pid: dead, identity: 'crashed' }));
  const old = new Date(Date.now() - 600000); utimesSync(lock + '.recover', old, old);
  const status = await createWorkflow(options).command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true);
  assert.equal(existsSync(lock + '.recover'), false);
});

test('AC-STU-04 AC-DESK-05 N1 runtime launch that throws before spawning can be cancelled', async () => {
  const options = liveSetup(), ctx = context();
  options.runtimeAdapter.launch = async () => { throw new Error('spawn failed'); };
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  assert.equal((await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx)).error, 'operation_failed');
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true);
  assert.equal((await flow.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
});

test('AC-STU-04 C1 a dispatch that fails after taking the lock leaves no lock behind', async () => {
  const options = liveSetup(), ctx = context();
  const { realpathSync } = await import('node:fs');
  const spec = join(options.root, '.team/spec.md'), original = readFileSync(spec, 'utf8');
  const flow = createWorkflow(options);
  // The user has saved spec.md, which dispatch compares only after it holds the lock.
  writeFileSync(spec, original + ' edited');
  const failed = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  assert.equal(failed.error, 'permission_denied', JSON.stringify(failed));
  assert.equal(existsSync(lockPath(options.stateDir, realpathSync(options.root))), false);
  writeFileSync(spec, original);
  assert.equal((await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).status, 'approval_required');
});

test('AC-STU-04 C1 startup removes a half-written lock whose owner process is gone and logs it', async (t) => {
  const log = withLog(t);
  const options = setup(), ctx = context();
  const { realpathSync } = await import('node:fs');
  mkdirSync(options.stateDir);
  const lock = lockPath(options.stateDir, realpathSync(options.root));
  writeFileSync(lock, JSON.stringify({ sessionId: 's', pid: deadPid() }));
  const flow = createWorkflow(options);
  assert.equal(existsSync(lock), false);
  assert.match(log(), /stale_lock_removed/);
  assert.equal((await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).status, 'approval_required');
});

test('AC-STU-04 C1 dispatch replaces a half-written lock only when its owner identity changed', async (t) => {
  const options = setup(), ctx = context();
  const { realpathSync } = await import('node:fs');
  mkdirSync(options.stateDir);
  const lock = lockPath(options.stateDir, realpathSync(options.root));
  const live = unrelatedProcess(t);
  const identity = await processIdentity(live.pid);
  writeFileSync(lock, JSON.stringify({ sessionId: 's', pid: live.pid, identity }));
  assert.equal((await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).error, 'project_busy');
  writeFileSync(lock, JSON.stringify({ sessionId: 's', pid: live.pid, identity: 'reused-pid' }));
  assert.equal((await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).status, 'approval_required');
});

test('AC-STU-04 C1 an unreadable lock is logged at startup instead of being ignored silently', async (t) => {
  const log = withLog(t);
  const options = setup();
  mkdirSync(options.stateDir);
  writeFileSync(join(options.stateDir, 'broken.lock'), '{"sessionId":');
  createWorkflow(options);
  assert.match(log(), /"code":"operation_failed"/);
});

test('AC-DESK-04 C1 a corrupt intake checkpoint is set aside and logged so dispatch works again', async (t) => {
  const log = withLog(t);
  const options = setup(), ctx = context();
  const { realpathSync } = await import('node:fs');
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => proposal;
  mkdirSync(options.stateDir);
  const file = join(options.stateDir, createHash('sha256').update(process.platform === 'win32' ? realpathSync(options.root).toLowerCase() : realpathSync(options.root)).digest('hex') + '.intake');
  writeFileSync(file, '{"projectId":"p","sta');
  const result = await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  assert.equal(result.stage, 'spec', JSON.stringify(result));
  assert.ok(readdirSync(options.stateDir).some((name) => name.includes('.intake.corrupt-')));
  assert.match(log(), /intake_checkpoint_invalid|operation_failed/);
});

test('AC-STU-04 C2 a reused PID of the recorded CLI process does not keep the task locked', async (t) => {
  const { realpathSync } = await import('node:fs');
  for (const recorded of [{ processIdentity: 'old-cli-identity' }, { processSeenAt: Date.now() - 60000 }]) {
    const options = setup(), ctx = context();
    mkdirSync(options.stateDir);
    const unrelated = unrelatedProcess(t);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const root = realpathSync(options.root), lock = lockPath(options.stateDir, root);
    writeFileSync(lock, JSON.stringify({ project: { id: 'p' }, lock, root, sessionId: 's', taskId: 't1', runId: 'r1',
      ownerId: 'old', ownerPid: deadPid(), ownerIdentity: 'old-boot', inFlight: true, stopped: false, processTracked: true,
      processPid: unrelated.pid, status: 'running', snapshot: 'x', ...recorded }));
    const status = await createWorkflow(options).command({ action: 'status', projectId: 'p' }, ctx);
    assert.equal(status.canCancel, true, JSON.stringify(recorded));
  }
});

test('AC-STU-04 C2 the live CLI process recorded at spawn keeps the task locked', async (t) => {
  const { realpathSync } = await import('node:fs');
  const options = setup(), ctx = context();
  mkdirSync(options.stateDir);
  const child = unrelatedProcess(t);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const root = realpathSync(options.root), lock = lockPath(options.stateDir, root);
  writeFileSync(lock, JSON.stringify({ project: { id: 'p' }, lock, root, sessionId: 's', taskId: 't1', runId: 'r1',
    ownerId: 'old', ownerPid: deadPid(), ownerIdentity: 'old-boot', inFlight: true, stopped: false, processTracked: true,
    processPid: child.pid, processIdentity: await processIdentity(child.pid), processSince: Date.now() - 60000, processSeenAt: Date.now(),
    status: 'running', snapshot: 'x' }));
  assert.equal((await createWorkflow(options).command({ action: 'status', projectId: 'p' }, ctx)).canCancel, false);
});

test('AC-STU-04 C2 spawn records the CLI process identity and spawn time in the checkpoint', async (t) => {
  const options = liveSetup(), ctx = context();
  const child = unrelatedProcess(t);
  options.runtimeAdapter.launch = async ({ onSpawn }) => {
    onSpawn(child.pid);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return { error: 'stream_error', stopped: true };
  };
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const before = Date.now();
  await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  const saved = JSON.parse(readFileSync(lockOf(options), 'utf8'));
  assert.equal(saved.processPid, child.pid);
  assert.equal(saved.processIdentity, await processIdentity(child.pid));
  assert.ok(saved.processSince <= before + 5000 && saved.processSeenAt >= saved.processSince, JSON.stringify(saved));
});

test('AC-DESK-04 C2 intake treats a reused proposal PID as stopped', async (t) => {
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => proposal;
  await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const file = join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.intake')));
  const unrelated = unrelatedProcess(t);
  const saved = JSON.parse(readFileSync(file, 'utf8')); delete saved.proposal;
  Object.assign(saved, { stopped: false, processPid: unrelated.pid, processIdentity: 'old-intake-cli' });
  writeFileSync(file, JSON.stringify(saved));
  assert.equal((await createIntake(options).command({ action: 'status', projectId: 'p' }, ctx)).canCancel, true);
});

test('AC-STU-04 a lock of a dead previous owner stays reconcilable and cancellable under a new session id', async () => {
  const options = setup(), ctx = context();
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'quota-review' }, ctx);
  await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  const other = { ...context(), sessionId: 's2' };
  // Same process, owner alive: another session may not touch the lock.
  assert.equal((await createWorkflow(options).command({ action: 'status', projectId: 'p' }, other)).error, 'permission_denied');
  const lock = lockOf(options);
  const saved = JSON.parse(readFileSync(lock, 'utf8'));
  Object.assign(saved, { ownerPid: deadPid(), ownerIdentity: 'previous-studio' });
  writeFileSync(lock, JSON.stringify(saved));
  const restarted = createWorkflow(options);
  const status = await restarted.command({ action: 'status', projectId: 'p' }, other);
  assert.equal(status.taskId, first.taskId, JSON.stringify(status));
  assert.equal(status.canCancel, true);
  assert.equal((await restarted.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, other)).status, 'cancelled');
});

test('AC-DESK-04 an intake proposal saved by a previous Studio stays usable under a new session id', async () => {
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => proposal;
  const first = await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const other = { ...context(), sessionId: 's2' };
  const status = await createIntake(options).command({ action: 'status', projectId: 'p' }, other);
  assert.equal(status.taskId, first.taskId, JSON.stringify(status));
  assert.equal(status.canCancel, true);
});

test('AC-DESK-04 R3 an intake checkpoint saved under an old project id for the same folder can be cancelled', async (t) => {
  const log = withLog(t);
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => proposal;
  await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  // A checkpoint of a folder that is no longer registered is logged, never silently ignored.
  const other = join(options.root, '..', 'other'); mkdirSync(other);
  writeFileSync(join(options.stateDir, 'unrelated.intake'), JSON.stringify({ file: join(options.stateDir, 'unrelated.intake'), root: other, projectId: 'gone', sessionId: 's', taskId: 't', stopped: true }));
  const renamed = { ...options, projects: [{ id: 'q', path: options.root, files: ['result.txt'] }] };
  const intake = createIntake(renamed);
  assert.match(log(), /intake\.mjs/);
  const status = await intake.command({ action: 'status', projectId: 'q' }, ctx);
  assert.equal(status.canCancel, true, JSON.stringify(status));
  assert.equal((await intake.command({ action: 'cancel-intake', projectId: 'q', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
  assert.equal((await intake.command({ action: 'dispatch', projectId: 'q', goal: 'again' }, ctx)).stage, 'spec');
});

test('AC-DESK-04 AC-STU-04 R3 handoff and lock follow a new project id for cancellation only', async () => {
  const { open, ready, lock, saved, file, root, launches } = await pendingHandoff();
  writeFileSync(lock, JSON.stringify({ ...saved, ownerPid: deadPid() }));
  const next = open('q');
  const status = await next({ action: 'status' });
  assert.equal(status.status, 'blocked');
  assert.equal(status.taskId, ready.taskId);
  assert.equal(status.canCancel, true);
  assert.equal(status.projectChanged, false);
  assert.equal(status.cancelOnly, true);
  assert.equal(JSON.parse(readFileSync(lock, 'utf8')).project.id, 'q');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).projectId, 'q');
  assert.equal((await next({ action: 'resume', runId: status.runId })).error, 'permission_denied');
  assert.equal((await next({ action: 'approve', decision: 'approve', approvalId: ready.approvalId })).error, 'permission_denied');
  const restarted = open('q');
  const recovered = await restarted({ action: 'status' });
  assert.equal(recovered.canCancel, true);
  assert.equal((await restarted({ action: 'resume', runId: recovered.runId })).error, 'permission_denied');
  const keep = join(root, 'keep.txt'); writeFileSync(keep, 'manual');
  assert.equal((await restarted({ action: 'cancel', taskId: recovered.taskId, cancelId: recovered.cancelId })).status, 'cancelled');
  assert.equal(existsSync(lock), false);
  const spec = await restarted({ action: 'dispatch', goal: 'again' });
  assert.equal(spec.stage, 'spec'); assert.notEqual(spec.taskId, ready.taskId);
  assert.equal((await restarted({ action: 'approve', decision: 'approve', approvalId: spec.approvalId, revision: spec.revision })).status, 'approval_required');
  assert.equal(readFileSync(keep, 'utf8'), 'manual'); assert.equal(launches(), 0);
});

test('AC-DESK-04 AC-STU-04 R3 uncertain handoffs keep both checkpoints and cannot launch', async () => {
  const { open, lock, saved, file, launches } = await pendingHandoff();
  const original = readFileSync(file, 'utf8'), gone = deadPid();
  for (const change of [{}, { ownerPid: gone, taskId: 'other' }, { ownerPid: gone, root: 'other' }, { ownerPid: gone, stopped: false }]) {
    const contents = JSON.stringify({ ...saved, ...change }); writeFileSync(lock, contents);
    const next = open('q');
    const status = await next({ action: 'status' });
    assert.equal(status.status, 'blocked'); assert.ok(!status.canCancel);
    assert.ok((await next({ action: 'dispatch', goal: 'again' })).error);
    assert.equal(readFileSync(file, 'utf8'), original); assert.equal(readFileSync(lock, 'utf8'), contents);
  }
  assert.equal(launches(), 0);
});

test('AC-STU-04 R4 a half-written lock rewritten while its owner is checked is kept and reported busy', async (t) => {
  const options = setup(), ctx = context();
  const { realpathSync } = await import('node:fs');
  mkdirSync(options.stateDir);
  const lock = lockPath(options.stateDir, realpathSync(options.root));
  const live = unrelatedProcess(t);
  writeFileSync(lock, JSON.stringify({ sessionId: 's', pid: live.pid, identity: 'reused-pid' }));
  const writer = unrelatedProcess(t);
  const fresh = JSON.stringify({ sessionId: 's', pid: writer.pid, identity: await processIdentity(writer.pid) });
  // The owner check awaits PowerShell; another writer replaces the lock meanwhile.
  setTimeout(() => writeFileSync(lock, fresh), 0);
  assert.equal((await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).error, 'project_busy');
  assert.equal(readFileSync(lock, 'utf8'), fresh);
  assert.deepEqual(readdirSync(options.stateDir).filter((name) => name.includes('.lock.')), []);
});
