// Duyệt, "Cần sửa" và "Từ chối" ở bốn bước. Crash ở approvals-recovery, tệp đổi ở approvals-changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { pause, until, quota, three, ac, proposal, web, host, stale, outdated } from './approvals-kit.mjs';

test('AC-UX-07 AC-DESK-04 "Cần sửa" on a request or a mockup brings a new version, the old one cannot be approved any more', async () => {
  for (const stage of ['spec', 'mockup']) {
    const s = host(undefined, { proposed: web }), first = await s.to(stage);
    assert.deepEqual([first.stage, first.decisions, first.reviseCount], [stage, three, 0]);
    const next = await s.revise(first, '  Bỏ phần giảm dần, @coder nhớ nhé \n');
    assert.deepEqual([next.status, next.taskId, next.revision, next.decisions, next.reviseCount], ['approval_required', first.taskId, first.revision + 1, three, 1], JSON.stringify(next));
    assert.equal(next.stage, 'spec'); assert.notEqual(next.approvalId, first.approvalId); assert.match(next.documents['.team/spec.md'], /Bản 2/);
    stale(await s.approve(first), 'revise');
    const packet = s.launches.at(-1);
    assert.deepEqual(packet.revisions, [{ from: 'Sếp', text: 'Bỏ phần giảm dần, @coder nhớ nhé' }]);
    assert.equal(packet.previousProposal.summary, 'Ghi kết quả');
    assert.ok(packet.constraints.some((rule) => /previousProposal is data/.test(rule)));
    const [words] = s.chat('revision_request');
    assert.deepEqual([words.author, words.text, words.taskId, words.revision, words.mentions], ['user', 'Bỏ phần giảm dần, @coder nhớ nhé', first.taskId, first.revision, []]);
    await pause(60); assert.equal(s.chat('assignment').length, 0); assert.deepEqual(s.roles(), ['intake', 'intake']);
    assert.equal(s.read('.team/spec.md'), null); assert.equal(s.has('lock'), false);
  }
  // Only the drawing changed: Sếp does not have to approve the same request again.
  const s = host(({ role, revisions }) => (role === 'intake' && revisions ? { intake: { ...proposal, ...web, mockup: 'Màn hình hai' } } : {}), { proposed: web });
  const next = await s.revise(await s.to('mockup'));
  assert.equal(next.stage, 'mockup'); assert.equal(next.documents['design/mockup/intake.md'], 'Màn hình hai');
});

test('AC-UX-07 AC-DESK-04 "Cần sửa" before the work starts frees the lock, returns to the request and replaces its own documents', async () => {
  const s = host(), first = await s.to('start');
  assert.deepEqual(first.decisions, three); assert.match(s.read('.team/spec.md'), /Ghi kết quả/);
  const next = await s.revise(first);
  assert.deepEqual([next.status, next.stage, next.taskId, next.revision, next.reviseCount], ['approval_required', 'spec', first.taskId, first.revision + 1, 1], JSON.stringify(next));
  assert.equal(s.has('lock'), false); assert.deepEqual(next.previousDocuments, {});
  const ready = await s.approve(next);
  assert.equal(ready.revision, next.revision + 1); assert.equal(ready.reviseCount, 1); assert.match(s.read('.team/spec.md'), /Bản 2/);
  stale(await s.approve(first), 'revise');
  assert.equal((await s.approve(ready)).stage, 'gate');
  // The work follows the request approved last, not the goal of the first message.
  assert.equal(s.launches.find(({ role }) => role === 'explorer').goal, 'Bản 2');
});

