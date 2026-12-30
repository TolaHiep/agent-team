import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { selectRoute } from './routing.mjs';
import { logOperationError, operationError } from './events.mjs';
import { processIdentity } from './process-identity.mjs';
import { boss, roles } from './public/roster.mjs';
import { takeTurn } from './pace.mjs';

// Runtimes per role in the order they are tried, unless Sếp chose another one (settings.mjs). Roles outside this list are not
// run by Studio.
const guided = Object.freeze(['agy', 'claude', 'codex']);
const building = Object.freeze(['claude', 'codex', 'agy']);
export const chainEntry = (role, chain, lowDifficultyChain) => Object.freeze({ role, runtime: chain[0], chain,
  ...(lowDifficultyChain ? { lowDifficulty: lowDifficultyChain[0], lowDifficultyChain } : {}) });
export const roleChains = Object.freeze([
  chainEntry('lead', guided),
  chainEntry('explorer', guided),
  chainEntry('ui-designer', building),
  chainEntry('coder', building, guided),
  chainEntry('reviewer', Object.freeze(['claude', 'codex'])),
  chainEntry('qa', guided),
]);

// Minutes one run of a tool may take. Sếp can stop it at any time; waiting for a limit, checks and sign-in have limits of their own.
const chatMinutes = 5, roleMinutes = { lead: 8, explorer: 8, reviewer: 15, qa: 15, coder: 30, 'ui-designer': 30 };
const maxRateRetries = 3, maxWaitMs = 120000;
const defaultWaits = [15000, 30000, 60000];
const names = { agy: 'Antigravity', claude: 'Claude Code', codex: 'Codex' };
const causes = { quota_exhausted: 'hết hạn mức', rate_limited: 'bị giới hạn tạm thời nhiều lần', login_required: 'chưa đăng nhập',
  api_unreachable: 'không gọi được địa chỉ API', cli_config_invalid: 'cấu hình trên máy chưa dùng được', missing_cli: 'chưa cài', no_model_candidate: 'không có model phù hợp', model_catalog_required: 'chưa có danh mục model',
  model_capability_required: 'không đủ mức cho việc này', tool_isolation_unavailable: 'không chặn được công cụ' };

const labelOf = (role) => roles.find(({ id }) => id === role)?.label ?? role;
const bossRule = `The user is called "${boss}". Address the user as "${boss}" in every sentence written for the user, in Vietnamese.`;

// The result of a finished run in the shape of a `completed` event.
export const completedFields = ({ response, runtime, selection }) => ({
  runtime,
  requestedModel: selection.model,
  ...(response.tokens === undefined ? { reason: 'unmeasured' } : { tokens: response.tokens }),
  ...(response.actualModel ? { actualModel: response.actualModel, modelVerified: true } : {}),
});

