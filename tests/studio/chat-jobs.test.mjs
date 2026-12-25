// Chat: việc ghi, hàng đợi và góp ý cho việc đang chạy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pause, until, quota, host, assign, leadAssigns, proposal, writing } from './chat-kit.mjs';

test('AC-CHAT-09 AC-CHAT-04 security S9 work for a tagged coder waits for the approved request, keeps its origin and starts at that agent', async () => {
  const s = host(({ role, mode }) => (mode === 'chat' ? { intent: 'task', reply: 'Em nhận việc', goal: 'Thêm bộ lọc giá' } : role === 'coder' ? { summary: 'Đã thêm bộ lọc' } : {}));
  const sent = s.send('@coder thêm bộ lọc giá nhé');
  const waiting = await s.wait({ kind: 'status', state: 'awaiting_approval' });
  const assignment = s.find({ kind: 'assignment' });
  assert.deepEqual([assignment.author, assignment.text, assignment.work, assignment.state, assignment.taskId], ['coder', '@coder Thêm bộ lọc giá', 'task', 'delivered', waiting.taskId]);
  const status = await s.status();
  assert.equal(status.stage, 'spec'); assert.equal(status.taskId, waiting.taskId); assert.equal(waiting.approvalId, status.approvalId);
  const origin = { messageId: sent.messageId, text: '@coder thêm bộ lọc giá nhé', goal: 'Thêm bộ lọc giá', by: 'coder', firstRole: 'coder', label: 'Coder đề xuất' };
  assert.deepEqual(status.origin, origin);
  assert.equal(existsSync(join(s.path, 'result.txt')), false);
  const intake = s.launches.find((l) => l.role === 'intake').packet;
  assert.deepEqual(intake.request, { from: 'Sếp', messageId: sent.messageId, text: '@coder thêm bộ lọc giá nhé' });
  await s.approve();
  assert.deepEqual((await s.status()).origin, origin);
  assert.equal((await s.approve()).stage, 'gate');
  assert.deepEqual(s.launches.filter((l) => l.mode !== 'chat').map((l) => l.role), ['intake', 'coder', 'reviewer', 'qa']);
  assert.deepEqual(s.launches.find((l) => l.role === 'coder' && !l.mode).packet.plan.map((item) => [item.role, item.goal]), [['coder', 'Thêm bộ lọc giá']]);
  const done = await s.wait({ kind: 'status', author: 'coder', state: 'done' });
  assert.deepEqual([done.text, done.runtime, done.tokens, done.taskId], ['Đã thêm bộ lọc', 'claude', 5, waiting.taskId]);
  // Only the approval still open waits for Sếp; the two already given no longer do.
  await s.wait({ stage: 'gate', state: 'awaiting_approval' });
  assert.deepEqual(s.all().filter((m) => m.approvalId).map((m) => [m.stage, m.state]), [['spec', 'done'], ['start', 'done'], ['gate', 'awaiting_approval']]);
});

test('AC-CHAT-02 AC-CHAT-09 work given by Trưởng phòng runs the whole chain and names him as its author', async () => {
  const s = host(leadAssigns({ role: 'lead', kind: 'task', goal: 'Đổi màu nút' }));
  s.send('Đổi màu nút giúp anh');
  await s.wait({ kind: 'status', state: 'awaiting_approval' });
  const { origin } = await s.status();
  assert.deepEqual([origin.by, origin.label, origin.firstRole, origin.text], ['lead', 'Trưởng phòng đề xuất', 'lead', 'Đổi màu nút giúp anh']);
  await s.approve(); await s.approve();
  assert.deepEqual(s.launches.filter((l) => l.mode !== 'chat').map((l) => l.role), ['intake', 'lead', 'explorer', 'coder', 'reviewer', 'qa']);
});

