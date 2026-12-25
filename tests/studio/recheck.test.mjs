import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkflow } from "../../tools/studio/workflow.mjs";
import { runProcess } from "../../tools/studio/adapters.mjs";
function setup() {
  const root = mkdtempSync(join(tmpdir(), "studio-final-"));
  const events = [];
  const options = {
    fixture: true,
    stateDir: join(root, "state"),
    projects: [{ id: "p", path: root, files: ["result.txt"], risk: "low" }],
  };
  const ctx = { sessionId: "s", store: { appendEvent: (e) => events.push(e) } };
  return { root, events, options, ctx, flow: createWorkflow(options) };
}
async function run(flow, ctx, goal) {
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal },
    ctx,
  );
  return flow.command(
    {
      action: "approve",
      projectId: "p",
      approvalId: first.approvalId,
      decision: "approve",
    },
    ctx,
  );
}
test("AC-STU-03 lead controls constrained goal difficulty and optional design without removing review", async () => {
  const { flow, ctx, events, root } = setup();
  assert.equal((await run(flow, ctx, "plan-change")).status, "completed");
  assert.match(readFileSync(join(root, "result.txt"), "utf8"), /planned-work/);
  assert.equal(
    events.find((e) => e.type === "completed" && e.actor === "coder").runtime,
    "agy",
  );
  assert.ok(
    events.some((e) => e.type === "completed" && e.actor === "reviewer"),
  );
});
test("AC-STU-04 ENOENT is stopped and timeout kills descendants", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-tree-"));
  assert.deepEqual(
    await runProcess({ executable: join(dir, "missing.exe"), cwd: dir }),
    { error: "missing_cli", stopped: true },
  );
  const script = join(dir, "tree.mjs");
  const pidFile = join(dir, "pid");
  writeFileSync(
    script,
    `import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});writeFileSync(${JSON.stringify(pidFile)},String(child.pid));setInterval(()=>{},1000);`,
  );
  const result = await runProcess({
    executable: process.execPath,
    args: [script],
    cwd: dir,
    timeoutMs: 1000,
  });
  assert.equal(result.error, "timeout");
  assert.equal(result.stopped, true);
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.throws(() => process.kill(pid, 0));
});
test("AC-STU-07 snapshot failure leaves no lock and corrected dispatch works", async () => {
  const { flow, ctx, root, options } = setup();
  const target = mkdtempSync(join(tmpdir(), "studio-link-target-"));
  const link = join(root, "outside");
  symlinkSync(target, link, "junction");
  assert.equal(
    (
      await flow.command(
        { action: "dispatch", projectId: "p", goal: "hello" },
        ctx,
      )
    ).error,
    "symlink_unsupported",
  );
  assert.equal(
    readdirSync(options.stateDir).filter((f) => f.endsWith(".lock")).length,
    0,
  );
  unlinkSync(link);
  assert.equal(
    (
      await flow.command(
        { action: "dispatch", projectId: "p", goal: "hello" },
        ctx,
      )
    ).status,
    "approval_required",
  );
});
test("AC-STU-03 capability retry pins stronger model and remaining files through a stopped run and restart", async () => {
  const { options, ctx, events, root } = setup();
  options.projects[0].difficulty = "low";
  options.projects[0].files.push("remaining.txt");
  const flow = createWorkflow(options);
  assert.equal((await run(flow, ctx, "retry-flow")).error, "login_required");
  const initial = events.find(
    (e) => e.recipient === "coder" && e.type === "handoff",
  ).requestedModel;
  const lock = join(
    options.stateDir,
    readdirSync(options.stateDir).find((f) => f.endsWith(".lock")),
  );
  const saved = JSON.parse(readFileSync(lock, "utf8"));
  assert.notEqual(saved.retrySelection.model, initial);
  assert.deepEqual(saved.remainingWork.files, ["remaining.txt"]);
  const restarted = createWorkflow(options);
  const resumed = await restarted.command(
    { action: "resume", projectId: "p", runId: saved.runId },
    ctx,
  );
  assert.equal(resumed.status, "approval_required");
  assert.equal(
    (
      await restarted.command(
        {
          action: "approve",
          projectId: "p",
          approvalId: resumed.approvalId,
          decision: "approve",
        },
        ctx,
      )
    ).status,
    "completed",
  );
  assert.equal(
    events.findLast((e) => e.recipient === "coder" && e.type === "handoff")
      .requestedModel,
    saved.retrySelection.model,
  );
  assert.ok(readFileSync(join(root, "remaining.txt"), "utf8").length);
});

