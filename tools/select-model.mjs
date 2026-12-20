import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sessionId } from './lib/state.mjs';
import { applyBenchmark, budget, conditionsFor, entries, fixture, identifier, pack, parseCatalog, specialties } from './lib/routing-usage.mjs';
import { digest, safeCount } from './lib/codex-usage.mjs';

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROLES = new Set(['explorer', 'ba', 'architect', 'ui-designer', 'coder', 'reviewer', 'security', 'qa', 'writer', 'seo']);
const LEVELS = ['low', 'medium', 'high'];
const CONTEXTS = ['short', 'normal', 'long'];
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];
const USAGE = ['input_tokens', 'output_tokens', 'cached_tokens', 'reasoning_tokens', 'total_tokens'];
const LOG_DIR = join('.state', 'model-routing');

function profile(description) {
  const longContext = /\b(?:long|large)[ -]context\b/i.test(description);
  const legacy = /\b(?:legacy|previous generation)\b/i.test(description);
  let quality = 0;
  if (/\b(?:most capable|strongest|flagship)\b/i.test(description)) quality = 4;
  else if (/\b(?:complex|advanced|difficult|hard) (?:\w+ )?(?:reasoning|coding|tasks|work)\b/i.test(description)) quality = 3;
  else if (/\b(?:coding|everyday|general[- ]purpose|professional|computer use|visual understanding)\b/i.test(description)) quality = 2;
  else if (/\b(?:fast|affordable|efficient|lighter|easier|simpler)\b/i.test(description)) quality = 1;
  return { quality, longContext, legacy };
}

function validTask(task) {
  return typeof task?.id === 'string' && TASK_ID.test(task.id) && ROLES.has(task.role)
    && (task.specialty === undefined || Object.hasOwn(specialties, task.specialty))
    && (task.contextTokens === undefined || safeCount(task.contextTokens))
    && LEVELS.includes(task.difficulty) && LEVELS.includes(task.risk) && CONTEXTS.includes(task.context);
}

function permittedCatalog(records, allowedModels) {
  const counts = new Map();
  for (const record of records) counts.set(record?.id, (counts.get(record?.id) ?? 0) + 1);
  const allowed = allowedModels === undefined ? null : new Set(Array.isArray(allowedModels) ? allowedModels : []);
  return records.filter((record) => typeof record?.id === 'string' && MODEL_ID.test(record.id)
    && counts.get(record.id) === 1 && (!allowed || allowed.has(record.id)));
}

function orderedEfforts(level) {
  const floor = EFFORTS.indexOf(LEVELS[level]);
  if (level > 0) return EFFORTS.slice(floor);
  return [EFFORTS[floor], ...EFFORTS.slice(0, floor).reverse(), ...EFFORTS.slice(floor + 1)];
}

function chooseModel(input, rows) {
  const { adapter, task, capabilities, catalog, allowedModels, retry } = input;
  const codex = adapter === 'codex';
  const spawn = codex && capabilities?.fork_turns !== false ? { fork_turns: 'none' } : {};
  const isRetry = retry !== undefined;
  const attempt = isRetry ? 2 : 1;
  const inherit = (reason) => ({ spawn: isRetry ? null : spawn, reason, attempt });

  if (isRetry && (retry?.attempt !== 2 || retry.capabilityGap !== true
    || retry.sideEffectsReviewed !== true || retry.remainingOnly !== true)) return inherit('retry-blocked');
  if (!codex || capabilities?.model === false) return inherit('adapter-unsupported');
  const records = capabilities?.catalog === false ? [] : parseCatalog(catalog);
  if (!records.length) return inherit('catalog-unavailable');
  const permitted = permittedCatalog(records, allowedModels);
  if (!permitted.length) return inherit('no-permitted-model');

  const longContext = task.context === 'long';
  const level = Math.max(LEVELS.indexOf(task.difficulty), LEVELS.indexOf(task.risk), isRetry ? 2 : 0);
  const effortOrder = capabilities?.reasoning_effort === false ? [] : orderedEfforts(level);
  const candidates = permitted.map(({ id, description, efforts, contextWindow }) => {
    const rank = Array.isArray(efforts) ? effortOrder.findIndex((effort) => efforts.includes(effort)) : -1;
    const text = typeof description === 'string' ? description : '';
    const expert = Boolean(task.specialty && specialties[task.specialty].test(text));
    return { id, descriptionHash:digest(text), ...profile(text), expert, contextWindow, effort: effortOrder[rank],
      effortRank: rank < 0 ? effortOrder.length : rank };
  });
  const floor = level + 1;
  const previous = isRetry ? candidates.find(({ id }) => id === retry.previous?.model) : null;
  if (isRetry && !previous?.quality) return inherit('previous-model-unavailable');
  const suitable = candidates.filter((item) => item.quality >= floor
    && (!task.contextTokens || (safeCount(item.contextWindow) && item.contextWindow >= task.contextTokens))
    && (!previous || item.quality > previous.quality));
  const compare = (a, b) => (longContext ? Number(b.longContext) - Number(a.longContext) : 0)
    || Number(b.expert) - Number(a.expert)
    || (level === 2 ? b.quality - a.quality : a.quality - b.quality)
    || Number(a.legacy) - Number(b.legacy) || a.effortRank - b.effortRank;
  suitable.sort(compare);
  const tied = suitable.filter(item => compare(item, suitable[0]) === 0);
  tied.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const benchmarkReason = tied.length > 1 ? applyBenchmark(tied, input, rows) : undefined;
  const selected = tied[0];
  if (!selected) return inherit(isRetry ? 'no-stronger-model' : 'no-suitable-model');

  spawn.model = selected.id;
  const reason = ['economy-fit', 'general-fit', 'quality-fit'][Math.min(selected.quality - 1, 2)];
  const result = { spawn, reason, attempt, benchmarkReason };
  if (selected.expert) result.specialty = task.specialty;
  if (benchmarkReason === 'pass-rate-then-tokens') result.evidence = 'benchmark';
  if (isRetry) result.reason = 'capability-escalation';
  else if (longContext && selected.longContext) result.reason = 'context-fit';
  if (capabilities?.reasoning_effort === false) result.effortReason = 'effort-unsupported';
  else {
    const effort = effortOrder[selected.effortRank];
    if (effort) spawn.reasoning_effort = effort;
    else result.effortReason = 'effort-unavailable';
  }
  return result;
}