test('AC-CHAT-04 feedback for the only running job waits, reaches the next step of that agent once, and counts as applied only when acknowledged', async () => {
  let release, s;
  const coderPackets = () => s.launches.filter((l) => l.role === 'coder' && !l.mode).map((l) => l.packet);
  s = host(async ({ role, mode, revision, feedback }) => {
    if (mode === 'chat') return role === 'lead' ? assign({ role: 'lead', kind: 'task', goal: 'Thêm bộ lọc' }) : { intent: 'feedback', reply: 'Em ghi nhận' };
    if (role === 'coder' && !revision) await new Promise((resolve) => { release = resolve; });
    // An id that was never handed over is ignored.
    if (role === 'coder' && revision) return { acknowledged: [randomUUID(), feedback[0].messageId] };
    return role === 'reviewer' && !revision ? { verdict: 'changes' } : {};
  });
  s.send('Thêm bộ lọc');
  await s.approve(); s.approve();
  await until(() => release);
  const { taskId } = await s.status();
  const sent = s.send('@coder nhớ làm tròn giá');
  const pending = await s.wait({ messageId: sent.messageId, state: 'pending_delivery' });
  assert.equal(pending.taskId, taskId); assert.deepEqual(pending.receipts, { coder: 'pending' });
  assert.equal(coderPackets()[0].feedback, undefined);
  release();
  const applied = await s.wait({ messageId: sent.messageId, state: 'done' });
  assert.deepEqual(applied.receipts, { coder: 'applied' });
  assert.deepEqual(coderPackets()[1].feedback, [{ messageId: sent.messageId, text: '@coder nhớ làm tròn giá' }]);
  assert.ok(s.lines().includes('"state":"delivered","taskId"') || s.lines().includes('{"coder":"delivered"}'));
  await until(async () => (await s.status()).stage === 'gate', 'gate');
  assert.equal(coderPackets().length, 2); assert.equal(s.intakes(), 1);
  // Agents' own words never travel as feedback, and later steps do not receive it again.
  assert.equal(s.launches.filter((l) => l.packet.feedback).length, 1);
});

