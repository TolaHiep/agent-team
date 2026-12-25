import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser } from "./browser.mjs";
import { createStudioServer } from "../../tools/studio/server.mjs";
import { zones } from "../../tools/studio/public/roster.mjs";
import { emit, event, head, openOffice, sceneBrowser } from "./office-page.mjs";

const TASK = "0f8fad5b-d9cb-469f-a165-70867728950e";
const usage = { project: { measured: 312480, unmeasured: 3, byRuntime: { claude: { measured: 304382, unmeasured: 0 }, codex: { measured: 8098, unmeasured: 1 }, agy: { measured: 0, unmeasured: 2 } } }, task: { measured: 48210, unmeasured: 1, byRuntime: {} } };
const none = { project: null, task: null };

// The real server and page with a replaced coordinator, so each test decides what the job is.
async function open(t, { job = { status: "idle" }, command = async () => ({ status: "saved" }), viewport = { width: 1366, height: 768 }, webgl = false } = {}) {
  const studio = { job, commands: [] };
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-details-")), projects: [{ id: "demo" }, { id: "other" }],
    onCommand: async (body) => {
      if (body.action === "status") return { budget: none, usage, ...studio.job };
      studio.commands.push(body);
      return command(body, studio);
    } });
  const url = await app.listen(0);
  t.after(() => app.close());
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  // A replaced coordinator has no chat behind it.
  await page.route("**/api/chat?*", (route) => route.fulfill({ json: { messages: [], hasMore: false, seq: 0 } }));
  if (!webgl) await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.goto(url);
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  return Object.assign(studio, { app, page, url, say: (type, actor, extra = {}) => app.stores.get("demo").appendEvent({ type, ...(actor ? { actor } : {}), taskId: TASK, runId: "r1", ...extra }) });
}
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const box = (locator) => locator.boundingBox();
const css = (locator, prop) => locator.evaluate((n, p) => getComputedStyle(n)[p], prop);
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("AC-OFF-06 the right column opens on Chat, has two tabs for mouse and keyboard and leaves the office wide enough", async (t) => {
  const { page } = await open(t);
  const chat = page.getByRole("tabpanel", { name: "Chat" }), details = page.getByRole("tabpanel", { name: "Chi tiết" });
  assert.equal(await tab(page, "Chat").getAttribute("aria-selected"), "true");
  assert.equal(await chat.isVisible(), true);
  assert.equal(await details.isVisible(), false);
  assert.match(await chat.innerText(), /Chưa có tin nào trong demo/);
  await tab(page, "Chat").press("ArrowRight");
  assert.equal(await tab(page, "Chi tiết").evaluate((n) => n === document.activeElement), true);
  assert.equal(await details.isVisible(), true);
  assert.equal(await chat.isVisible(), false);
  assert.equal(await css(tab(page, "Chi tiết"), "color"), "rgb(23, 77, 187)");
  await tab(page, "Chat").click();
  assert.equal(await chat.isVisible(), true);
  const room = await box(page.locator("#room")), panel = await box(page.locator("#panel"));
  assert.equal(panel.width, 384);
  assert.ok(room.width >= 640 && Math.abs(room.x + room.width - panel.x) < 1);
  assert.equal(room.y + room.height, 768, "the office fills the window");
  assert.equal(await fits(page), true);
});

test("AC-OFF-06 AC-CHAT-01 the column is resized by mouse and keyboard between 320 and 560 px and keeps its width", async (t) => {
  const { page } = await open(t);
  const handle = page.getByRole("separator", { name: "Bề rộng cột" }), panel = page.locator("#panel");
  const width = async () => (await box(panel)).width;
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await width(), 400);
  await page.keyboard.press("ArrowRight");
  assert.equal(await width(), 384);
  for (const [key, expected] of [["End", 560], ["ArrowLeft", 560], ["Home", 320], ["ArrowRight", 320]]) {
    await page.keyboard.press(key);
    assert.equal(await width(), expected, key);
    assert.equal(await handle.getAttribute("aria-valuenow"), String(expected));
    assert.ok((await box(page.locator("#room"))).width >= 640);
    assert.equal(await fits(page), true);
  }
  const { x, y, height } = await box(panel);
  await page.mouse.move(x, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x - 130, y + height / 2, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(x - 400, y + height / 2);
  assert.equal(await width(), 450);
  await page.reload();
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  assert.equal(await width(), 450);
  // A smaller window takes only what is left beside the office; the chosen width comes back.
  const settles = (expected) => page.waitForFunction((w) => document.querySelector("#panel").offsetWidth === w, expected);
  await page.setViewportSize({ width: 1024, height: 768 });
  await settles(384);
  await page.setViewportSize({ width: 1366, height: 768 });
  await settles(450);
});

