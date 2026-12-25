import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, appendFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const moduleUrl = new URL('../../tools/studio/events.mjs', import.meta.url);
async function setup() {
  const { createEventStore } = await import(moduleUrl);
  const file = join(mkdtempSync(join(tmpdir(), 'studio-events-')), 'events.jsonl');
  return { file, store: createEventStore({ file, projectId: 'demo', sessionId: 'session1' }) };
}
const event = { taskId: 'T01', runId: 'run1', type: 'started', actor: 'coder', runtime: 'claude' };

test('AC-STU-02 AC-STU-08 persists ordered events, deduplicates and resumes read-only', async () => {
  const { store, file } = await setup();
  const first = store.appendEvent({ ...event, eventId: 'e1' });
  assert.equal(first.seq, 1);
  assert.equal(store.appendEvent({ ...event, eventId: 'e1' }).seq, 1);
  store.appendEvent({ ...event, type: 'completed', tokens: 100 });
  const { createEventStore } = await import(moduleUrl);
  const reopened = createEventStore({ file, projectId: 'demo', sessionId: 'session1' });
  assert.equal(reopened.snapshot(1).events.length, 1);
  assert.deepEqual(reopened.snapshot().usage, { measuredTokens: { claude: 100 }, unmeasured: 0 });
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
});
test('AC-STU-08 distinct repeated states survive while event IDs deduplicate; inputs cannot mutate history', async () => {
  const { store } = await setup();
  const files = ['src/app.mjs'];
  store.appendEvent({ ...event, files });
  files[0] = '../secret';
  store.appendEvent({ ...event, type: 'blocked', reason: 'timeout' });
  store.appendEvent(event);
  assert.equal(store.snapshot().seq, 3);
  assert.deepEqual(store.snapshot().events[0].files, ['src/app.mjs']);
  store.appendEvent({ ...event, type: 'blocked', reason: 'timeout' });
  store.appendEvent(event);
  assert.equal(store.snapshot().seq, 5);
  const returned = store.appendEvent({ ...event, eventId: 'stable' });
  assert.equal(store.appendEvent({ ...event, eventId: 'stable' }).seq, returned.seq);
  assert.throws(() => store.appendEvent({ ...event, eventId: 'stable', type: 'completed' }), /event_id_conflict/);
});
test('AC-STU-07 rejects secret fields, wrong session and unconfirmed handoff', async () => {
  const { store } = await setup();
  for (const input of [{ ...event, prompt: 'secret' }, { ...event, sessionId: 'other' },
    { ...event, type: 'handoff', recipient: 'reviewer' }, { ...event, reason: 'arbitrary secret' },
    { ...event, files: ['../secret'] }]) assert.throws(() => store.appendEvent(input));
  const handoff = store.appendEvent({ ...event, type: 'handoff', recipient: 'reviewer', confirmed: true });
  assert.equal(handoff.recipient, 'reviewer');
  assert.equal(store.snapshot().events.length, 1);
});
test('AC-STU-08 separates unmeasured runs without inventing quota', async () => {
  const { store } = await setup();
  store.appendEvent(event);
  store.appendEvent({ ...event, type: 'completed' });
  store.appendEvent({ ...event, runId: 'run2', type: 'completed', tokens: 0 });
  assert.deepEqual(store.snapshot().usage, { measuredTokens: { claude: 0 }, unmeasured: 1 });
  assert.equal(store.snapshot().quota, null);
});

test('AC-STU-08 snapshot keeps approval events out of execution usage', async () => {
  const { store } = await setup();
  store.appendEvent({ ...event, runId: 'approval', type: 'approval' });
  store.appendEvent(event);
  const snapshot = store.snapshot();
  assert.equal(snapshot.events[0].type, 'approval');
  assert.deepEqual(snapshot.usage, { measuredTokens: {}, unmeasured: 1 });
});

test('AC-STU-08 blocked before launch does not count as unmeasured execution', async () => {
  const { store } = await setup();
  store.appendEvent({ ...event, type: 'blocked', reason: 'budget_exhausted' });
  store.appendEvent({ ...event, runId: 'handoff-only', type: 'handoff', recipient: 'reviewer', confirmed: true });
  assert.deepEqual(store.snapshot().usage, { measuredTokens: {}, unmeasured: 0 });
  store.appendEvent({ ...event, runId: 'launched' });
  store.appendEvent({ ...event, runId: 'launched', type: 'blocked', reason: 'timeout' });
  assert.equal(store.snapshot().usage.unmeasured, 1);
});

