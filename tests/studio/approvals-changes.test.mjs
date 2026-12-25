// Duyệt và "Cần sửa": tệp, hook và hạn mức đổi trong lúc chờ hoặc đang chạy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { until, quota, three, proposal, web, host, processIdentity, leftovers, cutAtRename } from './approvals-kit.mjs';

test('AC-FAIL-02 AC-STU-04 when every tool was out of quota, continuing an ordinary job asks them again', async () => {
  for (const restart of [false, true]) {
    let spent = false;
    const s = host(({ role }) => (spent && role === 'coder' ? quota : {})), now = await s.to('start');
    spent = true; assert.equal((await s.approve(now)).error, 'fallback_unavailable');
    const again = async () => { const { runId } = await s.status(); return s.approve(await s.command({ action: 'resume', runId })); };
    assert.equal((await again()).error, 'fallback_unavailable');
    if (restart) s.reopen();
    spent = false; const done = await again();
    assert.equal(done.stage, 'gate', JSON.stringify(done)); assert.equal(s.read('result.txt'), 'lần ' + s.roles().filter((role) => role === 'coder').length);
  }
});

test('AC-STU-04 AC-DESK-04 a cut while an approved document is written leaves no temporary file and the request can be approved or revised', async (t) => {
  for (const stage of ['spec', 'again']) for (const nth of [1, 2, 3]) for (const decide of ['approve', 'revise']) {
    const s = host(), label = stage + nth + decide; let now = await s.to(stage === 'spec' ? 'spec' : 'start');
    if (stage === 'again') now = await s.revise(now);
    // A file of the same shape that Studio did not write.
    const docs = ['.team/spec.md', '.team/plan.md', '.team/tasks.md'], before = docs.map(s.read);
    const cut = await cutAtRename(t, s, nth, () => s.approve(now)); assert.equal(cut.seen, 3, label);
    cut.rewind(); await s.status();
    assert.deepEqual(leftovers(s), [], label); assert.deepEqual(docs.map(s.read), before, label);
    const status = await s.status();
    assert.deepEqual([status.status, status.decisions, status.projectChanged], ['blocked', three, false], label);
    assert.equal((await s[decide](status)).status, 'approval_required', label);
  }
  // Cut again while the documents are being put back.
  const s = host(), now = await s.revise(await s.to('start')), before = s.read('.team/spec.md');
  const first = await cutAtRename(t, s, 3, () => s.approve(now));
  const second = await cutAtRename(t, s, 1, () => first.rewind()); assert.ok(second.seen > 0);
  second.rewind();
  assert.deepEqual(leftovers(s), []); assert.equal(s.read('.team/spec.md'), before);
  const status = await s.status(); assert.equal(status.projectChanged, false); assert.equal((await s.approve(status)).status, 'approval_required');
});

test('AC-STU-04 only the temporary files named in the checkpoint are removed, never one of somebody else', async (t) => {
  const s = host(undefined, { files: { ['.studio-' + randomUUID()]: 'của Sếp', ['.team/.studio-' + randomUUID()]: 'của Sếp' } }), kept = leftovers(s).sort();
  const cut = await cutAtRename(t, s, 2, async () => s.approve(await s.to('spec')));
  cut.rewind(); const status = await s.status();
  assert.deepEqual(leftovers(s).sort(), kept); assert.equal(status.projectChanged, false);
});

test('AC-STU-04 a cut while the answer of the coder is written leaves no temporary file, and before the first change the job continues', async (t) => {
  for (const nth of [1, 2]) {
    const s = host(({ role }) => (role === 'coder' ? { edits: [{ path: 'result.txt', content: 'a' }, { path: 'extra.txt', content: 'b' }] } : {})), now = await s.to('start');
    const cut = await cutAtRename(t, s, nth, () => s.approve(now));
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    cut.rewind(() => { const file = s.file('lock'); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ownerPid: gone, ownerIdentity: 'gone', processPid: gone, processIdentity: 'gone' })); });
    const status = await s.status(); assert.deepEqual(leftovers(s), [], String(nth)); assert.equal(status.canCancel, true);
    if (nth === 1) { const done = await s.approve(await s.command({ action: 'resume', runId: status.runId })); assert.equal(done.stage, 'gate', JSON.stringify(done)); }
    // Half of the answer is on disk: never continued without Sếp looking at it.
    else assert.equal((await s.command({ action: 'resume', runId: status.runId })).error, 'project_changed');
  }
});

