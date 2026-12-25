import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLedger } from '../../tools/studio/ledger.mjs';

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-ledger-'));
  const root = join(dir, 'project'); mkdirSync(root);
  const options = { stateDir: join(dir, 'control'), limitsFile: join(dir, 'intake', 'budgets.json') };
  return { dir, options, project: { id: 'p', root }, ledger: createLedger(options) };
};
const none = { measured: 0, unmeasured: 0, byRuntime: {} };

test('AC-BUD-02 measured and unmeasured turns stay apart per project, task and runtime, and survive restart', async () => {
  const { options, project, ledger } = setup();
  assert.deepEqual(ledger.usage(project, 't1'), { project: none, task: none });
  await ledger.record(project, 't1', 'claude', 100);
  await ledger.record(project, 't1', 'claude');
  await ledger.record(project, 't2', 'agy', 7);
  const expected = {
    project: { measured: 107, unmeasured: 1, byRuntime: { claude: { measured: 100, unmeasured: 1 }, agy: { measured: 7, unmeasured: 0 } } },
    task: { measured: 100, unmeasured: 1, byRuntime: { claude: { measured: 100, unmeasured: 1 } } },
  };
  assert.deepEqual(ledger.usage(project, 't1'), expected);
  assert.deepEqual(createLedger(options).usage(project, 't1'), expected);
  assert.equal(ledger.usage(project).task, null);
  assert.deepEqual(ledger.usage({ id: 'q', root: project.root + '-other' }).project, none);
});

test('AC-BUD-02 fifty simultaneous records keep an exact total on disk', async () => {
  const { options, project, ledger } = setup();
  await Promise.all(Array.from({ length: 50 }, (_, index) => ledger.record(project, 't' + (index % 3), index % 2 ? 'agy' : 'codex', index % 5 ? 10 : undefined)));
  for (const source of [ledger, createLedger(options)]) {
    const { project: total } = source.usage(project);
    assert.equal(total.measured, 400); assert.equal(total.unmeasured, 10);
  }
  assert.deepEqual(readdirSync(join(options.stateDir, 'usage')).filter((name) => !name.endsWith('.json')), []);
});

test('AC-BUD-01 project and task limits are independent, stop at the limit, can be cleared and survive restart', async () => {
  const { options, project, ledger } = setup();
  const check = (source, taskId) => { try { return source.check(project, taskId); } catch (error) { return error.message; } };
  assert.deepEqual(ledger.limits('p', 't1'), { project: null, task: null });
  await ledger.record(project, 't1', 'claude', 100);
  assert.deepEqual(check(ledger, 't1'), { unverifiable: false });
  ledger.setLimit({ projectId: 'p', taskId: 't1', tokens: 100 });
  assert.equal(check(ledger, 't1'), 'budget_exhausted');
  assert.deepEqual(check(ledger, 't2'), { unverifiable: false });
  ledger.setLimit({ projectId: 'p', tokens: 101 });
  const restarted = createLedger(options);
  assert.deepEqual(restarted.limits('p', 't1'), { project: 101, task: 100 });
  assert.equal(check(restarted, 't1'), 'budget_exhausted');
  restarted.setLimit({ projectId: 'p', taskId: 't1', tokens: null });
  assert.deepEqual(check(restarted, 't1'), { unverifiable: false });
  await restarted.record(project, 't2', 'agy', 1);
  assert.equal(check(restarted, 't1'), 'budget_exhausted');
  restarted.setLimit({ projectId: 'p', tokens: null });
  assert.deepEqual(createLedger(options).limits('p', 't1'), { project: null, task: null });
  for (const tokens of [0, -1, 1.5, '5', 1000000001, undefined]) assert.throws(() => ledger.setLimit({ projectId: 'p', tokens }), /permission_denied/, String(tokens));
});

test('AC-BUD-01 an unmeasured turn makes only the limits it touches unverifiable', async () => {
  const { project, ledger } = setup();
  await ledger.record(project, 't1', 'claude');
  assert.deepEqual(ledger.check(project, 't1'), { unverifiable: false });
  ledger.setLimit({ projectId: 'p', taskId: 't2', tokens: 10 });
  assert.deepEqual(ledger.check(project, 't2'), { unverifiable: false });
  ledger.setLimit({ projectId: 'p', tokens: 10 });
  assert.deepEqual(ledger.check(project, 't2'), { unverifiable: true });
});