test('AC-STU-04 AC-STU-08 incomplete journal tail recovers without losing evidence or sequence', async () => {
  const { store, file } = await setup();
  store.appendEvent(event);
  appendFileSync(file, '{"eventId":"partial');
  const original = readFileSync(file, 'utf8');
  const { createEventStore } = await import(moduleUrl);
  const reopen = () => createEventStore({ file, projectId: 'demo', sessionId: 'session1' });
  const recovered = reopen();
  assert.equal(recovered.snapshot().seq, 1);
  recovered.appendEvent({ ...event, type: 'completed', tokens: 17 });
  assert.equal(reopen().snapshot().seq, 2);
  const backups = readdirSync(dirname(file)).filter((name) => name.includes('.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(dirname(file), backups[0]), 'utf8'), original);
});

test('AC-STU-04 AC-STU-07 a broken record in the middle is left out, numbers are never used again and an old session is not touched', async () => {
  const { store, file } = await setup();
  store.appendEvent(event); store.appendEvent({ ...event, runId: 'lost' }); store.appendEvent({ ...event, runId: 'kept' });
  const lines = readFileSync(file, 'utf8').split('\n'), { createEventStore } = await import(moduleUrl), { writeFileSync } = await import('node:fs');
  const open = (more) => createEventStore({ file, projectId: 'demo', sessionId: 'session1', ...more });
  // Not JSON, an unknown field, an older number: none of them may pass for an event.
  for (const bad of ['{broken}', JSON.stringify({ ...JSON.parse(lines[1]), prompt: 'x' }), lines[0]]) {
    const damaged = [lines[0], bad, lines[2], ''].join('\n'); writeFileSync(file, damaged);
    assert.throws(() => open({ readOnly: true })); assert.equal(readFileSync(file, 'utf8'), damaged);
    const recovered = open(); assert.equal(recovered.damaged, 1);
    assert.deepEqual(recovered.snapshot().events.map(({ seq, runId }) => [seq, runId]), [[1, event.runId], [3, 'kept']]);
    assert.equal(recovered.snapshot().seq, 3); assert.equal(recovered.snapshot(3).events.length, 0);
    assert.equal(recovered.appendEvent({ ...event, type: 'completed', tokens: 1 }).seq, 4);
    const again = open(); assert.equal(again.damaged, 0); assert.equal(again.snapshot().seq, 4); assert.equal(open({ readOnly: true }).snapshot().seq, 4);
  }
  assert.equal(readdirSync(dirname(file)).filter((name) => name.includes('.corrupt-')).length, 3);
});

test('AC-STU-04 AC-STU-07 operation errors retain safe reasons and log only stack locations', async (t) => {
  const { operationError, logOperationError } = await import(moduleUrl);
  const output = [];
  t.mock.method(process.stderr, 'write', (text) => { output.push(text); return true; });
  for (const reason of ['project_busy', 'project_changed', 'project_moved', 'gate_inputs_changed', 'symlink_unsupported', 'no_model_candidate', 'budget_required', 'model_catalog_required', 'api_unreachable', 'cli_config_invalid']) {
    assert.equal(operationError(new Error(reason)), reason);
  }
  const error = new Error('secret prompt and credential');
  error.stack = 'Error: secret prompt and credential\n    at execute (file:///private/project/tools/studio/workflow.mjs:421:3)';
  assert.equal(logOperationError(error), 'operation_failed');
  assert.match(output.join(''), /workflow\.mjs:421:3/);
  assert.doesNotMatch(output.join(''), /secret|credential|private/);
});

test('AC-STU-02 AC-STU-07 Unicode and spaced relative filenames survive events while Windows escapes fail', async () => {
  const { store } = await setup();
  const files = ['src/Dữ liệu (mới).mjs', 'My Folder/name+copy.txt'];
  store.appendEvent({ ...event, files });
  assert.deepEqual(store.snapshot().events[0].files, files);
  for (const path of ['C:/secret', 'file:stream', 'folder\\secret', '../secret', 'bad\nname', 'file?.txt']) {
    assert.throws(() => store.appendEvent({ ...event, files: [path] }));
  }
});

test('AC-STU-08 journal containing only an interrupted first write can append and reopen', async () => {
  const { file } = await setup();
  appendFileSync(file, '{');
  const { createEventStore } = await import(moduleUrl);
  const open = () => createEventStore({ file, projectId: 'demo', sessionId: 'session1' });
  open().appendEvent(event);
  assert.equal(open().snapshot().seq, 1);
});

test('AC-STU-08 valid final record without newline is separated before the next append', async () => {
  const { store, file } = await setup();
  const first = store.appendEvent(event);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(file, JSON.stringify(first));
  const { createEventStore } = await import(moduleUrl);
  const open = () => createEventStore({ file, projectId: 'demo', sessionId: 'session1' });
  open().appendEvent({ ...event, type: 'completed', tokens: 1 });
  assert.equal(open().snapshot().seq, 2);
});

test('AC-UX-05 AC-UX-06 display text is masked, cut and accepted only on its own event type', async () => {
  const { store, file } = await setup();
  const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  const started = store.appendEvent({ ...event, goal: 'Thêm bộ lọc\n' + secret, step: 'Viết code, lượt 2', files: ['a.txt'] });
  assert.equal(started.goal, 'Thêm bộ lọc [đã ẩn]'); assert.equal(started.step, 'Viết code, lượt 2');
  assert.equal(store.appendEvent({ ...event, goal: 'g'.repeat(500) }).goal.length, 200);
  assert.equal(store.appendEvent({ ...event, type: 'completed', summary: 's'.repeat(900) }).summary.length, 500);
  const talk = { taskId: 'T01', runId: 'run1', type: 'talk', actor: 'coder', recipient: 'reviewer', source: 'agent' };
  assert.equal(store.appendEvent({ ...talk, text: 't'.repeat(400) }).text.length, 280);
  assert.equal(store.appendEvent({ ...talk, text: '<img src=x onerror=1>' }).text, '<img src=x onerror=1>');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /ghp_/);
  const { seq } = store.snapshot();
  for (const input of [
    { ...talk, text: ' ' }, { ...talk, text: 5 }, { ...talk, text: 'x', source: 'user' }, { ...talk, text: 'x', source: undefined },
    { ...talk, text: 'x', recipient: 'coder' }, { ...talk, text: 'x', recipient: undefined }, { ...talk, text: 'x', actor: undefined },
    { ...event, text: 'x' }, { ...event, summary: 'x' }, { ...event, source: 'host' }, { ...event, type: 'completed', goal: 'x' }, { ...event, type: 'completed', step: 'x' },
    { ...event, type: 'blocked', reason: 'timeout', summary: 'x' }, { ...talk, text: 'x', goal: 'x' },
  ]) assert.throws(() => store.appendEvent(input), JSON.stringify(input));
  assert.equal(store.snapshot().seq, seq);
  const { createEventStore } = await import(moduleUrl);
  assert.equal(createEventStore({ file, projectId: 'demo', sessionId: 'session1' }).snapshot().seq, seq);
});

test('AC-FAIL-03 AC-FAIL-05 failover and wait events carry only their own bounded fields', async () => {
  const { store } = await setup();
  const failover = { taskId: 'T01', runId: 'run2', type: 'failover', actor: 'reviewer', previousRuntime: 'claude', runtime: 'codex', reason: 'quota_exhausted', requestedModel: 'sample' };
  const wait = { taskId: 'T01', runId: 'run1', type: 'wait', actor: 'coder', runtime: 'claude', reason: 'rate_limited', waitUntil: 1000, attempt: 1 };
  store.appendEvent(failover); store.appendEvent({ ...failover, reason: 'rate_limited' }); store.appendEvent(wait);
  for (const input of [
    { ...failover, reason: 'timeout' }, { ...failover, reason: undefined }, { ...failover, previousRuntime: undefined }, { ...failover, previousRuntime: 'codex' },
    { ...failover, previousRuntime: 'other' }, { ...failover, runtime: undefined }, { ...failover, actor: undefined }, { ...failover, waitUntil: 1 },
    { ...wait, waitUntil: undefined }, { ...wait, waitUntil: -1 }, { ...wait, attempt: 0 }, { ...wait, attempt: 4 }, { ...wait, reason: 'quota_exhausted' },
    { ...wait, runtime: undefined }, { ...wait, previousRuntime: 'agy' }, { ...event, waitUntil: 1 }, { ...event, attempt: 1 }, { ...event, previousRuntime: 'agy' },
  ]) assert.throws(() => store.appendEvent(input), JSON.stringify(input));
  store.appendEvent({ ...event, type: 'blocked', reason: 'fallback_unavailable' });
  store.appendEvent({ ...event, type: 'blocked', reason: 'revision_limit' });
  store.appendEvent({ ...event, type: 'status', reason: 'budget_unverifiable' });
  assert.equal(store.snapshot().seq, 6);
  assert.deepEqual(store.snapshot().usage, { measuredTokens: {}, unmeasured: 0 });
});

test('AC-UX-05 a journal written before display text existed is still readable', async () => {
  const { file } = await setup();
  const old = [
    { type: 'approval', actor: 'lead', reason: 'approval_required' }, { type: 'handoff', actor: 'lead', recipient: 'coder', confirmed: true, runtime: 'claude', requestedModel: 'sample' },
    { type: 'started', actor: 'coder', runtime: 'claude', requestedModel: 'sample' }, { type: 'completed', actor: 'coder', runtime: 'claude', tokens: 17, files: ['a.txt'] },
    { type: 'blocked', reason: 'budget_required' },
  ].map((fields, index) => ({ projectId: 'demo', sessionId: 'session1', eventId: 'e' + index, taskId: 'T01', runId: 'run1', ...fields, seq: index + 1, time: index }));
  appendFileSync(file, old.map((entry) => JSON.stringify(entry) + '\n').join(''));
  const { createEventStore } = await import(moduleUrl);
  assert.deepEqual(createEventStore({ file, projectId: 'demo', sessionId: 'session1', readOnly: true }).snapshot().events, old);
});

test('AC-STU-04 new operation reasons and module locations reach the log', async (t) => {
  const { operationError, logOperationError } = await import(moduleUrl);
  const output = [];
  t.mock.method(process.stderr, 'write', (text) => { output.push(text); return true; });
  for (const reason of ['rate_limited', 'fallback_unavailable', 'revision_limit', 'budget_unverifiable', 'codex_unified_exec'])
    assert.equal(operationError(new Error(reason)), reason);
  const error = new Error('x');
  error.stack = 'Error: x\n    at a (file:///p/runner.mjs:1:2)\n    at b (file:///p/ledger.mjs:3:4)\n    at c (file:///p/redact.mjs:5:6)\n    at d (file:///p/remote.mjs:7:8)\n    at e (file:///p/chat.mjs:9:1)\n    at f (file:///p/approvals.mjs:2:3)';
  logOperationError(error);
  assert.match(output.join(''), /runner\.mjs:1:2.*ledger\.mjs:3:4.*redact\.mjs:5:6.*remote\.mjs:7:8.*chat\.mjs:9:1.*approvals\.mjs:2:3/);
});

test("AC-UX-06 security I15 source is chat on the events of a chat turn and agent or host on talk, never mixed", async () => {
  const { createEventStore } = await import("../../tools/studio/events.mjs");
  const store = createEventStore({ file: join(mkdtempSync(join(tmpdir(), "studio-source-")), "e.jsonl"), projectId: "p", sessionId: "s" });
  const base = { taskId: "t", runId: "r", actor: "coder" };
  assert.equal(store.appendEvent({ ...base, type: "started", source: "chat" }).source, "chat");
  for (const event of [{ type: "started", source: "agent" }, { type: "completed", source: "host" }, { type: "completed", source: "boss" }, { type: "handoff", recipient: "qa", confirmed: true, source: "chat" }, { type: "talk", recipient: "lead", text: "x", source: "chat" }])
    assert.throws(() => store.appendEvent({ ...base, ...event }), undefined, JSON.stringify(event));
});
