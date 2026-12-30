import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { sessionOf } from './session.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, label = read.toString()) {
  for (let i = 0; i < 400; i++) { const value = await read(); if (value) return value; await pause(30); }
  assert.fail('timeout: ' + label);
}

// The real server with the sample CLI, so packets, answers and events pass through real processes.
async function studio(t, options = {}) {
  const stateDir = options.stateDir ?? mkdtempSync(join(tmpdir(), 'studio-chat-http-'));
  const app = createStudioServer({ stateDir, fixture: true, projects: [{ id: 'demo' }, { id: 'other' }], ...options });
  await app.listen(0);
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  t.after(close);
  const request = (path, body, headers = {}) => fetch(app.origin + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: app.origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = await request('/api/bootstrap', app.bootstrap);
  const session = await sessionOf(login);
  const api = (path, body, headers) => request(path, body, { ...session, ...headers });
  const messages = async (projectId = 'demo') => (await (await api('/api/chat?projectId=' + projectId)).json()).messages;
  return { app, stateDir, close, request, api, messages,
    post: (body) => api('/api/chat', { projectId: 'demo', clientMessageId: randomUUID(), ...body }),
    wait: (match, projectId) => until(async () => (await messages(projectId)).find((m) => Object.entries(match).every(([key, value]) => m[key] === value)), JSON.stringify(match)),
    command: async (body) => (await api('/api/commands', { projectId: 'demo', requestId: randomUUID(), ...body })).json(),
    job: async (projectId = 'demo') => (await api('/api/job?projectId=' + projectId)).json(),
    // Collects the frames of one event stream until it is stopped.
    async stream(query) {
      const controller = new AbortController();
      const response = await fetch(app.origin + '/api/events?' + query, { headers: session, signal: controller.signal });
      const frames = [];
      const reading = (async () => {
        let text = '';
        try {
          for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
            text += chunk;
            for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
              const lines = text.slice(0, end).split('\n').filter((l) => !l.startsWith(':'));
              if (lines.length) frames.push(Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)])));
            }
          }
        } catch { /* Stopped by the test. */ }
      })();
      return { status: response.status, frames, chat: () => frames.filter((f) => f.event === 'chat').map((f) => JSON.parse(f.data)), stop: async () => { controller.abort(); await reading; } };
    },
  };
}