test('AC-BUD-01 an old budgets.json keeps only its project limit; byte reservations are ignored', () => {
  const { dir, options, project } = setup();
  mkdirSync(join(dir, 'intake')); mkdirSync(options.stateDir);
  writeFileSync(options.limitsFile, JSON.stringify({ p: { task: 500, project: 1000 }, q: { task: 1, project: 2 } }));
  writeFileSync(join(options.stateDir, 'x.lock.budget.json'), '{"reserved":999999}');
  const ledger = createLedger(options);
  assert.deepEqual(ledger.limits('p', 't1'), { project: 1000, task: null });
  assert.deepEqual(ledger.check(project, 't1'), { unverifiable: false });
  ledger.setLimit({ projectId: 'p', taskId: 't1', tokens: 5 });
  assert.deepEqual(createLedger(options).limits('q'), { project: 2, task: null });
  assert.equal(readFileSync(join(options.stateDir, 'x.lock.budget.json'), 'utf8'), '{"reserved":999999}');
});

test('AC-BUD-01 unreadable limits or usage are set aside and never treated as a verified zero', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const { dir, options, project, ledger } = setup();
  await ledger.record(project, 't1', 'claude', 100);
  const usageDir = join(options.stateDir, 'usage'), [file] = readdirSync(usageDir);
  writeFileSync(join(usageDir, file), '{"project":');
  mkdirSync(join(dir, 'intake'));
  writeFileSync(options.limitsFile, '{"p":');
  const restarted = createLedger(options);
  assert.deepEqual(restarted.check(project, 't1'), { unverifiable: true });
  restarted.setLimit({ projectId: 'p', tokens: 50 });
  assert.deepEqual(restarted.check(project, 't1'), { unverifiable: true });
  assert.ok(readdirSync(usageDir).some((name) => name.includes('.corrupt-')));
  assert.ok(readdirSync(join(dir, 'intake')).some((name) => name.includes('.corrupt-')));
});

test('AC-BUD-01 a lost usage file or lost limits keep their warning on disk, per project, until that project is confirmed', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const { dir, options, project, ledger } = setup();
  const other = { id: 'q', root: join(dir, 'other') };
  ledger.setLimit({ projectId: 'p', tokens: 100 }); ledger.setLimit({ projectId: 'q', tokens: 100 });
  await ledger.record(project, 't1', 'claude', 99);
  const usageDir = join(options.stateDir, 'usage');
  writeFileSync(join(usageDir, readdirSync(usageDir)[0]), '{');
  let current = createLedger(options);
  assert.equal(current.check(project, 't1').unverifiable, true);
  await current.record(project, 't1', 'claude', 5);
  current = createLedger(options);
  assert.equal(current.check(project, 't1').unverifiable, true, 'still unverifiable after another restart');
  assert.equal(current.check(other, 't1').unverifiable, false);
  writeFileSync(options.limitsFile, '{');
  createLedger(options);
  current = createLedger(options);
  assert.equal(current.check(other, 't1').unverifiable, true, 'lost limits stay known after another restart');
  current.setLimit({ projectId: 'q', taskId: 't9', tokens: 5000 });
  assert.equal(current.check(other, 't1').unverifiable, true, 'a task limit does not confirm the project limit');
  current.setLimit({ projectId: 'p', tokens: 5000 });
  for (const source of [current, createLedger(options)]) {
    assert.equal(source.check(other, 't1').unverifiable, true, 'setting p says nothing about q');
    assert.deepEqual(source.limits('p'), { project: 5000, task: null });
  }
  current.setLimit({ projectId: 'q', tokens: null });
  assert.equal(createLedger(options).check(other, 't1').unverifiable, false);
});

test('AC-BUD-02 the same run id is counted once, also after a restart', async () => {
  const { options, project, ledger } = setup();
  await ledger.record(project, 't1', 'claude', 10, 'run-1');
  await ledger.record(project, 't1', 'claude', undefined, 'run-1');
  await createLedger(options).record(project, 't1', 'claude', undefined, 'run-1');
  const restarted = createLedger(options);
  await restarted.record(project, 't1', 'claude', undefined, 'run-2');
  assert.deepEqual(restarted.usage(project, 't1').task, { measured: 10, unmeasured: 1, byRuntime: { claude: { measured: 10, unmeasured: 1 } } });
});
