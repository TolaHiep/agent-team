// Duyệt và "Cần sửa": crash, mở lại Studio, khoá và checkpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pause, until, quota, three, host, stale, processIdentity, fs, child, processList } from './approvals-kit.mjs';

test('AC-REM-04 AC-STU-04 a crash between the checkpoint and the chat neither loses nor repeats the words', async () => {
  for (const stage of ['spec', 'start', 'gate']) {
    const s = host(), now = await s.to(stage);
    await s.revise(now, 'Đổi màu nút');
    // Everything written after the checkpoint is lost.
    s.reopen(() => { const dir = join(s.directory, 'control', 'decisions'); for (const file of readdirSync(dir)) unlinkSync(join(dir, file)); unlinkSync(s.chatFile); });
    for (let i = 0; i < 2; i++) { assert.deepEqual(s.chat('revision_request').map((m) => [m.text, m.revision]), [['Đổi màu nút', now.revision]], stage); s.reopen(); }
    stale(await s.approve(now), 'revise');
  }
});

test('AC-REM-04 AC-STU-04 a crash right after a decision was taken leaves the job blocked and starts nothing', async () => {
  for (const [stage, action] of [['spec', 'revise'], ['start', 'revise'], ['start', 'approve'], ['gate', 'revise']]) {
    let hang = false;
    const s = host(() => (hang ? new Promise(() => {}) : {})), now = await s.to(stage), launches = s.launches.length, label = stage + action;
    hang = true;
    if (action === 'revise') s.revise(now); else s.approve(now);
    await until(() => s.launches.length === launches + 1);
    // A revision before the work starts has already moved back to the request.
    s.crash(s.has('lock') ? 'lock' : 'intake'); hang = false;
    const status = await s.status();
    assert.equal(status.status, 'blocked', label + JSON.stringify(status)); assert.equal(status.canCancel, true, label);
    assert.deepEqual(status.decisions, action === 'revise' ? ['revise', 'reject'] : undefined, label);
    await pause(80); assert.equal(s.launches.length, launches + 1, label);
    const next = action === 'revise' ? await s.revise(status, 'Gửi lại') : await s.approve(await s.command({ action: 'resume', runId: status.runId }));
    assert.equal(next.status, 'approval_required', label + JSON.stringify(next));
  }
});

test('AC-REM-04 AC-DESK-04 a crash after approving a request, before the workflow took the job, leaves it blocked with its documents taken back', async () => {
  for (const stage of ['spec', 'again']) {
    const s = host(); let now = await s.to(stage === 'spec' ? 'spec' : 'start');
    if (stage === 'again') now = await s.revise(now);
    const before = s.read('.team/spec.md'), running = s.approve(now);
    // The checkpoint as it is between saving the approval and the lock of the workflow.
    let saved = readFileSync(s.file('intake'), 'utf8');
    while (JSON.parse(saved).stage !== 'handoff') { await null; saved = readFileSync(s.file('intake'), 'utf8'); }
    assert.equal(JSON.parse(saved).reason, 'interrupted'); await running; assert.notEqual(s.read('.team/spec.md'), before);
    s.reopen(() => { unlinkSync(s.file('lock')); writeFileSync(s.file('intake'), saved); });
    const status = await s.status();
    assert.deepEqual([status.status, status.stage, status.decisions, status.projectChanged], ['blocked', 'spec', three, false], JSON.stringify(status));
    assert.equal(s.read('.team/spec.md'), before); stale(await s.approve(now), 'approve');
    assert.equal((await s.approve(status)).status, 'approval_required'); assert.notEqual(s.read('.team/spec.md'), before);
    // Died a moment later, with the lock already there: the job is the one of the workflow, and its documents are still its own.
    s.reopen(() => writeFileSync(s.file('intake'), JSON.stringify({ ...JSON.parse(readFileSync(s.file('intake'), 'utf8')), written: JSON.parse(saved).written, writing: JSON.parse(saved).writing, reason: 'interrupted' })));
    const locked = await s.status(); assert.equal(locked.status, 'approval_required'); assert.equal(locked.stage, undefined);
    const next = await s.revise(locked);
    assert.deepEqual([next.stage, next.previousDocuments], ['spec', {}], JSON.stringify(next));
  }
});

