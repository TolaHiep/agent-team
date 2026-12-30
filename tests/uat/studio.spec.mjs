import { writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serveDesktop } from "../../tools/studio/desktop.mjs";
import { readClaudeConfig, readCodexConfig } from "../../tools/studio/local-config.mjs";
import { backstage, button, clean, decide, decideAnyway, enter, expect, liveOptions, log, register, review, say, sceneBrowser, test } from "./support.mjs";

test.use({ launchOptions: sceneBrowser });
const notice = (page) => page.locator("#notice");
const work = "@coder Sửa danh sách để xếp theo giá tăng dần";
const start = async (page, text = work) => {
  await say(page, text);
  await decide(page, "Duyệt yêu cầu");
  return decideAnyway(page, "Duyệt và giao Coder"); // Why the work stopped, when it stopped at once.
};

// Đo trên đồng hồ Node, độc lập với đồng hồ tua hoạt ảnh và chu kỳ đọc của Playwright.
async function observeReport(page, expected) {
  const report = page.locator("#report");
  const frame = Promise.withResolvers();
  await page.exposeFunction("reportVisible", () => frame.resolve(performance.now()));
  await report.evaluate((node, text) => {
    requestAnimationFrame(function check() {
      const rect = node.getBoundingClientRect();
      if (node.innerText === text && rect.width && rect.height &&
          node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        window.reportVisible();
      } else requestAnimationFrame(check);
    });
  }, expected);
  const started = performance.now();
  const deadline = setTimeout(() => frame.resolve(Infinity), 2000);
  return async () => {
    const at = await frame.promise;
    clearTimeout(deadline);
    expect(at - started, "Báo cáo phải hiển thị trong 2 giây").toBeLessThanOrEqual(2000);
    await expect(report).toHaveText(expected, { timeout: 15000 });
    await expect(report).toBeVisible();
  };
}

