import { chooseModel } from "../lib/model-selection.mjs";
import { modelId } from "../lib/codex-usage.mjs";

export function permittedModels(catalog, allowedModels) {
  const allowed = allowedModels === undefined ? null : new Set(Array.isArray(allowedModels) ? allowedModels : []);
  return catalog.filter((item) => modelId(item?.id) && (!allowed || allowed.has(item.id)));
}

export async function selectRoute({
  runtime,
  config,
  task,
  retry,
}) {
  if (!['agy', 'claude', 'codex'].includes(runtime) || !config?.verified)
    throw new Error('permission_denied');
  let catalog = Array.isArray(config.catalog) && Array.isArray(config.allowedModels) ? permittedModels(config.catalog, config.allowedModels) : [];
  if (config.managedByCli && config.model) catalog = catalog.filter(({ id }) => id === config.model);
  if (!catalog.length) throw new Error('no_model_candidate');
  const selection = chooseModel({ adapter: 'codex', catalog, allowedModels: catalog.map((item) => item.id), task, retry }, []);
  let model = selection.spawn?.model;
  if (!model && !retry && !task.contextTokens) {
    // Discovery confirms availability. Only use it directly for assigned AGY roles or the model a CLI is configured with.
    if (config.managedByCli && config.model && !catalog[0].description) model = config.model;
    const lightCoding = task.role === 'coder' && task.difficulty === 'low' && task.risk === 'low';
    if (runtime === 'agy' && (lightCoding || ['lead', 'explorer', 'qa'].includes(task.role)))
      model = catalog.find((item) => item.name && item.description === undefined)?.id;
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
