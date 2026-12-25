// Hồi quy công việc: gate cô lập và Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createWorkflow, snapshot, runIsolatedGate } from '../../tools/studio/workflow.mjs';
import { context, setup, liveSetup, fakeDocker, toGate, lockOf, withTestCommand, containerDocker, withLog, isolationFailure } from './jobs-kit.mjs';

test('AC-STU-07 B3 gate setup failure proves no process started', async () => {
  const { root } = setup();
  const marker = join(root, '..', 'docker-called.txt'), cli = join(root, '..', 'docker-spy.mjs');
  writeFileSync(cli, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'called');`);
  const started = [];
  const result = await runIsolatedGate({ root, project: {}, snapshot: snapshot(root) }, {
    executable: process.execPath, cliScript: cli, image: 'sha256:' + 'a'.repeat(64), workshopRoot: root,
    onStart: (name) => started.push(name),
  });
  // Đợt D N3: thiếu cấu hình gate đã duyệt có mã riêng thay vì gate_failed chung.
  assert.equal(result.error, 'gate_config_invalid');
  assert.equal(result.stopped, true);
  assert.deepEqual(started, []);
  assert.equal(existsSync(marker), false);
});

test('AC-STU-07 live approval gate PASS unlocks and gate setup failure can resume', async () => {
  for (const fail of [false, true]) {
    const options = liveSetup(), ctx = context();
    if (fail) {
      const config = JSON.parse(readFileSync(join(options.root, '.team/gate.config.json'), 'utf8')); config.results.path = '../outside.xml';
      const text = JSON.stringify(config); writeFileSync(join(options.root, '.team/gate.config.json'), text);
      options.projects[0].approved.files['.team/gate.config.json'] = createHash('sha256').update(text).digest('hex');
    }
    const flow = createWorkflow(options);
    let step = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
    assert.equal(step.stage, 'gate', JSON.stringify(step));
    step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
    if (fail) {
      assert.equal(step.error, 'gate_config_invalid');
      const state = await flow.command({ action: 'status', projectId: 'p' }, ctx);
      assert.equal((await flow.command({ action: 'resume', projectId: 'p', runId: state.runId }, ctx)).status, 'approval_required');
    } else {
      assert.equal(step.status, 'completed', JSON.stringify(step));
      assert.equal((await flow.command({ action: 'status', projectId: 'p' }, ctx)).status, 'idle');
      assert.equal(readFileSync(join(options.root, 'result.txt'), 'utf8'), 'live result');
      assert.equal((await flow.command({ action: 'dispatch', projectId: 'p', goal: 'again' }, ctx)).status, 'approval_required');
    }
  }
});

test('AC-STU-07 gate cannot be weakened by changing an approved test script', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';import assert from 'node:assert/strict';test('AC-DESK-04 result',()=>assert.fail('not implemented'));");
  options.projects[0].files.push('check.test.mjs');
  const originalLaunch = options.runtimeAdapter.launch;
  options.runtimeAdapter.launch = async (input) => {
    const result = await originalLaunch(input);
    if (input.packet.role === 'coder') result.result.edits.push({ path: 'check.test.mjs', content: "import test from 'node:test';test('AC-DESK-04 result',()=>{});" });
    return result;
  };
  const flow = createWorkflow(options);
  let step = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
  // N7: bị từ chối ngay khi áp edit, không chạy tiếp tới gate.
  assert.equal(step.error, 'gate_inputs_changed');
  assert.match(readFileSync(join(options.root, 'check.test.mjs'), 'utf8'), /not implemented/);
  assert.notEqual((await flow.command({ action: 'status', projectId: 'p' }, ctx)).status, 'idle');
});

test('AC-STU-04 B3 recovery reconciles an exited gate without removing containers or requiring unchanged files', async () => {
  const options = liveSetup(), ctx = context();
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const lock = join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.lock')));
  const job = JSON.parse(readFileSync(lock, 'utf8'));
  Object.assign(job, { inFlight: true, stopped: false, stage: 'gate', ownerIdentity: 'previous-process', gateContainer: 'studio-gate-00000000-0000-4000-8000-000000000000', processPid: null, processTracked: false });
  writeFileSync(lock, JSON.stringify(job));
  writeFileSync(join(options.root, 'keep.txt'), 'manual');
  const inspector = join(options.root, '..', 'docker-inspect.mjs');
  writeFileSync(inspector, "import assert from 'node:assert/strict';assert.deepEqual(process.argv.slice(2,4),['container','ls']);console.log('');");
  options.gate.cliScript = inspector;
  const recovered = createWorkflow(options);
  const status = await recovered.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.taskId, first.taskId);
  assert.equal(status.canCancel, true);
  assert.equal(status.projectChanged, true);
  assert.equal((await recovered.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
  assert.equal(readFileSync(join(options.root, 'keep.txt'), 'utf8'), 'manual');
});

test('AC-STU-04 recovery keeps a running gate locked', async () => {
  const options = liveSetup(), ctx = context();
  const flow = createWorkflow(options);
  await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const lock = join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.lock')));
  const job = JSON.parse(readFileSync(lock, 'utf8'));
  Object.assign(job, { inFlight: true, stopped: false, stage: 'gate', ownerIdentity: 'previous-process', gateContainer: 'studio-gate-00000000-0000-4000-8000-000000000000', processPid: null, processTracked: true });
  writeFileSync(lock, JSON.stringify(job));
  const inspector = join(options.root, '..', 'docker-inspect.mjs');
  writeFileSync(inspector, 'console.log(JSON.stringify({Names:"studio-gate-00000000-0000-4000-8000-000000000000",State:"running"}));');
  options.gate.cliScript = inspector;
  const recovered = createWorkflow(options);
  assert.equal((await recovered.command({ action: 'status', projectId: 'p' }, ctx)).canCancel, false);
});

test('AC-STU-07 live work and gate remove only their own temporary copies', async () => {
  const options = liveSetup(), ctx = context(), working = [];
  const launch = options.runtimeAdapter.launch;
  options.runtimeAdapter.launch = async (input) => { working.push(input.cwd); return launch(input); };
  const marker = join(options.root, '..', 'gate-work.txt'), cli = join(options.root, '..', 'gate-cli.mjs');
  writeFileSync(cli, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},process.cwd());await import(${JSON.stringify(new URL('../fixtures/studio/gate-cli.mjs', import.meta.url).href)});`);
  options.gate.cliScript = cli;
  const flow = createWorkflow(options);
  let step = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
  step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
  assert.equal(step.status, 'completed');
  assert.equal(working.length, 5);
  for (const directory of [...working, readFileSync(marker, 'utf8')]) assert.equal(existsSync(directory), false, directory);
  assert.equal(existsSync(options.root), true);
});