test('AC-UX-07 AC-STU-03 "Cần sửa" at the gate inside the approved files runs coder, reviewer and QA again and asks for a new gate', async () => {
  const s = host(), first = await s.to('gate');
  assert.deepEqual(first.decisions, three); const before = s.launches.length;
  const next = await s.revise(first, 'Đổi chữ');
  assert.deepEqual([next.status, next.stage, next.revision, next.reviseCount, next.decisions], ['approval_required', 'gate', first.revision + 1, 1, three], JSON.stringify(next));
  assert.notEqual(next.approvalId, first.approvalId);
  assert.deepEqual(s.roles().slice(before), ['lead:revise', 'coder', 'reviewer', 'qa']); assert.equal(s.read('result.txt'), 'lần 2');
  const [lead, coder, reviewer] = s.launches.slice(before);
  assert.deepEqual(lead.revisions, [{ from: 'Sếp', text: 'Đổi chữ' }]); assert.equal(lead.previousWork.goal, 'Mục tiêu đầu'); assert.deepEqual(lead.permissions, ['read']);
  assert.deepEqual([coder.goal, coder.files, reviewer.goal], ['Mục tiêu mới', ['result.txt'], 'Mục tiêu mới']);
  for (const packet of [coder, reviewer]) assert.deepEqual(packet.revisions, [{ from: 'Sếp', text: 'Đổi chữ' }]);
  stale(await s.approve(first), 'revise');
});

test('AC-UX-07 security I16 the host decides the scope at the gate itself; anything beyond it goes back to approving the request', async () => {
  const cases = { 'file outside': { files: ['result.txt', 'other.txt'], scope: 'in' }, 'pinned test': { files: ['check.test.mjs'], scope: 'in' }, 'runner configuration': { files: ['package.json'] },
    'changed AC': { ac: ['AC-01: khác'] }, 'more AC': { ac: [...ac, 'AC-02: thêm'] }, 'AC not repeated': { ac: undefined }, 'no files': { files: [] }, 'files are no list': { files: 'result.txt' } };
  for (const [name, answer] of Object.entries(cases)) {
    const s = host(({ mode }) => (mode === 'revise' ? answer : {}), { proposed: { files: [...proposal.files, 'check.test.mjs', 'package.json'] }, files: { 'check.test.mjs': 'test', 'package.json': '{}' } });
    const first = await s.to('gate'), before = s.launches.length, next = await s.revise(first);
    assert.deepEqual([next.stage, next.status, next.revision], ['spec', 'approval_required', first.revision + 1], name + JSON.stringify(next));
    assert.deepEqual(s.roles().slice(before), ['lead:revise', 'intake'], name); assert.equal(s.has('lock'), false); assert.equal(s.read('result.txt'), 'lần 1');
    // The code already written stays and the next round starts from it.
    assert.equal((await s.approve(await s.approve(next))).stage, 'gate', name); assert.equal(s.read('result.txt'), 'lần 2');
  }
});

test('AC-CHAT-10 AC-UX-07 rounds between coder and reviewer are counted for the whole job, a test the job wrote itself stays editable', async () => {
  let reviews = 0;
  const files = ['result.txt', 'new.test.mjs'];
  const s = host(({ role, mode }) => (mode === 'revise' ? { files: ['result.txt', 'other.txt'] } : role === 'reviewer' && ++reviews < 4 ? { verdict: 'changes' }
    : role === 'coder' ? { edits: files.map((path) => ({ path, content: 'lượt ' + s.launches.length })) } : {}), { proposed: { files } });
  const next = await s.revise(await s.to('gate'));
  assert.equal(next.stage, 'spec', JSON.stringify(next)); reviews = 0;
  const stopped = await s.approve(await s.approve(next));
  assert.equal(stopped.error, 'revision_limit'); assert.equal(s.read('new.test.mjs'), 'lượt ' + (s.launches.length - 1));
});

test('AC-REM-04 AC-UX-07 of two decisions at the same moment one wins and runs once; the other learns which and from where', async () => {
  for (const stage of ['spec', 'mockup', 'start', 'gate']) for (const second of ['approve', 'revise', 'reject']) {
    const s = host(undefined, { proposed: stage === 'mockup' ? web : {} }), now = await s.to(stage), before = s.launches.length;
    const [won, lost] = await Promise.all([s.revise(now, 'Đổi', {}, { scope: 'phone', deviceId: 'd1' }), second === 'revise' ? s.revise(now, 'Khác') : second === 'approve' ? s.approve(now) : s.reject(now)]);
    assert.equal(won.status, 'approval_required', stage + second + JSON.stringify(won)); stale(lost, 'revise', 'phone');
    assert.deepEqual(s.roles().slice(before), stage === 'gate' ? ['lead:revise', 'coder', 'reviewer', 'qa'] : ['intake'], stage + second);
    assert.deepEqual([s.chat('revision_request').length, s.chat('approval').filter((m) => m.revision === now.revision).length, s.chat('rejection').length], [1, 0, 0]);
  }
  const s = host(), now = await s.to('start');
  const [won, lost] = await Promise.all([s.approve(now), s.approve(now, {}, { scope: 'phone', deviceId: 'd1' })]);
  assert.equal(won.stage, 'gate'); stale(lost, 'approve'); assert.equal(s.launches.filter(({ role }) => role === 'coder').length, 1);
});