test("AC-STU-03 optional design can be omitted and lead cannot expand the file scope", async () => {
  const a = setup();
  a.options.projects[0].hasUI = true;
  const flow = createWorkflow(a.options);
  assert.equal((await run(flow, a.ctx, "plan-no-design")).status, "completed");
  assert.ok(!a.events.some((e) => e.actor === "ui-designer"));
  const b = setup();
  assert.equal(
    (await run(b.flow, b.ctx, "plan-escape")).error,
    "permission_denied",
  );
  assert.ok(
    !b.events.some((e) => e.actor === "coder" && e.type === "completed"),
  );
});
test("AC-STU-04 interrupted stopped tree permits fresh approval", async () => {
  const { flow, ctx, events } = setup();
  const first = await flow.command(
    { action: "dispatch", projectId: "p", goal: "slow" },
    ctx,
  );
  const pending = flow.command(
    {
      action: "approve",
      projectId: "p",
      approvalId: first.approvalId,
      decision: "approve",
    },
    ctx,
  );
  await new Promise((r) => setTimeout(r, 250));
  await flow.command({ action: "interrupt", projectId: "p" }, ctx);
  assert.equal((await pending).error, "interrupted");
  const resume = await flow.command(
    { action: "resume", projectId: "p", runId: events.at(-1).runId },
    ctx,
  );
  assert.equal(resume.status, "approval_required");
  assert.notEqual(resume.approvalId, first.approvalId);
});
test("AC-STU-03 retry remaining files constrain edits as well as the packet", async () => {
  const { options, ctx, root } = setup();
  options.projects[0].difficulty = "low";
  options.projects[0].files.push("remaining.txt");
  const flow = createWorkflow(options);
  assert.equal(
    (await run(flow, ctx, "retry-edit-escape")).error,
    "permission_denied",
  );
  assert.doesNotMatch(readFileSync(join(root, "result.txt"), "utf8"), /escape/);
});

test("AC-STU-04 interrupted gate verifies its daemon container is removed before resume", async () => {
  const { approvedDigest } = await import("../fixtures/studio/gate-snapshot.mjs");
  const { mkdirSync, existsSync } = await import("node:fs");
  const { runIsolatedGate } = await import("../../tools/studio/workflow.mjs");
  const root = mkdtempSync(join(tmpdir(), "studio-gate-stop-"));
  mkdirSync(join(root, ".team"));
  writeFileSync(join(root, ".team", "spec.md"), "- AC-01 [P0]: test");
  writeFileSync(
    join(root, ".team", "gate.config.json"),
    JSON.stringify({
      test_cmd: "fake",
      results: { format: "junit", path: ".team/junit.xml" },
    }),
  );
  const dir = mkdtempSync(join(tmpdir(), "studio-docker-cli-"));
  const cli = join(dir, "cli.mjs");
  const marker = join(dir, "removed");
  writeFileSync(
    cli,
    `import {writeFileSync} from 'node:fs';if(process.argv.includes('rm')){writeFileSync(${JSON.stringify(marker)},'removed')}else{setInterval(()=>{},1000)}`,
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 500);
  const result = await runIsolatedGate(
    { root, controller, snapshot: approvedDigest(root, [
      [".team", "gate.config.json"], [".team", "spec.md"],
    ]) },
    {
      executable: process.execPath,
      cliScript: cli,
      image: "sha256:" + "a".repeat(64),
      workshopRoot: root,
    },
  );
  clearTimeout(timer);
  assert.equal(result.error, "interrupted");
  assert.equal(result.stopped, true);
  assert.equal(existsSync(marker), true);
});

test("AC-STU-03 successful capability retry clears its scope before an ordinary revision", async () => {
  const { options, ctx, root } = setup();
  options.projects[0].difficulty = "low";
  options.projects[0].files.push("remaining.txt");
  const flow = createWorkflow(options);
  assert.equal((await run(flow, ctx, "retry-cycle")).error, "fallback_unavailable");
  assert.equal(
    readFileSync(join(root, "result.txt"), "utf8"),
    "ordinary-revision",
  );
  const lock = join(
    options.stateDir,
    readdirSync(options.stateDir).find((file) => file.endsWith(".lock")),
  );
  const saved = JSON.parse(readFileSync(lock, "utf8"));
  assert.equal(saved.capabilityRetried, true);
  for (const key of ["capabilityRetry", "remainingWork", "retrySelection"])
    assert.equal(saved[key], undefined);
});