test('AC-STU-04 AC-DESK-05 N1 Docker lost during gate keeps the lock until reconciliation confirms the container is gone', async () => {
  for (const restart of [false, true]) {
    const options = liveSetup(), ctx = context();
    const docker = fakeDocker(join(options.root, '..'), 0);
    options.gate.cliScript = docker.cli;
    const flow = createWorkflow(options);
    const gate = await toGate(flow, ctx);
    writeFileSync(docker.down, '');
    const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
    assert.equal(failed.status, 'blocked');
    assert.equal(failed.error, 'gate_failed');
    const current = restart ? createWorkflow(options) : flow;
    const locked = await current.command({ action: 'status', projectId: 'p' }, ctx);
    assert.equal(locked.canCancel, false);
    assert.equal((await current.command({ action: 'resume', projectId: 'p', runId: locked.runId }, ctx)).status, 'blocked');
    unlinkSync(docker.down);
    const reconciled = await current.command({ action: 'status', projectId: 'p' }, ctx);
    assert.equal(reconciled.canCancel, true, restart ? 'restart' : 'same process');
    assert.equal((await current.command({ action: 'resume', projectId: 'p', runId: reconciled.runId }, ctx)).status, 'approval_required');
    assert.doesNotMatch(readFileSync(docker.log, 'utf8'), /container rm\n.*container rm/s);
  }
});

