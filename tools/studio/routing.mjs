import { chooseModel } from "../lib/model-selection.mjs";
import { modelId } from "../lib/codex-usage.mjs";

export function permittedModels(catalog, allowedModels) {
  const allowed = allowedModels === undefined ? null : new Set(Array.isArray(allowedModels) ? allowedModels : []);
  return catalog.filter((item) => modelId(item?.id) && (!allowed || allowed.has(item.id)));
}

// `first`: Sếp put this tool first for the role, so it takes work of every difficulty and risk.
export async function selectRoute({
  runtime,
  config,
  task,
  retry,
  first = false,
}) {
  if (!['agy', 'claude', 'codex'].includes(runtime) || !config?.verified)
    throw new Error('permission_denied');
  let catalog = Array.isArray(config.catalog) && Array.isArray(config.allowedModels) ? permittedModels(config.catalog, config.allowedModels) : [];
  if (config.managedByCli && config.model) catalog = catalog.filter(({ id }) => id === config.model);
  if (!catalog.length) throw new Error('no_model_candidate');
  // "Stronger than before" can only be told where the model used before is known. Another tool that does not have it counts
  // as the stronger choice, with the model it would use for the hardest work.
  if (retry?.previous?.runtime && retry.previous.runtime !== runtime && !catalog.some(({ id }) => id === retry.previous.model)) {
    task = { ...task, difficulty: 'high' };
    retry = undefined;
  }
  const selection = chooseModel({ adapter: 'codex', catalog, allowedModels: catalog.map((item) => item.id), task, retry }, []);
  let model = selection.spawn?.model;
  if (!model && !retry && !task.contextTokens) {
    // Discovery confirms availability. Only use it directly for assigned AGY roles or the model a CLI is configured with.
    if (config.managedByCli && config.model && !catalog[0].description) model = config.model;
    const lightCoding = task.role === 'coder' && task.difficulty === 'low' && task.risk === 'low';
    if (runtime === 'agy' && (first || lightCoding || !['coder', 'ui-designer'].includes(task.role) || (task.role === 'ui-designer' && task.risk === 'low')))
      model = catalog.find((item) => item.name && item.description === undefined)?.id ?? (first ? catalog[0].id : undefined);
  }
  if (!model) {
    if (runtime === 'agy' && task.role === 'coder' && selection.reason === 'no-suitable-model')
      throw new Error('model_capability_required');
    throw new Error('no_model_candidate');
  }
  return {
    runtime,
    model,
    effort: selection.spawn?.reasoning_effort,
  };
}
