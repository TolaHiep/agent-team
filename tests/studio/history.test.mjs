import test from "node:test";
import assert from "node:assert/strict";
import { sessionOf } from "./session.mjs";
const history = await import("../../tools/studio/public/history.mjs").catch(
  () => ({}),
);
test("AC-STU-08 replay seek is read-only, deduplicates runs and keeps unmeasured separate", () => {
  assert.equal(typeof history.summarize, "function");
  const events = [
    {
      seq: 1,
      time: 100,
      type: "started",
      taskId: "t",
      runId: "r",
      runtime: "claude",
    },
    {
      seq: 2,
      time: 500,
      type: "completed",
      taskId: "t",
      runId: "r",
      runtime: "claude",
      tokens: 12,
    },
    {
      seq: 3,
      time: 600,
      type: "revision",
      taskId: "t",
      runId: "r2",
      runtime: "codex",
    },
  ];
  assert.deepEqual(history.summarize(events), {
    measuredTokens: { claude: 12 },
    unmeasured: 0,
    revisions: 1,
    duration: 500,
  });
  assert.deepEqual(history.eventsAt(events, 1), [events[0]]);
  assert.equal(events.length, 3);
});

test('AC-STU-08 budget rejection and handoff do not count as runtime executions', () => {
  const events = [
    { taskId: 't', runId: 'blocked', time: 1, type: 'blocked', reason: 'budget_exhausted' },
    { taskId: 't', runId: 'waiting', time: 2, type: 'handoff' },
    { taskId: 't', runId: 'active', time: 3, type: 'started', runtime: 'claude' },
    { taskId: 't', runId: 'active', time: 4, type: 'blocked', reason: 'timeout' },
    { taskId: 't', runId: 'measured', time: 5, type: 'completed', runtime: 'codex', tokens: 12 },
    { taskId: 't', runId: 'measured', time: 6, type: 'gate', gate: 'PASS' },
  ];
  assert.deepEqual(history.summarize(events), { measuredTokens: { codex: 12 }, unmeasured: 1, revisions: 0, duration: 5 });
});

test("AC-STU-08 pending approval does not count as an executed unmeasured run", () => {
  assert.equal(
    history.summarize([
      {
        projectId: "p",
        sessionId: "s",
        taskId: "t",
        runId: "approval-run",
        seq: 1,
        time: 1,
        type: "approval",
      },
    ]).unmeasured,
    0,
  );
  assert.equal(
    history.summarize([
      { taskId: "t", runId: "r", seq: 1, time: 1, type: "approval" },
      {
        taskId: "t",
        runId: "r2",
        seq: 2,
        time: 2,
        type: "started",
        runtime: "codex",
      },
    ]).unmeasured,
    1,
  );
});

test("AC-STU-08 3.3 sessions API gives each session its first event time for the session label", async (t) => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createStudioServer } = await import("../../tools/studio/server.mjs");
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-sessions-")), projects: [{ id: "demo" }], now: () => 1766206800000 });
  await app.listen(0);
  t.after(() => app.close());
  const headers = { origin: app.origin, "content-type": "application/json" };
  const boot = await fetch(app.origin + "/api/bootstrap", { method: "POST", headers, body: JSON.stringify(app.bootstrap) });
  const session = await sessionOf(boot);
  const sessions = async () => (await (await fetch(app.origin + "/api/sessions?projectId=demo", { headers: session })).json()).sessions;
  assert.equal((await sessions())[0].startedAt, undefined);
  app.stores.get("demo").appendEvent({ type: "handoff", actor: "lead", recipient: "coder", taskId: "t", runId: "r", confirmed: true });
  assert.deepEqual((await sessions())[0], { sessionId: app.bootstrap.sessionId, current: true, startedAt: 1766206800000 });
});