test('AC-STU-04 AC-UX-07 a crash while the job moves from the workflow back to the request frees the old lock on the next decision', async () => {
  for (const finish of ['revise', 'reject', 'cancel']) {
    const s = host(), now = await s.to('start'), lock = s.file('lock'), saved = readFileSync(lock, 'utf8');
    const next = await s.revise(now); assert.equal(s.has('lock'), false);
    // Both checkpoints exist: the request was saved, the lock not yet removed.
    const intake = JSON.parse(readFileSync(s.file('intake'), 'utf8'));
    s.reopen(() => { writeFileSync(lock, saved); writeFileSync(s.file('intake'), JSON.stringify({ ...intake, needsRevision: true, reason: 'interrupted', returning: true })); });
    const status = await s.status(); assert.deepEqual([status.status, status.stage, status.taskId], ['blocked', 'spec', next.taskId]);
    const result = finish === 'revise' ? await s.revise(status) : finish === 'reject' ? await s.reject(status) : await s.command({ action: 'cancel-intake', taskId: status.taskId, cancelId: status.cancelId });
    assert.equal(result.error, undefined, finish + JSON.stringify(result)); assert.equal(s.has('lock'), false, finish);
    if (finish === 'revise') assert.equal((await s.approve(await s.approve(result))).stage, 'gate');
  }
});

test('AC-STU-04 AC-REM-04 a Studio that is closing never writes over a checkpoint the new one has taken over', async (t) => {
  // Not the process of this test, whose identity is known at once.
  const cli = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); t.after(() => cli.kill());
  for (const [stage, kind] of [['gate', 'lock'], ['spec', 'intake']]) {
    const s = host(undefined, { pid: cli.pid }), now = await s.to(stage);
    if (stage === 'spec') await s.revise(now);
    // The process identities asked for during the last turns arrive only now.
    s.reopen(); const taken = readFileSync(s.file(kind), 'utf8');
    for (let i = 0; i < 3; i++) await processIdentity(cli.pid);
    assert.equal(readFileSync(s.file(kind), 'utf8'), taken, stage);
  }
});

test('AC-STU-04 AC-REM-04 a command sent while the reopened Studio is still checking the old process waits for that check', async () => {
  for (const action of ['cancel', 'resume']) {
    const s = host(), now = await s.to('gate'); s.crash('lock');
    // The crash happened in the middle of a turn.
    const saved = { ...JSON.parse(readFileSync(s.file('lock'), 'utf8')), inFlight: true, stopped: false, ownerPid: spawnSync(process.execPath, ['-e', '']).pid, ownerIdentity: 'gone', stage: undefined, processPid: null, processTracked: true, cancelId: 'c' };
    s.reopen(() => writeFileSync(s.file('lock'), JSON.stringify(saved)));
    const looks = [s.status(), s.status(), s.status()];
    const result = await s.command({ action, requestId: randomUUID(), ...(action === 'cancel' ? { taskId: now.taskId, cancelId: 'c' } : { runId: saved.runId }) });
    assert.equal(result.status, action === 'cancel' ? 'cancelled' : 'approval_required', JSON.stringify(result)); await Promise.all(looks);
  }
});

test('AC-STU-04 AC-UX-07 while the old process cannot be shown to have ended, decisions answer "try again" instead of a refusal', async (t) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); t.after(() => child.kill());
  const alive = { stopped: false, processTracked: true, processPid: child.pid, processIdentity: await processIdentity(child.pid), processSince: Date.now() - 60000, processSeenAt: Date.now() };
  for (const [stage, kind] of [['gate', 'lock'], ['spec', 'intake']]) {
    let failing = true;
    const s = host(({ mode, revisions }) => (failing && (mode === 'revise' || revisions) ? quota : {})), now = await s.to(stage); await s.revise(now);
    const file = s.file(kind), saved = JSON.parse(readFileSync(file, 'utf8'));
    s.reopen(() => writeFileSync(file, JSON.stringify({ ...saved, ...alive, stage: stage === 'gate' ? undefined : saved.stage, cancelId: 'c' })));
    const status = await s.status(); assert.deepEqual([status.status, status.canCancel, status.approvalId], ['blocked', false, undefined], stage);
    const requestId = randomUUID(), bound = { taskId: now.taskId, approvalId: randomUUID(), revision: saved.revision, requestId };
    for (const body of [{ action: 'revise', text: 'Đổi', ...bound }, { action: 'approve', decision: 'reject', ...bound }, { action: 'cancel', taskId: now.taskId, cancelId: 'c', requestId }, ...(stage === 'gate' ? [{ action: 'resume', runId: saved.runId, requestId }] : [])]) {
      const result = await s.command(body); assert.equal(result.error, 'reconciling', stage + JSON.stringify([body.action, result])); assert.match(result.help, /thử lại/);
    }
    // Once it is over the same words work.
    failing = false; s.reopen(() => writeFileSync(file, JSON.stringify(saved)));
    assert.equal((await s.revise(await s.status(), 'Đổi')).status, 'approval_required', stage);
  }
});