test('AC-CHAT-06 AC-STU-07 the chat API needs the session and the page itself, and takes only the four fields a page may send', async (t) => {
  const s = await studio(t);
  const body = { projectId: 'demo', clientMessageId: randomUUID(), text: 'Chào' };
  assert.equal((await s.request('/api/chat', body)).status, 401);
  assert.equal((await s.request('/api/chat?projectId=demo')).status, 401);
  assert.equal((await s.api('/api/chat', body, { Origin: 'https://evil.test' })).status, 403);
  assert.equal((await s.api('/api/chat', body, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  for (const extra of [{ kind: 'approval' }, { author: 'lead' }, { state: 'done' }, { mentions: ['coder'] }, { origin: { messageId: 'x' } }, { firstRole: 'coder' }, { taskId: 't' }])
    assert.equal((await s.post({ text: 'x', ...extra })).status, 400, JSON.stringify(extra));
  assert.equal((await s.api('/api/chat', null)).status, 400);
  for (const projectId of ['nope', '..', '../demo', 'demo/../../x', undefined, 5]) assert.equal((await s.api('/api/chat', { ...body, projectId })).status, 404, String(projectId));
  assert.equal((await s.api('/api/chat?projectId=..%2Fdemo')).status, 404);
  assert.deepEqual(await s.messages(), []);
  for (const query of ['limit=51', 'limit=0', 'limit=x', 'before=0', 'before=-1', 'before=a']) assert.equal((await s.api('/api/chat?projectId=demo&' + query)).status, 400, query);
});

test('AC-CHAT-06 8,000 Vietnamese characters fit, one more does not, and other request bodies keep their own limits', async (t) => {
  const s = await studio(t);
  const long = 'ữ'.repeat(7999) + '?';
  const accepted = await s.post({ text: long });
  assert.equal(accepted.status, 200); assert.equal((await accepted.json()).text, long);
  assert.equal((await s.post({ text: long + 'x' })).status, 400);
  assert.equal((await s.post({ text: 'x'.repeat(66000) })).status, 413);
  assert.equal((await s.request('/api/bootstrap', { sessionId: 'x'.repeat(17000), code: 'x' })).status, 413);
});

test('AC-CHAT-03 AC-CHAT-06 refused tags name the tag; the same id is answered from the store, other words get 409', async (t) => {
  const s = await studio(t);
  const wrong = await s.post({ text: '@codr sửa' });
  assert.equal(wrong.status, 422); assert.deepEqual(await wrong.json(), { error: 'invalid_mention', tags: ['codr'] });
  assert.deepEqual(await (await s.post({ text: '@seo viết' })).json(), { error: 'role_inactive', roles: ['seo'] });
  const clientMessageId = randomUUID();
  const [first, again] = await Promise.all([s.post({ text: 'Chào', clientMessageId }), s.post({ text: 'Chào', clientMessageId })]);
  const { messageId } = await first.json();
  assert.equal((await again.json()).messageId, messageId);
  const conflict = await s.post({ text: 'Khác', clientMessageId });
  assert.equal(conflict.status, 409); assert.equal((await conflict.json()).error, 'message_conflict');
  await s.wait({ kind: 'reply', state: 'done' });
  assert.equal((await s.messages()).length, 2);
});

test('AC-CHAT-02 AC-CHAT-05 a message is stored at once and answered through the sample CLI; projects never mix', async (t) => {
  const s = await studio(t);
  const sent = await (await s.post({ text: 'Dự án này làm gì?' })).json();
  assert.equal(sent.state, 'received');
  const reply = await s.wait({ kind: 'reply', state: 'done' });
  assert.equal(reply.author, 'lead'); assert.ok(reply.text); assert.equal(reply.replyTo, sent.messageId);
  assert.deepEqual(await s.messages('other'), []);
  await s.post({ text: '@explorer hỏi', projectId: 'other' });
  assert.equal((await s.wait({ kind: 'reply', state: 'done' }, 'other')).author, 'explorer');
  assert.equal((await s.messages()).length, 2);
  assert.ok(existsSync(join(s.stateDir, 'fixture-chat', 'demo.jsonl')));
});

test('AC-CHAT-06 AC-REM-04 the stream carries chat without touching event ids, resumes from chatAfter and never repeats a message version', async (t) => {
  const s = await studio(t);
  const live = await s.stream('projectId=demo&after=0&chatAfter=0');
  const other = await s.stream('projectId=other&after=0&chatAfter=0');
  const silent = await s.stream('projectId=demo&after=0');
  await s.post({ text: 'Chào' });
  await until(() => live.chat().some((m) => m.kind === 'reply' && m.state === 'done'));
  await until(() => live.chat().some((m) => m.kind === 'message' && m.state === 'done'));
  const versions = live.chat().map((m) => m.seq);
  assert.deepEqual(versions, [...new Set(versions)].sort((a, b) => a - b));
  assert.ok(live.frames.filter((f) => f.event === 'chat').every((f) => f.id === undefined));
  assert.deepEqual(live.frames.filter((f) => !f.event).map((f) => Number(f.id)), [1, 2]);
  assert.equal(silent.chat().length, 0); assert.equal(other.chat().length, 0);
  await live.stop(); await silent.stop(); await other.stop();
  // Offline while two messages change state: only their latest versions come back.
  const cursor = versions.at(-1);
  await s.post({ text: 'Tiếp' });
  await until(async () => (await s.messages()).filter((m) => m.state === 'done').length === 4);
  const back = await s.stream('projectId=demo&after=2&chatAfter=' + cursor);
  await until(() => back.chat().length === 2); await pause(80);
  assert.deepEqual(back.chat().map((m) => [m.kind, m.state]).sort(), [['message', 'done'], ['reply', 'done']]);
  await back.stop();
  for (const bad of ['-1', 'x', '1.5']) assert.equal((await s.api('/api/events?projectId=demo&chatAfter=' + bad)).status, 400);
});

test('AC-CHAT-06 security S9 more than 50 missed lines answer chat-gap instead of a long replay, and the stream goes on from there', async (t) => {
  const s = await studio(t);
  for (let i = 0; i < 10; i++) await s.post({ text: 'Tin ' + i });
  await until(async () => (await s.messages()).filter((m) => m.state === 'done').length === 20);
  const stream = await s.stream('projectId=demo&after=0&chatAfter=0');
  const gap = await until(() => stream.frames.find((f) => f.event === 'chat-gap'));
  const { seq } = JSON.parse(gap.data);
  assert.equal(seq, (await (await s.api('/api/chat?projectId=demo')).json()).seq); assert.equal(stream.chat().length, 0);
  await s.post({ text: 'Tin mới' });
  await until(() => stream.chat().some((m) => m.text === 'Tin mới'));
  assert.ok(stream.chat().every((m) => m.seq > seq));
  await stream.stop();
});

test('AC-CHAT-09 AC-CHAT-07 security S9 chat work passes the request approval on desktop and /api/job shows where it came from', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-chat-project-'));
  const s = await studio(t, { desktop: true, approval: 'step', projects: [], picker: async ({ nonce }) => ({ nonce, path }) });
  const { project } = await (await s.api('/api/projects/select', { mode: 'open' })).json();
  const post = (text) => s.api('/api/chat', { projectId: project.id, clientMessageId: randomUUID(), text });
  const sent = await (await post('@coder sửa result.txt')).json();
  const waiting = await s.wait({ state: 'awaiting_approval' }, project.id);
  let job = await s.job(project.id);
  assert.equal(job.stage, 'spec'); assert.equal(job.taskId, waiting.taskId);
  assert.deepEqual([job.origin.messageId, job.origin.text, job.origin.by, job.origin.label], [sent.messageId, '@coder sửa result.txt', 'coder', 'Coder đề xuất']);
  assert.equal(existsSync(join(path, 'result.txt')), false);
  for (let i = 0; i < 2; i++) {
    job = await until(async () => { const now = await s.job(project.id); return now.status === 'approval_required' && now; });
    await s.command({ projectId: project.id, action: 'approve', approvalId: job.approvalId, ...(job.revision ? { revision: job.revision } : {}), decision: 'approve' });
  }
  assert.ok(existsSync(join(path, 'result.txt')));
  assert.equal((await s.wait({ kind: 'status', gate: 'PASS' }, project.id)).state, 'done');
  assert.ok((await s.messages(project.id)).every((m) => m.state !== 'awaiting_approval'));
  assert.equal(JSON.stringify(await s.messages(project.id)).includes(JSON.stringify(path).slice(1, -1)), false);
});

test('AC-AUTO-01 AC-AUTO-02 on the desktop, work from the chat is approved once and the chat asks for nothing more', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-chat-project-'));
  const s = await studio(t, { desktop: true, projects: [], picker: async ({ nonce }) => ({ nonce, path }) });
  const { project } = await (await s.api('/api/projects/select', { mode: 'open' })).json();
  await s.api('/api/chat', { projectId: project.id, clientMessageId: randomUUID(), text: '@coder sửa result.txt' });
  await s.wait({ state: 'awaiting_approval' }, project.id);
  const job = await s.job(project.id);
  assert.deepEqual([job.stage, job.approvalMode], ['spec', 'once']);
  await s.command({ projectId: project.id, action: 'approve', approvalId: job.approvalId, approvalMode: 'once', revision: job.revision, decision: 'approve' });
  assert.equal((await s.wait({ kind: 'status', gate: 'PASS' }, project.id)).state, 'done');
  assert.ok(existsSync(join(path, 'result.txt')));
  assert.equal((await s.messages(project.id)).filter((m) => m.approvalId).length, 1);
});

test('AC-CHAT-08 AC-STU-02 the status read after the chat asks for an approval knows it, although no agent event tells of it', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-chat-project-'));
  let finish; const written = new Promise((resolve) => { finish = resolve; });
  // The clock stands still, so an answer kept by time alone would be kept for ever.
  const s = await studio(t, { desktop: true, projects: [], picker: async ({ nonce }) => ({ nonce, path }), now: () => 0,
    propose: async () => { await written; return { title: 'Demo', summary: 'Result', ac: ['AC-01: Result exists'], files: ['result.txt'], hasUI: false, testCommand: 'node --test' }; } });
  const { project } = await (await s.api('/api/projects/select', { mode: 'open' })).json();
  await s.post({ projectId: project.id, text: '@coder sửa result.txt' });
  await s.wait({ work: 'task', state: 'working' }, project.id);
  assert.equal((await s.job(project.id)).status, 'running');
  finish();
  const { approvalId } = await s.wait({ state: 'awaiting_approval' }, project.id);
  const job = await s.job(project.id);
  assert.deepEqual([job.status, job.approvalId], ['approval_required', approvalId]);
});