test('AC-REM-04 AC-STU-04 the same request sent again gets the decision already taken, before and after a restart; other content or another device is a conflict', async () => {
  for (const stage of ['spec', 'start', 'gate']) for (const action of ['revise', 'approve', 'reject']) {
    if (stage === 'gate' && action === 'approve') continue; // Needs Docker.
    const s = host(), now = await s.to(stage), phone = { scope: 'phone', deviceId: 'd1' }, label = stage + action;
    const body = { ...s.bound(now), ...(action === 'revise' ? { action, text: 'Đổi' } : { action: 'approve', decision: action, note: 'Vậy nhé' }) };
    assert.equal((await s.command(body, phone)).error, undefined, label);
    const { status, taskId } = await s.status(), launches = s.launches.length;
    for (const restart of [false, true]) {
      if (restart) s.reopen();
      const again = await s.command(body, phone);
      assert.deepEqual([again.status, again.decision, again.revision, again.taskId], ['decided', action, now.revision, now.taskId], label);
      for (const [changed, context] of [[{ ...body, ...(action === 'revise' ? { text: 'Khác' } : { note: 'Khác' }) }, phone], [body, { scope: 'phone', deviceId: 'd2' }], [body, {}]])
        assert.equal((await s.command(changed, context)).error, 'request_conflict', label);
      await pause(30); assert.equal(s.launches.length, launches, label);
      const after = await s.status();
      // A lock found at the start of Studio is always a stopped job that Sếp has to continue.
      assert.deepEqual([restart && s.has('lock') ? status : after.status, after.taskId], [status, taskId], label);
    }
    assert.equal(s.chat({ approve: 'approval', revise: 'revision_request', reject: 'rejection' }[action]).filter((m) => m.revision === now.revision).length, 1, label);
  }
});

test('AC-UX-07 empty, blank or too long words and a wrong revision, task or decision change nothing', async () => {
  for (const stage of ['spec', 'start', 'gate']) {
    const s = host(), now = await s.to(stage), launches = s.launches.length;
    for (const text of [undefined, '', '  \n\t', 'x'.repeat(8001), 5]) assert.equal((await s.revise(now, undefined, { text })).error, 'permission_denied', stage);
    for (const wrong of [{ revision: now.revision + 1 }, { revision: undefined }, { taskId: 'other' }, { taskId: undefined }]) assert.equal((await s.revise(now, 'Đổi', wrong)).error, 'permission_denied', stage + JSON.stringify(wrong));
    for (const wrong of [{ revision: now.revision + 1 }, { taskId: 'other' }, { note: ' ' }, { decision: 'maybe' }]) assert.equal((await s.approve(now, wrong)).error, 'permission_denied', stage + JSON.stringify(wrong));
    outdated(await s.approve(now, { approvalId: randomUUID() }));
    const after = await s.status();
    assert.deepEqual([after.status, after.approvalId, after.revision, after.reviseCount], ['approval_required', now.approvalId, now.revision, 0], stage);
    assert.equal(s.launches.length, launches); assert.equal(s.chat('revision_request').length, 0);
    assert.equal((await s.revise(now, 'ữ'.repeat(8000))).status, 'approval_required', stage);
  }
});