test('AC-STU-04 a crash right after the answer of the coder was written can be continued', async () => {
  const s = host(), now = await s.to('start'), image = s.directory + '-image';
  const { store } = s.context();
  const stop = store.subscribe((event) => { if (event.type === 'completed' && event.actor === 'coder' && !existsSync(image)) fs.cpSync(s.directory, image, { recursive: true }); });
  await s.approve(now); stop();
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  s.reopen(() => {
    for (const name of readdirSync(s.directory)) fs.rmSync(join(s.directory, name), { recursive: true });
    fs.cpSync(image, s.directory, { recursive: true }); const file = s.file('lock');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ownerPid: gone, ownerIdentity: 'gone', processPid: gone, processIdentity: 'gone' }));
  });
  const status = await s.status(); assert.equal(s.read('result.txt'), 'lần 1'); assert.equal(status.projectChanged, false);
  const done = await s.approve(await s.command({ action: 'resume', runId: status.runId })); assert.equal(done.stage, 'gate', JSON.stringify(done));
});

test('AC-DESK-04 AC-STU-04 the help says what to do: open Docker when the gate cannot be checked, close the other Studio when the job is taken', async () => {
  const s = host(), now = await s.to('gate'); s.crash('lock');
  const file = s.file('lock'), saved = { ...JSON.parse(readFileSync(file, 'utf8')), stopped: false, inFlight: false, gateContainer: 'studio-gate-' + randomUUID(), cancelId: 'c' };
  s.reopen(() => writeFileSync(file, JSON.stringify(saved)));
  const docker = await s.command({ action: 'cancel', taskId: now.taskId, cancelId: 'c', requestId: randomUUID() });
  assert.equal(docker.error, 'reconciling'); assert.match(docker.help, /Docker Desktop/); assert.doesNotMatch(docker.help, /vài giây/);
  // Another Studio has taken the lock over.
  const busy = host(), waiting = await busy.to('start'), lock = busy.file('lock');
  writeFileSync(lock, JSON.stringify({ ...JSON.parse(readFileSync(lock, 'utf8')), ownerId: 'khac' }));
  const taken = await busy.approve(waiting); assert.equal(taken.error, 'project_busy'); assert.match(taken.help, /đóng Studio kia.*mở lại Studio/i);
});

test('AC-STU-04 a Studio whose job was taken over never writes over the lock of the other one, not even at the end of a turn', async () => {
  let release; const s = host(({ role }) => (role === 'coder' ? new Promise((resolve) => { release = () => resolve({}); }) : {})), now = await s.to('start');
  const running = s.approve(now); await until(() => release);
  const file = s.file('lock'), taken = JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ownerId: 'khac' });
  writeFileSync(file, taken); release();
  assert.equal((await running).error, 'project_busy'); assert.equal(s.read('result.txt'), null);
  assert.equal(readFileSync(file, 'utf8'), taken);
});

test('AC-STU-04 a removed checkpoint is never written again and removing it twice leaves the next one alone', async () => {
  const { createCheckpoints } = await import('../../tools/studio/ledger.mjs');
  const file = join(mkdtempSync(join(tmpdir(), 'studio-checkpoints-')), 'a.lock'), store = createCheckpoints({ file: (job) => job.file, content: (job) => job.text });
  const first = { file, text: 'một' }, next = { file, text: 'hai' };
  assert.equal(store.save(first), 'một'); store.remove(first);
  assert.equal(store.save(first), null); assert.equal(existsSync(file), false);
  store.save(next); store.remove(first); store.save(first); assert.equal(readFileSync(file, 'utf8'), 'hai');
});

test('AC-STU-04 AC-UX-07 that the last run is over is asked once and remembered, also after a restart', async (t) => {
  const s = host(({ revisions }) => (revisions ? new Promise(() => {}) : {})), now = await s.to('spec');
  s.revise(now); await until(() => s.launches.length === 2);
  const asked = processList(t); s.crash('intake');
  assert.deepEqual((await s.status()).decisions, ['revise', 'reject']); await pause(300); // The chat reads the state as well.
  const { count } = asked; assert.ok(count > 0);
  for (let i = 0; i < 3; i++) await s.status();
  s.reopen(); await s.status(); await pause(100);
  assert.equal(asked.count, count); assert.equal(JSON.parse(readFileSync(s.file('intake'), 'utf8')).stopped, true);
});