test('AC-CHAT-07 AC-CHAT-09 security S9 no request body can set the origin or the first agent, and a refusal carries its reason into the chat', async (t) => {
  const s = await studio(t);
  for (const extra of [{ origin: { firstRole: 'coder' } }, { firstRole: 'coder' }, { feedback: [] }, { intakeTaskId: 'x' }])
    assert.equal((await s.api('/api/commands', { action: 'dispatch', projectId: 'demo', requestId: 'r', goal: 'x', ...extra })).status, 400);
  const first = await s.command({ action: 'dispatch', goal: 'hello' });
  assert.equal(first.status, 'approval_required');
  const command = (body) => s.api('/api/commands', { projectId: 'demo', requestId: randomUUID(), taskId: first.taskId, approvalId: first.approvalId, ...body });
  for (const text of [undefined, '', '  ', 'x'.repeat(8001), 5]) assert.equal((await command({ action: 'revise', text })).status, 400, String(text).slice(0, 9));
  for (const note of [5, 'x'.repeat(8001)]) assert.equal((await command({ action: 'approve', decision: 'reject', note })).status, 400);
  assert.equal((await command({ action: 'approve', decision: 'approve', text: 'x' })).status, 400);
  assert.equal((await command({ action: 'interrupt', note: 'x' })).status, 400);
  const revised = await command({ action: 'revise', text: 'ữ'.repeat(8000) });
  assert.equal(revised.status, 200); assert.equal((await revised.json()).error, 'permission_denied');
  const job = await s.job(); assert.equal(job.approvalId, first.approvalId); assert.equal(job.origin, undefined);
  assert.deepEqual(await (await command({ action: 'approve', decision: 'reject', note: 'thôi' })).json(), { status: 'rejected', taskId: first.taskId });
  assert.equal((await s.wait({ kind: 'rejection' })).text, 'thôi'); assert.equal((await s.job()).status, 'idle');
});