test('AC-UX-07 AC-STU-04 a file Sếp saves while a version waits never uses up the decision', async () => {
  // No code yet: the revision simply starts from what is there now.
  for (const stage of ['spec', 'mockup', 'start']) {
    const s = host(undefined, { proposed: stage === 'mockup' ? web : {} }), now = await s.to(stage);
    writeFileSync(join(s.path, 'note.txt'), 'Sếp lưu'); assert.equal((await s.approve(now)).error, 'project_changed', stage);
    const next = await s.revise(now); assert.deepEqual([next.status, next.projectChanged], ['approval_required', false], stage + JSON.stringify(next));
    assert.equal((await s.approve(next)).status, 'approval_required', stage); assert.equal(s.read('note.txt'), 'Sếp lưu');
  }
  // With code written the version stays open for all three decisions until the file is as it was.
  for (const stage of ['gate', 'back']) {
    const s = host(({ mode }) => (mode === 'revise' && stage === 'back' ? { files: ['other.txt'] } : {})); let now = await s.to('gate');
    if (stage === 'back') { now = await s.revise(now); assert.equal(now.stage, 'spec'); }
    writeFileSync(join(s.path, 'result.txt'), 'Sếp lưu'); const launches = s.launches.length;
    for (const decide of [s.revise, s.approve]) assert.equal((await decide(now)).error, 'project_changed', stage);
    const status = await s.status(); assert.deepEqual([status.approvalId, status.decisions, status.reviseCount], [now.approvalId, three, now.reviseCount], stage);
    assert.equal(s.launches.length, launches); assert.equal(s.chat('revision_request').filter((m) => m.revision === now.revision).length, 0); assert.equal(s.read('result.txt'), 'Sếp lưu');
    writeFileSync(join(s.path, 'result.txt'), 'lần 1'); assert.equal((await s.revise(now)).status, 'approval_required', stage);
  }
  // A Git hook planted while the work waits to start is not accepted by going back to the request.
  const s = host(); mkdirSync(join(s.path, '.git', 'hooks'), { recursive: true }); const now = await s.to('start');
  writeFileSync(join(s.path, '.git', 'hooks', 'pre-commit'), 'x');
  assert.equal((await s.revise(now)).error, 'project_changed'); assert.deepEqual((await s.status()).decisions, three);
});

test('AC-STU-07 security I16 files pinned before the job went back to the request stay pinned, whatever the new test command names', async () => {
  for (const target of ['check.mjs', 'old.test.mjs']) {
    let again = false;
    const s = host(({ role, mode }) => (mode === 'revise' ? { files: ['other.txt'] } : role === 'intake' && again ? { intake: { ...proposal, files: [...proposal.files, 'check.mjs', 'old.test.mjs'], testCommand: 'node --test' } }
      : role === 'coder' && again ? { edits: [{ path: target, content: 'yếu đi' }] } : {}),
    { proposed: { testCommand: 'node check.mjs' }, files: { 'check.mjs': 'kiểm tra', 'old.test.mjs': 'kiểm tra' } });
    const now = await s.to('gate'); again = true;
    const next = await s.revise(now); assert.equal(next.stage, 'spec');
    const result = await s.approve(await s.approve(next));
    assert.equal(result.error, 'gate_inputs_changed', target + JSON.stringify(result)); assert.equal(s.read(target), 'kiểm tra');
  }
});

