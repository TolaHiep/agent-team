import { applyBenchmark, parseCatalog, specialties } from './routing-usage.mjs';
import { digest, safeCount, modelId } from './codex-usage.mjs';
const LEVELS = ['low', 'medium', 'high'];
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
function profile(description) {
  const longContext = /\b(?:long|large)[ -]context\b/i.test(description);
  const legacy = /\b(?:legacy|previous generation)\b/i.test(description);
  let quality = 0;
  if (/\b(?:most capable|strongest|flagship)\b/i.test(description)) quality = 4;
  else if (
    /\b(?:complex|advanced|difficult|hard) (?:\w+ )?(?:reasoning|coding|tasks|work)\b/i.test(
      description,
    )
  )
    quality = 3;
  else if (
    /\b(?:coding|everyday|general[- ]purpose|professional|computer use|visual understanding)\b/i.test(
      description,
    )
  )
    quality = 2;
  else if (
    /\b(?:fast|affordable|efficient|lighter|easier|simpler)\b/i.test(
      description,
    )
  )
    quality = 1;
  return { quality, longContext, legacy };
}

function permittedCatalog(records, allowedModels) {
  const counts = new Map();
  for (const record of records)
    counts.set(record?.id, (counts.get(record?.id) ?? 0) + 1);
  const allowed =
    allowedModels === undefined
      ? null
      : new Set(Array.isArray(allowedModels) ? allowedModels : []);
  return records.filter(
    (record) =>
      typeof record?.id === 'string' &&
      modelId(record.id) &&
      counts.get(record.id) === 1 &&
      (!allowed || allowed.has(record.id)),
  );
}

function orderedEfforts(level) {
  const floor = EFFORTS.indexOf(LEVELS[level]);
  if (level > 0) return EFFORTS.slice(floor);
  return [
    EFFORTS[floor],
    ...EFFORTS.slice(0, floor).reverse(),
    ...EFFORTS.slice(floor + 1),
  ];
}

export function chooseModel(input, rows) {
  const { adapter, task, capabilities, catalog, allowedModels, retry } = input;
  const codex = adapter === 'codex';
  const spawn =
    codex && capabilities?.fork_turns !== false ? { fork_turns: 'none' } : {};
  const isRetry = retry !== undefined;
  const attempt = isRetry ? 2 : 1;
  const inherit = (reason) => ({
    spawn: isRetry ? null : spawn,
    reason,
    attempt,
  });

  if (
    isRetry &&
    (retry?.attempt !== 2 ||
      retry.capabilityGap !== true ||
      retry.sideEffectsReviewed !== true ||
      retry.remainingOnly !== true)
  )
    return inherit('retry-blocked');
  if (!codex || capabilities?.model === false)
    return inherit('adapter-unsupported');
  const records = capabilities?.catalog === false ? [] : parseCatalog(catalog);
  if (!records.length) return inherit('catalog-unavailable');
  const permitted = permittedCatalog(records, allowedModels);
  if (!permitted.length) return inherit('no-permitted-model');

  const longContext = task.context === 'long';
  const level = Math.max(
    LEVELS.indexOf(task.difficulty),
    LEVELS.indexOf(task.risk),
    isRetry ? 2 : 0,
  );
  const effortOrder =
    capabilities?.reasoning_effort === false ? [] : orderedEfforts(level);
  const candidates = permitted.map(
    ({ id, description, efforts, contextWindow }) => {
      const rank = Array.isArray(efforts)
        ? effortOrder.findIndex((effort) => efforts.includes(effort))
        : -1;
      const text = typeof description === 'string' ? description : '';
      const expert = Boolean(
        task.specialty && specialties[task.specialty].test(text),
      );
      return {
        id,
        descriptionHash: digest(text),
        ...profile(text),
        expert,
        contextWindow,
        effort: effortOrder[rank],
        effortRank: rank < 0 ? effortOrder.length : rank,
      };
    },
  );
  const floor = level + 1;
  const previous = isRetry
    ? candidates.find(({ id }) => id === retry.previous?.model)
    : null;
  if (isRetry && !previous?.quality)
    return inherit('previous-model-unavailable');
  const suitable = candidates.filter(
    (item) =>
      item.quality >= floor &&
      (!task.contextTokens ||
        (safeCount(item.contextWindow) &&
          item.contextWindow >= task.contextTokens)) &&
      (!previous || item.quality > previous.quality),
  );
  const compare = (a, b) =>
    (longContext ? Number(b.longContext) - Number(a.longContext) : 0) ||
    Number(b.expert) - Number(a.expert) ||
    (level === 2 ? b.quality - a.quality : a.quality - b.quality) ||
    Number(a.legacy) - Number(b.legacy) ||
    a.effortRank - b.effortRank;
  suitable.sort(compare);
  const tied = suitable.filter((item) => compare(item, suitable[0]) === 0);
  tied.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const benchmarkReason =
    tied.length > 1 ? applyBenchmark(tied, input, rows) : undefined;
  const selected = tied[0];
  if (!selected)
    return inherit(isRetry ? 'no-stronger-model' : 'no-suitable-model');

  spawn.model = selected.id;
  const reason = ['economy-fit', 'general-fit', 'quality-fit'][
    Math.min(selected.quality - 1, 2)
  ];
  const result = { spawn, reason, attempt, benchmarkReason };
  if (selected.expert) result.specialty = task.specialty;
  if (benchmarkReason === 'pass-rate-then-tokens')
    result.evidence = 'benchmark';
  if (isRetry) result.reason = 'capability-escalation';
  else if (longContext && selected.longContext) result.reason = 'context-fit';
  if (capabilities?.reasoning_effort === false)
    result.effortReason = 'effort-unsupported';
  else {
    const effort = effortOrder[selected.effortRank];
    if (effort) spawn.reasoning_effort = effort;
    else result.effortReason = 'effort-unavailable';
  }
  return result;
}