test('AC-CHAT-08 the page can cancel and continue queued work over HTTP and sees the queue', async (t) => {
  const s = await studio(t);
  assert.deepEqual((await (await s.api('/api/chat?projectId=demo')).json()).queue, { items: [], limit: 10, paused: null });
  assert.equal((await s.job()).queue, undefined);
  await s.post({ text: 'sửa A' }); await s.wait({ state: 'awaiting_approval' });
  await s.post({ text: 'sửa B' }); const queued = await s.wait({ kind: 'assignment', state: 'queued' });
  const { queue } = await until(async () => { const job = await s.job(); return job.queue && job; });
  assert.deepEqual(queue.items, [{ taskId: queued.taskId, messageId: queued.messageId, role: 'coder', goal: 'sửa B' }]);
  assert.equal((await s.command({ action: 'cancel', taskId: queued.taskId })).status, 'cancelled');
  assert.equal((await s.command({ action: 'resume-queue' })).status, 'idle');
  assert.equal((await s.job()).status, 'approval_required');
});

test('AC-CHAT-10 AC-CHAT-05 security W5 W8 a hostile answer from the CLI stays plain text, masked, and starts nothing', async (t) => {
  const s = await studio(t);
  await s.post({ text: '@coder độc hại' });
  const reply = await s.wait({ kind: 'reply', state: 'done' });
  assert.match(reply.text, /@coder.*<img src=x onerror=alert\(1\)>/s); assert.match(reply.text, /\[đã ẩn\]/);
  await pause(150);
  assert.equal((await s.messages()).filter((m) => m.kind === 'assignment').length, 0); assert.equal((await s.job()).status, 'idle');
  const stored = readFileSync(join(s.stateDir, 'fixture-chat', 'demo.jsonl'), 'utf8');
  assert.doesNotMatch(stored, /ghp_|STDERR-NOISE|structured_output/);
});

test('AC-CHAT-04 AC-CHAT-06 AC-STU-04 history and refusals survive a restart; a turn cut off by closing is reported, not repeated', async (t) => {
  const s = await studio(t);
  const answered = await (await s.post({ text: 'Chào' })).json();
  await s.wait({ messageId: answered.messageId, state: 'done' });
  await s.post({ text: '@explorer slow' });
  await until(async () => (await s.messages()).some((m) => m.kind === 'reply' && m.state === 'working'));
  await s.close();
  assert.deepEqual(readdirSync(join(s.stateDir, 'fixture-chat', 'turns')), []);
  const next = await studio(t, { stateDir: s.stateDir });
  const messages = await next.messages();
  assert.equal(messages.length, 4); assert.equal(messages[0].text, 'Chào');
  assert.deepEqual(messages.slice(2).map((m) => [m.kind, m.state, m.reason]), [['message', 'failed', 'interrupted'], ['reply', 'failed', 'interrupted']]);
  assert.equal((await (await next.post({ text: 'Chào', clientMessageId: answered.clientMessageId })).json()).messageId, answered.messageId);
  await pause(150); assert.equal((await next.messages()).length, 4);
});

test('AC-CHAT-06 a damaged chat file does not stop Studio, and a server without a workflow has no chat', async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-chat-bad-'));
  const first = await studio(t, { stateDir }); await first.close();
  writeFileSync(join(stateDir, 'fixture-chat', 'demo.jsonl'), 'not json\n{"kind":1}\n');
  const s = await studio(t, { stateDir });
  assert.deepEqual(await s.messages(), []);
  const plain = await studio(t, { onCommand: async () => ({ status: 'idle' }) });
  assert.equal((await plain.post({ text: 'Chào' })).status, 404);
  assert.equal((await plain.api('/api/chat?projectId=demo')).status, 404);
});
