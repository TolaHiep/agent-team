import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { difference, digest, modelId, safeCount, requireField, uuid } from './codex-usage.mjs';

export const specialties = {
  code: /\b(coding|software|programming|code)\b/i,
  data: /\b(data analysis|analytics|statistics|spreadsheets?)\b/i,
  vision: /\b(visual|vision|images?|multimodal)\b/i,
  browser: /\b(browser|browsing|computer use|web navigation)\b/i,
  reasoning: /\b(reasoning|math|logic)\b/i,
  content: /\b(writing|content|editing|creative)\b/i,
};
export const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value);
export const ledger = join('.state', 'model-routing', 'usage');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const reasons = new Set(['missing', 'permission', 'busy', 'format', 'unavailable', 'identity', 'link', 'ambiguous',
  'incomplete', 'context', 'decreased', 'continuation', 'duplicate', 'interval', 'selection', 'overlap']);
const baseFields = ['run','project','owner','task','role','specialty','agentPath','attempt','model','effort','index',
  'started','parentStart'];
const measuredFields = ['source','turn','permissions','date','durationMs','child','success'];

export function checkLedger() {
  for (const path of ['.state', join('.state','model-routing'), ledger]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return false;
    requireField(stat.isDirectory() && !stat.isSymbolicLink(), 'link');
  }
  return true;
}

function counts(value) {
  const validated = difference(value);
  requireField(Object.keys(value).length === Object.keys(validated).length);
  return validated;
}

function validateRow(row, id) {
  requireField(row?.run === id && hash(row.owner) && [row.project,row.task,row.role,row.specialty].every(identifier)
    && (row.specialty === row.role || Object.hasOwn(specialties,row.specialty))
    && typeof row.agentPath === 'string' && /^\/root\/[a-zA-Z0-9_-]{1,80}$/.test(row.agentPath)
    && [1,2].includes(row.attempt) && safeCount(row.index) && row.index>0 && safeCount(row.started)
    && (row.model === null || modelId(row.model))
    && (row.effort === null || (typeof row.effort === 'string' && /^[a-z]{1,16}$/.test(row.effort)))
    && uuid(row.parentStart?.id) && Object.keys(row.parentStart).length === 2);
  counts(row.parentStart.counts);
  const fields = [...baseFields];
  if (row.index>1) {
    requireField(hash(row.resume?.source) && Object.keys(row.resume).length === 2);
    counts(row.resume.counts);
    fields.push('resume');
  }
  if (row.benchmark !== undefined) {
    requireField(row.role === 'reviewer' && row.model && row.effort && row.attempt === 1 && row.index === 1
      && ['code','data'].includes(row.specialty) && ['full','compact'].includes(row.benchmark)
      && hash(row.conditions) && hash(row.version) && (row.pairId === undefined || identifier(row.pairId)));
    fields.push('benchmark','conditions','version','pairId');
  }
  if (row.child !== undefined) {
    requireField(row.model && row.effort && hash(row.source) && (!row.resume || row.resume.source === row.source)
      && uuid(row.turn) && hash(row.permissions) && typeof row.success === 'boolean' && safeCount(row.durationMs)
      && typeof row.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(row.date) && Number.isFinite(Date.parse(row.date))
      && new Date(row.date).toISOString().startsWith(row.date) && counts(row.child).total_tokens > 0);
    fields.push(...measuredFields);
    if (row.parent !== undefined) {
      requireField(counts(row.parent).total_tokens > 0);
      fields.push('parent');
    } else {
      requireField(reasons.has(row.parentReason));
      fields.push('parentReason');
    }
  } else if (row.reason !== undefined) {
    requireField(reasons.has(row.reason));
    fields.push('reason');
  }
  requireField(Object.keys(row).every(key => fields.includes(key)));
  return row;
}

function readRow(file, id) {
  const before = lstatSync(file);
  requireField(before.isFile() && before.nlink === 1, 'link');
  const fd = openSync(file,'r');
  try {
    const stat = fstatSync(fd);
    requireField(stat.isFile() && stat.nlink === 1 && stat.dev === before.dev && stat.ino === before.ino, 'link');
    requireField(stat.size <= 16384);
    const bytes = Buffer.alloc(stat.size);
    requireField(readSync(fd,bytes) === bytes.length, 'incomplete');
    return validateRow(JSON.parse(bytes.toString('utf8')),id);
  } finally {
    closeSync(fd);
  }
}

export function entries(project) {
  if (!checkLedger()) return [];
  const turns = new Set(), rows = [];
  for (const file of readdirSync(ledger)) {
    const id = file.slice(0,-5);
    if (!file.endsWith('.json') || !uuid(id)) continue;
    const row = readRow(join(ledger,file),id);
    if (row.child) {
      const key = row.source + row.turn;
      requireField(!turns.has(key),'duplicate');
      turns.add(key);
    }
    if (!project || row.project === project) rows.push(row);
  }
  return rows;
}

