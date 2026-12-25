import test from "node:test";
import assert from "node:assert/strict";

test("AC-STU-03 AC-STU-06 selection shares ranking and refuses empty permission/catalog", async () => {
  const { selectRoute } = await import("../../tools/studio/routing.mjs");
  const config = {
    catalog: [
      { id: "sample", description: "flagship coding", efforts: ["high"] },
    ],
    allowedModels: ["sample"],
    verified: true,
  };
  const task = {
    id: "T1",
    role: "coder",
    difficulty: "high",
    risk: "high",
    context: "short",
  };
  assert.equal(
    (await selectRoute({ runtime: "claude", config, task })).model,
    "sample",
  );
  await assert.rejects(
    selectRoute({
      runtime: "claude",
      config: { ...config, allowedModels: [] },
      task,
    }),
  );
  await assert.rejects(
    selectRoute({
      runtime: "claude",
      config: { ...config, catalog: [] },
      task,
    }),
  );
  await assert.rejects(selectRoute({ runtime: "claude", config: { ...config, verified: false }, task }), /permission_denied/);
});

test('AC-STU-05 AGY selects an advertised model for assigned coordination roles without claiming capability', async () => {
  const { selectRoute } = await import('../../tools/studio/routing.mjs');
  const config = { verified: true, allowedModels: ['sample-light'], catalog: [{ id: 'sample', name: 'Strongest coding' }, { id: 'sample-light', name: 'AGY Fast' }] };
  const task = { id: 'T', role: 'lead', difficulty: 'high', risk: 'high', context: 'short' };
  for (const role of ['lead', 'explorer', 'qa']) {
    const selection = await selectRoute({ runtime: 'agy', config, task: { ...task, role } });
    assert.equal(selection.model, 'sample-light');
    assert.equal(selection.effort, undefined);
  }
  await assert.rejects(selectRoute({ runtime: 'agy', config, task: { ...task, role: 'coder' } }), /model_capability_required/);
  await assert.rejects(selectRoute({ runtime: 'agy', config, task: { ...task, contextTokens: 10000 } }), /no_model_candidate/);
});

test('AC-STU-06 AC-DESK-02 AC-CHAT-07 the model a CLI is configured with is used as it is and honors explicit permissions', async () => {
  const { selectRoute } = await import('../../tools/studio/routing.mjs');
  const config = { verified: true, managedByCli: true, model: 'gpt-6.9-demo[1m]', catalog: [{ id: 'gpt-6.9-demo[1m]' }, { id: 'unrelated', description: 'flagship coding', efforts: ['high'] }], allowedModels: ['gpt-6.9-demo[1m]'] };
  const task = { id: 'T', role: 'reviewer', difficulty: 'high', risk: 'high', context: 'short' };
  const select = (more) => selectRoute({ runtime: 'codex', config: { ...config, ...more }, task });
  assert.equal((await select()).model, 'gpt-6.9-demo[1m]');
  await assert.rejects(select({ allowedModels: ['unrelated'] }), /no_model_candidate/);
  await assert.rejects(select({ model: 'missing' }), /no_model_candidate/);
});

test('AC-STU-05 AGY selects from TSV for a low-risk light coder assignment', async () => {
  const { selectRoute } = await import('../../tools/studio/routing.mjs');
  const config = { verified: true, allowedModels: ['sample-light'], catalog: [{ id: 'sample-light', name: 'AGY Fast' }] };
  const task = { id: 'T', role: 'coder', difficulty: 'low', risk: 'low', context: 'short' };
  const select = (task) => selectRoute({ runtime: 'agy', config, task });
  assert.equal((await select(task)).model, 'sample-light');
  await assert.rejects(select({ ...task, risk: 'high' }), /model_capability_required/);
  await assert.rejects(select({ ...task, difficulty: 'high' }), /model_capability_required/);
});
