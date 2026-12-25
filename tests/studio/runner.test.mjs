import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunner, roleChains } from '../../tools/studio/runner.mjs';
import { createLedger } from '../../tools/studio/ledger.mjs';

const strong = { id: 'strong', description: 'flagship coding', efforts: ['high'] };
const light = { id: 'light', description: 'fast economy coding', efforts: ['low'] };
const passed = { stopped: true, tokens: 5, result: { verdict: 'pass', edits: [] } };
const failed = (error, extra = {}) => ({ error, stopped: true, ...extra });

// `replies` maps a runtime to the answers of its successive runs; the last one repeats.
function setup(replies = {}, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-runner-'));
  const root = join(dir, 'project'); mkdirSync(root);
  const ledger = createLedger({ stateDir: join(dir, 'control') });
  const launches = [], events = [], sleeps = [], saves = [];
  const runner = createRunner({
    stateDir: join(dir, 'control'), ledger, fixture: true,
    configuration: async (runtime, { cached } = {}) => {
      const error = options.errors?.[runtime];
      if (error) throw new Error(error);
      return { verified: true, executable: process.execPath, cached,
        catalog: options.catalogs?.[runtime] ?? [strong], allowedModels: ['strong', 'light', 'sample'] };
    },
    runtimeAdapter: { launch: async (input) => {
      launches.push(input); input.onSpawn(process.pid);
      const answers = [replies[input.runtime] ?? passed].flat();
      return structuredClone(answers[Math.min(launches.filter((l) => l.runtime === input.runtime).length, answers.length) - 1]);
    } },
    sleep: options.sleep ?? (async (ms) => { sleeps.push(ms); }),
  });
  const state = options.state ?? {};
  const controller = new AbortController();
  const run = (fields = {}) => runner.runRole({
    role: 'coder', difficulty: 'high', risk: 'high', packet: { goal: 'g', constraints: ['c'] }, project: { id: 'p', root }, taskId: 't1', step: 0, label: 'Viết code',
    state, signal: controller.signal, save: () => saves.push(structuredClone(state)), onEvent: (type, event) => events.push({ type, runId: state.runId, ...event }), ...fields,
  });
  const order = () => launches.map((l) => l.runtime);
  return { root, ledger, launches, events, sleeps, saves, state, controller, run, order };
}
const outcome = (promise) => promise.then((r) => r.runtime, (error) => error.message);

test('AC-FAIL-01 every role follows its own fallback chain when each runtime runs out of quota', async () => {
  const quota = failed('quota_exhausted'), all = { agy: quota, claude: quota, codex: quota };
  const guided = ['agy', 'claude', 'codex'];
  for (const [role, difficulty, risk, expected] of [
    ['lead', 'high', 'high', guided], ['explorer', 'high', 'high', guided], ['qa', 'high', 'high', guided],
    ['reviewer', 'high', 'low', ['claude', 'codex']],
    ['coder', 'high', 'low', ['claude', 'codex', 'agy']], ['ui-designer', 'high', 'low', ['claude', 'codex', 'agy']],
    ['coder', 'high', 'medium', ['claude', 'codex']], ['ui-designer', 'high', 'high', ['claude', 'codex']],
    ['coder', 'low', 'low', guided], ['coder', 'low', 'high', guided],
  ]) {
    const s = setup(all);
    assert.equal(await outcome(s.run({ role, difficulty, risk })), 'fallback_unavailable');
    assert.deepEqual(s.order(), expected, [role, difficulty, risk].join());
    assert.deepEqual(s.events.filter((e) => e.type === 'failover').map((e) => [e.actor, e.previousRuntime, e.runtime, e.reason]),
      expected.slice(1).map((runtime, index) => [role, expected[index], runtime, 'quota_exhausted']));
  }
  assert.deepEqual(roleChains.map(({ role, runtime, lowDifficulty, chain, lowDifficultyChain }) => [role, runtime, chain[0], lowDifficulty, lowDifficultyChain?.[0]]), [
    ['lead', 'agy', 'agy', undefined, undefined], ['explorer', 'agy', 'agy', undefined, undefined], ['ui-designer', 'claude', 'claude', undefined, undefined],
    ['coder', 'claude', 'claude', 'agy', 'agy'], ['reviewer', 'claude', 'claude', undefined, undefined], ['qa', 'agy', 'agy', undefined, undefined]]);
});