function hasLoggedRetry(file, taskId) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).some((line) => {
      const entry = JSON.parse(line);
      return entry.taskId === taskId && entry.attempt === 2;
    });
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function logRecord(task, { spawn, reason, attempt, effortReason, benchmarkReason }) {
  const record = {
    taskId: task.id, role: task.role, model: spawn?.model ?? null,
    effort: spawn?.reasoning_effort ?? null, reason, attempt,
  };
  if (effortReason) record.effortReason = effortReason;
  if (benchmarkReason) record.benchmarkReason = benchmarkReason;
  return record;
}

function writeLog(file, record, usage) {
  const counts = Object.fromEntries(USAGE.filter((key) => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0)
    .map((key) => [key, usage[key]]));
  if (Object.keys(counts).length) record.usage = counts;
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

function reserveRetry(file, record) {
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, `${JSON.stringify(record)}\n`, { flag: 'wx', mode: 0o600, flush: true });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

function readRetry(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function route(input, log, rows) {
  const { task, retry, usage } = input;
  const session = sessionId() ?? 'active';
  const logFile = join(LOG_DIR, `${session}.jsonl`);
  let started;
  if (log && (input.run !== undefined || rows.some(r => r.task === task.id && r.owner === digest(process.env.CODEX_THREAD_ID)))) {
    started = rows.find(r => r.run === input.run);
    const { selection } = input;
    if (!started || started.owner !== digest(process.env.CODEX_THREAD_ID)
      || started.task !== task.id || started.role !== task.role || started.specialty !== (task.specialty ?? task.role)
      || started.attempt !== (retry === undefined ? 1 : 2)
      || started.caseId !== input.caseId || started.benchmark !== input.benchmark || started.pairId !== input.pairId
      || (input.version !== undefined && started.version !== input.version)
      || (input.agentPath !== undefined && started.agentPath !== input.agentPath)
      || (started.conditions && started.conditions !== conditionsFor(input))
      || (selection !== undefined && (selection?.attempt !== started.attempt
        || (selection?.spawn?.model ?? null) !== started.model
        || (selection?.spawn?.reasoning_effort ?? null) !== started.effort))) {
      return { spawn:null, reason:'run-mismatch' };
    }
  }
  if (retry === undefined) {
    if (started) {
      const { model, effort, attempt, run } = started;
      const spawn = {};
      if (model) spawn.model = model;
      if (effort) spawn.reasoning_effort = effort;
      const result = { spawn, reason:'run-logged', attempt, ...started.selectionReasons };
      writeLog(logFile, { ...logRecord(task,result), run }, usage);
      return result;
    }
    const result = chooseModel(input, rows);
    if (log) writeLog(logFile, logRecord(task, result), usage);
    return result;
  }

  const blocked = { spawn: null, reason: 'retry-blocked', attempt: 2 };
  const retryFile = join(LOG_DIR, `session-${session}`, `retry-${task.id}.json`);
  if (log) {
    if (retry?.attempt !== 2) return blocked;
    const reserved = readRetry(retryFile);
    if (!reserved || reserved.role !== task.role) return blocked;
    if (started && (started.model !== reserved.model || started.effort !== reserved.effort)) return blocked;
    writeLog(logFile, started ? { ...reserved, run:started.run } : reserved, usage);
    return { ...blocked, reason: 'retry-logged' };
  }

  const result = chooseModel(input, rows);
  if (result.spawn === null) return result;
  if (hasLoggedRetry(logFile, task.id)) return blocked;
  // Tạo độc quyền trước khi trả tham số giao agent. Giữ chỗ cả khi CLI dừng giữa chừng.
  return reserveRetry(retryFile, logRecord(task, result)) ? result : blocked;
}

function main() {
  const args = process.argv.slice(2);
  const log = args.length === 1 && args[0] === '--log';
  if (args.length && !log) throw new Error('Chỉ hỗ trợ tuỳ chọn --log.');
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Cần truyền JSON UTF-8 qua stdin.');
  }
  if (!validTask(input?.task)) throw new Error('Mã việc, vai trò, độ khó, rủi ro hoặc nhu cầu ngữ cảnh không hợp lệ.');
  let result;
  try {
    if (input.project !== undefined && !identifier(input.project)) throw new Error();
    const rows = input.project ? entries(input.project) : [];
    const extra = {};
    if (!log && input.caseId !== undefined) {
      const sample = fixture(input.task.role, input.caseId, input.benchmark, input.permissions);
      if (!sample.version || sample.specialty !== input.task.specialty) throw new Error();
      extra.version = sample.version;
      extra.packet = sample.packet;
    } else if (!log && input.packet) Object.assign(extra, pack(input));
    if (!log && input.project) extra.budget = budget(input, rows);
    result = { ...route(input, log, rows), ...extra };
  } catch {
    throw new Error('Không đọc hoặc ghi được nhật ký giao việc.');
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