test("AC-OFF-06 AC-CHAT-01 the column collapses to a rail and opens again on the chosen tab", async (t) => {
  const { page } = await open(t);
  const before = (await box(page.locator("#room"))).width;
  await button(page, "Thu gọn cột").click();
  assert.equal(await page.locator("#panel").isVisible(), false);
  assert.ok((await box(page.locator("#room"))).width > before + 300);
  assert.equal(await button(page, "Mở Chat").evaluate((n) => n === document.activeElement), true);
  await button(page, "Mở Chi tiết").click();
  assert.equal(await page.getByRole("tabpanel", { name: "Chi tiết" }).isVisible(), true);
  await button(page, "Thu gọn cột").click();
  await button(page, "Mở Chat").click();
  assert.equal(await page.getByRole("tabpanel", { name: "Chat" }).isVisible(), true);
  assert.equal((await box(page.locator("#room"))).width, before);
});

for (const viewport of [{ width: 768, height: 1024 }, { width: 1000, height: 700 }])
  test(`AC-OFF-06 at ${viewport.width} px the column is an overlay that closes with Escape and gives the focus back`, async (t) => {
    const { page } = await open(t, { viewport });
    const panel = page.locator("#panel"), bar = page.locator("#chatbar");
    assert.equal(await panel.isVisible(), false);
    assert.equal((await box(page.locator("#room"))).width, viewport.width);
    assert.equal(await fits(page), true);
    await page.locator("#zone-list").getByRole("button", { name: "Reviewer", exact: true }).click();
    assert.equal(await panel.isVisible(), true);
    assert.equal(await page.locator("#agent-name").innerText(), "Reviewer");
    assert.equal(await page.locator("#room").evaluate((n) => n.inert), true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#panel")).visibility === "hidden");
    assert.equal(await bar.evaluate((n) => n === document.activeElement), true);
    await bar.click();
    assert.equal(await page.getByRole("tabpanel", { name: "Chat" }).isVisible(), true);
    // Growing the window past the limit must not leave the office locked.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForFunction(() => !document.querySelector("#room").inert && !document.querySelector("header").inert);
    await page.setViewportSize(viewport);
    await bar.click();
    await page.locator("#panel").getByRole("button", { name: "Văn phòng", exact: true }).click();
    assert.equal(await page.locator("#room").evaluate((n) => n.inert), false);
  });

test("AC-UX-06 a press on a person in the scene opens Chi tiết on that agent", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const [x, y] = await head(page, "qa");
  await page.mouse.click(x, y + 12);
  assert.equal(await tab(page, "Chi tiết").getAttribute("aria-selected"), "true");
  assert.equal(await page.locator("#agent-name").innerText(), "QA");
  assert.match(await page.locator("#details").innerText(), /Kiểm định · Kiểm thử[\s\S]*Đang rảnh[\s\S]*Chưa có việc nào/);
  await tab(page, "Chat").click();
  await button(page, "Kỹ thuật").click();
  assert.equal(await page.locator("#agent-name").innerText(), "Coder", "a zone opens its first agent");
  assert.equal(await page.locator("#details").isVisible(), true);
});

test("AC-UX-06 AC-STU-02 Chi tiết shows every field of a working agent and the clock stops when the run ends", async (t) => {
  const job = { status: "running", taskId: TASK, runId: "r1", risk: "medium" };
  const { page, say } = await open(t, { job });
  say("handoff", "lead", { recipient: "coder", confirmed: true, runtime: "claude", requestedModel: "opus" });
  say("started", "coder", { runtime: "claude", requestedModel: "opus", goal: "Thêm <b>bộ lọc</b> giá", step: "Viết code", files: ["src/FilterPanel.tsx"] });
  say("talk", "coder", { recipient: "lead", text: "<img src=x onerror=window.hacked=1> Rõ, em bắt đầu.", source: "agent" });
  await tab(page, "Chi tiết").click();
  const details = page.locator("#details"), clock = page.locator("#ran");
  await details.getByText("Thêm <b>bộ lọc</b> giá", { exact: true }).waitFor();
  const text = await details.innerText();
  for (const part of [/Coder/, /Kỹ thuật · Lập trình/, /Đang làm/, /0f8fad5b/, /Viết code/, /Runtime\s+Claude Code/, /Model thực\s+Chưa có/, /Model yêu cầu\s+opus/, /Kết quả gần nhất\s+Chưa có/, /src\/FilterPanel\.tsx/, /Câu nói gần nhất\s+<img src=x onerror=window\.hacked=1> Rõ, em bắt đầu\.\s+Với Trưởng phòng/])
    assert.match(text, part);
  assert.equal(await details.locator("img, b b").count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await css(details.locator(".chip").first(), "backgroundColor"), "rgb(230, 239, 255)");
  const first = await clock.innerText();
  assert.match(first, /^00:00:0\d$/);
  await page.waitForFunction((old) => document.querySelector("#ran").textContent !== old, first);
  say("completed", "coder", { runtime: "claude", requestedModel: "opus", actualModel: "claude-opus-4", modelVerified: true, tokens: 8098, files: ["src/products.ts"], summary: "12/14 test đạt." });
  await details.getByText("12/14 test đạt.", { exact: true }).waitFor();
  // The step is done while the task goes on: the agent is free.
  assert.match(await details.innerText(), /Đang rảnh[\s\S]*Việc gần nhất\s+0f8fad5b\s+Kết quả/);
  const ended = await clock.innerText();
  assert.match(await details.innerText(), /Model thực\s+claude-opus-4[\s\S]*Token đã đo\s+đã đo 8\.098[\s\S]*src\/products\.ts/);
  await page.waitForTimeout(2200);
  assert.equal(await clock.innerText(), ended);
  assert.deepEqual(page.errors, []);
});