function compact(packet) {
  const { goal, constraints, files, ac, commands, relevant } = packet;
  requireField(typeof goal === 'string' && goal.trim() && [constraints, files, ac, commands, relevant]
    .every(list => Array.isArray(list) && list.every(value => typeof value === 'string')));
  return { goal, constraints, files, ac, commands, relevant };
}

export function pack(input) {
  const packet = compact(input.packet);
  const { task, config, permissions, allowedModels, capabilities, project, analysis } = input;
  let fingerprint = null;
  if (config != null && permissions != null && packet.files.length) {
    try {
      const versions = packet.files.map(file => digest(readFileSync(file)));
      fingerprint = digest([project, task, packet, versions, config, permissions, allowedModels, capabilities]);
    } catch { /* Thiếu bằng chứng thì yêu cầu đọc lại. */ }
  }
  const reuse = fingerprint && analysis?.fingerprint === fingerprint && identifier(analysis.ref) ? analysis.ref : null;
  return { packet, fingerprint, reuse };
}

const sum = (items, fn) => {
  const total = items.reduce((amount, item) => amount + fn(item), 0);
  requireField(safeCount(total));
  return total;
};
const tokens = row => row.child.total_tokens;

export function budget(input, rows) {
  const { budget = {}, task, estimate = null } = input;
  requireField(estimate === null || safeCount(estimate));
  const result = { measured: {}, unmeasured: {}, estimate, warnings: [], scope: 'child' };
  for (const level of ['task', 'project']) {
    const jobs = level === 'task' ? rows.filter(row => row.task === task.id && row.owner === digest(process.env.CODEX_THREAD_ID)) : rows;
    const measured = jobs.filter(item => item.child);
    const actual = measured.length ? sum(measured, tokens) : null;
    result.measured[level] = actual;
    result.unmeasured[level] = jobs.length - measured.length;
    if (budget[level] == null) continue;
    requireField(safeCount(budget[level]));
    if (result.unmeasured[level] || (actual ?? 0) + (estimate ?? 0) >= budget[level]) result.warnings.push(level);
  }
  if (result.warnings.length) result.advice = 'Rút gọn gói việc, giữ quyền, mức chất lượng và mọi bước kiểm bắt buộc.';
  return result;
}

const fixtureURL = new URL('../../tests/fixtures/routing/review-v1.json', import.meta.url);
export function fixture(specialty, variant) {
  requireField(['code', 'data'].includes(specialty) && ['full', 'compact'].includes(variant));
  const packet = JSON.parse(readFileSync(fixtureURL, 'utf8'))[specialty];
  // Cùng một bộ dữ liệu. Bản đầy đủ còn mang lịch sử CI hoặc các kỳ ngoài phạm vi.
  packet.history = Array.from({ length: 96 }, (_, i) => specialty === 'code'
    ? { job: 'fees-ci-' + i, node: i % 2 ? 22 : 24, kg: 11 + i, expected: 20, actual: 20, status: 'pass' }
    : { month: '2025-' + String(1 + Math.floor(i / 8)).padStart(2, '0'), channel: i % 2 ? 'direct' : 'organic',
      region: 'area-' + (i % 8), sessions: 100 + i, orders: 4 + i % 5 });
  return { threadId: process.env.CODEX_THREAD_ID, version: digest(['review-v1', packet]),
    packet: variant === 'full' ? packet : compact(packet) };
}

export function benchmark(rows) {
  const samples = rows.filter(row => row.benchmark).map(({run,project,owner,task,model,specialty,effort,permissions,
    version,conditions,pairId,benchmark,child,success,reason}) =>
    ({run,project,owner,task,model,specialty,effort,permissions,version,conditions,pairId,benchmark,child,success,reason}));
  const groups = Map.groupBy(samples, row => digest([row.project, row.owner, row.model, row.specialty, row.effort,
    row.permissions, row.version, row.conditions, row.pairId]));
  const pairs = [];
  for (const group of groups.values()) {
    const full = group.find(row => row.benchmark === 'full');
    const compact = group.find(row => row.benchmark === 'compact');
    if (group.length !== 2 || !full?.child || !compact?.child) continue;
    const { project, specialty, model, effort, permissions, version, conditions } = full;
    pairs.push({ project, specialty, model, effort, permissions, version, conditions, pairId: full.pairId, full, compact,
      deltaTokens: tokens(compact) - tokens(full), qualified: full.success && compact.success });
  }
  const complete = new Set(pairs.map(row => row.specialty)).size === 2;
  const unpaired = samples.filter(sample => !pairs.some(p => p.full === sample || p.compact === sample))
    .map(sample => ({ ...sample, reason: sample.reason ?? (sample.child ? 'unpaired' : 'incomplete') }));
  return { pairs, complete, unpaired };
}