test('AC-CHAT-04 feedback nobody acknowledges stays delivered; words bound to a cancelled job say so and start nothing', async () => {
  const s = host(({ role, mode }) => (mode === 'chat' ? (role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Thêm bộ lọc' }) : { intent: 'feedback', reply: 'Ghi nhận' }) : {}));
  s.send('Thêm bộ lọc');
  const waiting = await s.wait({ kind: 'status', state: 'awaiting_approval' });
  // Replying to a message of the job binds the words to it without asking a model.
  const bound = s.send('dùng màu xanh', { replyTo: waiting.messageId });
  await s.wait({ messageId: bound.messageId, state: 'pending_delivery', taskId: waiting.taskId });
  await s.approve(); await s.approve();
  assert.deepEqual(s.find({ messageId: bound.messageId }).receipts, { coder: 'delivered' });
  assert.equal(s.find({ messageId: bound.messageId }).state, 'delivered');
  const gate = await s.wait({ kind: 'status', state: 'awaiting_approval', stage: 'gate' });
  const after = s.send('lần sau thêm test', { replyTo: gate.messageId });
  await s.wait({ messageId: after.messageId, state: 'pending_delivery' });
  const launches = s.launches.length, now = await s.status();
  await s.command({ action: 'cancel', taskId: now.taskId, cancelId: now.cancelId });
  assert.equal((await s.wait({ messageId: after.messageId, state: 'failed' })).reason, 'interrupted');
  await pause(60); assert.equal(s.launches.length, launches);
});

test('AC-CHAT-04 feedback still waiting when the job has passed its gate continues as an ordinary message', async () => {
  const s = host(({ role, mode }) => (mode === 'chat' && role === 'lead' && !s.intakes() ? assign({ role: 'coder', kind: 'task', goal: 'Thêm' }) : {}));
  s.send('Thêm');
  await s.approve(); await s.approve();
  const gate = await s.wait({ state: 'awaiting_approval', stage: 'gate' });
  const late = s.send('lần sau thêm test', { replyTo: gate.messageId });
  await s.wait({ messageId: late.messageId, state: 'pending_delivery' });
  // The gate needs Docker, so its result is written here the way the workflow does it.
  const now = await s.status();
  s.chat.contextOf('p').store.appendEvent({ taskId: now.taskId, runId: now.runId, type: 'gate', actor: 'lead', gate: 'PASS' });
  await s.command({ action: 'cancel', taskId: now.taskId, cancelId: now.cancelId });
  const answered = await s.wait({ messageId: late.messageId, state: 'done' });
  assert.equal(answered.taskId, undefined); assert.equal(answered.receipts, undefined);
  assert.ok(s.find({ kind: 'reply', replyTo: late.messageId, state: 'done' })); assert.equal(s.intakes(), 1);
  assert.ok(s.find({ kind: 'status', gate: 'PASS', state: 'done' }));
});

test('AC-CHAT-04 feedback without a job, or with two, asks which one; the answer binds the original words', async () => {
  const s = host(({ role, mode }) => (mode !== 'chat' ? {} : role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc ' + s.chats().length }) : { intent: 'feedback', reply: 'Ghi nhận' }));
  const early = s.send('@coder nhớ viết gọn');
  const none = await s.wait({ author: 'coder', kind: 'notice' });
  assert.equal(none.replyTo, early.messageId); assert.match(none.text, /chưa có việc/);
  s.send('Việc A'); await s.wait({ kind: 'status', state: 'awaiting_approval' });
  s.send('Việc B'); await s.wait({ kind: 'assignment', state: 'queued' });
  const [first, second] = s.all().filter((m) => m.kind === 'assignment');
  const unclear = s.send('@coder dùng màu xanh');
  const ask = await s.wait({ kind: 'notice', replyTo: unclear.messageId });
  assert.equal(ask.reason, 'choose_task'); assert.ok(ask.text.includes(first.taskId.slice(0, 8)) && ask.text.includes(second.taskId.slice(0, 8)));
  const launches = s.launches.length;
  const choice = s.send('việc ' + second.taskId.slice(0, 8));
  const bound = await s.wait({ messageId: unclear.messageId, state: 'pending_delivery' });
  assert.equal(bound.taskId, second.taskId); assert.deepEqual(bound.receipts, { coder: 'pending' });
  await s.wait({ messageId: choice.messageId, state: 'done' });
  assert.equal(s.launches.length, launches); assert.equal(s.intakes(), 1);
});

test('AC-CHAT-08 AC-CHAT-09 a second job queues behind the write lane and starts by itself when the first one ends', async () => {
  const s = host(({ role, mode }) => (mode === 'chat' && role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc ' + s.chats().length }) : {}));
  s.send('Việc A'); await s.wait({ kind: 'status', state: 'awaiting_approval' });
  s.send('Việc B'); const queued = await s.wait({ kind: 'assignment', state: 'queued' });
  await pause(80); assert.equal(s.intakes(), 1);
  // It also survives a restart, because nothing of it has run.
  s.restart(); await pause(80); assert.equal(s.intakes(), 1); assert.equal(s.find({ messageId: queued.messageId }).state, 'queued');
  const status = await s.status();
  assert.equal(s.chat.page('p').queue.paused, 'restarted');
  // The approval got a new id by restarting; it is still the same request, so its message is updated instead of repeated.
  assert.deepEqual(s.all().filter((m) => m.approvalId).map((m) => [m.state, m.approvalId]), [['awaiting_approval', status.approvalId]]);
  await s.command({ action: 'approve', approvalId: status.approvalId, revision: status.revision, decision: 'reject' });
  // After a restart the queue waits for Sếp, who may be away, and says so once.
  await pause(150); assert.equal(s.intakes(), 1);
  s.restart(); await pause(80); assert.equal(s.intakes(), 1);
  assert.equal(s.all().filter((m) => m.reason === 'queue_paused').length, 1);
  assert.equal((await s.command({ action: 'resume-queue' })).status, 'resumed');
  await s.wait({ messageId: queued.messageId, state: 'delivered' });
  assert.equal(s.all().filter((m) => m.reason === 'queue_paused').length, 0); assert.ok(s.find({ kind: 'notice', reason: 'queue_resumed' }));
  const next = await s.wait({ kind: 'status', state: 'awaiting_approval' });
  assert.equal(next.taskId, queued.taskId); assert.equal((await s.status()).taskId, queued.taskId); assert.equal(s.intakes(), 2);
});

test('AC-CHAT-08 at most three read-only turns run at once per project; the fourth waits in line and holds no write lock', async () => {
  const waiting = [];
  const s = host(() => new Promise((resolve) => waiting.push(resolve)), { projectIds: ['p', 'other'] });
  for (let i = 0; i < 4; i++) s.send('@explorer câu ' + i);
  await until(() => waiting.length === 3); await pause(60);
  assert.equal(waiting.length, 3); assert.equal(s.all().filter((m) => m.kind === 'reply' && m.state === 'queued').length, 1);
  assert.equal((await s.status()).status, 'idle'); assert.deepEqual(readdirSync(join(s.directory, 'control')).filter((f) => f.endsWith('.lock')), []);
  // Another project has its own three.
  s.send('@explorer câu', { projectId: 'other' }); await until(() => waiting.length === 4);
  waiting[0]({}); await until(() => waiting.length === 5); assert.equal(s.peak, 4);
  for (const done of waiting) done({});
  await until(() => s.all().filter((m) => m.kind === 'reply' && m.state === 'done').length === 4);
  assert.equal(s.all('other').length, 2); assert.ok(s.all('other').every((m) => m.projectId === 'other'));
});

test('AC-FAIL-03 AC-FAIL-05 AC-BUD-02 AC-UX-05 a switch, a wait and an unmeasured limit show in the chat; talk between agents does not', async () => {
  let limited = 0, reviewed = 0;
  const s = host(({ role, mode }, runtime) => {
    if (mode === 'chat') return role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Sửa' }) : {};
    if (role === 'coder' && runtime === 'claude') return limited++ ? quota : { error: 'rate_limited', retryAfterMs: 1 };
    return { say: 'NÓI RIÊNG', summary: role === 'qa' ? 'Đã kiểm tra' : undefined, tokens: undefined, ...(role === 'reviewer' && !reviewed++ ? { verdict: 'changes' } : {}) };
  });
  s.send('Sửa'); await s.approve();
  await s.command({ action: 'set-budget', tokens: 1000000 });
  assert.equal((await s.approve()).stage, 'gate');
  const failover = await s.wait({ kind: 'failover', author: 'coder' });
  assert.deepEqual([failover.previousRuntime, failover.runtime, failover.reason], ['claude', 'codex', 'quota_exhausted']); assert.match(failover.text, /Claude Code.*Codex/);
  const wait = s.find({ kind: 'wait' });
  assert.ok(wait.waitUntil > 0); assert.equal(wait.state, 'done');
  assert.ok(s.find({ kind: 'notice', reason: 'budget_unverifiable' }));
  for (const type of ['talk', 'handoff', 'revision']) assert.ok(s.events(type).length, type);
  assert.doesNotMatch(s.lines(), /NÓI RIÊNG/);
  assert.equal(s.find({ kind: 'status', author: 'qa' }).text, 'Đã kiểm tra');
  assert.ok(s.all().every((m) => m.state !== 'working'));
  await s.wait({ stage: 'gate', state: 'awaiting_approval' });
  // Bridging the same journal again after a restart adds nothing.
  const ids = s.all().map((m) => m.messageId);
  s.restart(); await pause(80);
  assert.deepEqual(s.all().map((m) => m.messageId), ids);
  // A chat turn switches runtime the same way.
  const chat = host((_packet, runtime) => (runtime === 'agy' ? quota : {}));
  chat.send('Chào');
  assert.equal((await chat.wait({ kind: 'reply', state: 'done' })).runtime, 'claude');
  assert.equal(chat.all().filter((m) => m.kind === 'failover').length, 1);
});

test('AC-CHAT-06 AC-FAIL-02 work whose request cannot be written says which tools were tried and frees the lane for the next', async () => {
  let broken = true;
  const s = host(({ role, mode }) => (mode === 'chat' ? assign({ role: 'coder', kind: 'task', goal: 'Việc ' + s.chats().length }) : role === 'intake' && broken ? quota : {}));
  s.send('Việc A');
  const failed = await s.wait({ kind: 'assignment', state: 'failed' });
  assert.equal(failed.reason, 'fallback_unavailable');
  assert.match((await s.wait({ kind: 'notice', reason: 'fallback_unavailable' })).text, /Antigravity hết hạn mức.*gửi lại/);
  assert.equal((await s.status()).status, 'idle');
  broken = false; s.send('Việc B'); await s.wait({ state: 'awaiting_approval' });
});

test('AC-CHAT-09 a design task starts at UI Designer, and the coder still gets a plan made by the host', async () => {
  const s = host(({ mode }) => (mode === 'chat' ? { intent: 'task', reply: 'Nhận', goal: 'Vẽ lại nút' } : {}));
  s.send('@ui-designer vẽ lại nút');
  await s.approve(); assert.equal((await s.approve()).stage, 'gate');
  assert.deepEqual(s.launches.filter((l) => !l.mode).map((l) => l.role), ['intake', 'ui-designer', 'coder', 'reviewer', 'qa']);
});

test('AC-BUD-01 a reached project limit stops a chat turn before it starts, with the reason', async () => {
  const s = host();
  s.send('Một'); await s.wait({ kind: 'reply', state: 'done' });
  await s.command({ action: 'set-budget', tokens: 5 });
  const second = s.send('Hai');
  await s.wait({ kind: 'reply', replyTo: second.messageId, state: 'failed', reason: 'budget_exhausted' });
  assert.equal(s.launches.length, 1);
});

test('AC-CHAT-04 AC-STU-04 stopping a message or a queued job never touches the job that is running', async () => {
  const { s, approving, release } = await writing();
  const { taskId } = await s.status();
  // A message already answered.
  const answered = s.send('@explorer hỏi'); await s.wait({ messageId: answered.messageId, state: 'done' });
  assert.equal((await s.command({ action: 'interrupt', taskId: answered.messageId })).status, 'finished');
  // A message whose turn has not started.
  const early = s.send('@explorer hỏi');
  assert.equal((await s.command({ action: 'interrupt', taskId: early.messageId })).status, 'interrupted');
  const launches = s.launches.length;
  // Work waiting behind the running job, and an id nobody knows.
  s.send('Việc B'); const queued = await s.wait({ kind: 'assignment', state: 'queued' });
  assert.equal((await s.command({ action: 'interrupt', taskId: queued.taskId })).status, 'cancelled');
  assert.equal((await s.command({ action: 'interrupt', taskId: randomUUID() })).error, 'permission_denied');
  await pause(100);
  assert.deepEqual([(await s.status()).status, (await s.status()).taskId], ['running', taskId]);
  assert.deepEqual([s.find({ messageId: early.messageId }).state, s.find({ messageId: early.messageId }).reason], ['failed', 'interrupted']);
  assert.equal(s.all().filter((m) => m.kind === 'reply' && m.replyTo === early.messageId).length, 0); assert.equal(s.launches.length, launches + 1);
  assert.deepEqual([s.find({ messageId: queued.messageId }).state, s.find({ messageId: queued.messageId }).reason], ['failed', 'cancelled']);
  release(); assert.equal((await approving).stage, 'gate');
  // The job itself can still be stopped by its own id.
  const stop = await writing();
  assert.equal((await stop.s.command({ action: 'interrupt', taskId: (await stop.s.status()).taskId })).status, 'blocked');
  assert.equal((await stop.approving).error, 'interrupted');
});

test('AC-CHAT-08 AC-CHAT-04 a queued job can be cancelled with its feedback, and at most ten jobs wait per project', async () => {
  const s = host(({ role, mode }) => (mode === 'chat' && role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc' }) : {}));
  s.send('Giữ làn'); await s.wait({ state: 'awaiting_approval' });
  for (let i = 0; i < 10; i++) s.send('Việc ' + i);
  await until(() => s.chat.page('p').queue.items.length === 10);
  const eleventh = s.send('Việc 11'); const refused = await s.wait({ kind: 'notice', reason: 'queue_full' });
  assert.equal(refused.replyTo, eleventh.messageId); assert.match(refused.text, /10 việc/);
  const { items, limit, paused } = s.chat.page('p').queue;
  assert.equal(limit, 10); assert.equal(paused, null); assert.equal(items[3].goal, 'Việc'); assert.equal(items[3].role, 'coder');
  const words = s.send('nhớ viết test', { replyTo: items[3].messageId });
  await s.wait({ messageId: words.messageId, state: 'pending_delivery', taskId: items[3].taskId });
  assert.deepEqual(await s.command({ action: 'cancel', taskId: items[3].taskId }), { status: 'cancelled', taskId: items[3].taskId });
  await s.wait({ messageId: words.messageId, state: 'failed', reason: 'interrupted' });
  assert.equal(s.chat.page('p').queue.items.length, 9); assert.equal(s.intakes(), 1); assert.equal((await s.status()).stage, 'spec');
  assert.deepEqual((await s.status()).queue.items.length, 9);
});

test('AC-CHAT-08 AC-FAIL-02 a tool failure pauses the whole queue until Sếp continues it, other failures do not', async () => {
  let failure = { error: 'timeout' };
  const s = host(({ role, mode }) => (mode === 'chat' && role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc' }) : role === 'intake' ? failure : {}));
  const reject = async () => { const now = await until(async () => { const status = await s.status(); return status.approvalId && status; }); await s.command({ action: 'approve', approvalId: now.approvalId, revision: now.revision, decision: 'reject' }); };
  failure = {}; s.send('Giữ làn'); await s.wait({ state: 'awaiting_approval' });
  for (let i = 0; i < 4; i++) s.send('Việc ' + i);
  await until(() => s.chat.page('p').queue.items.length === 4);
  failure = { error: 'timeout' }; const before = s.intakes();
  await reject();
  const paused = await s.wait({ kind: 'notice', reason: 'queue_paused' });
  assert.match(paused.text, /3 việc/); await pause(150);
  assert.equal(s.intakes(), before + 1); assert.equal(s.chat.page('p').queue.paused, 'timeout');
  // An answer that is no usable request is not a tool problem: the next job may go on.
  failure = { intake: { title: 'sai' } };
  await s.command({ action: 'resume-queue' });
  await until(() => s.chat.page('p').queue.items.length === 0);
  await until(() => s.intakes() === before + 4); assert.equal(s.chat.page('p').queue.paused, null);
  assert.equal((await s.command({ action: 'resume-queue' })).status, 'idle');
});

test('AC-CHAT-06 AC-STU-04 a crash after a message has created work reports the work as waiting, not the message as failed', async () => {
  const s = host(({ role, mode }) => (mode !== 'chat' ? {} : role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'A' }) : role === 'coder' ? { intent: 'task', reply: 'ok', goal: 'B' } : new Promise(() => {})));
  s.send('A'); await s.wait({ state: 'awaiting_approval' });
  const sent = s.send('@coder @explorer làm B'); const queued = await s.wait({ kind: 'assignment', state: 'queued' });
  await s.wait({ author: 'explorer', kind: 'reply', state: 'working' });
  s.restart();
  assert.equal(s.find({ messageId: sent.messageId }).state, 'done'); assert.equal(s.find({ messageId: queued.messageId }).state, 'queued');
  assert.deepEqual([s.find({ author: 'explorer', kind: 'reply' }).state, s.find({ author: 'coder', kind: 'reply' }).state], ['failed', 'done']);
  const told = s.find({ kind: 'notice', replyTo: sent.messageId, reason: 'work_waiting' });
  assert.match(told.text, /vẫn đang chờ/); assert.ok(told.text.includes(queued.taskId.slice(0, 8)));
  // The request was finished but the chat had not noted it yet.
  const line = JSON.parse(s.lines().trim().split('\n').filter((l) => l.includes('"work":"task"')).at(0));
  appendFileSync(s.chatFile, JSON.stringify({ ...line, seq: 5000, state: 'working' }) + '\n');
  s.restart(); await s.wait({ messageId: line.messageId, state: 'delivered' });
});

test('AC-CHAT-04 when the job ends while Trưởng phòng is answering, his answer stays and only the hand-over is dropped', async () => {
  let release;
  const s = host(({ mode, message, jobs }) => (mode !== 'chat' ? {} : message.text === 'A' ? assign({ role: 'coder', kind: 'task', goal: 'x' })
    : new Promise((resolve) => { release = () => resolve({ reply: 'Đã đọc', assignments: [{ role: 'coder', kind: 'task', goal: 'g', taskId: jobs[0].taskId }, { role: 'explorer', kind: 'question', goal: 'xem giúp' }] }); })));
  s.send('A'); await s.wait({ state: 'awaiting_approval' });
  const sent = s.send('góp ý'); await until(() => release);
  const now = await s.status();
  await s.command({ action: 'approve', approvalId: now.approvalId, revision: now.revision, decision: 'reject' }); release();
  const reply = await s.wait({ author: 'lead', kind: 'reply', replyTo: sent.messageId, state: 'done' });
  assert.equal(reply.text, 'Đã đọc');
  assert.deepEqual(s.all().filter((m) => m.kind === 'assignment' && m.replyTo === sent.messageId).map((m) => m.work), ['question']);
  assert.match(s.find({ kind: 'notice', reason: 'job_ended' }).text, /đã kết thúc/); assert.equal(s.find({ messageId: sent.messageId }).receipts, undefined);
});

test('AC-CHAT-08 work goes back to the queue when another job takes the lane first', async () => {
  let taken = false;
  const s = host(({ mode }) => (mode === 'chat' ? assign({ role: 'coder', kind: 'task', goal: 'x' }) : {}),
    { around: async (body, next) => { if (body.action === 'dispatch' && !taken) { taken = true; await s.direct({ action: 'dispatch', goal: 'việc khác' }); } return next(); } });
  s.send('làm'); await until(() => taken);
  const queued = await s.wait({ kind: 'assignment', state: 'queued' });
  await s.wait({ state: 'awaiting_approval' }); const now = await s.status(); assert.notEqual(now.taskId, queued.taskId);
  await s.command({ action: 'approve', approvalId: now.approvalId, revision: now.revision, decision: 'reject' });
  await s.wait({ messageId: queued.messageId, state: 'delivered' }); assert.equal((await s.status()).taskId, queued.taskId);
});

test('AC-FAIL-01 AC-CHAT-08 files changed by a job do not stop a chat turn from moving to the next provider', async () => {
  for (const finished of [true, false]) {
    let answer;
    const { s, approving, release } = await writing((_packet, runtime) => (runtime === 'agy' ? new Promise((resolve) => { answer = () => resolve(quota); }) : {}));
    const sent = s.send('@explorer hỏi'); await until(() => answer);
    if (finished) { release(); assert.equal((await approving).stage, 'gate'); assert.equal(readFileSync(join(s.path, 'result.txt'), 'utf8'), 'round 0'); }
    else writeFileSync(join(s.path, 'result.txt'), 'coder đang ghi');
    answer();
    await s.wait({ messageId: sent.messageId, state: 'done' });
    assert.equal(s.find({ author: 'explorer', kind: 'reply' }).runtime, 'claude');
  }
});

test('AC-CHAT-08 AC-FAIL-02 a queue about to pause cannot start its next job in between', async () => {
  let failing = false, late = null;
  const s = host(({ role, mode }) => (mode === 'chat' && role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc' }) : role === 'intake' && failing ? { error: 'timeout' } : {}),
    // The reading asked for by the page answers at once, the one of the failed job a moment later.
    { around: async (body, next) => {
      const result = await next();
      if (body.action === 'dispatch' && result.error) { late = 0; s.chat.sync('p'); } else if (body.action === 'status' && late !== null && late++) await pause(100);
      return result;
    } });
  s.send('Giữ làn'); await s.wait({ state: 'awaiting_approval' });
  for (let i = 0; i < 3; i++) s.send('Việc ' + i);
  await until(() => s.chat.page('p').queue.items.length === 3);
  failing = true; const before = s.intakes(), now = await s.status();
  await s.command({ action: 'approve', approvalId: now.approvalId, revision: now.revision, decision: 'reject' });
  await s.wait({ kind: 'notice', reason: 'queue_paused' }); await pause(200);
  assert.equal(s.intakes(), before + 1); assert.equal(s.chat.page('p').queue.items.length, 2);
});

test('AC-CHAT-04 AC-STU-04 interrupting a job at the moment it leaves the queue says to try again, and trying again works', async () => {
  let hold, arrived = false;
  const s = host(({ role, mode }) => (mode === 'chat' ? (role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc' }) : {}) : new Promise(() => {})),
    { around: async (body, next) => { if (body.action === 'dispatch') { arrived = true; await new Promise((resolve) => { hold = resolve; }); } return next(); } });
  s.send('làm'); await until(() => arrived);
  const { taskId } = s.find({ kind: 'assignment' });
  const early = await s.command({ action: 'interrupt', taskId });
  assert.equal(early.error, 'task_starting'); assert.match(early.help, /thử lại/);
  assert.equal((await s.command({ action: 'interrupt', taskId: randomUUID() })).error, 'permission_denied');
  hold(); await until(() => s.intakes() === 1);
  assert.equal((await s.command({ action: 'interrupt', taskId })).status, 'blocked');
  await s.wait({ kind: 'assignment', state: 'failed', reason: 'interrupted' });
});

test('AC-CHAT-07 security Sếp reads in the chat which key file stopped a proposal, and joined emoji in an answer survive', async () => {
  const s = host((packet) => (packet.mode === 'chat' ? { ...assign({ role: 'coder', kind: 'task', goal: 'Việc' }), reply: 'Chào cả nhà 👨\u200d👩\nxin\u202e nhận\u{e0041}' } : packet.role === 'intake' ? { intake: { ...proposal, files: ['server.key'] } } : {}));
  s.send('Việc A');
  assert.match((await s.wait({ kind: 'notice', reason: 'permission_denied' })).text, /server\.key/);
  assert.equal(s.find({ kind: 'reply' }).text, 'Chào cả nhà 👨\u200d👩\nxin nhận');
});
