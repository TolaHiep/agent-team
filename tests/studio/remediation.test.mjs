import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkflow } from "../../tools/studio/workflow.mjs";
function setup(goal = "hello") {
  const root = mkdtempSync(join(tmpdir(), "studio-regression-"));
  const events = [];
  const options = {
    fixture: true,
    stateDir: join(root, "state"),
    projects: [{ id: "p", path: root, files: ["result.txt"] }],
  };
  const ctx = { sessionId: "s", store: { appendEvent: (e) => events.push(e) } };
  return { options, events, ctx, flow: createWorkflow(options), goal };
}
test("AC-STU-04 invalid commands preserve pending approval and events", async () => {
  const { flow, ctx, events } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "hello" },
    ctx,
  );
  const count = events.length;
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: "wrong",
          decision: "approve",
        },
        ctx,
      )
    ).error,
    "permission_denied",
  );
  assert.equal(events.length, count);
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).status,
    "completed",
  );
});
test("AC-STU-03 lead executes and revision emits one transfer with feedback", async () => {
  const { flow, ctx, events } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "revise" },
    ctx,
  );
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).status,
    "completed",
  );
  assert.ok(events.some((e) => e.type === "completed" && e.actor === "lead"));
  assert.equal(
    events.filter(
      (e) =>
        ["handoff", "revision"].includes(e.type) &&
        e.actor === "reviewer" &&
        e.recipient === "coder",
    ).length,
    1,
  );
});
test("AC-STU-04 restart recovers stopped checkpoint and demands fresh approval", async () => {
  const { flow, ctx, options, events } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "quota-review" },
    ctx,
  );
  await flow.command(
    {
      action: "approve",
      projectId: "p",
      approvalId: first.approvalId,
      decision: "approve",
    },
    ctx,
  );
  const recovered = createWorkflow(options);
  const resume = await recovered.command(
    { action: "resume", projectId: "p", runId: events.at(-1).runId },
    ctx,
  );
  assert.equal(resume.status, "approval_required");
  assert.notEqual(resume.approvalId, first.approvalId);
});
test("AC-STU-07 live dispatch cannot manufacture phase 4 approval", async () => {
  const { options, ctx } = setup();
  const flow = createWorkflow({
    ...options,
    fixture: false,
    workshopRoot: options.stateDir,
  });
  assert.equal(
    (
      await flow.command(
        { action: "dispatch", projectId: "p", goal: "hello" },
        ctx,
      )
    ).error,
    "permission_denied",
  );
});

test("AC-STU-04 overlapping commands cannot resume while a CLI is running", async () => {
  const { flow, ctx, events } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "slow" },
    ctx,
  );
  const running = flow.command(
    {
      action: "approve",
      projectId: "p",
      approvalId: first.approvalId,
      decision: "approve",
    },
    ctx,
  );
  await new Promise((r) => setTimeout(r, 30));
  const before = events.length;
  assert.equal(
    (
      await flow.command(
        { action: "resume", projectId: "p", runId: events.at(-1).runId },
        ctx,
      )
    ).error,
    "permission_denied",
  );
  assert.equal(events.length, before);
  await flow.command({ action: "interrupt", projectId: "p" }, ctx);
  await running;
});
async function runTask(flow, ctx, goal) {
  const first = await flow.command({ action: "dispatch", projectId: "p", goal }, ctx);
  return flow.command({ action: "approve", projectId: "p", approvalId: first.approvalId, decision: "approve" }, ctx);
}
test("AC-STU-03 AC-BUD-01 lightweight coder routes through agy and a reached limit stops before launch", async () => {
  const { options, ctx, events } = setup();
  options.projects[0].difficulty = "low";
  const flow = createWorkflow(options);
  assert.equal((await runTask(flow, ctx, "measured")).status, "completed");
  assert.equal(events.find((e) => e.type === "completed" && e.actor === "coder").runtime, "agy");
  await flow.command({ action: "set-budget", projectId: "p", tokens: 1 }, ctx);
  const started = events.filter((e) => e.type === "started").length;
  assert.equal((await runTask(flow, ctx, "measured")).error, "budget_exhausted");
  assert.equal(events.filter((e) => e.type === "started").length, started);
});

test("AC-STU-03 AC-BUD-01 project limit counts measured tokens across completed tasks and restarts", async () => {
  const { options, ctx } = setup();
  const flow = createWorkflow(options);
  // Five turns of 17 measured tokens: the fifth starts below the limit and reaches it exactly.
  await flow.command({ action: "set-budget", projectId: "p", tokens: 85 }, ctx);
  assert.equal((await runTask(flow, ctx, "measured")).status, "completed");
  assert.equal((await runTask(createWorkflow(options), ctx, "measured")).error, "budget_exhausted");
});

test("AC-STU-03 lightweight work and design use their assigned runtimes", async () => {
  const { options, ctx, events } = setup();
  options.projects[0].difficulty = "low";
  options.projects[0].hasUI = true;
  const flow = createWorkflow(options);
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "hello" },
    ctx,
  );
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).status,
    "completed",
  );
  assert.equal(
    events.find((e) => e.actor === "coder" && e.type === "completed").runtime,
    "agy",
  );
  assert.equal(
    events.find((e) => e.actor === "ui-designer" && e.type === "completed")
      .runtime,
    "claude",
  );
});