test('AC-UX-07 AC-FAIL-02 a revision that fails leaves only "Cần sửa" and "Từ chối"; the sixth revision still runs', async () => {
  for (const stage of ['spec', 'start', 'gate']) {
    let failing = true;
    const s = host(({ mode, revisions }) => (failing && (mode === 'revise' || revisions) ? quota : {})), now = await s.to(stage);
    const failed = await s.revise(now, 'Đổi');
    assert.equal(failed.error, 'fallback_unavailable', stage); assert.ok(failed.help);
    for (const restart of [false, true]) {
      if (restart) s.reopen();
      const status = await s.status();
      assert.deepEqual([status.status, status.error, status.decisions, status.reviseCount], ['blocked', 'fallback_unavailable', ['revise', 'reject'], 1], stage + JSON.stringify(status));
      stale(await s.approve(now), 'revise');
      assert.equal((await s.approve(status)).error, 'permission_denied', stage);
      assert.equal((await s.command({ action: 'resume', runId: status.runId })).error, 'permission_denied', stage);
    }
    // The quota is back: asking again is enough.
    failing = false; s.reopen();
    let next = await s.status();
    for (let count = 2; count <= 6; count++) {
      next = await s.revise(next, 'Đổi lần ' + count);
      assert.deepEqual([next.status, next.reviseCount], ['approval_required', count], stage + JSON.stringify(next));
    }
    assert.equal(s.launches.filter(({ revisions }) => revisions).at(-1).revisions.length, 6);
  }
  // Refused as a schema error like the first proposal, and "Từ chối" ends the job.
  const s = host(({ role, revisions }) => (role === 'intake' && revisions ? { intake: { ...proposal, files: ['.team/spec.md'] } } : {}));
  assert.equal((await s.revise(await s.to('spec'))).error, 'permission_denied');
  assert.equal((await s.reject(await s.status())).status, 'rejected'); assert.equal((await s.status()).status, 'idle');
});

test('AC-UX-07 AC-STU-04 stopping a revision keeps the job, which can then be revised, refused or cancelled', async () => {
  for (const stage of ['spec', 'gate']) {
    let going = false;
    const s = host(({ mode, revisions }) => ((stage === 'gate' ? mode === 'revise' : revisions) ? new Promise(() => { going = true; }) : {})), now = await s.to(stage);
    const running = s.revise(now); await until(() => going);
    assert.equal((await s.status()).status, 'running');
    assert.equal((await s.command({ action: 'interrupt', taskId: now.taskId })).status, 'blocked');
    assert.equal((await running).error, 'interrupted');
    const status = await s.status();
    assert.deepEqual([status.status, status.decisions, status.canCancel], ['blocked', ['revise', 'reject'], true], stage);
    assert.equal((await s.command({ action: 'cancel', taskId: status.taskId, cancelId: status.cancelId })).status, 'cancelled', stage);
    assert.equal((await s.status()).status, 'idle');
  }
});

test('AC-STU-04 AC-UX-07 documents Sếp edited by hand are never overwritten', async () => {
  for (const [stage, edit] of [['start', '.team/spec.md'], ['gate', '.team/plan.md']]) {
    const s = host(({ mode }) => (mode === 'revise' ? { files: ['other.txt'] } : {})), now = await s.to(stage);
    const own = s.read(edit); writeFileSync(join(s.path, edit), 'Sếp tự sửa');
    // Nothing was decided: with the file put back everything goes on.
    assert.equal((await s.revise(now)).error, 'project_changed', stage); assert.equal(s.read(edit), 'Sếp tự sửa');
    assert.deepEqual([(await s.status()).approvalId, (await s.status()).decisions], [now.approvalId, three]);
    writeFileSync(join(s.path, edit), own); assert.equal((await s.revise(now)).status, 'approval_required', stage);
  }
  const s = host(), next = await s.revise(await s.to('start')), tasks = s.read('.team/tasks.md');
  writeFileSync(join(s.path, '.team/tasks.md'), 'Sếp tự sửa');
  for (const decide of [s.approve, s.revise]) { assert.equal((await decide(next)).error, 'project_changed'); assert.equal(s.read('.team/tasks.md'), 'Sếp tự sửa'); }
  assert.deepEqual((await s.status()).decisions, three);
  writeFileSync(join(s.path, '.team/tasks.md'), tasks); assert.equal((await s.revise(next)).status, 'approval_required');
  // Documents that were there before the job are never touched.
  const own = host(undefined, { files: { '.team/spec.md': 'Của dự án' } }), again = await own.revise(await own.to('start'));
  assert.deepEqual(again.previousDocuments, { '.team/spec.md': 'Của dự án' });
  await own.approve(again); assert.equal(own.read('.team/spec.md'), 'Của dự án'); assert.match(own.read('.team/tasks.md'), /Bản 2/);
});

