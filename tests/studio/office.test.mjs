import test from "node:test";
import assert from "node:assert/strict";
const office = await import("../../tools/studio/public/office.mjs").catch(
  () => ({}),
);
test("AC-STU-10 handoff paths start at the sender's seat, use the shared aisle and end at the real recipient", () => {
  for (const [a, b] of [
    ["lead", "coder"],
    ["reviewer", "ui-designer"],
    ["coder", "qa"],
    ["qa", "lead"],
  ]) {
    const p = office.route(a, b), desk = office.desks[b];
    assert.deepEqual(p[0], office.seatOf(a));
    assert.ok(p.some(([, z]) => z > office.CORRIDOR.z0 && z < office.CORRIDOR.z1));
    assert.ok(Math.hypot(p.at(-1)[0] - desk.x, p.at(-1)[1] - desk.z) < 1.1);
  }
  assert.throws(() => office.route("lead", "nobody"), /invalid_role/);
});
test("AC-STU-02 AC-STU-10 immediate status, per-actor queue, duplicate catchup and reduced motion", () => {
  assert.equal(typeof office.createOfficeState, "function");
  const s = office.createOfficeState();
  const event = {
    projectId: "p",
    sessionId: "s",
    eventId: "e1",
    seq: 1,
    type: "handoff",
    actor: "reviewer",
    recipient: "coder",
    confirmed: true,
    taskId: "t",
    runId: "r",
  };
  assert.equal(s.accept(event), true);
  assert.equal(s.roles.coder.taskId, "t");
  s.accept({ ...event, eventId: "e2", seq: 2 });
  s.accept(event);
  assert.equal(s.queue.length, 2);
  assert.equal(s.take().eventId, "e1");
  assert.equal(s.take().eventId, "e2");
  assert.equal(s.take(), undefined);
  // The oldest event walks first, whoever sent it; a long backlog keeps the five newest.
  for (const [seq, actor, recipient] of [[13, "coder", "qa"], [11, "reviewer", "coder"], [12, "lead", "coder"], [14, "coder", "qa"], [15, "qa", "lead"], [16, "qa", "lead"], [17, "lead", "coder"]])
    s.accept({ ...event, eventId: "q" + seq, seq, actor, recipient });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => s.take()?.seq), [13, 14, 15, 16, 17, undefined]);
  const reduced = office.createOfficeState({ reducedMotion: true });
  reduced.accept(event);
  assert.equal(reduced.queue.length, 0);
  assert.equal(reduced.roles.coder.taskId, "t");
  // Handing work to oneself is recorded but nobody walks; a line of talk leaves the status alone.
  s.accept({ ...event, eventId: "e3", recipient: "reviewer" });
  assert.equal(s.queue.length, 0);
  s.accept({ ...event, eventId: "e4", type: "talk", actor: "coder", text: "Em xong rồi" });
  assert.equal(s.roles.coder.type, "handoff");
  s.seek([event]);
  assert.equal(s.queue.length, 0);
  assert.equal(s.accept(event), false);
});

