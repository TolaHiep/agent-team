// Two projects in one Studio: the waiting job of one never stops the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { desktop } from './live-kit.mjs';
import { assertFree } from '../../tools/lib/state.mjs';
import './windows.mjs';

const passed = (result, label) => assert.equal(result.status, 'completed', label + ' ' + JSON.stringify(result));

test('AC-DESK-04 AC-STU-03 two projects take turns at every approval, also across a restart, and both pass their own gate', async (t) => {
  const s = await desktop(t);
  assert.equal((await s.dispatch('a')).stage, 'spec'); assert.equal((await s.dispatch('b')).stage, 'spec');
  await s.approve('a'); // A waits for its start, B for its request.
  const ready = await s.approve('b'); assert.equal(ready.status, 'approval_required', JSON.stringify(ready));
  assert.equal((await s.approve('a')).stage, 'gate');
  assert.equal((await s.approve('b')).stage, 'gate');
  await s.reopen();
  passed(await s.approve('a'), 'a'); passed(await s.approve('b'), 'b');
  const [a, b] = ['a', 'b'].map(s.report);
  assert.deepEqual([a.decision, b.decision], ['PASS', 'PASS']); assert.notEqual(a.phaseId, b.phaseId);
});

test('AC-DESK-04 AC-STU-04 a second job of A still passes its gate after the request of B was approved meanwhile', async (t) => {
  const s = await desktop(t);
  await s.toGate('a'); passed(await s.approve('a'), 'a');
  const first = s.report('a').phaseId;
  await s.toGate('a', 'Sửa lần hai');
  await s.dispatch('b'); const ready = await s.approve('b'); assert.equal(ready.status, 'approval_required', JSON.stringify(ready));
  passed(await s.approve('a'), 'a again');
  // The PASS of the first job is not the PASS of the second.
  assert.notEqual(s.report('a').phaseId, first);
  assert.equal((await s.approve('b')).stage, 'gate'); passed(await s.approve('b'), 'b');
});

// Puts the workshop back the way versions until 24/12/2026 left it: one state for the whole session.
function oneState(s, name) {
  const dir = join(s.workshopRoot, '.state', 'sessions'), kept = readdirSync(dir).find((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')).project_path === s.paths[name]);
  const state = readFileSync(join(dir, kept), 'utf8');
  for (const file of readdirSync(dir)) unlinkSync(join(dir, file));
  writeFileSync(join(dir, s.sessionId + '.json'), state);
}
test('AC-DESK-04 AC-STU-04 a job left at its gate by the old shared state goes on by itself, also when that state had moved on to another project', async (t) => {
  const s = await desktop(t);
  await s.toGate('a'); await s.toGate('b');
  await s.reopen(() => oneState(s, 'b'));
  passed(await s.approve('a'), 'a'); passed(await s.approve('b'), 'b');
});

test('AC-STU-04 towards other sessions of the workshop a project is held from its approval until its job is over, and only then free', async (t) => {
  const s = await desktop(t, { names: ['a'] });
  const free = () => { try { assertFree(s.workshopRoot, s.paths.a, 'other'); return true; } catch { return false; } };
  await s.dispatch('a'); assert.equal(free(), true); await s.approve('a'); assert.equal(free(), false);
  assert.equal((await s.decide('a', await s.job('a'), 'reject')).status, 'rejected'); assert.equal(free(), true);
  // Another session took the project meanwhile: nothing starts here until it lets go.
  const dir = join(s.workshopRoot, '.state', 'sessions'), other = join(dir, 'other.json');
  await s.dispatch('a');
  writeFileSync(other, JSON.stringify({ project_path: s.paths.a, route: 'feature', phase: 4, phaseId: 'x' }));
  const refused = await s.approve('a'); assert.equal(refused.error, 'project_busy', JSON.stringify(refused)); assert.match(refused.help, /phiên khác của xưởng/);
  unlinkSync(other);
  assert.equal((await s.decide('a', await s.job('a'))).status, 'approval_required');
  assert.equal(free(), false);
});

test('AC-DESK-04 AC-MOB-01 the list of projects says which one waits for Sếp and which one has stopped', async (t) => {
  const s = await desktop(t, { names: ['a', 'b', 'c'] }), seen = async () => Object.fromEntries((await s.get('/api/projects')).projects.map(({ name, attention }) => [name, attention]));
  assert.deepEqual(await seen(), { a: null, b: null, c: null });
  await s.dispatch('a'); s.rules({ role: 'explorer', fail: 'broken' }); await s.dispatch('b'); await s.approve('b');
  assert.equal((await s.approve('b')).status, 'blocked');
  assert.deepEqual(await seen(), { a: 'approval', b: 'blocked', c: null });
  await s.decide('a', await s.job('a'), 'reject'); assert.equal((await seen()).a, null);
});

test('AC-STU-04 AC-DESK-04 a journal with a broken line in the middle costs only that line: Studio opens, says so once and keeps the original', async (t) => {
  const s = await desktop(t); await s.dispatch('a'); await s.dispatch('b');
  const dir = join(s.stateDir, 'live', s.sessionId), file = join(dir, s.ids.a + '.jsonl');
  const notices = async (name) => (await s.get('/api/chat?projectId=' + s.ids[name])).messages.filter(({ reason }) => reason === 'journal_damaged');
  let broken;
  await s.reopen(() => { const lines = readFileSync(file, 'utf8').split('\n'); lines[0] = lines[0].slice(0, 30); broken = lines.join('\n'); writeFileSync(file, broken); });
  assert.deepEqual([(await s.job('a')).status, (await s.job('b')).status], ['approval_required', 'approval_required']);
  assert.equal(readFileSync(join(dir, readdirSync(dir).find((name) => name.includes('.corrupt-'))), 'utf8'), broken);
  const [told, ...more] = await notices('a'); assert.match(told.text, /1 dòng/); assert.deepEqual([more, await notices('b')], [[], []]);
  await s.reopen(); assert.equal((await notices('a')).length, 1);
  assert.equal((await s.approve('a')).status, 'approval_required'); assert.equal((await s.approve('b')).status, 'approval_required');
});