test('AC-UX-07 "Từ chối" works with and without a reason at every stage, keeps every file, and the approval is a message too', async () => {
  for (const stage of ['spec', 'mockup', 'start', 'gate']) for (const note of [undefined, 'Để sau, @coder']) {
    const s = host(undefined, { proposed: stage === 'mockup' ? web : {} }), now = await s.to(stage), files = readdirSync(s.path), result = s.read('result.txt');
    const body = { action: 'approve', decision: 'reject', ...s.bound(now), ...(note ? { note } : {}) };
    assert.equal((await s.command(body)).status, 'rejected', stage); assert.equal((await s.status()).status, 'idle');
    assert.deepEqual(readdirSync(s.path), files); assert.equal(s.read('result.txt'), result);
    assert.deepEqual(s.chat('rejection').map((m) => [m.text, m.taskId, m.revision, m.mentions]), [[note ?? '', now.taskId, now.revision, []]]);
    s.reopen(); assert.equal((await s.command(body)).status, 'decided'); stale(await s.approve(now), 'reject');
    await pause(30); assert.equal(s.chat('rejection').length, 1); assert.equal(s.chat('assignment').length, 0);
  }
  const s = host(); await s.approve(await s.to('spec'), { note: 'Ổn' });
  assert.deepEqual(s.chat('approval').map((m) => [m.text, m.revision]), [['Ổn', 1]]);
});

test('AC-CHAT-09 AC-UX-07 the approval after a revision shows the words of Sếp and the new goal as proposed by Trưởng phòng', async () => {
  const s = host();
  const origin = { messageId: randomUUID(), text: 'Sắp xếp tăng dần', goal: 'Tăng và giảm dần', by: 'coder', firstRole: 'coder', label: 'Coder đề xuất' };
  let now = await s.command({ action: 'dispatch', goal: origin.goal }, { origin });
  assert.deepEqual((await s.status()).origin, origin);
  now = await s.revise(now, 'Bỏ giảm dần');
  assert.deepEqual((await s.status()).origin, { ...origin, goal: 'Bản 2', by: 'lead', label: 'Trưởng phòng đề xuất' });
  assert.deepEqual(s.launches.at(-1).request, { from: 'Sếp', messageId: origin.messageId, text: origin.text });
  now = await s.approve(await s.approve(now)); assert.equal(now.stage, 'gate');
  await s.revise(now, 'Đổi chữ');
  assert.deepEqual((await s.status()).origin, { ...origin, goal: 'Mục tiêu mới', by: 'lead', label: 'Trưởng phòng đề xuất' });
});

test('AC-UX-07 without the request step only what is possible is offered', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-approvals-plain-')), context = { sessionId: 's', store: { appendEvent() {} } };
  const flow = createWorkflow({ fixture: true, stateDir: join(root, 'state'), projects: [{ id: 'p', path: root, files: ['result.txt'] }] });
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'hello' }, context);
  assert.deepEqual([first.decisions, first.revision, first.reviseCount], [['approve', 'reject'], 1, 0]);
  assert.equal((await flow.command({ action: 'revise', projectId: 'p', taskId: first.taskId, approvalId: first.approvalId, revision: 1, text: 'Đổi', requestId: 'r' }, context)).error, 'permission_denied');
  assert.equal((await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, context)).status, 'completed');
});