test('AC-FAIL-01 AC-FAIL-03 a quota failure switches at once with the same packet and a new run id', async () => {
  const s = setup({ claude: failed('quota_exhausted') });
  assert.equal(await outcome(s.run()), 'codex');
  assert.deepEqual(s.order(), ['claude', 'codex']); assert.deepEqual(s.sleeps, []);
  assert.deepEqual(s.launches[1].packet, s.launches[0].packet);
  const [first, second] = s.events.filter((e) => e.type === 'started');
  assert.notEqual(first.runId, second.runId);
  const failover = s.events.find((e) => e.type === 'failover');
  assert.equal(failover.runId, second.runId); assert.equal(failover.requestedModel, 'strong');
  assert.deepEqual(s.state.skipRuntimes, [{ runtime: 'claude', reason: 'quota_exhausted' }]);
  assert.deepEqual(s.state.stepAttempts, {});
});

test('AC-FAIL-05 a rate limit waits and retries the same runtime three times before switching', async () => {
  const s = setup({ claude: failed('rate_limited') });
  assert.equal(await outcome(s.run()), 'codex');
  assert.deepEqual(s.order(), ['claude', 'claude', 'claude', 'claude', 'codex']);
  assert.deepEqual(s.sleeps, [15000, 30000, 60000]);
  const waits = s.events.filter((e) => e.type === 'wait');
  assert.deepEqual(waits.map((e) => [e.actor, e.runtime, e.reason, e.attempt]), [1, 2, 3].map((n) => ['coder', 'claude', 'rate_limited', n]));
  assert.ok(waits.every((e) => e.waitUntil > Date.now()));
  assert.ok(s.saves.some((saved) => saved.waitUntil === waits[0].waitUntil), 'the wait is checkpointed');
  assert.equal(s.state.waitUntil, undefined);
  assert.equal(s.events.find((e) => e.type === 'failover').reason, 'rate_limited');
  assert.equal(new Set(s.events.filter((e) => e.type === 'started').map((e) => e.runId)).size, 5);
});

test('AC-FAIL-05 the provider hint sets the wait, is capped at 120 seconds, and a recovered runtime keeps the step', async () => {
  const s = setup({ claude: [failed('rate_limited', { retryAfterMs: 5000 }), failed('rate_limited', { retryAfterMs: 999999 }), passed] });
  assert.equal(await outcome(s.run()), 'claude');
  assert.deepEqual(s.sleeps, [5000, 120000]);
  assert.equal(s.events.some((e) => e.type === 'failover'), false);
  assert.deepEqual(s.state.skipRuntimes, []);
});

test('AC-FAIL-05 AC-STU-04 an interrupt ends the wait immediately without another run', async () => {
  const { setTimeout: pause } = await import('node:timers/promises');
  const s = setup({ claude: failed('rate_limited') }, { sleep: (ms, signal) => pause(ms, undefined, { signal }) });
  const running = outcome(s.run()), start = Date.now();
  while (!s.events.some((e) => e.type === 'wait')) await pause(5);
  s.controller.abort();
  assert.equal(await running, 'interrupted');
  assert.ok(Date.now() - start < 3000); assert.deepEqual(s.order(), ['claude']);
  assert.equal(s.state.waitUntil, undefined); assert.equal(s.saves.at(-1).waitUntil, undefined);
});

test('AC-FAIL-02 every other failure stops on the same runtime', async () => {
  for (const error of ['login_required', 'timeout', 'api_unreachable', 'cli_config_invalid', 'stream_error', 'permission_denied', 'missing_cli']) {
    const s = setup({ claude: failed(error) });
    assert.equal(await outcome(s.run()), error); assert.deepEqual(s.order(), ['claude'], error);
    assert.equal(s.events.some((e) => e.type === 'failover'), false);
  }
  const s = setup({}, { errors: { claude: 'login_required' } });
  assert.equal(await outcome(s.run()), 'login_required'); assert.deepEqual(s.order(), []);
});

