import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioServer } from "../../tools/studio/server.mjs";
import { initScript, c5 } from "../../tools/lib/ui-checks.js";
import { backstage, button, clean, decideAnyway, dialog, expect, liveOptions, log, review, say, shot, test } from "./support.mjs";

const proposal = {
  title: "Bảng kết quả", summary: "Hiện kết quả", files: ["result.txt"],
  ac: ["AC-DESK-04: Hiện kết quả"], hasUI: true, mockup: "Nút xem kết quả bằng bàn phím",
  testCommand: "node --test",
  web: { start_cmd: "node server.mjs", url: "http://127.0.0.1:4175", pages: ["/"], themes: ["light"] },
};

async function checkDialog(page, name, step) {
  const modal = page.getByRole("dialog", { name });
  await expect(modal).toBeVisible();
  const width = page.viewportSize().width;
  await page.screenshot({ path: `.team/desktop-ui/${step}-${width}.png` });
  const targets = await page.evaluate(c5, width < 1024);
  expect.soft(targets.pass, targets.detail).toBe(true);
  expect(await modal.evaluate((dialog) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight &&
      dialog.scrollWidth <= dialog.clientWidth && dialog.contains(document.activeElement);
  }), `Hộp thoại ${step} vừa màn hình và giữ focus`).toBe(true);
  return modal;
}
const card = (page, name) => page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
const product = { agy: "Antigravity", claude: "Claude Code", codex: "Codex" };