test('AC-UX-07 AC-STU-09 the sample CLIs answer a revision too, before the work starts and at the gate', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-approvals-sample-')), path = join(root, 'p'), projects = [{ id: 'p', path }], context = { sessionId: 's', store: { appendEvent() {} } };
  mkdirSync(path);
  const workflow = createWorkflow({ fixture: true, stateDir: join(root, 'control'), projects });
  const intake = createIntake({ projects, stateDir: join(root, 'intake'), workflow, fixture: true });
  const command = (body) => intake.command({ projectId: 'p', requestId: randomUUID(), ...body }, context);
  const decide = ({ taskId, approvalId, revision }, body) => command({ taskId, approvalId, revision, ...body });
  const start = await decide(await command({ action: 'dispatch', goal: 'Thêm bộ lọc' }), { action: 'approve', decision: 'approve' });
  const next = await decide(start, { action: 'revise', text: 'Bỏ phần giảm dần' });
  assert.deepEqual([next.stage, next.proposal?.summary], ['spec', 'Bỏ phần giảm dần'], JSON.stringify(next));
  const cli = (text) => JSON.parse(spawnSync(process.execPath, [join(import.meta.dirname, '../fixtures/studio/cli.mjs'), 'agy'], { encoding: 'utf8',
    input: JSON.stringify({ role: 'lead', mode: 'revise', files: ['result.txt'], revisions: [{ from: 'Sếp', text }], approvedDocuments: { '.team/spec.md': '- AC-01 [P0]: có kết quả' } }) }).stdout).structured_output;
  assert.deepEqual(cli('Đổi chữ'), { verdict: 'pass', edits: [], goal: 'Đổi chữ', files: ['result.txt'], ac: ['AC-01: có kết quả'] });
  assert.deepEqual(cli('Thêm tệp mới').files, ['result.txt', 'new.txt']);
});

test('AC-UX-07 AC-MOB-01 the job lists what Sếp asked to change, in order, from the record of decisions and without the chat', async () => {
  const { phoneViews } = await import('../../tools/studio/remote.mjs');
  const s = host(({ mode }) => (mode === 'revise' ? { files: ['other.txt'] } : {})), asked = [], from = Date.now();
  let now = await s.to('spec'); assert.deepEqual(now.requests, []);
  const revise = async (text) => { asked.push([text.trim(), now.revision]); return s.revise(now, text); };
  const check = async (label) => {
    const { requests } = await s.status(); assert.deepEqual(requests.map((r) => [r.text, r.revision]), asked, label);
    assert.ok(requests.every((r, i) => r.at >= (requests[i - 1]?.at ?? from) && r.at <= Date.now() && Object.keys(r).length === 3), label);
  };
  now = await revise(' Đổi màu, @coder '); assert.equal(now.requests.length, 1); await check('spec');
  now = await s.approve(now); await check('start'); now = await revise('Bỏ phần ' + join(s.path, 'result.txt')); await check('back from start');
  now = await s.approve(await s.approve(now)); assert.equal(now.stage, 'gate'); assert.equal(now.requests.length, 2); await check('gate');
  // The phone gets the same words without the path of the project.
  const phone = phoneViews([s.path]).job(await s.status()).requests;
  assert.deepEqual(phone.map((r) => [r.text, r.revision]), [['Đổi màu, @coder', asked[0][1]], ['Bỏ phần result.txt', asked[1][1]]]); assert.ok(phone.every((r) => r.at > 0));
  now = await revise('ữ'.repeat(8000)); assert.equal(now.stage, 'spec');
  s.reopen(() => unlinkSync(s.chatFile)); await check('restart without the chat');
  // Another job starts with an empty list, and approvals or refusals are never in it.
  await s.reject(await s.status(), 'Thôi'); assert.equal((await s.status()).requests, undefined);
  assert.deepEqual((await s.to('spec')).requests, []);
});

test('AC-UX-07 only the last twenty requests of a job are listed, also while the next version is being written', async () => {
  let going = false;
  const s = host(({ revisions }) => (revisions?.length === 23 ? new Promise(() => { going = true; }) : {})); let now = await s.to('spec');
  for (let i = 1; i <= 22; i++) now = await s.revise(now, 'Lần ' + i);
  const list = async () => (await s.status()).requests.map(({ text }) => text), last = (n) => Array.from({ length: 20 }, (_, i) => 'Lần ' + (n - 19 + i));
  assert.deepEqual(await list(), last(22)); assert.equal(now.reviseCount, 22);
  const running = s.revise(now, 'Lần 23'); await until(() => going);
  assert.equal((await s.status()).status, 'running'); assert.deepEqual(await list(), last(23));
  await s.command({ action: 'interrupt', taskId: now.taskId }); await running;
});