test("AC-UX-06 AC-FAIL-03 Chi tiết counts down a rate limit, then shows the switch and the skipped tool", async (t) => {
  const { page, say, ...studio } = await open(t, { job: { status: "running", taskId: TASK } });
  await tab(page, "Chi tiết").click();
  const details = page.locator("#details");
  say("started", "coder", { runtime: "claude", goal: "Lọc giá", step: "Viết code" });
  say("wait", "coder", { runtime: "claude", reason: "rate_limited", waitUntil: Date.now() + 65_000, attempt: 2 });
  await details.getByText("Coder chờ Claude Code", { exact: true }).waitFor();
  const left = details.getByText(/Giới hạn tạm thời, lần thử 2\/3, còn 0\d:\d\d/);
  const before = await left.innerText();
  assert.match(await details.innerText(), /Đang chờ/);
  await page.waitForFunction((old) => !document.querySelector("#details").innerText.includes(old), before);
  say("started", "coder", { runId: "r2", runtime: "claude" });
  say("failover", "coder", { runId: "r3", previousRuntime: "claude", runtime: "codex", reason: "quota_exhausted", requestedModel: "gpt" });
  await details.getByText("Coder chuyển từ Claude Code sang Codex", { exact: true }).waitFor();
  const text = await details.innerText();
  assert.match(text, /Tự chuyển runtime của 0f8fad5b/);
  assert.match(text, /Claude Code hết hạn mức/);
  assert.match(text, /Các vai sau trong 0f8fad5b bỏ qua Claude Code\. Việc mới vẫn thử Claude Code trước\./);
  assert.match(text, /Runtime\s+Codex\s*tự chuyển/);
  say("blocked", "coder", { runId: "r3", reason: "stream_error" });
  await details.getByText("Lỗi luồng", { exact: true }).waitFor();
  assert.equal(await css(details.locator(".chip").first(), "color"), "rgb(163, 22, 27)");
  assert.deepEqual(studio.commands, []);
});

test("AC-UX-06 an idle agent says so with its last work", async (t) => {
  const { page, say } = await open(t);
  say("started", "explorer", { runtime: "agy", goal: "Khảo sát trang sản phẩm", step: "Khảo sát" });
  say("completed", "explorer", { runtime: "agy", tokens: 9430, summary: "Ghi 6 tệp liên quan." });
  await page.locator("#zone-list").getByRole("button", { name: "Explorer", exact: true }).click();
  await page.waitForFunction(() => /Đang rảnh/.test(document.querySelector("#details").innerText));
  assert.match(await page.locator("#details").innerText(), /Đang rảnh[\s\S]*Việc gần nhất\s+0f8fad5b\s+Kết quả[\s\S]*Khảo sát trang sản phẩm[\s\S]*Runtime\s+Antigravity[\s\S]*đã đo 9\.430[\s\S]*Ghi 6 tệp liên quan\./);
  await page.locator("#zone-list").getByRole("button", { name: "SEO", exact: true }).click();
  assert.match(await page.locator("#details").innerText(), /chưa dùng trong Studio/);
});