test('AC-STU-04 N3 Docker error with an already removed container is confirmed stopped', async () => {
  const options = liveSetup(), ctx = context();
  options.gate.cliScript = fakeDocker(join(options.root, '..'), 137).cli;
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed');
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true);
  assert.equal(status.error, 'gate_failed');
});

test('AC-STU-04 AC-DESK-05 N1 crash before the gate container is named can be reconciled', async () => {
  const options = liveSetup(), ctx = context();
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const lock = lockOf(options);
  const job = JSON.parse(readFileSync(lock, 'utf8'));
  Object.assign(job, { inFlight: true, stopped: false, stage: 'gate', ownerIdentity: 'previous-process', processTracked: true, processPid: null });
  delete job.gateContainer;
  writeFileSync(lock, JSON.stringify(job));
  const status = await createWorkflow(options).command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.taskId, first.taskId);
  assert.equal(status.canCancel, true);
});

test('AC-STU-07 N3 failing tests inside the gate are graded from JUnit, not reported as CLI errors', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';import assert from 'node:assert';test('AC-DESK-04 auth flow',()=>{console.error('auth token missing quota');assert.fail('x')});");
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed', JSON.stringify(failed));
  const report = JSON.parse(readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'));
  assert.equal(report.decision, 'FAIL');
  assert.ok(report.issues.some((issue) => issue.key.startsWith('test-fail:')), JSON.stringify(report.issues));
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.canCancel, true); assert.equal(status.error, 'gate_failed');
});

test('AC-STU-07 N7 coder edits to approved gate inputs are rejected before any file is written', async () => {
  const options = liveSetup(), ctx = context();
  const original = readFileSync(join(options.root, 'check.test.mjs'), 'utf8');
  options.projects[0].files.push('check.test.mjs');
  const launch = options.runtimeAdapter.launch;
  options.runtimeAdapter.launch = async (input) => {
    const result = await launch(input);
    if (input.packet.role === 'coder') result.result.edits.push({ path: 'check.test.mjs', content: "import test from 'node:test';test('AC-DESK-04 result',()=>{});" });
    return result;
  };
  const flow = createWorkflow(options);
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const step = await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
  assert.equal(step.error, 'gate_inputs_changed');
  assert.equal(readFileSync(join(options.root, 'check.test.mjs'), 'utf8'), original);
  assert.equal(existsSync(join(options.root, 'result.txt')), false);
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(status.error, 'gate_inputs_changed'); assert.equal(status.canCancel, true);
});

test('AC-STU-07 passing JUnit with a failing test command never yields gate PASS', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'fail.mjs'), 'process.exit(1)');
  withTestCommand(options, 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml check.test.mjs && node fail.mjs');
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.error, 'gate_failed', JSON.stringify(result));
  const report = JSON.parse(readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'));
  assert.equal(report.decision, 'FAIL');
  assert.ok(report.issues.some((issue) => issue.key === 'run:test-cmd'), JSON.stringify(report.issues));
});

test('AC-STU-07 exit 127 of a missing test binary inside the container is a test failure, not a Docker error', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'missing.mjs'), 'process.exit(127)');
  withTestCommand(options, 'node missing.mjs');
  options.gate.cliScript = containerDocker(join(options.root, '..'));
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.error, 'gate_failed', JSON.stringify(result));
  assert.doesNotMatch(result.help ?? '', /Docker/);
  const report = JSON.parse(readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'));
  assert.ok(report.issues.some((issue) => issue.key === 'run:test-cmd'), JSON.stringify(report.issues));
  assert.equal((await flow.command({ action: 'status', projectId: 'p' }, ctx)).canCancel, true);
});

test('AC-STU-07 container wrapper keeps a passing test command at exit 0', async () => {
  const options = liveSetup(), ctx = context();
  options.gate.cliScript = containerDocker(join(options.root, '..'));
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.status, 'completed', JSON.stringify(result));
});