test.describe("Nghiệm thu Agent Studio", () => {
  test("AC-STU-01 AC-STU-09 mở ứng dụng, xoay và zoom cảnh, chọn đủ vị trí bằng bàn phím khi mất WebGL; ở 390px chỉ còn chat", async ({ page }) => {
    // 1. Mở server CLI ở 1366px, kiểm WebGL, chọn phòng, xoay và zoom.
    await page.goto("/");
    await expect(notice(page)).toHaveText("Đã kết nối", { timeout: 15000 });
    await expect(page.locator("canvas")).toBeVisible();
    await expect(page.locator("#room")).not.toHaveAttribute("aria-busy", "true", { timeout: 30000 });
    await expect(page.locator("#room")).not.toHaveClass(/is-list/);
    const view = () => page.evaluate(() => window.officeProbe.view()), before = await view();
    await button(page, "Xoay trái").click();
    await button(page, "Phóng to").click();
    expect((await view()).zoom).toBeGreaterThan(before.zoom);
    expect((await view()).azimuth).not.toBe(before.azimuth);
    await button(page, "Góc nhìn ban đầu").click(); // A board outside the frame can be reached with the keyboard only.
    await button(page.locator("#zones"), "Kỹ thuật").click();
    await expect(page.locator("#details").getByRole("heading", { name: "Kỹ thuật" })).toBeVisible();
    // 2. Mất WebGL: danh sách thay thế có đủ khu, từng bàn chọn được bằng bàn phím.
    await page.locator("canvas").dispatchEvent("webglcontextlost");
    await expect(notice(page)).toContainText("Chế độ danh sách");
    for (const [zone, ...roles] of [
      ["Phân tích", "Explorer", "BA"],
      ["Phòng Trưởng phòng", "Trưởng phòng"],
      ["Sản phẩm", "Architect", "UI Designer"],
      ["Kỹ thuật", "Coder", "Reviewer"],
      ["Kiểm định", "QA", "Security"],
      ["Nội dung", "Writer", "SEO"],
    ]) {
      const row = page.locator("#zone-list .zone-row").filter({ hasText: zone }).first();
      for (const role of roles) {
        const desk = button(row, role);
        await desk.press("Enter");
        await expect(desk).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator("#details").getByRole("heading", { name: zone, exact: true })).toBeVisible();
        await expect(page.locator("#agent-name")).toHaveText(role);
      }
    }
    // 3. Cửa sổ 390px không còn cảnh văn phòng (AC-MOB-01), chỉ có chat và không tràn ngang.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#net")).toContainText("Đã kết nối");
    await expect(page.locator("canvas")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test("AC-STU-03 AC-STU-07 AC-STU-09 duyệt trước khi chạy, ba adapter, trả sửa và xác nhận gate gắn đúng task", async ({ page, live }) => {
    // 1. Giao việc bằng chat và kiểm chưa có lượt nào của quy trình chạy trước duyệt.
    const studio = await live();
    // Claude Code runs out at the reviewer, so Codex takes part as well.
    studio.rules({ role: "reviewer", runtime: "claude", fail: "quota" }, { role: "reviewer", runtime: "codex", times: 1, result: { verdict: "changes", feedback: "Chép mảng trước khi xếp." } });
    await enter(page, studio.app);
    await say(page, work);
    await decide(page, "Duyệt yêu cầu");
    await expect(await review(page)).toContainText("Duyệt chạy");
    expect(studio.steps()).toEqual(["coder:chat/claude", "intake:intake/agy"]);
    // 2. Duyệt và kiểm bản ghi phân việc, ba runtime, trả sửa và gate cùng task.
    await button(page, "Duyệt và giao Coder").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await decide(page, "Duyệt chạy gate");
    await expect(log(page)).toContainText("Kiểm định đạt", { timeout: 30000 });
    const events = studio.events().filter((e) => e.source !== "chat" && e.type !== "talk");
    expect([...new Set(events.filter((e) => e.runtime).map((e) => e.runtime))].sort()).toEqual(["agy", "claude", "codex"]);
    expect(new Set(events.map((e) => e.taskId)).size).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({
      type: "revision", actor: "reviewer", recipient: "coder", reason: "review_changes",
    }));
    // Packets carry the goal, the criteria, the files and the state they refer to, never the chat.
    const [packet] = studio.runs().filter(({ role, mode }) => role === "reviewer" && mode === "work").map(({ packet }) => packet);
    expect(packet).toMatchObject({ files: ["gia.mjs"], permissions: ["read"], diffReference: expect.any(String), ac: ["AC-01"] });
    expect(packet).not.toHaveProperty("recentMessages");
    expect(events.at(-1)).toEqual(expect.objectContaining({
      type: "gate", gate: "PASS", sessionId: studio.app.bootstrap.sessionId,
    }));
  });

  test("AC-STU-04 AC-FAIL-02 hết quota mà không còn runtime dự phòng thì dừng, và yêu cầu duyệt lại khi tiếp tục", async ({ page, live }) => {
    // 1. Reviewer hết hạn mức ở cả hai công cụ của mình.
    const studio = await live();
    studio.rules({ role: "reviewer", fail: "quota" });
    await enter(page, studio.app);
    await start(page);
    await expect(log(page)).toContainText("Đã thử: Claude Code (hết hạn mức), Codex (hết hạn mức)", { timeout: 30000 });
    const before = studio.events();
    // 2. Tiếp tục sau đối chiếu, kiểm giữ task và chưa chạy lại coder.
    await button(log(page), "Tiếp tục sau đối chiếu").click();
    await expect(await review(page)).toContainText("Duyệt chạy");
    const after = studio.events();
    expect(after.at(-1).taskId).toBe(before.at(-1).taskId);
    expect(after.filter((e) => e.actor === "coder")).toEqual(before.filter((e) => e.actor === "coder"));
    expect(after.some((e) => e.gate === "PASS")).toBe(false);
  });

  test("AC-STU-05 kiểm tra và đăng nhập fixture từng CLI, quota chưa đo", async ({ page, sample }) => {
    // 1. AGY fixture starts signed out: the marker makes its status check fail until login.
    const stateDir = test.info().outputPath("state"), agyAuth = join(stateDir, "fixture-control", "auth", "agy");
    await mkdir(agyAuth, { recursive: true });
    await writeFile(join(agyAuth, "fixture-login-required"), "");
    await enter(page, await sample({ stateDir }), { path: "/connections" });
    const card = (name) => page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
    const run = async (name, runtime, action) => {
      const response = page.waitForResponse((r) => r.url().endsWith("/api/commands") && r.request().method() === "POST");
      await button(card(name), action + name).click();
      expect(await (await response).json()).toEqual(expect.objectContaining({ runtime }));
    };
    // 2. Antigravity: kiểm tra báo cần đăng nhập, đăng nhập, rồi sẵn sàng và nút đăng nhập biến mất.
    const agy = card("Antigravity");
    // Before the first check there is no login button; the check is what reveals it.
    await expect(agy.getByText("Chưa kiểm tra", { exact: true })).toBeVisible();
    await expect(button(agy, "Đăng nhập Antigravity")).toBeHidden();
    await run("Antigravity", "agy", "Kiểm tra ");
    await expect(agy.getByText("Cần đăng nhập lại", { exact: true })).toBeVisible();
    await expect(button(agy, "Đăng nhập Antigravity")).toBeVisible();
    await run("Antigravity", "agy", "Đăng nhập ");
    await expect(agy.getByText("Đã đăng nhập", { exact: true })).toBeVisible();
    await expect(button(agy, "Đăng nhập Antigravity")).toBeHidden();
    await run("Antigravity", "agy", "Kiểm tra lại ");
    await expect(agy.getByText("Đã đăng nhập", { exact: true })).toBeVisible();
    await expect(agy.getByText("Công cụ không báo số", { exact: true })).toBeVisible();
    // 3. Claude Code và Codex đã đăng nhập: không có nút đăng nhập.
    for (const [runtime, name] of [["claude", "Claude Code"], ["codex", "Codex"]]) {
      await run(name, runtime, "Kiểm tra ");
      await expect(card(name).getByText("Đã đăng nhập", { exact: true })).toBeVisible();
      await expect(button(card(name), "Đăng nhập " + name)).toBeHidden();
      await expect(card(name).getByText("Công cụ không báo số", { exact: true })).toBeVisible();
    }
    await expect(page.locator("input[type=password]")).toHaveCount(0);
  });

  for (const [scenario, fail] of [["chạy hết việc bằng model đã đặt"], ["hết hạn mức sau gateway thì Codex làm tiếp", "gateway"], ["địa chỉ API lỗi thì dừng", "unavailable"], ["mất kết nối tới địa chỉ API thì dừng", "unreachable"]]) {
    test("AC-STU-06 AC-STU-09 AC-FAIL-01 AC-FAIL-02 Claude Code và Codex theo cấu hình riêng trên máy: " + scenario, async ({ page, live }) => {
      // 1. Trang Kết nối nói công cụ dùng cấu hình riêng, không hiện địa chỉ, khoá hay lựa chọn nào về đường đi.
      const studio = await live(), key = "uat-secret-key", address = "https://gateway.test/v1";
      Object.assign(studio.tools.claude, { customApi: true, model: "sample", authEnv: { ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: key } });
      Object.assign(studio.tools.codex, { customApi: true, model: "sample", authEnv: { STUDIO_PROVIDER_KEY: key }, providerArgs: ["-c", `model_providers.studio.base_url="${address}"`] });
      if (fail) studio.rules({ role: "coder", mode: "work", runtime: "claude", fail });
      const shown = page.waitForResponse((r) => r.url().endsWith("/api/connections"));
      await enter(page, studio.app, { path: "/connections" });
      expect(await (await shown).text()).not.toMatch(/uat-secret|gateway\.test/);
      for (const name of ["Claude Code", "Codex"]) {
        const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
        await expect(card).toContainText("Cấu hình riêng trên máy");
        await expect(card.getByText("Đã cấu hình", { exact: true })).toBeVisible();
      }
      await expect(page.locator("#secondary select, #secondary input:not([type=radio])")).toHaveCount(0);
      await expect(page.locator("#secondary")).not.toContainText(/9Router|gateway\.test/);
      // 2. Duyệt việc, đối chiếu công cụ và model thực chạy hoặc trạng thái dừng.
      const stops = ["unavailable", "unreachable"].includes(fail);
      await button(page, "Văn phòng").click();
      await start(page, "Sửa danh sách để xếp theo giá tăng dần");
      await expect(log(page)).toContainText(stops ? "Không gọi được địa chỉ API mà Claude Code đang dùng" : "Code đã qua Reviewer và QA", { timeout: 30000 });
      const events = studio.events();
      if (stops) {
        expect(events).toContainEqual(expect.objectContaining({ type: "blocked", reason: "api_unreachable" }));
        expect(events.some((e) => e.gate === "PASS" || e.runtime === "codex" || e.type === "failover")).toBe(false);
      } else {
        const runtime = fail ? "codex" : "claude";
        for (const actor of ["coder", "reviewer"])
          expect(events).toContainEqual(expect.objectContaining({ type: "completed", actor, runtime, actualModel: "sample-" + runtime, modelVerified: true }));
        expect(events.filter((e) => e.type === "failover").map((e) => e.reason)).toEqual(fail ? ["quota_exhausted", "quota_exhausted"] : []);
      }
      // 3. Khoá không nằm trong tham số của lượt chạy nào hay trong Lịch sử.
      expect(JSON.stringify([studio.runs().map(({ args }) => args), events])).not.toContain(key);
    });
  }

  test("AC-STU-06 AC-DESK-02 AC-STU-04 sửa cấu hình Claude Code và Codex khi Studio đang mở: bấm Kiểm tra lại là thấy lỗi hoặc model mới, việc kế tiếp chạy theo bản mới, không mở lại Studio", async ({ page }) => {
    // 1. Studio Desktop đọc hai tệp cấu hình thật của ca này; chỉ chương trình CLI là giả.
    const made = await liveOptions(), { stateDir, runtimes, gate, ...options } = made.options, studio = backstage(made);
    const files = { claude: join(made.root, "settings.json"), codex: join(made.root, "config.toml") };
    const texts = {
      claude: (n) => JSON.stringify({ model: "claude-model-" + n, env: { ANTHROPIC_BASE_URL: "https://gateway.test/v1", ANTHROPIC_AUTH_TOKEN: "uat-secret-key-" + n } }),
      codex: (n) => `model = "codex-model-${n}"\nmodel_provider = "rieng"\n[model_providers.rieng]\nbase_url = "https://gateway.test/v1"\nexperimental_bearer_token = "uat-secret-key-${n}"\n`,
    };
    const configure = (tool, n) => writeFileSync(files[tool], texts[tool](n));
    configure("claude", 1); configure("codex", 1);
    const program = (tool) => { const { executable, cliScript, authDir } = runtimes[tool]; return { executable, cliScript, authDir }; };
    const host = await serveDesktop({ ...options, stateDir, port: 0, findGate: async () => gate, load: async (_state, _fixture, last) => ({ runtimes: {
      agy: runtimes.agy, claude: { ...program("claude"), ...readClaudeConfig(files.claude) }, codex: { ...program("codex"), ...await readCodexConfig(files.codex, { last }) } } }) });
    try {
      await register(host.app, ["cua-hang"]);
      await enter(page, host.app, { path: "/connections" });
      const card = (name) => page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
      const again = (name) => button(card(name), "Kiểm tra lại " + name).click(), model = (name) => card(name).locator('dt:text-is("Model") + dd');
      for (const [name, tool] of [["Claude Code", "claude"], ["Codex", "codex"]]) await expect(model(name)).toHaveText(tool + "-model-1");
      // 2. Tệp đang sửa dở: thẻ của đúng công cụ đó nói sai cấu hình và chỉ tệp cần sửa.
      writeFileSync(files.claude, texts.claude(2).slice(0, 40));
      await again("Claude Code");
      await expect(card("Claude Code")).toContainText("~/.claude/settings.json");
      await expect(card("Claude Code").getByText("Đã cấu hình", { exact: true })).toHaveCount(0);
      await expect(card("Codex").getByText("Đã cấu hình", { exact: true })).toBeVisible();
      // 3. Sửa xong, bấm Kiểm tra lại: model mới ở cả hai thẻ.
      configure("claude", 2); configure("codex", 2);
      for (const [name, tool] of [["Claude Code", "claude"], ["Codex", "codex"]]) {
        await again(name);
        await expect(model(name)).toHaveText(tool + "-model-2");
        await expect(card(name).getByText("Đã cấu hình", { exact: true })).toBeVisible();
      }
      // 4. Đổi lần nữa mà không bấm gì: lượt kế tiếp của cả hai công cụ vẫn chạy theo bản trên đĩa.
      configure("claude", 3); configure("codex", 3);
      studio.rules({ role: "reviewer", runtime: "claude", fail: "quota" });
      await button(page, "Văn phòng").click();
      await say(page, "@reviewer xem giúp tệp gia.mjs");
      await expect(log(page)).toContainText("reviewer đã đọc câu hỏi", { timeout: 30000 });
      expect(studio.runs().map(({ args }) => args[args.indexOf("--model") + 1])).toEqual(["claude-model-3", "codex-model-3"]);
      expect(JSON.stringify(studio.runs().map(({ args }) => args))).not.toContain("uat-secret");
    } finally { await host.close(); clean(made.root); }
  });

  test("AC-STU-07 từ chối phiên thiếu quyền và lệnh ngoài hợp đồng trước khi thực hiện", async ({ page, request, sample }) => {
    // 1. Yêu cầu luồng sự kiện không có phiên, kiểm bị từ chối.
    const app = await sample();
    expect((await request.get(app.origin + "/api/events?projectId=demo")).status()).toBe(401);
    // 2. Trong phiên fixture hợp lệ, kiểm trường ngoài schema và không có sự kiện mới.
    await enter(page, app);
    const status = await page.evaluate(async () => (await fetch("/api/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Studio-Session-Key": localStorage.getItem("studio-session-key") },
      body: JSON.stringify({ action: "dispatch", projectId: "demo", requestId: "schema-check", goal: "fixture", unsupported: true }),
    })).status);
    expect(status).toBe(400);
    expect(app.stores.get("demo").snapshot().events).toEqual([]);
  });

  test("AC-STU-08 AC-BUD-02 tua lịch sử chỉ đọc và tải lại không nhân đôi", async ({ page, live }) => {
    // 1. Hoàn thành một việc có token đo được và một lượt chưa đo.
    const studio = await live();
    studio.rules({ role: "qa", mode: "work", unmeasured: true });
    await enter(page, studio.app);
    await start(page);
    await decide(page, "Duyệt chạy gate");
    await expect(log(page)).toContainText("Kiểm định đạt", { timeout: 30000 });
    const events = studio.events(), commands = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/commands")) commands.push(request);
    });
    // 2. Tua về đầu, tải lại và kiểm số sự kiện, lượt sửa, token và không gửi lệnh.
    await button(page, "Lịch sử").click();
    const seek = page.getByRole("slider", { name: "Tua theo mục" }), items = page.locator("#timeline > li"), totals = page.locator("#totals");
    await expect(items).toHaveCount(events.length);
    await expect(totals).toContainText("4.000 đã đo, chưa đo 1 lượt");
    await expect(totals.getByRole("row", { name: /^Claude Code/ })).toHaveText(/Claude Code\s*3\.000\s*0/);
    await expect(totals.getByRole("row", { name: /^Antigravity/ })).toHaveText(/Antigravity\s*1\.000\s*1 lượt/);
    await expect(totals.locator('dt:text-is("Lượt trả sửa") + dd')).toHaveText("0");
    await expect(totals.locator('dt:text-is("Gate") + dd')).toHaveText("đạt");
    await expect(page.locator("#secondary")).not.toContainText("{");
    await seek.fill("0");
    await expect(items.locator('[aria-pressed="true"]')).toHaveCount(1);
    await expect(items.first().locator("button")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#position")).toContainText("mục 1/" + events.length);
    await button(page, "Tua lại").click();
    await expect(page.locator("#position")).toContainText("mục 3/", { timeout: 6000 });
    await button(page, "Tạm dừng").click();
    await page.reload();
    await expect(items).toHaveCount(events.length);
    expect(studio.events()).toEqual(events);
    expect(commands).toHaveLength(0);
  });

  test("AC-STU-02 AC-STU-10 SSE cập nhật ngay, xếp hàng bàn giao và tải lại không phát trùng", async ({ page, sample }) => {
    // 1. Phát hai sự kiện xác nhận cho cùng người giao khi đã nối SSE.
    const app = await sample();
    await page.clock.install();
    await enter(page, app, { scene: true });
    await expect(page.locator("#room")).not.toHaveClass(/is-list/);
    const store = app.stores.get("demo"), marker = page.locator("#marker");
    const checkReport = await observeReport(page, "Reviewer → Coder · second-task");
    // The page tells live events from old ones by their time, so they carry the time of its clock.
    const events = [{
      type: "handoff", actor: "reviewer", recipient: "qa", confirmed: true,
      taskId: "first-task", runId: "first-run",
    }, {
      type: "revision", actor: "reviewer", recipient: "coder", confirmed: true,
      taskId: "second-task", runId: "second-run", reason: "review_changes",
      runtime: "codex", requestedModel: "sample-request", actualModel: "sample-real",
      modelVerified: true, files: ["result.txt"],
    }];
    for (const event of events) store.appendEvent(event);
    // 2. Kiểm trạng thái ngay và kiểm từng lượt chuyển động theo thứ tự.
    await checkReport();
    await expect(marker).toHaveText("Reviewer · first-task", { timeout: 15000 });
    await page.clock.fastForward(22000);
    await expect(marker).toHaveText("Reviewer · second-task");
    await page.clock.fastForward(22000);
    await expect(marker).toBeHidden();
    // Coder has the work back: tool, both models, files and the reason are one press away.
    await page.getByRole("tab", { name: "Chi tiết" }).click();
    const agent = page.locator("#agent");
    for (const words of ["Coder", "second-task", "Codex", "sample-request", "sample-real", "result.txt"]) await expect(agent).toContainText(words);
    await button(agent, "Reviewer").click();
    await expect(agent).toContainText("Reviewer yêu cầu sửa");
    // 3. Tải lại, kiểm SSE đọc bù và không dựng lại hoạt cảnh.
    await page.reload();
    await expect(notice(page)).toHaveText("Đã kết nối");
    await expect(page.locator("#report")).toHaveText("Reviewer → Coder · second-task");
    await expect(marker).toBeHidden();
    await button(page, "Lịch sử").click();
    await expect(page.locator("#timeline > li")).toHaveCount(2);
  });

  test("AC-STU-02 AC-STU-10 giảm chuyển động vẫn hiển thị nguồn, đích và task tức thời", async ({ page, sample }) => {
    // 1. Bật giảm chuyển động, mở phiên trắng rồi phát bàn giao đã xác nhận.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const app = await sample();
    await enter(page, app, { scene: true });
    const checkReport = await observeReport(page, "Trưởng phòng → Coder · quiet-task");
    app.stores.get("demo").appendEvent({
      type: "handoff", actor: "lead", recipient: "coder", confirmed: true,
      taskId: "quiet-task", runId: "quiet-run",
    });
    // 2. Kiểm báo cáo tức thời và không có thẻ chuyển động.
    await checkReport();
    await expect(page.locator("#marker")).toBeHidden();
  });
});