test("AC-STU-03 lead plan reaches coder through explorer handoff", async () => {
  const { flow, ctx } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "plan-check" },
    ctx,
  );
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).status,
    "completed",
  );
});

test("AC-STU-07 live web task requires pinned mockup and invalidates changed spec", async () => {
  const { mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const { options, ctx } = setup();
  const root = options.projects[0].path;
  const workshop = mkdtempSync(join(tmpdir(), "studio-approved-"));
  mkdirSync(join(workshop, ".state", "sessions"), { recursive: true });
  mkdirSync(join(root, ".team"));
  mkdirSync(join(root, "design", "mockup"), { recursive: true });
  writeFileSync(
    join(workshop, ".state", "sessions", "s.json"),
    JSON.stringify({
      phase: 4,
      route: "feature",
      phaseId: "approved-phase",
      project_path: root,
    }),
  );
  writeFileSync(join(root, ".team", "spec.md"), "- AC-01 [P0]: approved");
  writeFileSync(
    join(root, ".team", "gate.config.json"),
    JSON.stringify({ profile: "web" }),
  );
  writeFileSync(
    join(root, "design", "mockup", "index.html"),
    "approved mockup",
  );
  const approved = { phaseId: "approved-phase", files: {} };
  for (const file of [".team/spec.md", ".team/gate.config.json"])
    approved.files[file] = createHash("sha256")
      .update(readFileSync(join(root, file)))
      .digest("hex");
  options.projects[0].approved = approved;
  const flow = createWorkflow({
    ...options,
    fixture: false,
    workshopRoot: workshop,
  });
  assert.equal(
    (
      await flow.command(
        { action: "dispatch", projectId: "p", goal: "hello" },
        ctx,
      )
    ).error,
    "permission_denied",
  );
  approved.files["design/mockup/index.html"] = createHash("sha256")
    .update("approved mockup")
    .digest("hex");
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "hello" },
    ctx,
  );
  assert.equal(first.status, "approval_required");
  writeFileSync(join(root, ".team", "spec.md"), "changed");
  // Mục 1.2.1 review-2026-12-21: thư mục đổi sau khi xin duyệt báo đúng mã project_changed.
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).error,
    "project_changed",
  );
  assert.equal(
    (
      await flow.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: first.approvalId,
          decision: "reject",
        },
        ctx,
      )
    ).status,
    "rejected",
  );
  // Spec lệch bản đã duyệt thì giao việc mới vẫn bị từ chối.
  assert.equal(
    (
      await flow.command(
        { action: "dispatch", projectId: "p", goal: "hello" },
        ctx,
      )
    ).error,
    "permission_denied",
  );
});
test("AC-STU-05 connection checks auth status rather than executable help", async () => {
  const { writeFileSync } = await import("node:fs");
  const { options, ctx } = setup();
  const cli = join(options.stateDir, "auth-cli.mjs");
  // Use the shared fake CLI for features and the sandbox probe, then simulate an expired login.
  writeFileSync(cli, `if(process.argv.at(-1)==='status'){console.error('login required');process.exit(1)}
    await import(${JSON.stringify(new URL('../fixtures/studio/cli.mjs', import.meta.url).href)});`);
  const flow = createWorkflow({
    ...options,
    fixture: false,
    runtimes: { codex: { executable: process.execPath, cliScript: cli } },
  });
  const result = await flow.command(
    { action: "check-connection", projectId: "p", runtime: "codex" },
    ctx,
  );
  assert.equal(result.available, false);
  assert.equal(result.error, "login_required");
});

test("AC-STU-07 forged container PASS cannot replace host gate evidence", async () => {
  const { approvedDigest } = await import("../fixtures/studio/gate-snapshot.mjs");
  const { mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
  const { runIsolatedGate } = await import("../../tools/studio/workflow.mjs");
  const root = mkdtempSync(join(tmpdir(), "studio-forged-gate-"));
  mkdirSync(join(root, ".team"));
  writeFileSync(
    join(root, ".team", "spec.md"),
    "- AC-01 [P0]: real requirement",
  );
  writeFileSync(
    join(root, ".team", "gate.config.json"),
    JSON.stringify({
      test_cmd: "fake",
      results: { format: "junit", path: ".team/junit.xml" },
    }),
  );
  const runner = join(root, "fake-docker.mjs");
  writeFileSync(
    runner,
    `import {writeFileSync} from 'node:fs';import {join} from 'node:path';const mount=process.argv.find(a=>a.startsWith('type=bind,source=')&&a.endsWith('target=/project'));const root=mount.slice('type=bind,source='.length,-',target=/project'.length);writeFileSync(join(root,'.team','gate-report.json'),JSON.stringify({decision:'PASS',phase:4,route:'feature',phaseId:'pinned',at:new Date().toISOString()}));`,
  );
  const result = await runIsolatedGate(
    {
      root,
      runId: "run",
      snapshot: approvedDigest(root, [
        [".team", "gate.config.json"], [".team", "spec.md"], ["fake-docker.mjs"],
      ]),
      workshopState: { phaseId: "pinned" },
    },
    {
      executable: process.execPath,
      cliScript: runner,
      image: "sha256:" + "a".repeat(64),
      workshopRoot: root,
    },
  );
  assert.equal(result.error, "gate_failed");
  const report = JSON.parse(
    readFileSync(join(root, ".team", "gate-report.json"), "utf8"),
  );
  assert.equal(report.decision, "FAIL");
  assert.equal(report.phaseId, "pinned");
});