test('AC-STU-04 a slow reconciliation never revives a lock that was cancelled meanwhile', async () => {
  const options = liveSetup(), ctx = context();
  const dir = join(options.root, '..'), down = join(dir, 'down'), slow = join(dir, 'slow'), cli = join(dir, 'docker-slow.mjs');
  writeFileSync(cli, `import {existsSync,unlinkSync} from 'node:fs';
const [a, b] = process.argv.slice(2);
if (existsSync(${JSON.stringify(down)})) process.exit(a === 'run' ? 125 : 1);
if (a === 'container' && b === 'ls') { if (existsSync(${JSON.stringify(slow)})) { unlinkSync(${JSON.stringify(slow)}); await new Promise((r) => setTimeout(r, 1500)); } console.log(''); process.exit(0); }
process.exit(1);`);
  options.gate.cliScript = cli;
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  writeFileSync(down, '');
  await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  const locked = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal(locked.canCancel, false);
  unlinkSync(down); writeFileSync(slow, '');
  const pending = flow.command({ action: 'status', projectId: 'p' }, ctx);
  for (let i = 0; i < 100 && existsSync(slow); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await flow.command({ action: 'cancel', projectId: 'p', taskId: locked.taskId, cancelId: locked.cancelId }, ctx)).status, 'cancelled');
  await pending;
  assert.deepEqual(readdirSync(options.stateDir).filter((name) => name.endsWith('.lock')), []);
  assert.equal((await createWorkflow(options).command({ action: 'status', projectId: 'p' }, ctx)).status, 'idle');
});

// Đợt D: gate cô lập (N1, N3, bảo mật #3).
test('AC-STU-07 N1 a passing suite that prints more than 256 KB is graded normally', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';test('AC-DESK-04 result',()=>{process.stdout.write('x'.repeat(300000))});");
  withTestCommand(options, 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml --test-reporter=spec --test-reporter-destination=stdout check.test.mjs');
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.status, 'completed', JSON.stringify(result));
});

test('AC-STU-07 N3 gate refusals carry a specific code and guidance instead of gate_failed', async () => {
  const base = liveSetup();
  const job = { root: base.root, project: base.projects[0], runId: 'r', snapshot: snapshot(base.root, base.stateDir), gateInputs: { 'check.test.mjs': 'changed' } };
  const config = { ...base.gate, workshopRoot: base.workshopRoot, stateDir: base.stateDir };
  const inputs = await runIsolatedGate(job, config);
  assert.equal(inputs.error, 'gate_inputs_changed'); assert.match(inputs.help, /kiểm thử/);
  const changed = await runIsolatedGate({ ...job, gateInputs: {}, snapshot: 'stale' }, config);
  assert.equal(changed.error, 'project_changed'); assert.ok(changed.help);
  const text = JSON.stringify({ profile: 'node', test_cmd: 'node x', results: { format: 'junit', path: '../outside.xml' } });
  writeFileSync(join(base.root, '.team/gate.config.json'), text);
  base.projects[0].approved.files['.team/gate.config.json'] = createHash('sha256').update(text).digest('hex');
  const invalid = await runIsolatedGate({ ...job, gateInputs: {}, snapshot: snapshot(base.root, base.stateDir) }, config);
  assert.equal(invalid.error, 'gate_config_invalid'); assert.ok(invalid.help);
});

test('AC-STU-07 N3 an unexpected gate error is logged and reported as operation_failed with guidance', async (t) => {
  const log = withLog(t);
  const base = liveSetup();
  const missing = join(base.root, '..', 'gone');
  const result = await runIsolatedGate({ root: missing, project: {}, runId: 'r', snapshot: 'x' }, { ...base.gate, workshopRoot: base.workshopRoot });
  assert.equal(result.error, 'operation_failed'); assert.ok(result.help);
  assert.match(log(), /"code":"operation_failed".*workflow\.mjs/);
});