test("AC-UX-02 AC-BUD-01 AC-BUD-02 limits are set, checked, cleared and survive a reload; nothing is sent before Đặt", async (t) => {
  const budget = { project: 500000, task: null };
  const { page, commands, job } = await open(t, {
    job: { status: "approval_required", taskId: TASK, approvalId: "a", risk: "high", budget },
    command: async (body) => { budget[body.taskId ? "task" : "project"] = body.tokens; return { status: "saved" }; },
  });
  await tab(page, "Chi tiết").click();
  const block = page.getByRole("region", { name: "Token và giới hạn" });
  const text = await block.innerText();
  assert.match(text, /Việc 0f8fad5b\s+đã đo 48\.210, chưa đo 1 lượt/);
  assert.match(text, /Dự án demo\s+đã đo 312\.480, chưa đo 3 lượt/);
  assert.match(text, /Claude Code\s+304\.382\s+0\s+Codex\s+8\.098\s+1 lượt\s+Antigravity\s+—\s+2 lượt/);
  assert.match(text, /Lượt chưa đo không được cộng vào tổng/);
  assert.match(text, /500\.000 token/);
  assert.match(text, /Mức rủi ro: Cao/);
  const input = block.getByLabel("Giới hạn token cho việc 0f8fad5b"), status = block.getByRole("status");
  for (const [value, message] of [["", /Để trống nghĩa là không giới hạn/], ["abc", /số nguyên dương/], ["-5", /số nguyên dương/], ["1,5", /số nguyên dương/], ["1.5", /số nguyên dương/], ["1.50", /số nguyên dương/], ["1500.000", /số nguyên dương/], ["1.500.", /số nguyên dương/], ["1 500", /số nguyên dương/], ["2000000000", /tối đa 1\.000\.000\.000/]]) {
    await input.fill(value);
    await button(block, "Đặt giới hạn cho việc 0f8fad5b").click();
    assert.match(await status.innerText(), message, value);
  }
  // An unfinished number stays in place when other news arrives, and is never sent.
  await input.fill("12");
  assert.deepEqual(commands, []);
  await input.fill("60.000");
  await input.press("Enter");
  await block.getByText("60.000 token", { exact: true }).waitFor();
  assert.deepEqual(commands.map(({ action, projectId, taskId, tokens }) => ({ action, projectId, taskId, tokens })), [{ action: "set-budget", projectId: "demo", taskId: TASK, tokens: 60000 }]);
  assert.match(await status.innerText(), /Đã đặt giới hạn cho việc 0f8fad5b/);
  await page.reload();
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  await tab(page, "Chi tiết").click();
  await block.getByText("60.000 token", { exact: true }).waitFor();
  await button(block, "Xoá giới hạn của dự án demo").click();
  await block.getByLabel("Giới hạn token cho dự án demo").waitFor();
  assert.deepEqual([commands.at(-1).taskId, commands.at(-1).tokens, budget.project], [undefined, null, null]);
  assert.equal(job.budget, budget);
});

test("AC-UX-02 pressing twice on Đặt sets the limit once and never clears it", async (t) => {
  const budget = { project: null, task: null };
  const { page, commands } = await open(t, { job: { status: "running", taskId: TASK, budget }, command: async (body) => { budget[body.taskId ? "task" : "project"] = body.tokens; return { status: "saved" }; } });
  await tab(page, "Chi tiết").click();
  const saved = (text) => page.locator("#limits, .limits").getByText(text, { exact: true }).waitFor();
  const sent = () => commands.map(({ taskId, tokens }) => [taskId ? "task" : "project", tokens]);
  // Enter twice, and held down.
  await page.getByLabel("Giới hạn token cho dự án demo").fill("50000");
  await page.keyboard.down("Enter");
  for (let i = 0; i < 6; i++) { await page.keyboard.down("Enter"); await page.waitForTimeout(60); }
  await page.keyboard.up("Enter");
  await page.keyboard.press("Enter");
  await saved("50.000 token");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  assert.deepEqual(sent(), [["project", 50000]]);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "50.000 token", "the focus rests on the saved limit, not on a button");
  // The button "Xoá" appears where "Đặt" was: the second press of a double click lands on it.
  await page.getByLabel("Giới hạn token cho việc 0f8fad5b").fill("60.000");
  const { x, y, width, height } = await box(button(page, "Đặt giới hạn cho việc 0f8fad5b"));
  await page.mouse.click(x + width / 2, y + height / 2);
  await saved("60.000 token");
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForTimeout(300);
  assert.deepEqual(sent(), [["project", 50000], ["task", 60000]]);
  // A deliberate press a moment later still clears.
  await page.waitForTimeout(700);
  await button(page, "Xoá giới hạn của việc 0f8fad5b").click();
  await page.getByLabel("Giới hạn token cho việc 0f8fad5b").waitFor();
  assert.deepEqual(sent().at(-1), ["task", null]);
});