import { launchBrowser } from "./browser.mjs";
import { sceneBrowser } from "./office-page.mjs";
// Work is given in the chat; the sample CLI passes a message with "Thêm" on to Coder.
const give = async (page, goal) => {
  await page.getByLabel("Tin nhắn cho nhóm").fill(goal);
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  await page.getByRole("button", { name: "Xem và duyệt", exact: true }).click();
};
// Building the scene blocks the page for a moment right after the data is shown; tests with short limits start after it.
const settled = async (page) => {
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  await page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 60000 });
};
import { createStudioServer } from "../../tools/studio/server.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("AC-STU-01 AC-STU-03 AC-STU-05 AC-STU-06 AC-STU-07 AC-STU-09 actual fixture UI dispatch approval connections history and mobile", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-ui-")),
    projects: [{ id: "demo" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 900 },
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.getByText("Dữ liệu mẫu", { exact: true }).waitFor();
    await give(page, "Thêm fixture output");
    await page.getByRole("button", { name: "Duyệt và giao Coder", exact: true }).click();
    await page
      .locator("#notice")
      .filter({ hasText: "Hoàn tất" })
      .waitFor({ timeout: 60000 });
    // Coder is the agent in view: finished, idle again, with the last work and its result.
    await page.getByRole("tab", { name: "Chi tiết", exact: true }).click();
    assert.match(await page.locator("#details").innerText(), /Coder[\s\S]*Đang rảnh[\s\S]*Việc gần nhất[\s\S]*Thêm fixture output[\s\S]*Runtime\s+Claude Code/);
    await page.getByRole("button", { name: "Kết nối", exact: true }).click();
    await page
      .getByRole("button", { name: "Kiểm tra Claude Code", exact: true })
      .click();
    const claude = page.locator("#tools > li").filter({ has: page.getByRole("heading", { name: "Claude Code", exact: true }) });
    await claude.getByText("Đã đăng nhập", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Lịch sử", exact: true }).click();
    await page.getByLabel("Tua theo mục").waitFor();
    let posts = 0;
    page.on("request", (r) => {
      if (r.method() === "POST") posts++;
    });
    await page.getByLabel("Tua theo mục").fill("1");
    assert.equal(posts, 0);
    assert.match(await page.locator("#timeline").innerText(), /Trưởng phòng giao cho Coder/);
    await page.setViewportSize({ width: 600, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await app.close();
  }
});

test("AC-STU-02 AC-STU-10 WebGL transfer uses event recipient and completes; reload does not replay; fallback remains usable", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-motion-")),
    projects: [{ id: "demo" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 900 },
    });
    await page.clock.install();
    await page.goto(url);
    await page.getByText("Dữ liệu mẫu", { exact: true }).waitFor();
    assert.equal(await page.locator("#room").getAttribute("class"), null);
    await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
    const built = page.locator('#room:not([aria-busy="true"])');
    // A frame of software WebGL can take seconds, so the walk itself runs on a paused clock.
    const freeze = async () => page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500));
    await built.waitFor({ timeout: 60000 });
    const store = app.stores.get("demo");
    const report = page.locator("#report"), expected = "Reviewer → Coder · motion-task";
    // Use the Node clock, not the simulated animation clock or Playwright polling.
    const frame = Promise.withResolvers();
    await page.exposeFunction("reportVisible", (statusFirst) => {
      frame.resolve({ at: performance.now(), statusFirst });
    });
    await report.evaluate((node, text) => {
      requestAnimationFrame(function check() {
        const rect = node.getBoundingClientRect();
        if (node.innerText === text && rect.width && rect.height &&
            node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          window.reportVisible(document.querySelector("#marker").hidden);
        } else requestAnimationFrame(check);
      });
    }, expected);
    const started = performance.now();
    const deadline = setTimeout(() => frame.resolve({ at: Infinity }), 2000);
    store.appendEvent({
      type: "revision",
      actor: "reviewer",
      recipient: "coder",
      confirmed: true,
      taskId: "motion-task",
      runId: "motion-run",
      reason: "review_changes",
    });
    const { at, statusFirst } = await frame.promise;
    clearTimeout(deadline);
    assert.ok(at - started <= 2000, "report not visible within 2000 ms of appendEvent");
    assert.equal(statusFirst, true, "status must render before motion");
    await freeze();
    await report.filter({ hasText: expected }).waitFor({ timeout: 15000 });
    await page.clock.runFor(40); // The walk starts a moment after the status has painted; the clock may have stopped in between.
    await page
      .locator("#marker")
      .filter({ hasText: "Reviewer · motion-task" })
      .waitFor();
    await page.clock.fastForward(3000);
    assert.match(await page.locator("#marker").textContent(), /^Reviewer/);
    await page.clock.fastForward(22000);
    assert.equal(await page.locator("#marker").isVisible(), false);
    await page.clock.resume();
    await page.reload();
    await page.getByText("Dữ liệu mẫu", { exact: true }).waitFor();
    await built.waitFor({ timeout: 60000 });
    assert.equal(await page.locator("#marker").isVisible(), false);
    await page.getByRole("button", { name: "Lịch sử", exact: true }).click();
    await page.getByLabel("Tua theo mục").waitFor();
    await freeze();
    await page
      .getByRole("button", { name: "Xem bàn giao tại mốc này", exact: true })
      .click({ timeout: 30000 });
    await page.clock.runFor(40); // The status paints first, then the walk starts.
    await page.clock.fastForward(1000);
    await page
      .locator("#marker")
      .filter({ hasText: "Reviewer · motion-task" })
      .waitFor();
    await page.getByLabel("Tua theo mục").fill("0");
    assert.equal(await page.locator("#marker").isVisible(), false);
    await page.getByRole("button", { name: "Văn phòng", exact: true }).click();
    await page.locator("canvas").dispatchEvent("webglcontextlost");
    await page.locator("#zone-list").getByRole("button", { name: "Reviewer", exact: true }).click();
    assert.ok(
      (await page.locator("#details").innerText()).includes(
        "Reviewer yêu cầu sửa",
      ),
    );
  } finally {
    await browser.close();
    await app.close();
  }
});

