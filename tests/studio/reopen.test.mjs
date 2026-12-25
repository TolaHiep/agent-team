// Studio is closed while a version waits for Sếp, and opened again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { phoneViews } from '../../tools/studio/remote.mjs';
import { host, outdated, stale, three } from './approvals-kit.mjs';

test('AC-DESK-04 AC-CHAT-05 a start or a gate that waited keeps waiting after a restart, under a new number', async () => {
  for (const stage of ['start', 'gate']) {
    const s = host(), before = await s.to(stage), launches = s.launches.length;
    s.reopen();
    const now = await s.status();
    assert.deepEqual([now.status, now.stage, now.taskId, now.decisions, now.error], ['approval_required', before.stage, before.taskId, three, undefined], stage + JSON.stringify(now));
    assert.notEqual(now.approvalId, before.approvalId); assert.equal(now.revision, before.revision + 1);
    outdated(await s.approve(before)); assert.equal(s.launches.length, launches, stage);
    // The one card in the chat follows the new number, so the button on the phone works as well.
    const cards = () => s.chat('status').filter((m) => m.state === 'awaiting_approval');
    await new Promise((r) => setTimeout(r, 50)); assert.deepEqual(cards().map((m) => [m.approvalId, m.revision]), [[now.approvalId, now.revision]], stage);
    const next = stage === 'start' ? await s.approve(now, {}, { scope: 'phone', deviceId: 'd' }) : await s.revise(now, 'Đổi nữa', {}, { scope: 'phone', deviceId: 'd' });
    assert.equal(next.stage, 'gate', JSON.stringify(next));
    s.reopen(); stale(await s.approve(now), stage === 'start' ? 'approve' : 'revise', 'phone');
  }
});

test('AC-UX-07 AC-REM-04 the message of a decision says whether it was taken on the computer or on the phone, also when it is written after a restart', async () => {
  const s = host(), phone = { scope: 'phone', deviceId: 'd' }, said = () => ['approval', 'revision_request', 'rejection'].flatMap((kind) => s.chat(kind).map((m) => [kind, m.scope]));
  let now = await s.revise(await s.to('spec'), 'Đổi cách ghi', {}, phone);
  now = await s.approve(now); await s.reject(now);
  const all = [['approval', 'desktop'], ['revision_request', 'phone'], ['rejection', 'desktop']];
  assert.deepEqual(said(), all);
  // Shown on the phone too, and nothing about which device it was.
  assert.deepEqual(phoneViews([]).message(s.chat('revision_request')[0]).scope, 'phone'); assert.ok(!JSON.stringify(s.chat('revision_request')).includes('deviceId'));
  // The words were lost with the chat: the record of decisions brings them back whole.
  s.reopen(() => unlinkSync(s.chatFile)); assert.deepEqual(said(), all);
});