test("AC-UX-02 AC-BUD-02 a lost connection keeps the last numbers and the number being typed", async (t) => {
  const { page, say } = await open(t, { job: { status: "running", taskId: TASK, budget: { project: 500000, task: null }, risk: "low" } });
  await tab(page, "Chi tiết").click();
  const block = page.getByRole("region", { name: "Token và giới hạn" }), input = block.getByLabel("Giới hạn token cho việc 0f8fad5b");
  await input.fill("75000");
  const before = await block.innerText();
  await page.route("**/api/job?*", (route) => route.abort("failed"));
  say("started", "coder", { runtime: "claude" });
  await page.locator("#tab-chat.waiting").waitFor({ timeout: 5000 });
  assert.equal(await block.innerText(), before);
  assert.equal(await input.inputValue(), "75000");
  await tab(page, "Chat").click();
  assert.equal(await button(page, "Kiểm tra trạng thái").isVisible(), true);
  assert.equal(await button(page, "Hủy task").count(), 0);
  // Nothing was ever read: say so, without zeros and without an empty limit.
  await page.reload();
  await page.waitForFunction(() => /Không đọc được/.test(document.querySelector("#usage").textContent));
  await tab(page, "Chi tiết").click();
  const text = await block.innerText();
  assert.match(text, /Dự án demo\s+Không đọc được/);
  assert.doesNotMatch(text, /\t0|chưa có lượt nào|\b0\b/);
  assert.equal(await block.getByPlaceholder("Không giới hạn").count(), 0);
  await page.unroute("**/api/job?*");
  await tab(page, "Chat").click();
  await button(page, "Kiểm tra trạng thái").click();
  await tab(page, "Chi tiết").click();
  await block.getByText("500.000 token", { exact: true }).waitFor();
});

test("AC-UX-06 a chat answer leaves the running agent at work and the clock keeps going", async (t) => {
  const { page, say } = await open(t, { job: { status: "running", taskId: TASK } });
  await tab(page, "Chi tiết").click();
  const details = page.locator("#details"), message = { taskId: "7c9e6679-7425-40de-944b-e07fc1f90ae7", runId: "c1", source: "chat" };
  say("started", "coder", { runtime: "claude", step: "Viết code, lượt 2", goal: "Lọc giá" });
  say("started", "qa", { ...message, runtime: "agy", step: "Trả lời Sếp", goal: "Xong chưa?" });
  await details.getByText("Lọc giá", { exact: true }).waitFor();
  await page.waitForTimeout(2500); // The status is read again, and the clock has moved on.
  assert.match(await details.innerText(), /Đang làm[\s\S]*Viết code, lượt 2\s*\n/);
  assert.doesNotMatch(await details.innerText(), /lượt 2, lượt/);
  assert.match(await page.locator("#ran").innerText(), /^00:00:0[2-9]$/);
  await page.locator("#zone-list").getByRole("button", { name: "QA", exact: true }).click();
  assert.match(await details.innerText(), /Đang làm[\s\S]*Trả lời Sếp/);
  say("completed", "qa", { ...message, runtime: "agy", tokens: 12 });
  await page.waitForFunction(() => /Đang rảnh/.test(document.querySelector("#details").innerText));
  await page.locator("#zone-list").getByRole("button", { name: "Coder", exact: true }).click();
  assert.match(await details.innerText(), /Đang làm/);
  await page.waitForTimeout(1200);
  assert.deepEqual(page.errors, []);
});

test("AC-UX-06 a crashed job that was cancelled is not shown as a result", async (t) => {
  const studio = await open(t, { job: { status: "running", taskId: TASK } }), { page, say } = studio;
  await tab(page, "Chi tiết").click();
  say("started", "coder", { runtime: "claude", step: "Viết code", goal: "Lọc giá" });
  await page.locator("#details").getByText("Lọc giá", { exact: true }).waitFor();
  studio.job = { status: "idle" };
  await page.waitForFunction(() => /Đang rảnh/.test(document.querySelector("#details").innerText));
  const text = await page.locator("#details").innerText();
  assert.match(text, /Đã dừng[\s\S]*Việc đã dừng giữa chừng, không có kết quả/);
  assert.equal(await page.locator('#details .chip[data-state="done"]').count(), 0);
  await page.waitForTimeout(1200);
  assert.deepEqual(page.errors, []);
});

for (const [name, leave] of [["Lịch sử", "#history"], ["Kết nối", "#connect"]])
  test(`AC-STU-02 AC-STU-04 leaving for ${name} before the first status arrives and coming back still connects`, async (t) => {
    let release;
    const held = new Promise((r) => { release = r; });
    t.after(() => release());
    const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-early-")), projects: [{ id: "demo" }],
      onCommand: async () => { await held; return { status: "approval_required", taskId: TASK, approvalId: "a" }; } });
    const url = await app.listen(0);
    t.after(() => app.close());
    const browser = await launchBrowser(sceneBrowser);
    t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    const asked = page.waitForRequest((r) => r.url().includes("/api/job"));
    await page.goto(url);
    await asked;
    await page.locator(leave).click();
    await page.locator("#home").click();
    release();
    await button(page, "Xem và duyệt").waitFor({ timeout: 5000 });
    await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor({ timeout: 5000 });
    app.stores.get("demo").appendEvent({ type: "started", actor: "coder", taskId: TASK, runId: "r", runtime: "claude" });
    await page.locator(".live").filter({ hasText: "Đang chạy" }).waitFor({ timeout: 5000 });
    await page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 5000 }); // The office is there as well.
  });