test("AC-STU-04 AC-STU-07 authenticated status recovers lost approval response without mutating or publishing approval", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-recovery-")),
    projects: [{ id: "demo" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    assert.equal((await fetch(url + "/api/job?projectId=demo")).status, 401);
    const page = await browser.newPage();
    await page.goto(url);
    await page.getByText("Dữ liệu mẫu", { exact: true }).waitFor();
    const first = await page.evaluate(async () => {
      const r = await fetch("/api/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Studio-Session-Key": localStorage.getItem("studio-session-key") },
        body: JSON.stringify({
          action: "dispatch",
          projectId: "demo",
          requestId: "lost-response",
          goal: "recover fixture",
        }),
      });
      return r.json();
    });
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    const review = page.getByRole("button", { name: "Xem và duyệt", exact: true });
    await review.waitFor({ timeout: 30000 });
    const status = await page.evaluate(async () =>
      (await fetch("/api/job?projectId=demo", { headers: { "X-Studio-Session-Key": localStorage.getItem("studio-session-key") } })).json(),
    );
    assert.equal(status.approvalId, first.approvalId);
    assert.equal(status.taskId, first.taskId);
    assert.equal(
      JSON.stringify(app.stores.get("demo").snapshot()).includes(
        first.approvalId,
      ),
      false,
    );
    await review.click();
    await page.getByRole("button", { name: "Từ chối", exact: true }).click();
    await page.getByRole("button", { name: "Từ chối " + first.taskId.slice(0, 8), exact: true }).click();
    await page.waitForFunction(
      async () =>
        (await (await fetch("/api/job?projectId=demo", { headers: { "X-Studio-Session-Key": localStorage.getItem("studio-session-key") } })).json()).status ===
        "idle",
    );
  } finally {
    await browser.close();
    await app.close();
  }
});

test("AC-STU-02 role metadata resets at every identity boundary", () => {
  const old = {
    projectId: "p",
    sessionId: "s",
    taskId: "t",
    runId: "r",
    eventId: "old",
    actor: "coder",
    type: "completed",
    files: ["old.txt"],
    runtime: "claude",
    requestedModel: "old-model",
    actualModel: "old-model",
    modelVerified: true,
    gate: "PASS",
  };
  for (const key of ["projectId", "sessionId", "taskId", "runId"]) {
    const s = office.createOfficeState();
    s.accept(old);
    const next = {
      projectId: "p",
      sessionId: "s",
      taskId: "t",
      runId: "r",
      eventId: "new",
      actor: "coder",
      type: "started",
      [key]: "new",
    };
    s.accept(next);
    assert.deepEqual(s.roles.coder, next, key);
  }
  const same = office.createOfficeState();
  same.accept(old);
  same.accept({ ...old, eventId: "status", type: "status" });
  assert.deepEqual(same.roles.coder.files, ["old.txt"]);
});

test("AC-STU-04 approve transport failure reconciles authoritative pending approval", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-network-")),
    projects: [{ id: "demo" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(url);
    await settled(page);
    await give(page, "Thêm network");
    const approve = page.getByRole("button", { name: "Duyệt và giao Coder", exact: true });
    await approve.waitFor();
    await page.route("**/api/commands", (route) =>
      route.request().postDataJSON().action === "approve"
        ? route.abort("failed")
        : route.continue(),
    );
    await approve.click();
    await page.getByRole("dialog").getByRole("status").filter({ hasText: "Chưa chắc Studio đã nhận" }).waitFor({ timeout: 3000 });
    assert.equal(await approve.isEnabled(), true);
    assert.equal(
      await page
        .getByRole("button", { name: "Ngắt công việc", exact: true })
        .count(),
      0,
    );
  } finally {
    await browser.close();
    await app.close();
  }
});

test('AC-STU-07 gate approval asks for diff review without exposing source', async (t) => {
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), 'studio-gate-warning-')),
    projects: [{ id: 'demo' }], onCommand: async () => ({ status: 'approval_required', stage: 'gate', approvalId: 'a', diff: 'private-source-sentinel' }),
  });
  const url = await app.listen(0); t.after(() => app.close());
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(url);
  await page.getByRole('button', { name: 'Xem và duyệt', exact: true }).click();
  await page.getByRole('button', { name: 'Duyệt chạy gate', exact: true }).waitFor();
  const details = await page.getByRole('dialog').innerText();
  assert.match(details, /kiểm tra diff trước khi duyệt/i);
  assert.match(details, /test chạy cùng tiến trình với mã dự án/i);
  assert.doesNotMatch(details, /private-source-sentinel/);
});

