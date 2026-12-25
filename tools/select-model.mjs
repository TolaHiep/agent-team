import { chooseModel } from './lib/model-selection.mjs';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { sessionId } from './lib/state.mjs';
import {
  applyBenchmark,
  budget,
  conditionsFor,
  entries,
  fixture,
  identifier,
  pack,
  parseCatalog,
  specialties,
} from './lib/routing-usage.mjs';
import { digest, safeCount } from './lib/codex-usage.mjs';

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROLES = new Set([
  'explorer',
  'ba',
  'architect',
  'ui-designer',
  'coder',
  'reviewer',
  'security',
  'qa',
  'writer',
  'seo',
]);
const LEVELS = ['low', 'medium', 'high'];
const CONTEXTS = ['short', 'normal', 'long'];
const EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
];
const USAGE = [
  'input_tokens',
  'output_tokens',
  'cached_tokens',
  'reasoning_tokens',
  'total_tokens',
];
const LOG_DIR = join('.state', 'model-routing');

function validTask(task) {
  return (
    typeof task?.id === 'string' &&
    TASK_ID.test(task.id) &&
    ROLES.has(task.role) &&
    (task.specialty === undefined ||
      Object.hasOwn(specialties, task.specialty)) &&
    (task.contextTokens === undefined || safeCount(task.contextTokens)) &&
    LEVELS.includes(task.difficulty) &&
    LEVELS.includes(task.risk) &&
    CONTEXTS.includes(task.context)
  );
}

function hasLoggedRetry(file, taskId) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .some((line) => {
        const entry = JSON.parse(line);
        return entry.taskId === taskId && entry.attempt === 2;
      });
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function logRecord(
  task,
  { spawn, reason, attempt, effortReason, benchmarkReason },
) {
  const record = {
    taskId: task.id,
    role: task.role,
    model: spawn?.model ?? null,
    effort: spawn?.reasoning_effort ?? null,
    reason,
    attempt,
  };
  if (effortReason) record.effortReason = effortReason;
  if (benchmarkReason) record.benchmarkReason = benchmarkReason;
  return record;
}

function writeLog(file, record, usage) {
  const counts = Object.fromEntries(
    USAGE.filter(
      (key) => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0,
    ).map((key) => [key, usage[key]]),
  );
  if (Object.keys(counts).length) record.usage = counts;
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

function reserveRetry(file, record) {
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, `${JSON.stringify(record)}\n`, {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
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
  if (
    log &&
    (input.run !== undefined ||
      rows.some(
        (r) =>
          r.task === task.id && r.owner === digest(process.env.CODEX_THREAD_ID),
      ))
  ) {
    started = rows.find((r) => r.run === input.run);
    const { selection } = input;
    if (
      !started ||
      started.owner !== digest(process.env.CODEX_THREAD_ID) ||
      started.task !== task.id ||
      started.role !== task.role ||
      started.specialty !== (task.specialty ?? task.role) ||
      started.attempt !== (retry === undefined ? 1 : 2) ||
      started.caseId !== input.caseId ||
      started.benchmark !== input.benchmark ||
      started.pairId !== input.pairId ||
      (input.version !== undefined && started.version !== input.version) ||
      (input.agentPath !== undefined &&
        started.agentPath !== input.agentPath) ||
      (started.conditions && started.conditions !== conditionsFor(input)) ||
      (selection !== undefined &&
        (selection?.attempt !== started.attempt ||
          (selection?.spawn?.model ?? null) !== started.model ||
          (selection?.spawn?.reasoning_effort ?? null) !== started.effort))
    ) {
      return { spawn: null, reason: 'run-mismatch' };
    }
  }
  if (retry === undefined) {
    if (started) {
      const { model, effort, attempt, run } = started;
      const spawn = {};
      if (model) spawn.model = model;
      if (effort) spawn.reasoning_effort = effort;
      const result = {
        spawn,
        reason: 'run-logged',
        attempt,
        ...started.selectionReasons,
      };
      writeLog(logFile, { ...logRecord(task, result), run }, usage);
      return result;
    }
    const result = chooseModel(input, rows);
    if (log) writeLog(logFile, logRecord(task, result), usage);
    return result;
  }

  const blocked = { spawn: null, reason: 'retry-blocked', attempt: 2 };
  const retryFile = join(
    LOG_DIR,
    `session-${session}`,
    `retry-${task.id}.json`,
  );
  if (log) {
    if (retry?.attempt !== 2) return blocked;
    const reserved = readRetry(retryFile);
    if (!reserved || reserved.role !== task.role) return blocked;
    if (
      started &&
      (started.model !== reserved.model || started.effort !== reserved.effort)
    )
      return blocked;
    writeLog(
      logFile,
      started ? { ...reserved, run: started.run } : reserved,
      usage,
    );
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
  if (!validTask(input?.task))
    throw new Error(
      'Mã việc, vai trò, độ khó, rủi ro hoặc nhu cầu ngữ cảnh không hợp lệ.',
    );
  let result;
  try {
    if (input.project !== undefined && !identifier(input.project))
      throw new Error();
    const rows = input.project ? entries(input.project) : [];
    const extra = {};
    if (!log && input.caseId !== undefined) {
      const sample = fixture(
        input.task.role,
        input.caseId,
        input.benchmark,
        input.permissions,
      );
      if (!sample.version || sample.specialty !== input.task.specialty)
        throw new Error();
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