test("AC-STU-08 a page opened while the first status is pending is not built a second time", async (t) => {
  let release;
  const held = new Promise((r) => { release = r; });
  t.after(() => release());
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-once-")), projects: [{ id: "demo" }], onCommand: async () => { await held; return { status: "idle" }; } });
  const url = await app.listen(0);
  t.after(() => app.close());
  app.stores.get("demo").appendEvent({ type: "started", actor: "coder", taskId: TASK, runId: "r", runtime: "claude" });
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  let sessions = 0;
  page.on("request", (r) => { if (r.url().includes("/api/sessions")) sessions++; });
  const asked = page.waitForRequest((r) => r.url().includes("/api/job"));
  await page.goto(url);
  await asked;
  await page.locator("#history").click();
  await page.locator("#timeline li time").first().waitFor();
  release();
  await page.waitForTimeout(500);
  assert.equal(sessions, 1);
});

test("AC-UX-02 a number being typed survives new events, and a refused limit keeps it with the reason", async (t) => {
  const { page, say, commands } = await open(t, { job: { status: "running", taskId: TASK }, command: async () => ({ error: "permission_denied" }) });
  await tab(page, "Chi tiết").click();
  const input = page.getByLabel("Giới hạn token cho dự án demo");
  await input.fill("75000");
  say("started", "coder", { runtime: "claude", step: "Viết code", goal: "Mới" });
  await page.locator("#details").getByText("Mới", { exact: true }).waitFor();
  await page.waitForTimeout(1500); // The status is read again after an event.
  assert.equal(await input.inputValue(), "75000");
  assert.equal(await input.evaluate((n) => n === document.activeElement), true);
  await input.press("Enter");
  await page.locator("#limit-status").filter({ hasText: "Chưa đủ quyền" }).waitFor();
  assert.equal(await css(page.locator("#limit-status"), "color"), "rgb(163, 22, 27)");
  assert.equal(await input.inputValue(), "75000");
  assert.equal(commands.length, 1);
});

for (const [risk, label] of [["low", "Thấp"], ["medium", "Vừa"], ["high", "Cao"]])
  test(`AC-FAIL-01 the approval shows the risk level "${label}" before anything runs`, async (t) => {
    const { page } = await open(t, { job: { status: "approval_required", stage: "spec", taskId: TASK, approvalId: "a", revision: 1, risk, documents: { ".team/spec.md": "# Yêu cầu" }, proposal: { files: ["a.txt"], risk } } });
    await button(page, "Xem và duyệt").click();
    const dialog = page.getByRole("dialog", { name: "Duyệt việc 0f8fad5b" });
    await dialog.getByText("Mức rủi ro: " + label, { exact: true }).waitFor({ timeout: 5000 });
    // Closing never needs a valid form.
    await button(dialog, "Đóng").click();
    assert.equal(await dialog.isVisible(), false);
  });

test("AC-STU-04 a job that waits for Sếp is reachable from Chat, Chi tiết, the rail and a narrow window", async (t) => {
  const { page } = await open(t, { job: { status: "approval_required", taskId: TASK, approvalId: "a" } });
  const approve = button(page, "Xem và duyệt");
  assert.equal(await approve.isVisible(), true);
  await tab(page, "Chi tiết").click();
  assert.equal(await tab(page, "Chat").getAttribute("aria-description"), "Có việc chờ Sếp");
  await tab(page, "Chat").click();
  assert.equal(await approve.isVisible(), true);
  await button(page, "Thu gọn cột").click();
  await page.locator("#rail").getByRole("button", { name: "Mở Chat, có việc chờ Sếp", exact: true }).click();
  assert.equal(await approve.isVisible(), true);
  await page.setViewportSize({ width: 768, height: 1024 });
  assert.equal(await page.locator("#chatbar").innerText(), "Có việc chờ Sếp");
  await page.locator("#chatbar").click();
  assert.equal(await approve.isVisible(), true);
});