// Chỉ so giữa những ứng viên có cùng điều kiện kiểm soát và đã qua cả hai đề.
export function conditionsFor({ task, permissions, config }) {
  return digest([task.role, task.difficulty, task.risk, task.context, task.contextTokens, permissions, config]);
}

export function applyBenchmark(candidates, input, rows) {
  const { task } = input;
  if (!['code', 'data'].includes(task.specialty) || candidates.length < 2) return;
  const conditions = conditionsFor(input);
  const versions = { code: fixture('code', 'compact').version, data: fixture('data', 'compact').version };
  const pairs = benchmark(rows).pairs.filter(p => p.conditions === conditions && p.version === versions[p.specialty]);
  const matches = candidates.map(candidate => pairs.filter(p => p.model === candidate.id && p.effort === candidate.effort));
  if (!matches.every(list => list.every(p => p.qualified)
    && Object.keys(versions).every(type => list.some(p => p.specialty === type)))) return;
  if (new Set(matches.flat().map(p => digest([p.permissions, p.effort]))).size !== 1) return;
  candidates.forEach((candidate, i) => {
    const relevant = matches[i].filter(p => p.specialty === task.specialty);
    candidate.measured = sum(relevant, p => tokens(p.compact)) / relevant.length;
  });
}

function priceFor(row, prices) {
  if (!Array.isArray(prices)) return;
  const valid = prices.filter(price => price?.model === row.model && price.unit === 'USD/1M' && identifier(price.source)
    && ['input', 'cached', 'output'].every(key => Number.isFinite(price[key]) && price[key] >= 0)
    && [price.from, price.to].every(day => /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day))
      && new Date(day).toISOString().startsWith(day))
    && price.from <= row.date && row.date <= price.to);
  if (valid.length === 1) return valid[0];
}

function summarize(rows, prices, dimensions) {
  const tasks = Map.groupBy(rows, row => row.owner + row.task);
  const measured = rows.filter(row => row.child);
  const known = rows.length === measured.length;
  const successful = [...tasks.values()].filter(group => group.some(row => row.success)).length;
  const first = [...tasks.values()].filter(group => group.some(row => row.success && row.attempt === 1 && row.index === 1)).length;
  const measuredTokens = measured.length ? sum(measured, tokens) : null;
  const totalTokens = known ? measuredTokens : null;
  const rates = rows.map(row => priceFor(row, prices));
  const priced = known && rates.every(Boolean);
  const price = priced && new Set(rates).size === 1 ? rates[0] : null;
  const cost = priced ? rows.reduce((value, { child: c }, i) => value
    + (c.input_tokens - c.cached_input_tokens) * rates[i].input + c.cached_input_tokens * rates[i].cached
    + c.output_tokens * rates[i].output, 0) / 1e6 : null;
  const missing = rows.filter(row => !row.child).map(row => row.reason || 'incomplete');
  return { project: rows[0].project, ...dimensions, tasks: tasks.size, successful, firstPassRate: known ? first / tasks.size : null,
    measuredTokens, unmeasured: rows.length - measured.length, totalCost: cost,
    revisions: rows.filter(row => row.attempt > 1 || row.index > 1).length,
    durationMs: known ? sum(rows, row => row.durationMs) : null, totalTokens,
    tokensPerSuccess: known && successful ? totalTokens / successful : null,
    costPerSuccess: successful && Number.isFinite(cost) ? cost / successful : null,
    price: price ? { source: price.source, from: price.from, to: price.to, unit: price.unit,
      input: price.input, cached: price.cached, output: price.output } : null,
    missing: [...new Set([...missing, ...(!successful ? ['no-success'] : []), ...(!priced ? ['price'] : [])])] };
}

export function report(rows, prices) {
  const groups = Map.groupBy(rows, row => digest([row.project, row.model, row.specialty]));
  const projects = Map.groupBy(rows, row => row.project);
  const tasks = Map.groupBy(rows, row => digest([row.project, row.owner, row.task]));
  return { groups: [...groups.values()].map(group => summarize(group, prices, { model: group[0].model, specialty: group[0].specialty })),
    projects: [...projects.values()].map(group => summarize(group, prices)),
    tasks: [...tasks.values()].map(group => summarize(group, prices, { owner: group[0].owner, task: group[0].task })),
    parent: rows.map(({ run, parent, parentReason }) => ({ run, parent, parentReason })),
    ...(rows.length ? {} : { reason: 'missing' }) };
}