// Sửa sau lượt review thứ hai.
test('AC-FAIL-02 AC-UX-07 security S10 what a failed revision left behind is never taken as the new baseline', async () => {
  const plant = { file: (s) => writeFileSync(join(s.path, 'planted.txt'), 'x'), changed: (s) => writeFileSync(join(s.path, 'src/a.txt'), 'x'), hook: (s) => writeFileSync(join(s.path, '.git/hooks/pre-commit'), 'x') };
  const names = { file: /planted\.txt/, changed: /src\/a\.txt/, hook: /\.git\/hooks/ };
  for (const kind of Object.keys(plant)) for (const restart of [false, true]) for (const crash of [false, true]) {
    let failing = true, planted = false; const label = [kind, restart, crash].join();
    const s = host(({ revisions }) => { if (!failing || !revisions) return {}; plant[kind](s); planted = true; return crash ? new Promise(() => {}) : { error: 'timeout' }; }, { files: { 'src/a.txt': 'a' } });
    mkdirSync(join(s.path, '.git', 'hooks'), { recursive: true });
    let now = await s.to('spec'); const running = s.revise(now);
    if (crash) { await until(() => planted); s.crash('intake'); }
    else { const first = await running; assert.equal(first.error, 'project_changed', label); assert.match(first.help, names[kind], label); if (restart) s.reopen(); assert.match((await s.status()).help, names[kind], label); }
    // Buttons appear once the old process is known to be gone, which asks Windows and can take seconds on a busy computer.
    failing = false; now = await until(async () => { const status = await s.status(); return status.approvalId && status; }, label); assert.equal(now.status, 'blocked', label);
    const launches = s.launches.length;
    for (let i = 0; i < 2; i++) {
      const again = await s.revise(now); assert.equal(again.error, 'project_changed', label + JSON.stringify(again).slice(0, 300));
      assert.match(again.help, names[kind], label); assert.match(again.help, /trả .* về như cũ/); assert.ok(!again.help.includes(s.directory));
    }
    assert.equal(s.launches.length, launches, label); now = await s.status(); assert.deepEqual([now.decisions, now.reviseCount], [['revise', 'reject'], 1], label);
    // Sếp looked at it and put things back: the same words are enough.
    if (kind === 'changed') writeFileSync(join(s.path, 'src/a.txt'), 'a'); else unlinkSync(join(s.path, kind === 'file' ? 'planted.txt' : '.git/hooks/pre-commit'));
    now = await s.revise(now); assert.equal(now.status, 'approval_required', label + JSON.stringify(now).slice(0, 300));
    // That run was compared and is clean, so what changes from here on is the work of Sếp.
    writeFileSync(join(s.path, 'note.txt'), 'Sếp'); assert.equal((await s.revise(now)).status, 'approval_required', label);
  }
  // A failed run that left nothing behind does not stop Sếp from working on.
  let failing = true;
  const s = host(({ revisions }) => (failing && revisions ? { error: 'timeout' } : {})), now = await s.to('spec');
  assert.equal((await s.revise(now)).error, 'timeout'); failing = false;
  writeFileSync(join(s.path, 'note.txt'), 'Sếp');
  assert.equal((await s.revise(await s.status())).status, 'approval_required');
  assert.equal((await s.reject(await s.status())).status, 'rejected'); assert.deepEqual(readdirSync(join(s.directory, 'intake')).filter((name) => name.includes('.intake')), []);
  // The first proposal of a job says so as well instead of only "timeout".
  const first = host(() => { writeFileSync(join(first.path, 'planted.txt'), 'x'); return { error: 'timeout' }; });
  const failed = await first.command({ action: 'dispatch', goal: 'x' }); assert.equal(failed.error, 'project_changed'); assert.match(failed.help, /planted\.txt/);
});

test('AC-FAIL-02 AC-UX-07 security S10 files that appear late after a run are named to Sếp when the next version starts from them', async () => {
  let failing = true;
  const s = host(({ revisions }) => (failing && revisions ? { error: 'timeout' } : {}), { files: { 'src/a.txt': 'a' } }); mkdirSync(join(s.path, '.git', 'hooks'), { recursive: true });
  const now = await s.to('spec'); assert.equal((await s.revise(now)).error, 'timeout'); failing = false;
  // A process the tool had left running writes after the comparison.
  writeFileSync(join(s.path, 'late.txt'), 'x'); writeFileSync(join(s.path, 'src/a.txt'), 'x');
  let next = await s.revise(await s.status()); assert.equal(next.status, 'approval_required', JSON.stringify(next));
  for (const text of [next.help, (await s.status()).help, s.chat('notice').at(-1).text]) assert.match(text, /late\.txt, src\/a\.txt/);
  assert.deepEqual([s.chat('notice').length, s.chat('notice')[0].taskId, s.chat('notice')[0].reason], [1, now.taskId, 'project_changed']);
  // Nothing new: nothing to tell. Documents this job wrote itself are not news either.
  next = await s.revise(next); assert.equal(next.help, undefined); assert.equal(s.chat('notice').length, 1);
  next = await s.revise(await s.approve(next)); assert.equal(next.stage, 'spec'); assert.equal(next.help, undefined); assert.equal(s.chat('notice').length, 1);
  // A hook that appears late is refused, not only named.
  writeFileSync(join(s.path, '.git/hooks/pre-commit'), 'x');
  const refused = await s.revise(next); assert.equal(refused.error, 'project_changed'); assert.match(refused.help, /\.git\/hooks/);
});