test("AC-OFF-05 zone names match between the list and Chi tiết, and no old role name is left on any page", async (t) => {
  const { page, say } = await open(t);
  say("handoff", "lead", { recipient: "coder", confirmed: true });
  for (const { label, members } of zones) {
    const row = page.locator(".zone-row").filter({ has: page.getByText(label, { exact: true }) });
    await row.getByRole("button").first().click();
    assert.match(await page.locator("#details .agent-name div").innerText(), new RegExp("^" + label + " · "));
    assert.equal(await page.locator("#details .members button:visible").count(), members.length > 1 ? members.length : 0);
  }
  for (const path of ["/", "/connections", "/history"]) {
    if (path !== "/") await page.locator(path === "/history" ? "#history" : "#connect").click();
    const seen = await page.evaluate(() => document.body.textContent + [...document.querySelectorAll("[aria-label], [title]")].map((n) => n.ariaLabel + n.title).join());
    assert.doesNotMatch(seen, /Trưởng nhóm|Giám đốc/i, path);
    assert.match(seen, /Trưởng phòng/, path);
  }
});

test("AC-STU-02 the status and its buttons are drawn before the scene is built", async (t) => {
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-first-")), projects: [{ id: "demo" }],
    onCommand: async () => { await new Promise((r) => setTimeout(r, 400)); return { status: "approval_required", taskId: TASK, approvalId: "a" }; } });
  const url = await app.listen(0);
  t.after(() => app.close());
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    // The first WebGL context marks the start of the work that blocks the page.
    const getContext = HTMLCanvasElement.prototype.getContext;
    let frames = 0;
    const count = () => { if (document.querySelector("#log .approval button")) frames++; requestAnimationFrame(count); };
    requestAnimationFrame(count);
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      if (kind.startsWith("webgl")) window.atBuild ??= { button: !!document.querySelector("#log .approval button")?.checkVisibility(), frames };
      return getContext.call(this, kind, ...rest);
    };
  });
  await page.goto(url);
  await page.waitForFunction(() => window.atBuild);
  const { button, frames } = await page.evaluate(() => window.atBuild);
  assert.equal(button, true, "the approval is there before the scene starts");
  assert.ok(frames >= 1, "and has been painted");
  await page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 60000 });
});

test("AC-STU-10 handoffs that wait while the tab is hidden are not walked when it is shown again", async (t) => {
  const page = await openOffice(t, { clock: true });
  const marker = page.locator("#marker");
  const show = (hidden) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await emit(page, event("handoff", "coder", "qa", { taskId: "FIRST" }));
  await marker.waitFor();
  await emit(page, event("handoff", "lead", "coder", { taskId: "OLD" }));
  await show(true);
  await show(false);
  const names = new Set();
  for (let i = 0; i < 24; i++) { await page.clock.runFor(1000); names.add(await marker.textContent()); }
  assert.deepEqual([...names].filter((name) => /OLD|Trưởng phòng/.test(name)), []);
  await emit(page, event("handoff", "qa", "lead", { taskId: "NEW" }));
  await page.clock.runFor(500);
  assert.equal(await marker.textContent(), "QA · NEW");
});

test("AC-STU-02 the status is read within about a second while events keep coming, never twice at once", async (t) => {
  const studio = await open(t, { job: { status: "running", taskId: TASK } }), { page, say } = studio, reads = [];
  await page.waitForTimeout(1200);
  let pending = 0, peak = 0;
  await page.route("**/api/job?*", async (route) => { reads.push(Date.now()); peak = Math.max(peak, ++pending); await new Promise((r) => setTimeout(r, 200)); await route.continue(); pending--; });
  const start = Date.now();
  for (let i = 0; i < 16; i++) { say("started", "coder", { runId: "r" + i, runtime: "claude", step: "Viết code" }); await page.waitForTimeout(300); }
  const gaps = reads.map((at, i) => at - (reads[i - 1] ?? start));
  assert.ok(Math.max(...gaps) <= 1700, "at most about a second between two looks " + gaps);
  assert.ok(reads.length <= 6, "and not one per event " + reads.length);
  assert.equal(peak, 1);
  const last = Date.now();
  await page.waitForTimeout(2600);
  assert.ok(reads.at(-1) > last - 400 && reads.length <= 8, "once more after things have settled " + reads.map((at) => at - last));
});