// Runs one role step for workflow, intake and chat. `state` is the caller's checkpointed job: process tracking,
// runtimes given up and waits are written there and persisted through `save`, so a crash can always be reconciled.
// Only a quota or rate-limit failure moves on to the next runtime, with the same packet and a new run id;
// every other failure throws its reason. A runtime given up stays in skipRuntimes for the rest of the task, so no
// step tries it twice, not even after a restart. Only when Sếp continued the work (state.retrySpent) and no other runtime can
// run are the ones spent before asked again, once. Runtimes skipped for other reasons are checked again next time. Edits of a failed run never reach the caller.
// `chains` is a table or a function that answers with the one of now; it is read when a step begins.
export function createRunner({ chains = roleChains, stateDir, ledger, configuration, runtimeAdapter, fixture = false, fixtureScript,
  sleep = (ms, signal) => pause(ms, undefined, { signal }) }) {
  function chainFor(role, difficulty) {
    const item = (typeof chains === 'function' ? chains() : chains).find((candidate) => candidate.role === role) ?? { runtime: 'agy' };
    const low = difficulty === 'low' && item.lowDifficulty;
    const first = low || item.runtime;
    return [first, ...((low ? item.lowDifficultyChain : item.chain) ?? []).filter((runtime) => runtime !== first)];
  }

  // Counts the turn recorded in the checkpoint: after an answer, or as unmeasured when a crash cut it off.
  async function settle({ project, taskId, state, tokens }) {
    if (!state.pendingRun) return;
    const { runId, runtime } = state.pendingRun;
    await ledger.record(project, taskId, runtime, tokens, runId);
    delete state.pendingRun;
  }

  async function runRole({ role, difficulty, risk, packet, project, taskId, step, label, goal, files, state, signal, retry,
    save = () => {}, live = () => true, verify = () => {}, onSelect = () => {}, onEvent = () => {} }) {
    const chain = chainFor(role, difficulty);
    const minutes = packet.mode === 'chat' ? chatMinutes : roleMinutes[role], timeoutMs = minutes * 60000;
    const progress = (state.stepAttempts ??= {})[step] ??= { rateRetries: 0 };
    state.skipRuntimes ??= [];
    await settle({ project, taskId, state });
    state.runId = randomUUID();
    const work = { ...packet, constraints: [...(packet.constraints ?? []), bossRule] };
    const attempts = [], before = state.skipRuntimes.map(({ runtime }) => runtime);
    let from = null, launched = false, again = false;

    const checkBudget = () => {
      if (ledger.check(project, taskId).unverifiable && !state.budgetWarned) {
        state.budgetWarned = true;
        onEvent('status', { actor: role, reason: 'budget_unverifiable' });
      }
    };
    const interrupted = () => { if (signal.aborted) throw new Error('interrupted'); };

    async function launchOnce(runtime, config, selection) {
      const authDir = config.authDir ?? join(stateDir, 'auth', runtime);
      mkdirSync(authDir, { recursive: true });
      let cwd, response;
      try {
        // Three agents often start at the same moment, and each start is a few programs and files.
        await takeTurn();
        interrupted();
        launched = true;
        // Children created before processSince cannot belong to the run (PID reuse after a crash or reboot).
        Object.assign(state, { stopped: false, processTracked: true, processPending: true, processPid: null, processSince: Date.now() });
        delete state.processIdentity; delete state.processSeenAt;
        save();
        cwd = mkdtempSync(join(tmpdir(), 'studio-run-'));
        response = await runtimeAdapter.launch({ runtime, fixture, fixtureScript, executable: config.executable, cliScript: config.cliScript,
          cwd, model: selection.model, packet: work, authEnv: config.authEnv, authDir,
          customApi: config.customApi, providerArgs: config.providerArgs, signal, timeoutMs,
          onSpawn: (pid) => {
            state.pendingRun = { runId: state.runId, runtime };
            state.processPid = pid; state.processSeenAt = Date.now(); state.processPending = false; save();
            onEvent('started', { actor: role, runtime, requestedModel: selection.model, goal, step: label, files });
            // Recorded asynchronously; until known, the creation time against processSeenAt detects a reused PID.
            if (!fixture) takeTurn().then(() => processIdentity(pid)).then((identity) => {
              if (identity && state.processPid === pid && live()) { state.processIdentity = identity; save(); }
            }).catch(logOperationError);
          } });
      } finally {
        if (response && !response.error) state.pendingRun ??= { runId: state.runId, runtime };
        await settle({ project, taskId, state, tokens: response?.tokens });
        // The folder goes only once the CLI tree is confirmed stopped; one that stays behind is no reason to lose the answer.
        if (cwd && response?.stopped) try { rmSync(cwd, { recursive: true }); } catch (error) { logOperationError(error); }
      }
      state.stopped = response.stopped === true; state.processPending = false;
      const error = response.error ?? (response.result ? undefined : 'stream_error');
      const recoverable = state.stopped && ['quota_exhausted', 'rate_limited'].includes(error);
      // Compared before the checkpoint is rewritten, so a run that touched the checkpoint is noticed too.
      if (recoverable && !signal.aborted) await verify();
      save();
      if (error && response.tokens !== undefined)
        onEvent('status', { actor: role, runtime, requestedModel: selection.model, tokens: response.tokens, reason: operationError(new Error(error)) });
      // An interrupt that arrived while the CLI was answering wins over its result.
      interrupted();
      if (!error) return { response };
      if (error === 'timeout') throw Object.assign(new Error(error), { help: `${labelOf(role)} chạy quá ${minutes} phút nên lượt này đã dừng. ${boss} thử lại, hoặc chia việc nhỏ hơn.` });
      // Which tool it was, for the words Sếp reads: the address belongs to that tool.
      if (error === 'api_unreachable') throw Object.assign(new Error(error), { attempts: [...attempts, { runtime, reason: error }] });
      if (!recoverable) throw new Error(error);
      return { error, retryAfterMs: response.retryAfterMs };
    }

    async function waitForRateLimit(runtime, selection, hint) {
      const ms = Math.min(Number.isSafeInteger(hint) && hint >= 0 ? hint : defaultWaits[progress.rateRetries], maxWaitMs);
      state.waitUntil = Date.now() + ms;
      progress.rateRetries++;
      save();
      onEvent('wait', { actor: role, runtime, requestedModel: selection.model, reason: 'rate_limited', waitUntil: state.waitUntil, attempt: progress.rateRetries });
      try { await sleep(ms, signal); } catch (error) { if (!signal.aborted) throw error; } finally { delete state.waitUntil; save(); }
      interrupted();
      await verify();
    }

    // The finished step, or nothing when this runtime cannot do it.
    async function tryRuntime(index, runtime) {
      const spent = state.skipRuntimes.find((item) => item.runtime === runtime);
      if (spent) { from = spent; attempts.push(spent); return; }
      if (index && runtime === 'agy' && risk !== 'low' && ['coder', 'ui-designer'].includes(role)) {
        attempts.push({ runtime, reason: 'model_capability_required' }); return;
      }
      interrupted();
      checkBudget();
      let config, selection;
      try {
        config = await configuration(runtime, { cached: index > 0 });
        selection = await selectRoute({ runtime, config, retry, first: !index, task: { id: taskId, role, difficulty, risk, context: 'short' } });
      } catch (error) {
        // The primary runtime reports its problem and stops, unless it only lacks a stronger model for the rest of the work.
        // A fallback that cannot run is skipped.
        if (!index && !(retry && error.message === 'no_model_candidate')) throw error;
        attempts.push({ runtime, reason: operationError(error) }); return;
      }
      if (launched) state.runId = randomUUID();
      onSelect({ runtime, selection, switched: again || from !== null });
      save();
      if (from) onEvent('failover', { actor: role, previousRuntime: from.runtime, runtime, reason: from.reason, requestedModel: selection.model });
      let run = await launchOnce(runtime, config, selection);
      while (run.error === 'rate_limited' && progress.rateRetries < maxRateRetries) {
        await waitForRateLimit(runtime, selection, run.retryAfterMs);
        checkBudget();
        state.runId = randomUUID();
        run = await launchOnce(runtime, config, selection);
      }
      if (run.response) {
        delete state.stepAttempts[step];
        return { response: run.response, runtime, selection };
      }
      from = { runtime, reason: run.error };
      progress.rateRetries = 0;
      state.skipRuntimes.push(from); attempts.push(from);
      save();
    }
    for (const [index, runtime] of chain.entries()) {
      const done = await tryRuntime(index, runtime);
      if (done) return done;
    }
    const asked = state.retrySpent ? [...chain.entries()].filter(([, runtime]) => before.includes(runtime)) : [];
    if (asked.length) {
      const old = ({ runtime }) => before.includes(runtime);
      again = true;
      delete state.retrySpent;
      from = attempts.findLast((item) => !old(item) && state.skipRuntimes.includes(item)) ?? null;
      state.skipRuntimes = state.skipRuntimes.filter((item) => !old(item));
      attempts.splice(0, attempts.length, ...attempts.filter((item) => !old(item)));
      for (const [index, runtime] of asked) {
        const done = await tryRuntime(index, runtime);
        if (done) return done;
      }
      attempts.sort((a, b) => chain.indexOf(a.runtime) - chain.indexOf(b.runtime));
    }
    // A capability retry needs a stronger model than before; without one the plan says so instead of blaming quota.
    if (retry && attempts.some(({ reason }) => reason === 'no_model_candidate')) throw Object.assign(new Error('no_model_candidate'), { attempts });
    throw Object.assign(new Error('fallback_unavailable'), { attempts,
      help: `Không còn công cụ nào chạy được bước của ${labelOf(role)}: ` +
        attempts.map(({ runtime, reason }) => `${names[runtime]} ${causes[reason] ?? 'chưa sẵn sàng'}`).join(', ') +
        '. Khi có công cụ dùng lại được (xem trang Kết nối), bấm Tiếp tục hoặc gửi lại yêu cầu sửa, Studio sẽ thử lại.' });
  }
  return { runRole, settle };
}