test('AC-STU-04 AC-DESK-04 R3 cancel-only handoff hides resume even with an unchanged snapshot', async (t) => {
  const commands = [];
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), 'studio-rebound-ui-')), projects: [{ id: 'demo' }], onCommand: async (body) => {
    if (body.action === 'status') return commands.length ? { status: 'idle' } : {
      status: 'blocked', taskId: 'recovered', runId: 'r', canCancel: true, cancelId: 'token', cancelOnly: true, projectChanged: false,
    };
    commands.push(body); return { status: 'cancelled' };
  } });
  const url = await app.listen(0); t.after(() => app.close());
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(url);
  const cancel = page.getByRole('button', { name: 'Hủy task', exact: true });
  await cancel.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Tiếp tục sau đối chiếu' }).count(), 0);
  assert.match(await page.locator('#log').innerText(), /mã dự án đã thay đổi.*chỉ có thể hủy/i);
  await cancel.click(); await cancel.waitFor({ state: 'detached' });
  assert.deepEqual(commands.map(({ action, taskId, cancelId }) => [action, taskId, cancelId]), [['cancel', 'recovered', 'token']]);
});

test('AC-STU-04 blocked task offers cancellation bound to the latest snapshot', async () => {
  let current = { status: 'blocked', reason: 'project_busy', taskId: 'cancel-task', runId: 'run-1', canCancel: true, cancelId: 'fresh-token', projectChanged: true };
  let received;
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), 'studio-cancel-ui-')), projects: [{ id: 'demo' }], onCommand: async (body) => {
    if (body.action === 'status') return current;
    received = body;
    current = { status: 'idle' };
    return { status: 'cancelled' };
  } });
  const url = await app.listen(0), browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    await page.goto(url);
    await settled(page);
    assert.match(await page.locator('#log').innerText(), /Dự án đang được sử dụng/);
    await page.getByRole('button', { name: 'Hủy task', exact: true }).click({ timeout: 3000 });
    await page.getByRole('button', { name: 'Hủy task', exact: true }).waitFor({ state: 'detached' });
    assert.equal(received.action, 'cancel');
    assert.equal(received.taskId, 'cancel-task');
    assert.equal(received.cancelId, 'fresh-token');
  } finally { await browser.close(); await app.close(); }
});

test('AC-STU-04 AC-DESK-05 N1 N5 unconfirmed workflow stop offers reconciliation and changed project hides resume', async () => {
  let current = { status: 'blocked', stage: 'gate', error: 'gate_failed', taskId: 'gate-task', runId: 'run-1', canCancel: false, cancelId: 'token', projectChanged: false };
  let statusCalls = 0;
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), 'studio-reconcile-ui-')), projects: [{ id: 'demo' }], onCommand: async (body) => {
    if (body.action === 'status') { statusCalls++; return current; }
    return { error: 'permission_denied', status: 'blocked' };
  } });
  const url = await app.listen(0), browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    await page.goto(url);
    await settled(page);
    const details = page.locator('#log');
    await details.getByText('Chưa xác nhận tiến trình đã dừng.').waitFor({ timeout: 3000 });
    assert.match(await details.innerText(), /Gate chưa đạt/);
    assert.equal(await page.getByRole('button', { name: 'Tiếp tục sau đối chiếu', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Hủy task', exact: true }).count(), 0);
    current = { ...current, canCancel: true, projectChanged: true };
    const before = statusCalls;
    await page.getByRole('button', { name: 'Đối chiếu lại', exact: true }).click();
    await page.getByRole('button', { name: 'Hủy task', exact: true }).waitFor({ timeout: 3000 });
    assert.ok(statusCalls > before);
    assert.match(await details.innerText(), /Dự án đã thay đổi từ lúc duyệt/);
    assert.equal(await page.getByRole('button', { name: 'Tiếp tục sau đối chiếu', exact: true }).count(), 0);
    current = { ...current, projectChanged: false, error: 'project_moved' };
    await page.getByRole('button', { name: 'Hủy task', exact: true }).click();
    await page.getByRole('button', { name: 'Tiếp tục sau đối chiếu', exact: true }).waitFor({ timeout: 3000 });
    assert.match(await details.innerText(), /chọn lại qua hộp thoại Windows/);
  } finally { await browser.close(); await app.close(); }
});