test("AC-STU-02 AC-UX-07 a gate that failed: one line at the top, the guidance in the chat, and a chip that is not green", async (t) => {
  const help = "Gate đã chạy và chưa đạt (chi tiết trong .team/gate-report.json). Huỷ task (tệp được giữ nguyên) rồi giao việc mới để sửa; Tiếp tục chỉ chạy lại gate trên đúng nội dung hiện tại.";
  const { page, say } = await open(t, { job: { status: "approval_required", stage: "gate", taskId: TASK, approvalId: "a1", revision: 3, decisions: ["approve", "reject"] }, command: async (body, studio) => {
    studio.job = { status: "blocked", stage: "gate", taskId: TASK, error: "gate_failed", canCancel: true, cancelId: "c1" };
    return { error: "gate_failed", status: "blocked", help };
  } });
  const height = () => page.locator("header").evaluate((n) => n.offsetHeight), before = await height(), chip = page.locator(".live");
  await button(page, "Xem và duyệt").click();
  await button(page, "Duyệt chạy gate").click();
  say("gate", "lead", { gate: "FAIL" });
  await page.locator("#log").getByText("chi tiết trong .team/gate-report.json", { exact: false }).waitFor();
  assert.equal(await height(), before);
  assert.equal(await page.locator("#notice").evaluate((n) => n.offsetHeight <= 24), true);
  assert.equal(await chip.innerText(), "Kiểm định chưa đạt");
  assert.equal(await css(chip, "backgroundColor"), "rgb(253, 232, 232)");
  assert.equal(await css(chip.locator(".dot"), "backgroundColor"), "rgb(220, 38, 38)");
  // Work that goes on takes the old guidance away.
  say("started", "coder", { runtime: "claude" });
  await page.waitForFunction(() => document.querySelector(".live").textContent === "Đang chạy");
  assert.equal(await css(chip, "backgroundColor"), "rgb(216, 246, 237)");
  say("approval", "lead");
  await page.waitForFunction(() => document.querySelector(".live").textContent === "Chờ Sếp duyệt");
  assert.equal(await css(chip, "backgroundColor"), "rgb(255, 241, 214)");
  say("gate", "lead", { gate: "PASS" });
  await page.waitForFunction(() => document.querySelector(".live").textContent === "Kiểm định đạt");
  assert.equal(await css(chip, "backgroundColor"), "rgb(216, 246, 237)");
});

const chosen = (page) => page.locator("#project span").innerText();
async function pick(page, name) {
  await page.locator("#project").click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp("^" + name + "\\b") }).click();
  await page.waitForFunction((name) => document.querySelector("#project span").textContent === name, name);
}
const reload = async (page) => { await page.reload(); await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor(); };

test("AC-CHAT-06 AC-STU-02 the project that was open last opens again, and the first one when it is gone", async (t) => {
  const { page } = await open(t);
  assert.equal(await chosen(page), "demo");
  await pick(page, "other");
  await reload(page);
  assert.equal(await chosen(page), "other");
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (localStorage.getItem(key) === "other") localStorage.setItem(key, "khong-con"); });
  await reload(page);
  assert.equal(await chosen(page), "demo");
});

test("AC-STU-02 AC-STU-04 another project that waits for Sếp shows at the button and in the list, without being opened", async (t) => {
  const { page } = await open(t), button_ = page.locator("#project"), alert = button_.locator(".alert");
  let attention = null, reads = 0;
  await page.route("**/api/projects", (route) => { reads++; return route.fulfill({ json: { sessionId: "s", desktop: false, fixture: true, projects: [{ id: "demo", attention: "approval" }, { id: "other", attention }] } }); });
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(1100);
  await back();
  await page.waitForTimeout(300);
  assert.equal(await alert.isVisible(), false, "the project on screen says so itself");
  attention = "approval";
  await page.waitForTimeout(1100);
  await back();
  await alert.waitFor({ timeout: 3000 });
  assert.equal(await button_.getAttribute("aria-description"), "Dự án khác đang chờ Sếp: other");
  await button_.click();
  const item = page.getByRole("dialog").getByRole("button", { name: /^other/ });
  assert.equal(await item.innerText().then((text) => text.replace(/\s+/g, " ")), "other Chờ duyệt");
  attention = "blocked";
  await page.waitForTimeout(1100);
  await back();
  await item.filter({ hasText: "Đã dừng" }).waitFor({ timeout: 3000 });
  attention = null;
  await page.waitForTimeout(1100);
  await back();
  await alert.waitFor({ state: "hidden", timeout: 3000 });
  assert.ok(reads <= 8, "a light look " + reads);
});

test("AC-STU-02 the look at the other projects comes by itself every 15 seconds and rests while the tab is hidden", async (t) => {
  const page = await openOffice(t, { webgl: false, clock: true, init: () => { window.reads = 0; const fetch = window.fetch; window.fetch = (path, ...rest) => { if (String(path) === "/api/projects") window.reads++; return fetch(path, ...rest); }; } });
  const reads = () => page.evaluate(() => window.reads), before = await reads();
  await page.clock.runFor(46000);
  assert.equal(await reads() - before, 3);
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => true }));
  await page.clock.runFor(46000);
  assert.equal(await reads() - before, 3);
});
