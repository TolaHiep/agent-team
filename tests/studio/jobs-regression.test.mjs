// Hồi quy công việc: huỷ, tiếp tục, đề xuất và kết nối. Gate ở jobs-gate, khoá ở jobs-locks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkflow, snapshot, safeFile } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { context, setup, proposal, liveSetup, isolationFailure } from './jobs-kit.mjs';

test('AC-STU-04 B1 cancelled blocked workflow retains changed files and allows a new task', async () => {
  const options = setup(), ctx = context();
  const workflow = createWorkflow(options);
  const first = await workflow.command({ action: 'dispatch', projectId: 'p', goal: 'quota-review' }, ctx);
  assert.equal((await workflow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx)).error, 'fallback_unavailable');
  writeFileSync(join(options.root, 'keep.txt'), 'manual');
  const resumed = createWorkflow(options);
  const status = await resumed.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true);
  assert.equal(status.projectChanged, true);
  assert.equal((await resumed.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
  assert.equal(readFileSync(join(options.root, 'keep.txt'), 'utf8'), 'manual');
  assert.equal((await resumed.command({ action: 'dispatch', projectId: 'p', goal: 'next' }, ctx)).status, 'approval_required');
});

test('AC-DESK-04 B2 changed pending intake can reject or cancel after restart', async () => {
  for (const action of ['reject', 'cancel-intake']) {
    const options = setup(), ctx = context();
    options.workflow = { command: async () => ({ status: 'idle' }) };
    options.propose = async () => proposal;
    await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    writeFileSync(join(options.root, 'keep.txt'), 'manual');
    const intake = createIntake(options);
    const status = await intake.command({ action: 'status', projectId: 'p' }, ctx);
    const body = action === 'reject' ? { action: 'approve', approvalId: status.approvalId, revision: status.revision, decision: 'reject' } : { action, taskId: status.taskId, cancelId: status.cancelId };
    assert.equal((await intake.command({ ...body, projectId: 'p' }, ctx)).status, action === 'reject' ? 'rejected' : 'cancelled');
    assert.equal(readFileSync(join(options.root, 'keep.txt'), 'utf8'), 'manual');
  }
});

test('AC-STU-07 S3 controls are protected at every depth without rejecting normal Unicode filenames', () => {
  const { root } = setup();
  for (const path of ['src/CLAUDE.md', 'src/gEmInI.MD', 'src/agents.md', 'src/.TEAM/config.json', 'src/.Git/config', 'src/file.txt:stream', 'src/file.']) {
    assert.throws(() => safeFile(root, path), /permission_denied/, path);
  }
  assert.equal(safeFile(root, 'src/báo cáo.txt'), join(root, 'src/báo cáo.txt'));
});

test('AC-DESK-04 S1 intake keeps executable proposal configuration outside the host repository', async () => {
  const options = setup(), ctx = context();
  options.workflow = { command: async (body) => ({ status: body.action === 'status' ? 'idle' : 'approval_required' }) };
  options.propose = async () => proposal;
  const intake = createIntake(options);
  const first = await intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  await intake.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, revision: first.revision, decision: 'approve' }, ctx);
  assert.equal(existsSync(join(options.root, '.team/gate.config.json')), false);
  assert.equal(JSON.parse(options.projects[0].approved.documents['.team/gate.config.json']).test_cmd, 'node test.mjs');
});

test('AC-STU-05 simultaneous official login is deduplicated for Claude and Codex', async () => {
  const options = setup(); options.fixture = false;
  const cli = join(options.root, '..', 'login.mjs');
  writeFileSync(cli, "import {appendFileSync} from 'node:fs';appendFileSync('logins.txt','login\\n');await new Promise(r=>setTimeout(r,100));");
  options.runtimes = Object.fromEntries(['claude', 'codex'].map((runtime) => [runtime, { executable: process.execPath, cliScript: cli }]));
  options.runtimeAdapter = { inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [] }) };
  const flow = createWorkflow(options);
  for (const runtime of ['claude', 'codex']) {
    await Promise.all([1, 2, 3].map(() => flow.command({ action: 'login', runtime })));
    assert.equal(readFileSync(join(options.stateDir, 'auth', runtime, 'logins.txt'), 'utf8'), 'login\n');
  }
});

test('AC-STU-04 AC-DESK-05 N2 N8 desktop path cancels and interrupts a blocked task after the folder identity changes', async () => {
  const options = setup(), ctx = context();
  let moved = false;
  const resolveProject = () => { if (moved) throw new Error('project_moved'); };
  const workflow = createWorkflow({ ...options, resolveProject });
  const intake = createIntake({ ...options, stateDir: join(options.stateDir, '..', 'intake'), workflow, resolveProject });
  const first = await workflow.command({ action: 'dispatch', projectId: 'p', goal: 'quota-review' }, ctx);
  assert.equal((await workflow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx)).error, 'fallback_unavailable');
  moved = true;
  assert.equal((await intake.command({ action: 'interrupt', projectId: 'p' }, ctx)).status, 'blocked');
  assert.equal((await workflow.command({ action: 'interrupt', projectId: 'p' }, ctx)).status, 'blocked');
  const status = await intake.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true);
  assert.equal((await intake.command({ action: 'resume', projectId: 'p', runId: status.runId }, ctx)).error, 'project_moved');
  assert.equal((await intake.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
});

test('AC-STU-04 N6 cancellation stays valid while the repository keeps changing', async () => {
  const options = setup(), ctx = context();
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'quota-review' }, ctx);
  await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  for (let i = 0; i < 3; i++) {
    writeFileSync(join(options.root, `edit-${i}.txt`), String(i));
    const again = await flow.command({ action: 'status', projectId: 'p' }, ctx);
    assert.equal(again.cancelId, status.cancelId);
    assert.equal(again.projectChanged, true);
  }
  writeFileSync(join(options.root, 'late.txt'), 'late');
  assert.equal((await flow.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
  assert.equal(readFileSync(join(options.root, 'late.txt'), 'utf8'), 'late');
});