test('AC-STU-07 security #3 a planted unapproved baseline cannot hide failing tests from the gate', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';import assert from 'node:assert';test('AC-DESK-04 result',()=>assert.fail('broken'));");
  // The command swallows the exit code, so only test-fail: in JUnit can fail the gate.
  withTestCommand(options, 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml check.test.mjs || node -e ""');
  writeFileSync(join(options.root, '.team/baseline.json'), JSON.stringify(['test-fail:test AC-DESK-04 result']));
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(result.error, 'gate_failed', JSON.stringify(result));
  const report = JSON.parse(readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'));
  assert.ok(report.issues.some((issue) => issue.key === 'test-fail:test AC-DESK-04 result'), JSON.stringify(report.issues));
});

test('AC-FAIL-02 AC-FAIL-04 security #6 a Codex that cannot isolate its tools never runs and only narrows the fallback chain', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  for (const exhausted of [false, true]) {
    const options = liveSetup(), ctx = context(), launched = [];
    isolationFailure(options);
    const { inspectRuntime: ready, launch } = options.runtimeAdapter;
    options.runtimeAdapter = { inspectRuntime: (runtime, config) => (runtime === 'codex' ? inspectRuntime(runtime, config) : ready()),
      launch: async (input) => { launched.push(input.runtime); return exhausted && input.runtime === 'claude' ? { error: 'quota_exhausted', stopped: true } : launch(input); } };
    const flow = createWorkflow(options);
    const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    assert.equal(first.status, 'approval_required', JSON.stringify(first));
    const result = await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
    assert.equal(launched.includes('codex'), false);
    if (!exhausted) { assert.equal(result.stage, 'gate', JSON.stringify(result)); continue; }
    assert.equal(result.error, 'fallback_unavailable', JSON.stringify(result));
    assert.equal(result.attempts.find(({ runtime }) => runtime === 'codex').reason, 'tool_isolation_unavailable');
    assert.equal(existsSync(join(options.root, 'result.txt')), false);
    assert.equal((await flow.command({ action: 'status', projectId: 'p' }, ctx)).canCancel, true);
  }
});

// Đợt D, mục sau duyệt: R1 hướng dẫn sau gate FAIL, R3 intake mồ côi, R4 thay lock cũ.
test('AC-STU-04 R1 after gate FAIL the guidance leads to "Cần sửa", and resuming changed files reports project_changed with help', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';import assert from 'node:assert';test('AC-DESK-04 result',()=>assert.fail('x'));");
  const flow = createWorkflow(options);
  const gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed');
  assert.match(failed.help, /bấm Cần sửa để nhóm làm lại/); assert.doesNotMatch(failed.help, /Huỷ task/);
  assert.doesNotMatch(failed.help, /Tiếp tục/); // That button is not there while "Cần sửa" is.
  writeFileSync(join(options.root, 'result.txt'), 'user fix');
  const status = await flow.command({ action: 'status', projectId: 'p' }, ctx);
  const resumed = await flow.command({ action: 'resume', projectId: 'p', runId: status.runId }, ctx);
  assert.equal(resumed.error, 'project_changed');
  assert.match(resumed.help ?? '', /Huỷ task/);
  assert.equal((await flow.command({ action: 'cancel', projectId: 'p', taskId: status.taskId, cancelId: status.cancelId }, ctx)).status, 'cancelled');
  assert.equal(readFileSync(join(options.root, 'result.txt'), 'utf8'), 'user fix');
});

test('AC-STU-07 security a result file over the limit is never read: the gate fails and says why', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'big.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('.team/junit.xml', '<testsuites><testcase name=\"AC-DESK-04\"/>' + ' '.repeat(5 * 1024 * 1024) + '</testsuites>');");
  withTestCommand(options, 'node big.mjs');
  const flow = createWorkflow(options), gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed', JSON.stringify(failed)); assert.match(failed.help, /\.team\/junit\.xml.*5 MB/);
  // The page sends Sếp to this report.
  const report = JSON.parse(readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'));
  assert.equal(report.decision, 'FAIL'); assert.match(JSON.stringify(report.issues), /\.team\/junit\.xml.*5 MB/);
  assert.deepEqual((await flow.command({ action: 'status', projectId: 'p' }, ctx)).decisions, ['revise', 'reject']);
});