test('AC-STU-04 AC-FAIL-02 an API that cannot be reached names the tool that asked for it, also after another one was given up', async () => {
  const s = setup({ claude: failed('quota_exhausted'), codex: failed('api_unreachable') });
  const error = await s.run().catch((e) => e);
  assert.equal(error.message, 'api_unreachable');
  assert.deepEqual(error.attempts, [{ runtime: 'claude', reason: 'quota_exhausted' }, { runtime: 'codex', reason: 'api_unreachable' }]);
});

test('AC-FAIL-02 runtimes that cannot run are skipped, and running out reports every runtime with its reason', async () => {
  const skipped = setup({ claude: failed('quota_exhausted') }, { errors: { codex: 'login_required' } });
  assert.equal(await outcome(skipped.run({ risk: 'low' })), 'agy');
  assert.deepEqual(skipped.events.filter((e) => e.type === 'failover').map((e) => [e.previousRuntime, e.runtime]), [['claude', 'agy']]);
  const weak = setup({ claude: failed('quota_exhausted') }, { catalogs: { codex: [light] } });
  const error = await weak.run().catch((e) => e);
  assert.equal(error.message, 'fallback_unavailable');
  assert.deepEqual(error.attempts, [{ runtime: 'claude', reason: 'quota_exhausted' }, { runtime: 'codex', reason: 'no_model_candidate' }, { runtime: 'agy', reason: 'model_capability_required' }]);
  assert.match(error.help, /Claude Code.*Codex.*Antigravity/);
  const isolated = setup({ claude: failed('quota_exhausted') }, { errors: { codex: 'tool_isolation_unavailable' } });
  assert.equal((await isolated.run({ role: 'reviewer' }).catch((e) => e)).attempts.at(-1).reason, 'tool_isolation_unavailable');
});

test('AC-FAIL-03 an exhausted runtime is skipped for later roles and after a restart, while a new task starts fresh', async () => {
  const s = setup({ claude: failed('quota_exhausted') });
  await s.run();
  assert.equal(await outcome(s.run({ role: 'reviewer', step: 1 })), 'codex');
  assert.deepEqual(s.order(), ['claude', 'codex', 'codex']);
  assert.deepEqual(s.events.filter((e) => e.type === 'failover').map((e) => e.actor), ['coder', 'reviewer']);
  // Crash while Codex was running: the checkpoint already knows Claude was given up.
  const saved = s.saves.findLast((state) => state.stopped === false && state.skipRuntimes.length);
  const resumed = setup({}, { state: JSON.parse(JSON.stringify(saved)) });
  assert.equal(await outcome(resumed.run()), 'codex'); assert.deepEqual(resumed.order(), ['codex']);
  const fresh = setup();
  assert.equal(await outcome(fresh.run()), 'claude');
});

test('AC-FAIL-05 rate limit retries already used are not granted again after a restart', async () => {
  const s = setup({ claude: failed('rate_limited') }, { state: { stepAttempts: { 0: { rateRetries: 2 } } } });
  assert.equal(await outcome(s.run()), 'codex');
  assert.deepEqual(s.order(), ['claude', 'claude', 'codex']); assert.deepEqual(s.sleeps, [60000]);
});

test('AC-FAIL-03 AC-STU-03 a capability retry keeps its stronger-model requirement across a switch', async () => {
  const retry = { attempt: 2, capabilityGap: true, sideEffectsReviewed: true, remainingOnly: true, previous: { model: 'light' } };
  const both = { claude: [light, strong], codex: [light, strong] };
  const s = setup({ claude: failed('quota_exhausted') }, { catalogs: both });
  const result = await s.run({ retry });
  assert.equal(result.runtime, 'codex'); assert.equal(result.selection.model, 'strong');
  const none = setup({ claude: failed('quota_exhausted') }, { catalogs: { ...both, codex: [light] } });
  assert.equal(await outcome(none.run({ retry })), 'no_model_candidate');
});

