import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { difference, digest, modelId, readTurn, requireField, uuid } from './lib/codex-usage.mjs';
import { benchmark, budget, checkLedger, conditionsFor, entries, fixture, identifier, ledger, report, specialties } from './lib/routing-usage.mjs';

const parentId = process.env.CODEX_THREAD_ID;
const save = (file, data) => writeFileSync(file, JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true });
const fileFor = id => join(ledger, id + '.json');
const failure = error => error.reason || ({ ENOENT: 'missing', EPERM: 'permission', EACCES: 'permission', ERR_ACCESS_DENIED: 'permission', EBUSY: 'busy',
  EEXIST: 'busy' }[error.code] || (error instanceof SyntaxError ? 'format' : 'unavailable'));

function start(input) {
  const { project, agentPath, task, selection, childId } = input;
  const { spawn, attempt } = selection || {};
  const specialty = task?.specialty || task?.role;
  requireField(uuid(parentId), 'identity');
  requireField(identifier(project) && identifier(task?.id) && identifier(task.role)
    && (specialty === task.role || Object.hasOwn(specialties, specialty))
    && typeof agentPath === 'string' && /^\/root\/[a-zA-Z0-9_-]{1,80}$/.test(agentPath)
    && [1, 2].includes(attempt) && spawn && (spawn.model == null || modelId(spawn.model))
    && (spawn.reasoning_effort == null || (typeof spawn.reasoning_effort === 'string' && /^[a-z]{1,16}$/.test(spawn.reasoning_effort))));
  const rows = entries(project);
  const row = { run: randomUUID(), project, owner: digest(parentId), task: task.id, role: task.role, specialty,
    agentPath, attempt, model: spawn.model ?? null, effort: spawn.reasoning_effort ?? null, index: 1 };
  const planned = budget(input, rows);
  const parent = readTurn(parentId);
  row.parentStart = { id: parent.id, counts: parent.counts };
  if (childId !== undefined) {
    const previous = readTurn(childId, row);
    requireField(rows.some(r => r.owner === row.owner && r.task === row.task && r.attempt === attempt
      && r.source === digest(childId) && r.turn === previous.id && r.child), 'continuation');
    row.resume = { source: digest(childId), counts: previous.counts };
    row.index = previous.index + 1;
  } else {
    requireField(spawn.fork_turns === 'none', 'inherited');
  }
  if (input.benchmark !== undefined) {
    requireField(row.role === 'reviewer' && !row.resume && row.model && row.effort && attempt === 1, 'conditions');
    requireField(input.pairId === undefined || identifier(input.pairId));
    row.pairId = input.pairId;
    row.benchmark = input.benchmark;
    row.version = fixture(specialty, row.benchmark).version;
    row.conditions = conditionsFor(input);
  }
  row.started = Date.now();
  mkdirSync(ledger, { recursive: true, mode: 0o700 });
  requireField(checkLedger(), 'missing');
  save(fileFor(row.run), row);
  return { run: row.run, budget: planned };
}

function measureChild(row, input, rows) {
  const { success, childId, answer } = input;
  requireField(typeof success === 'boolean');
  requireField(!row.resume || digest(childId) === row.resume.source, 'continuation');
  const child = readTurn(childId, row);
  const source = digest(childId);
  requireField(!rows.some(other => other.source === source && other.turn === child.id), 'duplicate');
  requireField(child.index === row.index && child.started >= row.started && child.ended <= Date.now(), 'interval');
  requireField((!row.model || child.model === row.model) && (!row.effort || child.effort === row.effort), 'selection');
  if (row.resume) requireField(digest(child.before) === digest(row.resume.counts), 'continuation');
  const counts = difference(child.counts, row.resume?.counts);
  requireField(counts.total_tokens > 0, 'incomplete');
  const grade = !row.benchmark || answer === (row.specialty === 'code' ? 'B:18:20' : '3:12:25');
  return { source, turn: child.id, model: child.model, effort: child.effort, permissions: child.permissions,
    date: new Date(child.started).toISOString().slice(0, 10), durationMs: child.ended - child.started,
    child: counts, success: success && grade };
}

function measureParent(row, rows) {
  const end = readTurn(parentId);
  const { id, counts } = row.parentStart;
  requireField(end.id === id, 'interval');
  const parent = difference(end.counts, counts);
  requireField(parent.total_tokens > 0, 'incomplete');
  requireField(!rows.some(other => other.owner === row.owner && other.parent
    && other.parentStart.counts.total_tokens < end.counts.total_tokens
    && counts.total_tokens < other.parentStart.counts.total_tokens + other.parent.total_tokens), 'overlap');
  return parent;
}

function finish(input) {
  requireField(uuid(input.run) && uuid(parentId), 'identity');
  requireField(checkLedger(), 'missing');
  const lock = join(ledger, 'write.lock');
  save(lock, {});
  try {
    const rows = entries();
    const row = rows.find(item => item.run === input.run);
    requireField(row, 'missing');
    requireField(row.owner === digest(parentId) && row.run === input.run, 'identity');
    requireField(!row.child, 'duplicate');
    try {
      Object.assign(row, measureChild(row, input, rows));
      delete row.reason;
      try {
        row.parent = measureParent(row, rows);
      } catch (error) {
        row.parentReason = failure(error);
      }
    } catch (error) {
      row.reason = failure(error);
    }
    const temp = join(ledger, randomUUID() + '.tmp');
    save(temp, row);
    renameSync(temp, fileFor(input.run));
    return row;
  } finally {
    unlinkSync(lock);
  }
}

function main() {
  const [cmd, specialty, variant] = process.argv.slice(2);
  if (cmd === 'fixture') return fixture(specialty, variant);
  const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim() || '{}');
  if (cmd === 'start') return start(input);
  if (cmd === 'finish') return finish(input);
  if (cmd === 'report') return report(entries(input.project), input.prices);
  if (cmd === 'benchmark') return benchmark(entries(input.project));
  return { reason: 'command' };
}

try {
  console.log(JSON.stringify(main()));
} catch (error) {
  console.log(JSON.stringify({ reason: failure(error) }));
}