test('AC-DESK-04 N6 intake cancellation stays valid while the repository keeps changing', async () => {
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => { throw new Error('interrupted'); };
  const intake = createIntake(options);
  await intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const file = join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.intake')));
  const saved = JSON.parse(readFileSync(file, 'utf8')); saved.stopped = true; writeFileSync(file, JSON.stringify(saved));
  const recovered = createIntake(options);
  const status = await recovered.command({ action: 'status', projectId: 'p' }, ctx);
  writeFileSync(join(options.root, 'keep.txt'), 'manual');
  const changed = await recovered.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(changed.cancelId, status.cancelId); assert.equal(changed.projectChanged, true);
  writeFileSync(join(options.root, 'keep.txt'), 'manual again');
  assert.equal((await recovered.command({ action: 'cancel-intake', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
});

test('AC-STU-04 N5 resume after a repository change reports project_changed', async () => {
  const options = setup(), ctx = context();
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'quota-review' }, ctx);
  await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  writeFileSync(join(options.root, 'keep.txt'), 'manual');
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal((await flow.command({ action: 'resume', projectId: 'p', runId: status.runId }, ctx)).error, 'project_changed');
});

test('AC-STU-04 N5 symlinked project content reports symlink_unsupported', async (t) => {
  const options = setup(), ctx = context();
  const target = join(options.root, '..', 'target'); mkdirSync(target);
  try { symlinkSync(target, join(options.root, 'linked'), 'junction'); } catch { t.skip('junction unavailable'); return; }
  assert.equal((await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).error, 'symlink_unsupported');
});

test('AC-DESK-04 N15 failed workshop state update restores the intake files it created', async () => {
  const options = setup(), ctx = context();
  options.fixture = false;
  options.workshopRoot = join(options.root, '..', 'workshop'); mkdirSync(options.workshopRoot);
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => proposal;
  writeFileSync(join(options.root, 'keep.txt'), 'original');
  const before = snapshot(options.root, options.stateDir);
  const intake = createIntake(options);
  const first = await intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  assert.equal(first.stage, 'spec', JSON.stringify(first));
  writeFileSync(join(options.workshopRoot, '.state'), 'not a directory');
  const failed = await intake.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, revision: first.revision, decision: 'approve' }, ctx);
  assert.ok(failed.error, JSON.stringify(failed));
  assert.equal(existsSync(join(options.root, '.team/spec.md')), false);
  assert.equal(snapshot(options.root, options.stateDir), before);
  const status = await intake.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.projectChanged, false);
  assert.equal((await intake.command({ action: 'approve', projectId: 'p', approvalId: status.approvalId, revision: status.revision, decision: 'reject' }, ctx)).status, 'rejected');
});

test('AC-STU-04 N3 runProcess reports the exit code of a failed command', async () => {
  const { runProcess } = await import('../../tools/studio/adapters.mjs');
  const result = await runProcess({ executable: process.execPath, args: ['-e', 'process.exit(3)'], env: { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '' } });
  assert.equal(result.code, 3); assert.equal(result.stopped, true); assert.ok(result.error);
});

test('AC-DESK-03 AC-DESK-05 a decision field never exempts dispatch from the moved-folder check', async () => {
  const options = setup(), ctx = context();
  const resolveProject = () => { throw new Error('project_moved'); };
  assert.equal((await createWorkflow({ ...options, resolveProject }).command({ action: 'dispatch', projectId: 'p', goal: 'build', decision: 'reject' }, ctx)).error, 'project_moved');
  let proposals = 0;
  const intake = createIntake({ ...options, stateDir: join(options.stateDir, '..', 'intake'), resolveProject,
    workflow: { command: async () => ({ status: 'idle' }) }, propose: async () => { proposals++; return proposal; } });
  assert.equal((await intake.command({ action: 'dispatch', projectId: 'p', goal: 'build', decision: 'reject' }, ctx)).error, 'project_moved');
  assert.equal(proposals, 0);
});

test('AC-STU-04 an interrupt that arrives while QA returns is never overwritten by approval_required', async () => {
  const options = liveSetup(), ctx = context();
  let flow;
  const launch = options.runtimeAdapter.launch;
  options.runtimeAdapter.launch = async (input) => {
    if (input.packet.role === 'qa') assert.equal((await flow.command({ action: 'interrupt', projectId: 'p' }, ctx)).status, 'blocked');
    return launch(input);
  };
  flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.status, 'blocked', JSON.stringify(result));
  assert.equal(result.error, 'interrupted');
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.status, 'blocked'); assert.equal(status.approvalId, undefined);
});

test('AC-DESK-04 a repository change while the proposal runs reports project_changed', async () => {
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => { writeFileSync(join(options.root, 'edited.txt'), 'user'); return proposal; };
  assert.equal((await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx)).error, 'project_changed');
});

test('AC-DESK-04 AC-FAIL-04 security #6 a proposal is prepared even when Codex cannot be isolated', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const options = liveSetup(), ctx = context();
  isolationFailure(options);
  options.runtimeAdapter = { inspectRuntime, launch: async () => { throw new Error('no role may run'); } };
  delete options.projects[0].approved;
  const workflow = createWorkflow(options);
  let proposals = 0;
  const intake = createIntake({ ...options, stateDir: join(options.stateDir, '..', 'intake'), workflow, propose: async () => { proposals++; return proposal; } });
  const result = await intake.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  assert.equal(result.stage, 'spec', JSON.stringify(result)); assert.equal(proposals, 1);
});