test('AC-FAIL-02 security S10 a failed run that changed the project never moves to another runtime', async () => {
  for (const error of ['quota_exhausted', 'rate_limited']) {
    const s = setup({ claude: failed(error) });
    const verify = () => { throw new Error('project_changed'); };
    assert.equal(await outcome(s.run({ verify })), 'project_changed');
    assert.deepEqual(s.order(), ['claude']); assert.deepEqual(s.sleeps, []);
  }
  // Files edited during the wait are noticed before the next run.
  let edited = false;
  const s = setup({ claude: failed('rate_limited') }, { sleep: async () => { edited = true; } });
  assert.equal(await outcome(s.run({ verify: () => { if (edited) throw new Error('project_changed'); } })), 'project_changed');
  assert.deepEqual(s.order(), ['claude']);
});

test('AC-FAIL-02 a run whose process is not confirmed stopped is never followed by another one', async () => {
  const s = setup({ claude: failed('quota_exhausted', { stopped: false }) });
  assert.equal(await outcome(s.run()), 'quota_exhausted');
  assert.deepEqual(s.order(), ['claude']); assert.equal(s.state.stopped, false);
});

test('AC-BUD-01 AC-BUD-02 every run is recorded, limits stop the next run and an unverifiable limit warns once', async () => {
  const s = setup({ claude: [passed, failed('quota_exhausted', { tokens: 40 })], codex: { ...passed, tokens: undefined } });
  s.ledger.setLimit({ projectId: 'p', tokens: 100 });
  await s.run(); await s.run({ step: 1 });
  const { task } = s.ledger.usage({ id: 'p', root: s.root }, 't1');
  assert.deepEqual(task, { measured: 45, unmeasured: 1, byRuntime: { claude: { measured: 45, unmeasured: 0 }, codex: { measured: 0, unmeasured: 1 } } });
  const measured = s.events.find((e) => e.type === 'status' && e.tokens);
  assert.deepEqual([measured.actor, measured.runtime, measured.tokens, measured.reason], ['coder', 'claude', 40, 'quota_exhausted']);
  await s.run({ step: 2 }); await s.run({ step: 3 });
  assert.equal(s.events.filter((e) => e.reason === 'budget_unverifiable').length, 1);
  s.ledger.setLimit({ projectId: 'p', taskId: 't1', tokens: 45 });
  const before = s.launches.length;
  assert.equal(await outcome(s.run({ step: 4 })), 'budget_exhausted'); assert.equal(s.launches.length, before);
  // The limit is also checked between a failed run and the switch.
  const mid = setup({ claude: failed('quota_exhausted', { tokens: 40 }) });
  mid.ledger.setLimit({ projectId: 'p', tokens: 40 });
  assert.equal(await outcome(mid.run()), 'budget_exhausted'); assert.deepEqual(mid.order(), ['claude']);
});

test('AC-UX-03 AC-UX-06 every packet addresses the user as Sếp and started events carry goal, step and files', async () => {
  for (const role of ['lead', 'explorer', 'ui-designer', 'coder', 'reviewer', 'qa']) {
    const s = setup();
    await s.run({ role, goal: 'Thêm bộ lọc', files: ['a.txt'] });
    assert.ok(s.launches[0].packet.constraints.some((rule) => rule.includes('"Sếp"')), role);
    assert.equal(s.launches[0].packet.constraints[0], 'c');
    const started = s.events.find((e) => e.type === 'started');
    assert.deepEqual([started.actor, started.goal, started.step, started.files], [role, 'Thêm bộ lọc', 'Viết code', ['a.txt']]);
  }
});

test('AC-FAIL-02 fallback runtimes reuse a recent connection check while the primary runtime is checked afresh', async () => {
  const asked = [];
  const s = setup({ claude: failed('quota_exhausted') });
  const runner = createRunner({ stateDir: join(s.root, '..', 'control'), ledger: s.ledger, fixture: true,
    configuration: async (runtime, options) => { asked.push([runtime, options.cached]); return { verified: true, executable: process.execPath, catalog: [strong], allowedModels: ['strong'] }; },
    runtimeAdapter: { launch: async ({ runtime }) => (runtime === 'claude' ? failed('quota_exhausted') : passed) } });
  await runner.runRole({ role: 'coder', difficulty: 'high', risk: 'high', packet: {}, project: { id: 'p', root: s.root }, taskId: 't', step: 0, state: {}, signal: new AbortController().signal });
  assert.deepEqual(asked, [['claude', false], ['codex', true]]);
});

