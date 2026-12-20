import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { difference, digest, modelId, safeCount, requireField, uuid } from './codex-usage.mjs';

export function parseCatalog(catalog) {
  if (Array.isArray(catalog)) return catalog;
  if (typeof catalog !== 'string') return [];

  const records = [];
  for (const line of catalog.split(/\r?\n/)) {
    const record = /^- `([^`]+)`: ([^\r\n]+)$/.exec(line);
    if (!record) continue;
    const [description, effortList = ''] = record[2].split(/\. Reasoning efforts: /i, 2);
    const efforts = effortList.replace(/\.$/, '').split(',').map((entry) => entry.trim().replace(/ \(default\)$/, ''));
    records.push({ id: record[1], description, efforts });
  }
  return records;
}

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
const selectionReasonValues = {
  reason: ['adapter-unsupported', 'catalog-unavailable', 'no-permitted-model', 'economy-fit', 'general-fit',
    'quality-fit', 'context-fit', 'no-suitable-model', 'capability-escalation'],
  effortReason: ['effort-unsupported', 'effort-unavailable'],
  benchmarkReason: ['missing-conditions', 'insufficient-current-cases', 'different-cases', 'unmeasured',
    'description-changed', 'missing-permissions', 'different-permissions', 'outdated-case', 'below-quality-floor',
    'equal-scores', 'pass-rate-then-tokens'],
};
export function selectionReasons(selection) {
  return Object.fromEntries(Object.entries(selectionReasonValues)
    .filter(([key, values]) => values.includes(selection?.[key]))
    .map(([key]) => [key, selection[key]]));
}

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
  if (row.selectionReasons !== undefined) {
    const saved = row.selectionReasons;
    requireField(saved && typeof saved === 'object' && !Array.isArray(saved)
      && Object.keys(saved).length === Object.keys(selectionReasons(saved)).length);
    fields.push('selectionReasons');
  }
  if (row.index>1) {
    requireField(hash(row.resume?.source) && Object.keys(row.resume).length === 2);
    counts(row.resume.counts);
    fields.push('resume');
  }
  if (row.benchmark !== undefined) {
    requireField(row.model && row.effort && ['full','compact'].includes(row.benchmark)
      && hash(row.conditions) && hash(row.version) && (row.pairId === undefined || identifier(row.pairId)));
    fields.push('benchmark','conditions','version','pairId');
    if (row.caseId !== undefined) {
      requireField(identifier(row.caseId) && hash(row.descriptionHash));
      fields.push('caseId','descriptionHash');
    } else {
      requireField(row.role === 'reviewer' && row.attempt === 1 && row.index === 1 && ['code','data'].includes(row.specialty));
    }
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
  const unique = list => [...new Set(list)];
  return { goal, constraints:unique(constraints), files:unique(files), ac:unique(ac),
    commands:unique(commands), relevant:unique(relevant) };
}

export function pack(input) {
  const packet = compact(input.packet);
  const { task, config, permissions, allowedModels, capabilities, project, analysis } = input;
  if (permissions != null) packet.permissions = permissions;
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
export function fixture(specialty, variant, mode, permissions = ['read']) {
  if (mode !== undefined) {
    const role = specialty, caseId = variant;
    const { packet, version, specialty: type } = exercise(role, caseId);
    requireField(['full','compact'].includes(mode));
    const packed = pack({ packet, permissions }).packet;
    if (mode === 'full') packed.history = packet.history;
    return { role, caseId, specialty:type, version, packet:packed };
  }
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

let bank;
function exercises() {
  return bank ??= JSON.parse(readFileSync(new URL('../../tests/fixtures/routing/roles-v1.json', import.meta.url), 'utf8'));
}

function exercise(role, caseId) {
  const entry = exercises()[role];
  requireField(identifier(role) && identifier(caseId) && Array.isArray(entry?.cases?.[caseId]), 'conditions');
  const [goal, criterion, data, answer] = entry.cases[caseId];
  const packet = { goal, ac:[criterion], relevant:[data], files:[], commands:[],
    constraints:['Chỉ dùng dữ liệu giả trong gói. Không sửa tệp. Trả threadId từ CODEX_THREAD_ID và answer dạng MÃ:GIÁ_TRỊ.'],
    history:Array.from({ length:24 }, (_, i) => ({ previousBatch:i+1, role, reviewed:10+i, pending:i%3 })) };
  const version = digest(['roles-v1', role, caseId, entry.specialty, packet, answer]);
  return { packet, answer, version, specialty:entry.specialty };
}

export function listCases() {
  return Object.entries(exercises()).flatMap(([role, entry]) => Object.keys(entry.cases).map(caseId =>
    ({ role, caseId, specialty:entry.specialty, version:exercise(role,caseId).version })));
}

export function grade(row, answer) {
  if (!row.caseId) return row.version === fixture(row.specialty, 'compact').version
    && answer === (row.specialty === 'code' ? 'B:18:20' : '3:12:25');
  const item = exercise(row.role, row.caseId);
  return item.version === row.version && item.specialty === row.specialty && item.answer === answer;
}

export function benchmark(rows) {
  const samples = rows.filter(row => row.benchmark).map(({run,project,owner,task,role,caseId,descriptionHash,model,specialty,effort,permissions,
    version,conditions,pairId,benchmark,started,index,child,success,reason}) =>
    ({run,project,owner,task,role,caseId,descriptionHash,model,specialty,effort,permissions,version,conditions,pairId,benchmark,started,index,child,success,reason}));
  const groups = Map.groupBy(samples, row => digest([row.project, row.owner, row.model, row.specialty, row.effort,
    row.role, row.caseId, row.descriptionHash, row.permissions, row.version, row.conditions, row.pairId]));
  const pairs = [];
  for (const group of groups.values()) {
    const full = group.find(row => row.benchmark === 'full');
    const compact = group.find(row => row.benchmark === 'compact');
    if (group.length !== 2 || !full?.child || !compact?.child) continue;
    const { project, specialty, model, effort, permissions, version, conditions } = full;
    pairs.push({ project, role:full.role, caseId:full.caseId, specialty, model, effort, permissions, version, conditions, pairId: full.pairId, full, compact,
      deltaCached: compact.child.cached_input_tokens - full.child.cached_input_tokens,
      deltaTokens: tokens(compact) - tokens(full), qualified: full.success && compact.success });
  }
  const complete = new Set(pairs.map(row => row.specialty)).size >= 2;
  const fresh = pairs.filter(p => p.caseId && p.pairId && p.full.index === 1 && p.compact.index === 1);
  const acceptancePairs = fresh.some(a => a.full.started < a.compact.started && fresh.some(b =>
    b.compact.started < b.full.started && a.full.owner === b.full.owner && a.project === b.project
    && a.pairId !== b.pairId && a.role !== b.role && a.specialty !== b.specialty));
  const unpaired = samples.filter(sample => !pairs.some(p => p.full === sample || p.compact === sample))
    .map(sample => ({ ...sample, reason: sample.reason ?? (sample.child ? 'unpaired' : 'incomplete') }));
  return { pairs, complete, acceptancePairs, unpaired };
}

export function conditionsFor({ task, permissions, config }) {
  return digest([task.role, task.difficulty, task.risk, task.context, task.contextTokens, permissions, config]);
}

export function applyBenchmark(candidates, input, rows) {
  const { task, project, permissions, config, benchmark = 'compact' } = input;
  if (!project || permissions == null || config == null || !task.specialty || !candidates[0].effort) return 'missing-conditions';
  const conditions = conditionsFor(input);
  const now = Date.now(), oldest = now - 30 * 86400000;
  const current = rows.filter(r => r.caseId && r.project === project && r.role === task.role && r.specialty === task.specialty
    && r.benchmark === benchmark && r.conditions === conditions && r.started >= oldest && r.started <= now);
  const scores = [];
  let scope, runtimePermissions;
  for (const candidate of candidates) {
    const samples = current.filter(r => r.model === candidate.id && r.effort === candidate.effort);
    const cases = Map.groupBy(samples, r => r.caseId);
    if (cases.size < 3) return 'insufficient-current-cases';
    const ids = [...cases.keys()].sort().join(',');
    if (scope && scope !== ids) return 'different-cases';
    scope = ids;
    for (const row of samples) {
      if (!row.child) return 'unmeasured';
      if (row.descriptionHash !== candidate.descriptionHash) return 'description-changed';
      if (row.permissions === digest([null,null,null])) return 'missing-permissions';
      if (runtimePermissions && runtimePermissions !== row.permissions) return 'different-permissions';
      runtimePermissions = row.permissions;
    }
    let passed = 0;
    for (const [id, runs] of cases) {
      if (!exercises()[task.role]?.cases?.[id]) return 'outdated-case';
      const item = exercise(task.role, id);
      if (item.specialty !== task.specialty || runs.some(r => r.version !== item.version)) return 'outdated-case';
      if (runs.some(r => r.success)) passed++;
    }
    if (passed * 3 < cases.size * 2) return 'below-quality-floor';
    scores.push({ passed, measured:sum(samples,tokens) / passed });
  }
  candidates.forEach((candidate,i) => Object.assign(candidate, scores[i]));
  // Cùng tập đề nên so số đề đạt chính là so tỷ lệ. Sort ổn định giữ thứ tự ID khi hòa.
  const compare = (a,b) => b.passed - a.passed || a.measured - b.measured;
  candidates.sort(compare);
  return compare(candidates[0], candidates[1]) === 0 ? 'equal-scores' : 'pass-rate-then-tokens';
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
    uncachedInput: known ? sum(rows, r => r.child.input_tokens - r.child.cached_input_tokens) : null,
    cachedInput: known ? sum(rows, r => r.child.cached_input_tokens) : null,
    output: known ? sum(rows, r => r.child.output_tokens) : null,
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