// Mã được kiểm ghi lại những tệp nó thấy vào tên của một test trượt.
const seen = "import { readdirSync, writeFileSync } from 'node:fs'; const files = readdirSync('.', { recursive: true }).map((p) => p.replaceAll('\\\\', '/')).filter((p) => /env|key|pem|cred|secret/.test(p)).sort(); writeFileSync('.team/junit.xml', '<testcase name=\"' + files.join(' ') + '\"><failure/></testcase>');";
async function gateSees(files, git) {
  const options = liveSetup(), ctx = context();
  for (const [path, content] of Object.entries({ ...files, 'see.mjs': seen })) { mkdirSync(join(options.root, path, '..'), { recursive: true }); writeFileSync(join(options.root, path), content); }
  git?.((...args) => assert.equal(spawnSync('git', ['-C', options.root, ...args], { encoding: 'utf8' }).status, 0, args.join(' ')), options.root);
  withTestCommand(options, 'node see.mjs');
  const flow = createWorkflow(options), gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed', JSON.stringify(failed));
  for (const path of Object.keys(files)) assert.ok(existsSync(join(options.root, path)), 'the project itself keeps ' + path);
  assert.equal((await flow.command({ action: 'status', projectId: 'p' }, ctx)).projectChanged, false);
  return { names: failed.failedTests[0], help: failed.help };
}
test('AC-STU-07 AC-CHAT-07 security ignored key files never enter the copy the gate runs on, tracked source does, and Sếp reads which ones are missing', async () => {
  const files = { '.gitignore': '.env\nlocal/\n', '.env': 'A=1', 'local/credentials.json': '{}', 'src/credentials.ts': 'x', 'src/new/credentials.ts': 'x', 'old.key': 'x', 'new.key': 'x', '.env.example': 'A=' };
  const { names, help } = await gateSees(files, (git) => { git('init', '-q'); git('add', '.gitignore', 'src/credentials.ts', 'old.key'); });
  assert.equal(names, '.env.example old.key src/credentials.ts');
  for (const name of ['.env', 'local/credentials.json', 'new.key', 'src/new/credentials.ts']) assert.ok(help.includes(name), help);
  assert.doesNotMatch(help, /old\.key|src\/credentials|example/);
});
test('AC-STU-07 AC-CHAT-07 security without git, or when git cannot answer, key files stay out of the copy by their name', async () => {
  const files = { '.env': 'A=1', '.env.sample': 'A=', 'site.pem': 'x', 'src/credentials.ts': 'x', 'credentials.json': '{}' };
  assert.equal((await gateSees(files)).names, '.env.sample src/credentials.ts');
  assert.equal((await gateSees({ ...files, '.git': 'gitdir: ./missing' })).names, '.env.sample');
});

test('AC-STU-07 AC-UX-05 security names of tests are shortened and cleaned before they are stored, and the grade stays', async () => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'names.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('.team/junit.xml', '<testcase name=\"đầu\\u202e\\u0007 cuối ' + 'xx '.repeat(40000) + '\"><failure/></testcase>' + Array.from({ length: 2000 }, (_, i) => '<testcase name=\"t' + i + '\"><failure/></testcase>').join(''));");
  withTestCommand(options, 'node names.mjs');
  const flow = createWorkflow(options), gate = await toGate(flow, ctx);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_failed'); assert.equal(failed.failedTests.length, 10); assert.match(failed.failedTests[0], /^đầu cuối [x ]+…$/);
  const text = readFileSync(join(options.root, '.team/gate-report.json'), 'utf8'), report = JSON.parse(text);
  assert.equal(report.decision, 'FAIL'); assert.match(report.issues[0].key, /^test-fail:đầu cuối [x ]+…$/);
  assert.ok(text.length < 200000, String(text.length)); assert.doesNotMatch(text, /\u202e|\\u0007/); assert.match(JSON.stringify(report.notes), /2001/);
});
