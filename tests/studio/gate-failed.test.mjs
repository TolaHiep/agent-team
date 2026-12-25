// A gate that did not pass: Sếp sees which tests failed and sends the work back at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneViews } from '../../tools/studio/remote.mjs';
import { desktop } from './live-kit.mjs';
import './windows.mjs';

const wrong = { role: 'coder', times: 1, result: { edits: [{ path: 'gia.mjs', content: 'export const sapXep = (ds) => [...ds];\n' }] } };
test('AC-DESK-04 AC-UX-07 a failed gate names its tests, offers "Cần sửa" and passes after the revision, also across a restart', async (t) => {
  const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  const many = Array.from({ length: 12 }, (_, i) => `test('khoá ${secret} ca ${i}', () => assert.deepEqual(sapXep([2, 1]), [1, 2]));`).join('\n');
  const s = await desktop(t, { names: ['a'], files: { 'gia.mjs': 'export const sapXep = (ds) => ds;\n',
    'gia.test.mjs': `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sapXep } from './gia.mjs';\ntest('AC-01 giá tăng dần', () => assert.deepEqual(sapXep([3, 1, 2]), [1, 2, 3]));\n${many}\n` } });
  s.rules(wrong);
  const gate = await s.toGate('a'), failed = await s.approve('a');
  for (const answer of [failed, await s.job('a')]) {
    assert.deepEqual([answer.status, answer.error, answer.failedTests.length], ['blocked', 'gate_failed', 10], JSON.stringify(answer));
    assert.match(answer.failedTests[0], /AC-01 giá tăng dần/); assert.ok(!JSON.stringify(answer).includes(secret));
    assert.match(answer.help, /Cần sửa/); assert.doesNotMatch(answer.help, /Hu[ỷy]/);
  }
  const before = await s.job('a');
  assert.deepEqual(before.decisions, ['revise', 'reject']); assert.ok(before.revision > gate.revision);
  assert.deepEqual(phoneViews([]).job(before).failedTests, before.failedTests);
  assert.ok((await s.decide('a', before)).error, 'a version that failed its gate cannot be approved');
  await s.reopen();
  const now = await s.job('a');
  assert.deepEqual([now.status, now.decisions, now.failedTests, now.error], ['blocked', ['revise', 'reject'], before.failedTests, 'gate_failed']);
  const { taskId, approvalId, revision } = now, back = await s.command('a', { action: 'revise', taskId, approvalId, revision, text: 'Sửa cho đạt test' });
  assert.deepEqual([back.status, back.stage, back.failedTests], ['approval_required', 'gate', undefined], JSON.stringify(back));
  // Trưởng phòng gets the names as data, so "sửa cho đạt" means something.
  assert.deepEqual(s.runs().find(({ mode }) => mode === 'revise').packet.previousWork.failedTests, before.failedTests);
  assert.equal((await s.approve('a')).status, 'completed');
});

test('AC-DESK-04 a gate that failed can still be run again on the same files', async (t) => {
  const s = await desktop(t, { names: ['a'] }); s.rules(wrong);
  await s.toGate('a'); await s.approve('a');
  const again = await s.command('a', { action: 'resume', runId: (await s.job('a')).runId });
  assert.deepEqual([again.status, again.decisions], ['approval_required', ['approve', 'revise', 'reject']], JSON.stringify(again));
  assert.equal((await s.approve('a')).error, 'gate_failed');
});
