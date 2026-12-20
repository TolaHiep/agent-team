import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { difference, digest, modelId, readTurn, requireField, uuid } from './lib/codex-usage.mjs';
import { benchmark, budget, checkLedger, conditionsFor, entries, fixture, grade, identifier, ledger,
  listCases, parseCatalog, report, selectionReasons, specialties } from './lib/routing-usage.mjs';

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
  const savedReasons = selectionReasons(selection);
  if (Object.keys(savedReasons).length) row.selectionReasons = savedReasons;
  const planned = budget(input, rows);
  const parent = readTurn(parentId);
  row.parentStart = { id: parent.id, counts: parent.counts };
  let prior;
  if (childId !== undefined) {
    const previous = readTurn(childId, row);
    prior = rows.find(r => r.owner === row.owner && r.task === row.task && r.attempt === attempt
      && r.source === digest(childId) && r.turn === previous.id && r.child);
    requireField(prior, 'continuation');
    row.resume = { source: digest(childId), counts: previous.counts };
    row.index = previous.index + 1;
  } else {
    requireField(spawn.fork_turns === 'none', 'inherited');
  }
  if (input.benchmark !== undefined) {
    requireField(row.model && row.effort && ['full','compact'].includes(input.benchmark), 'conditions');
    requireField(input.pairId === undefined || identifier(input.pairId));
    row.pairId = input.pairId;
    row.benchmark = input.benchmark;
    if (input.caseId === undefined) {
      requireField(row.role === 'reviewer' && !row.resume && attempt === 1, 'conditions');
      row.version = fixture(specialty, row.benchmark).version;
    } else {
      const sample = fixture(row.role, input.caseId, row.benchmark);
      const models = parseCatalog(input.catalog).filter(m => m?.id === row.model);
      requireField(input.version === sample.version && sample.specialty === specialty && input.permissions != null
        && input.config != null && models.length === 1 && typeof models[0].description === 'string'
        && models[0].description.trim() && Array.isArray(models[0].efforts) && models[0].efforts.includes(row.effort)
        && (input.allowedModels === undefined || (Array.isArray(input.allowedModels) && input.allowedModels.includes(row.model))),
      'conditions');
      row.caseId = sample.caseId;
      row.version = sample.version;
      row.descriptionHash = digest(models[0].description);
    }
    row.conditions = conditionsFor(input);
  }
  if (prior) {
    const fields = ['caseId','benchmark','version','conditions','descriptionHash','pairId'];
    requireField(fields.every(key => row[key] === prior[key]), 'continuation');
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
  const passed = !row.benchmark || grade(row,answer);
  return { source, turn: child.id, model: child.model, effort: child.effort, permissions: child.permissions,
    date: new Date(child.started).toISOString().slice(0, 10), durationMs: child.ended - child.started,
    child: counts, success: success && passed };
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
  const [cmd, role, caseId, variant] = process.argv.slice(2);
  if (cmd === 'fixture') {
    if (role === 'list') return { cases:listCases() };
    return { ...fixture(role,caseId,variant), threadId:process.env.CODEX_THREAD_ID };
  }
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