test.describe("Agent Studio Desktop", () => {
  for (const existing of [false, true]) {
    // The sample mode emits a simulated gate event; this checks it is bound to the task, not that a real gate ran.
    // In the second case the folder is chosen at 1366px, because a window of 390px is only the chat (AC-MOB-01).
    const scenario = existing ? "mở repo có sẵn, thu cửa sổ còn 390px để duyệt thiết kế và dừng khi mất kết nối tới địa chỉ API" : "1366px tạo dự án, duyệt đến gate mô phỏng và khôi phục lịch sử";
    test("AC-STU-05 AC-STU-06 AC-DESK-01 AC-DESK-02 AC-DESK-03 AC-DESK-04 AC-DESK-05 " + scenario, async ({ page }) => {
      // 1. Mở phiên sạch, kiểm ba CLI, quota và quyền khi chưa chọn dự án.
      const root = mkdtempSync(join(tmpdir(), "desktop-uat-"));
      const name = existing ? "Repo cũ" : "Dự án mới";
      const path = join(root, name);
      if (existing) {
        mkdirSync(path);
        writeFileSync(join(path, "README.md"), "Không ghi đè");
      }
      let picks = 0;
      // The repository that exists already is worked on in a live Studio, whose Claude Code has an API of its own that cannot be reached.
      const live = existing ? await liveOptions([]) : null;
      if (live) {
        for (const runtime of ["claude", "codex"]) Object.assign(live.options.runtimes[runtime], { customApi: true, model: "sample" });
        backstage(live).rules({ runtime: "claude", fail: "unreachable" });
      }
      const start = async () => {
        const app = createStudioServer({
          fixture: true, desktop: true, approval: "step", stateDir: join(root, "state"), ...live?.options,
          picker: async ({ nonce }) => {
            picks++;
            return { nonce, path: existing ? path : root };
          },
          propose: existing ? async () => proposal : undefined,
        });
        await app.listen(0);
        return app;
      };
      let app = await start();
      try {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.addInitScript(initScript);
        await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
        const open = () => page.goto(app.origin + "/#" + new URLSearchParams(app.issueBootstrap()));
        const inspected = page.waitForResponse(r => r.url().endsWith("/api/connections"));
        await open();
        // Nothing can be sent before there is a project.
        await expect(page.getByLabel("Tin nhắn cho nhóm")).toBeDisabled();
        await expect(button(page, "Gửi")).toBeDisabled();
        const { connections } = await (await inspected).json();
        expect(connections.filter(c => c.available).map(c => c.runtime).sort()).toEqual(["agy", "claude", "codex"]);
        expect(await page.evaluate(async () => (await fetch("/api/projects/select", {
          method: "POST", headers: { "content-type": "application/json", "X-Studio-Session-Key": localStorage.getItem("studio-session-key") },
          body: JSON.stringify({ mode: "open", path: "forbidden" }),
        })).status)).toBe(400);
        expect(picks).toBe(0);
        await button(page, "Kết nối").click();
        await expect(page.getByText("Công cụ không báo số", { exact: true })).toHaveCount(3);
        const checkModels = async (connection) => {
          const tool = card(page, product[connection.runtime]), models = tool.locator('dt:text-is("Model") + dd');
          expect(connection.models.length).toBeGreaterThan(0);
          for (const model of connection.models) {
            await expect(models).toContainText(model.id);
            if (model.name) await expect(models).toContainText(model.name);
          }
          await expect(tool.locator('textarea, input:not([type]), input[type="text"]')).toHaveCount(0);
          expect(await tool.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
        };
        for (const connection of connections) await checkModels(connection);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const agy = card(page, "Antigravity");
        const checked = page.waitForResponse(r => r.url().endsWith("/api/commands") && r.request().postDataJSON()?.action === "check-connection");
        await button(agy, "Kiểm tra lại Antigravity").click();
        const checkedConnection = await (await checked).json();
        expect(checkedConnection).toEqual(expect.objectContaining({ runtime: "agy", authenticated: true }));
        await checkModels(checkedConnection);
        await expect(agy.getByText("Đã đăng nhập", { exact: true })).toBeVisible();
        const reloaded = page.waitForResponse(r => r.url().endsWith("/api/connections"));
        await page.reload();
        const reloadedConnections = (await (await reloaded).json()).connections;
        expect(reloadedConnections).toContainEqual(expect.objectContaining({ runtime: "agy", authenticated: true }));
        await expect(agy.getByText("Đã đăng nhập", { exact: true })).toBeVisible();
        for (const connection of reloadedConnections) await checkModels(connection);
        await expect(card(page, "Claude Code")).toContainText(existing ? "Cấu hình riêng trên máy" : "Tài khoản đăng nhập");
        await button(page, "Văn phòng").click();

        // 2. Chọn bằng bàn phím, mở lại bằng Esc, đăng ký đúng một dự án.
        const choose = page.locator("#project");
        await choose.press("Enter");
        await page.keyboard.press("Escape");
        await expect(choose).toBeFocused();
        await choose.press("Enter");
        const project = await checkDialog(page, "Chọn dự án", "project");
        await button(project, existing ? "Thêm thư mục" : "Dự án mới").press("Enter");
        if (!existing) {
          await expect(project.getByLabel("Tên dự án mới")).toBeFocused();
          await page.keyboard.type(name);
          await page.keyboard.press("Enter");
        }
        await expect(page.locator("#project")).toHaveText(name);
        await expect(page.locator("#notice")).toHaveText("Đã kết nối");
        expect(picks).toBe(1);
        expect(app.stores.size).toBe(1);
        const [projectId] = app.stores.keys();
        const events = () => app.stores.get(projectId).snapshot().events;
        expect(events()).toEqual([]);

        // 3. Giao việc bằng chat (không có hạn mức nào phải nhập), kiểm chưa ghi hồ sơ trước duyệt.
        if (existing) {
          await page.setViewportSize({ width: 390, height: 844 });
          await expect(page.locator("#net")).toContainText("Đã kết nối");
        }
        await say(page, "Thêm bảng kết quả"); // Trưởng phòng answers with Antigravity.
        for (const stage of existing ? ["spec", "mockup"] : ["spec"]) {
          const title = stage === "spec" ? "Duyệt yêu cầu" : "Duyệt thiết kế";
          await review(page);
          const approval = await checkDialog(page, /^Duyệt việc/, stage);
          await expect(approval).toContainText(title);
          await expect(approval).toContainText(stage === "spec" ? "AC-DESK-04" : proposal.mockup);
          await expect(approval).toContainText("result.txt");
          expect(existsSync(join(path, ".team"))).toBe(false);
          await button(approval, title).press("Enter");
          await expect(dialog(page)).toBeHidden();
          if (stage === "spec" && existing) await expect(log(page)).toContainText("Cần Sếp duyệt thiết kế trước khi viết code");
        }
        await expect(await review(page)).toContainText("Duyệt chạy");
        expect(readFileSync(join(path, ".team/spec.md"), "utf8")).toContain("AC-DESK-04");
        expect(existsSync(join(path, "result.txt"))).toBe(false);
        await button(dialog(page), "Đóng").click();

        // 4. Duyệt thực thi, kiểm đúng task và gate mô phỏng (fixture, không phải gate thật) hoặc lỗi địa chỉ API không chuyển công cụ.
        await decideAnyway(page, "Duyệt và giao Coder");
        await expect(log(page)).toContainText(existing ? "Không gọi được địa chỉ API" : "Kiểm định đạt", { timeout: 30000 });
        await shot(page, existing ? "desktop-390-loi-api" : "desktop-1366-hoan-tat");
        const work = (all) => all.filter(e => e.source !== "chat" && e.type !== "talk"), history = events();
        expect(new Set(work(history).map(e => e.taskId)).size).toBe(1);
        if (existing) {
          expect(readFileSync(join(path, "README.md"), "utf8")).toBe("Không ghi đè");
          expect(history.at(-1)).toMatchObject({ type: "blocked", reason: "api_unreachable" });
          expect(history.some(e => e.gate === "PASS" || e.type === "failover")).toBe(false);
        } else {
          expect(readFileSync(join(path, "result.txt"), "utf8")).toContain("Kết quả");
          expect([...new Set(work(history).map(e => e.runtime).filter(Boolean))].sort()).toEqual(["agy", "claude"]);
          expect(history).toContainEqual(expect.objectContaining({ actor: "reviewer", type: "completed", runtime: "claude" }));
          expect(history.at(-1)).toMatchObject({ type: "gate", gate: "PASS", sessionId: app.bootstrap.sessionId });
        }

        // 5. Dừng và khởi động lại host, kiểm dự án và lịch sử không tăng sau reload.
        await page.goto("about:blank");
        await app.close();
        app = await start();
        await page.setViewportSize({ width: 1366, height: 900 });
        await open();
        await expect(button(page, name)).toBeVisible();
        await expect(page.locator("#notice")).toHaveText("Đã kết nối");
        await expect(log(page)).toContainText("Thêm bảng kết quả");
        await button(page, "Lịch sử").click();
        const position = page.locator("#position");
        await expect(position).toContainText("mục " + history.length + "/" + history.length);
        await page.reload();
        await expect(position).toContainText("mục " + history.length + "/" + history.length);
        expect(events()).toEqual(history);
        expect(picks).toBe(1);
      } finally {
        await app.close();
        clean(root, ...(live ? [live.root] : []));
      }
    });
  }
});