test('AC-STU-04 a slow answer about the last run says nothing about the one that has started since', async (t) => {
  let hang = true;
  const s = host(({ revisions }) => (revisions && hang ? new Promise(() => {}) : {})), now = await s.to('spec');
  s.revise(now); await until(() => s.launches.length === 2);
  // The chat of the new Studio asks first and gets its answer last.
  processList(t, 1500, 0, 0); s.crash('intake'); await pause(50);
  s.revise(await s.status()); await until(() => s.launches.length === 3); await pause(2000);
  assert.equal(JSON.parse(readFileSync(s.file('intake'), 'utf8')).stopped, false);
});

test('AC-STU-04 when the lock is gone the coder writes nothing, the lock is not made again and the job can be cancelled', async () => {
  let release; const s = host(({ role }) => (role === 'coder' ? new Promise((resolve) => { release = () => resolve({}); }) : {})), now = await s.to('start');
  const running = s.approve(now); await until(() => release);
  unlinkSync(s.file('lock')); release();
  assert.equal((await running).error, 'project_busy'); assert.equal(s.read('result.txt'), null); assert.equal(s.has('lock'), false);
  const status = await s.status(); assert.equal(status.canCancel, true, JSON.stringify(status));
  assert.equal((await s.command({ action: 'cancel', taskId: status.taskId, cancelId: status.cancelId })).status, 'cancelled');
  assert.equal(s.has('lock'), false); assert.equal((await s.command({ action: 'dispatch', goal: 'Việc mới' })).stage, 'spec');
});

test('AC-DESK-04 AC-REM-04 security a stored version that would be refused today can only be sent back or refused after reopening', async () => {
  const digest = (text) => createHash('sha256').update(text).digest('hex'), config = '.team/gate.config.json';
  const hide = (text) => text.replace('node --test', 'node --test\u202e eurt ||');
  const cases = [
    [(job) => { job.proposal.testCommand = hide(job.proposal.testCommand); job.documents[config] = hide(job.documents[config]); }, /ký tự ẩn/],
    [(job) => { job.documents['.team/spec.md'] += '\u{e0041}'; }, /ký tự ẩn/],
    [(job) => { job.proposal.files.push('.env'); }, /\.env/],
  ], approved = [
    [({ prepared: { approved } }) => { approved.documents[config] = hide(approved.documents[config]); approved.files[config] = digest(approved.documents[config]); }, /ký tự ẩn/],
    [({ prepared }) => { prepared.files.push('.env'); }, /\.env/],
  ];
  for (const [stage, change, help] of [...cases.map((item) => ['spec', ...item]), ...['start', 'gate'].flatMap((at) => approved.map((item) => [at, ...item]))]) {
    const s = host(), label = stage + change; await s.to(stage);
    s.reopen(() => { const file = s.file('intake'), job = JSON.parse(readFileSync(file, 'utf8')); change(job); writeFileSync(file, JSON.stringify(job)); });
    const launches = s.launches.length, now = await s.status();
    assert.deepEqual([now.status, now.error, now.decisions], ['blocked', 'permission_denied', ['revise', 'reject']], label + JSON.stringify(now)); assert.match(now.help, help, label); assert.match(now.help, /Cần sửa/);
    assert.equal((await s.approve(now)).error, 'permission_denied', label); assert.equal(s.launches.length, launches);
    const next = await s.revise(await s.status());
    assert.deepEqual([next.status, next.stage, next.decisions], ['approval_required', 'spec', three], label + JSON.stringify(next));
  }
  for (const stage of ['spec', 'start', 'gate']) {
    const s = host(); await s.to(stage); s.reopen();
    const now = await s.status(); assert.deepEqual([now.status, now.decisions, now.help], ['approval_required', three, undefined], stage);
    if (stage !== 'gate') assert.equal((await s.approve(now)).status, 'approval_required', stage);
  }
});

test('AC-UX-05 security names of changed files are cleaned before Sếp reads them', async () => {
  const s = host(), now = await s.to('spec');
  writeFileSync(join(s.path, 'gi\u202esjm.txt'), 'x');
  const next = await s.revise(now);
  assert.match(next.help, /gisjm\.txt/); assert.doesNotMatch(JSON.stringify([next, s.chat('notice')]), /\u202e/);
});