test('AC-FAIL-02 a run without an error and without an answer stops as a broken stream', async () => {
  const s = setup({ claude: { stopped: true } });
  assert.equal(await outcome(s.run()), 'stream_error'); assert.deepEqual(s.order(), ['claude']);
});

test('AC-BUD-02 a temporary folder that cannot be removed never loses the answer or its token count', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const { spawn } = await import('node:child_process');
  let child;
  const s = setup();
  const runner = createRunner({ stateDir: join(s.root, '..', 'control'), ledger: s.ledger, fixture: true,
    configuration: async () => ({ verified: true, executable: process.execPath, catalog: [strong], allowedModels: ['strong'] }),
    runtimeAdapter: { launch: async ({ cwd, onSpawn }) => {
      // On Windows a process working in the folder keeps it from being deleted.
      child = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1000)'], { cwd }); t.after(() => child.kill());
      await new Promise((resolve) => child.stdout.once('data', resolve));
      onSpawn(process.pid); return { ...passed, tokens: 1234 };
    } } });
  const state = {};
  const done = await runner.runRole({ role: 'coder', difficulty: 'high', risk: 'high', packet: {}, project: { id: 'p', root: s.root }, taskId: 't1', step: 0, state, signal: new AbortController().signal });
  assert.equal(done.runtime, 'claude'); assert.equal(state.stopped, true);
  assert.equal(s.ledger.usage({ id: 'p', root: s.root }).project.measured, 1234);
});

test('AC-FAIL-02 AC-FAIL-03 after Sếp continues, spent runtimes are asked again only when no other one can run, and once per press', async () => {
  const quota = failed('quota_exhausted'), spent = (...names) => names.map((runtime) => ({ runtime, reason: 'quota_exhausted' }));
  // Everything was spent and Claude has quota again. No switch is reported: Claude ran before as well. Codex gets its one
  // new chance when a later step needs it.
  const back = setup({}, { state: { skipRuntimes: spent('claude', 'codex'), retrySpent: true } });
  assert.equal(await outcome(back.run()), 'claude');
  assert.deepEqual(back.order(), ['claude']); assert.deepEqual(back.state.skipRuntimes, []);
  // The second one works again: that is a switch from the first.
  const second = setup({ claude: quota }, { state: { skipRuntimes: spent('claude', 'codex'), retrySpent: true } });
  assert.equal(await outcome(second.run()), 'codex');
  assert.deepEqual(second.events.filter((e) => e.type === 'failover').map((e) => [e.previousRuntime, e.runtime]), [['claude', 'codex']]);
  // One that is not spent goes first, and then the spent one is left alone.
  const other = setup({}, { state: { skipRuntimes: spent('claude'), retrySpent: true } });
  assert.equal(await outcome(other.run()), 'codex'); assert.deepEqual(other.order(), ['codex']);
  // No Codex on this computer: Claude would otherwise stay out for ever.
  const alone = setup({}, { errors: { codex: 'missing_cli' }, state: { skipRuntimes: spent('claude'), retrySpent: true } });
  assert.equal(await outcome(alone.run()), 'claude');
  // Still nothing: each is asked once, and the next step does not ask again by itself.
  const none = setup({ claude: quota, codex: quota }, { state: { skipRuntimes: spent('claude', 'codex'), retrySpent: true } });
  const error = await none.run().catch((failure) => failure);
  assert.equal(error.message, 'fallback_unavailable'); assert.match(error.help, /bấm Tiếp tục hoặc gửi lại yêu cầu sửa/); assert.doesNotMatch(error.help, /việc mới/);
  assert.deepEqual(error.attempts.map(({ runtime, reason }) => runtime + ':' + reason), ['claude:quota_exhausted', 'codex:quota_exhausted', 'agy:model_capability_required']);
  assert.deepEqual(none.order(), ['claude', 'codex']); assert.deepEqual(none.state.skipRuntimes, spent('claude', 'codex'));
  assert.equal(await outcome(none.run({ step: 1 })), 'fallback_unavailable'); assert.equal(none.launches.length, 2);
});