test("AC-STU-02 AC-STU-08 project and replay reset clear stale handoff report", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-reset-")),
    projects: [{ id: "demo" }, { id: "empty" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(url);
    await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
    app.stores.get("demo").appendEvent({
      type: "handoff",
      actor: "coder",
      recipient: "qa",
      confirmed: true,
      taskId: "old-task",
      runId: "old-run",
    });
    await page.locator("#report").filter({ hasText: "old-task" }).waitFor();
    await page.getByRole("button", { name: "Lịch sử", exact: true }).click();
    await page.getByLabel("Tua theo mục").fill("0");
    assert.equal(await page.locator("#report").innerText(), "");
    await page.locator("#project").click();
    await page.getByRole("button", { name: "empty", exact: true }).click();
    await page.getByRole("button", { name: "Văn phòng", exact: true }).click();
    await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
    assert.equal(await page.locator("#report").innerText(), "");
    assert.equal(
      (await page.locator("#details").innerText()).includes("old-task"),
      false,
    );
  } finally {
    await browser.close();
    await app.close();
  }
});

test("AC-STU-10 walking appearance belongs to sender and only actual recipient greets", async () => {
  const app = createStudioServer({
    fixture: true,
    stateDir: mkdtempSync(join(tmpdir(), "studio-actors-")),
    projects: [{ id: "demo" }],
  });
  const url = await app.listen(0),
    browser = await launchBrowser(sceneBrowser);
  try {
    const page = await browser.newPage();
    const start = new Date("2026-01-01T00:00:00Z");
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 60_000));
    await page.goto(url);
    await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
    await page.evaluate(() => {
      const add = Kit.Scene.prototype.add;
      Kit.Scene.prototype.add = function (...nodes) {
        window.capturedScene = this;
        return add.apply(this, nodes);
      };
    });
    app.stores.get("demo").appendEvent({
      type: "handoff",
      actor: "reviewer",
      recipient: "qa",
      confirmed: true,
      taskId: "actor-task",
      runId: "actor-run",
    });
    await page.locator("#report").filter({ hasText: "actor-task" }).waitFor();
    assert.equal(await page.locator("#marker").isVisible(), false);
    // The build waits for the GPU with timers, which only run when the paused clock is moved.
    for (const busy = page.locator('#room[aria-busy="true"]'); await busy.count(); ) await page.clock.runFor(20);
    await page.clock.runFor(32); // Paint the report and start motion on the paused clock.
    await page.locator("#marker").waitFor();
    assert.match(await page.locator("#report").innerText(), /actor-task/);
    await page.clock.fastForward(10300);
    const data = await page.evaluate(() => {
      const scene = window.capturedScene;
      const walker = scene?.getObjectByName("walking:reviewer"),
        recipient = scene?.getObjectByName("seated:qa"),
        coder = scene?.getObjectByName("seated:coder");
      const colors = [];
      walker?.traverse((n) => {
        const c = n.geometry?.attributes.color;
        if (c)
          for (let i = 0; i < c.count; i++)
            colors.push([c.getX(i), c.getY(i), c.getZ(i)]);
      });
      const color = new Kit.Color(0xd4d5d3);
      return {
        fallback: document.querySelector("#room").className,
        names: scene?.children.map((n) => n.name).filter(Boolean),
        walker: !!walker?.visible,
        recipient: recipient?.rotation.y,
        coder: coder?.rotation.y,
        shirt: colors.some(
          (c) =>
            Math.abs(c[0] - color.r) < 1e-5 &&
            Math.abs(c[1] - color.g) < 1e-5 &&
            Math.abs(c[2] - color.b) < 1e-5,
        ),
      };
    });
    assert.equal(data.walker, true, JSON.stringify(data));
    assert.equal(data.shirt, true);
    assert.ok(data.recipient > 0.1);
    assert.equal(data.coder, 0);
    await page.clock.fastForward(22000);
    const end = await page.evaluate(() => {
      const walker = window.capturedScene.getObjectByName("walking:reviewer");
      return { qa: window.capturedScene.getObjectByName("seated:qa").rotation.y, at: [walker.position.x, walker.position.z], visible: walker.visible };
    });
    assert.deepEqual(end, { qa: 0, at: office.seatOf("reviewer"), visible: false }, "the sender is back at the own seat");
  } finally {
    await browser.close();
    await app.close();
  }
});
