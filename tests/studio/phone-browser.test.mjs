// Điện thoại: màn hình, giao việc và duyệt. Ghép ở phone-pairing, mất kết nối ở phone-connection.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { button, TASK } from "./chat-page.mjs";
import { address, connected, pair, studio } from "./phone-page.mjs";
import { draftOf, words, times, flat, pause, axe, noOffice, deciding, keyboard } from "./phone-kit.mjs";

// ---- What a phone gets to see ---------------------------------------------------------------------------------------
for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }])
  test(`AC-MOB-01 at ${viewport.width}x${viewport.height} a paired phone shows the chat and nothing else, and never asks for the office or the 3D files`, async (t) => {
    const s = await studio(t), page = await pair(s, await s.phone({ viewport }));
    for (const path of ["/", "/connections", "/history"]) {
      await page.goto(address + path);
      await connected(page);
      assert.equal(new URL(page.url()).pathname, "/");
      assert.equal(await page.locator("#project span").innerText(), "orbit-web");
      assert.equal(await draftOf(page).isVisible(), true);
      assert.equal(await page.locator("canvas, #room, [role=tab], nav").count(), 0);
      assert.equal(await page.getByText(/Kết nối$|Lịch sử|Chi tiết|Mở trên điện thoại/).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true);
    }
    noOffice(page);
    assert.deepEqual(await axe(page), []);
    assert.deepEqual(page.errors, []);
  });

test("AC-MOB-01 on this computer a narrow window and a small touch screen get the same chat with the session of the page, without pairing; a tablet keeps the office", async (t) => {
  const s = await studio(t, { on: false });
  for (const options of [{ viewport: { width: 420, height: 800 }, touch: false }, { viewport: { width: 844, height: 390 } }]) {
    const page = await s.phone(options), text = "Chào từ cửa sổ rộng " + options.viewport.width;
    await page.goto(s.local);
    await connected(page);
    assert.equal(await page.locator("#room").count(), 0);
    noOffice(page);
    await draftOf(page).fill(text);
    await button(page, "Gửi").click();
    await page.locator("#log .msg.agent .text").first().waitFor({ timeout: 30000 });
    assert.equal(await times(page, text), 1);
    await page.context().close();
  }
  const tablet = await s.phone({ viewport: { width: 768, height: 1024 } });
  await tablet.goto(s.local);
  await tablet.locator("#room").waitFor();
  // The keyboard of a tablet makes the window low, not the screen.
  await tablet.setViewportSize({ width: 1024, height: 420 });
  await pause(300);
  assert.equal(await tablet.locator("#room").count(), 1);
});

test("AC-MOB-01 a window drawn over the limit changes to the other page and keeps the words being written", async (t) => {
  const s = await studio(t, { on: false }), page = await s.computer();
  await draftOf(page).fill("Đang viết dở");
  await page.setViewportSize({ width: 500, height: 768 });
  await connected(page);
  assert.equal(await draftOf(page).inputValue(), "Đang viết dở");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator("#room").waitFor();
  await page.waitForFunction(() => document.querySelector("#draft")?.value === "Đang viết dở");
});

// ---- Working with it ------------------------------------------------------------------------------------------------
test("AC-REM-05 AC-MOB-01 AC-UX-03 a phone gives work, answers the approval and sees the outcome", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone()), log = page.locator("#log");
  await draftOf(page).tap();
  await page.keyboard.type("@co");
  await page.getByRole("option", { name: /Coder/ }).tap();
  await page.keyboard.type("thêm kết quả mẫu");
  await page.keyboard.press("Enter");
  await page.keyboard.type("vào tệp");
  assert.equal(await draftOf(page).inputValue(), "@coder thêm kết quả mẫu\nvào tệp", "Enter breaks the line");
  await button(page, "Gửi").tap();
  await log.locator(".msg.user").filter({ hasText: "Sếp" }).first().waitFor();
  const look = button(log, "Xem và duyệt");
  await look.waitFor({ timeout: 60000 });
  assert.ok((await look.boundingBox()).height >= 44);
  await look.tap();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#review-actions .primary").waitFor();
  const { width, height, x, y } = await dialog.boundingBox();
  assert.deepEqual([x, y, width, height], [0, 0, 390, 844], "the approval takes the whole screen");
  await dialog.locator("#review-actions .primary").tap();
  await dialog.waitFor({ state: "hidden", timeout: 60000 });
  await log.getByText("Kiểm định đạt", { exact: false }).waitFor({ timeout: 60000 });
  assert.deepEqual(page.errors, []);
});

test("AC-UX-07 AC-REM-05 \"Cần sửa\", \"Từ chối\" and stopping work from the phone, with the fields the server allows", async (t) => {
  const s = await deciding(t), { page, dialog, look } = s;
  await look.tap();
  await button(dialog, "Cần sửa").tap();
  const note = dialog.getByRole("textbox");
  assert.equal(await note.evaluate((n) => n === document.activeElement), true);
  await button(dialog, "Gửi yêu cầu sửa").tap();
  assert.match(await dialog.getByRole("alert").innerText(), /Sếp chưa ghi cần sửa gì/);
  await note.fill("Chỉ tăng dần");
  await button(dialog, "Gửi yêu cầu sửa").tap();
  await dialog.waitFor({ state: "hidden" });
  await look.tap();
  await button(dialog, "Từ chối").tap();
  await button(dialog, "Từ chối 0f8fad5b").tap();
  await dialog.waitFor({ state: "hidden" });
  s.change({ status: "running", taskId: TASK });
  await button(page.locator("#log"), "Ngắt công việc").tap();
  await page.waitForFunction(() => !document.querySelector("#log button[disabled]"));
  assert.deepEqual(s.commands.map(({ requestId, ...body }) => body), [
    { action: "revise", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, text: "Chỉ tăng dần", scope: "phone" },
    { action: "approve", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, decision: "reject", scope: "phone" },
    { action: "interrupt", projectId: "demo", taskId: TASK, scope: "phone" }]);
});

test("AC-REM-05 AC-MOB-01 the phone chooses between projects, remembers the choice, and leaves the rest to the computer", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone());
  await draftOf(page).fill("Nháp của orbit");
  await page.locator("#project").tap();
  const sheet = page.getByRole("dialog", { name: "Chọn dự án" });
  await sheet.getByRole("button", { name: /kho-hang/ }).waitFor();
  assert.match(await flat(sheet), /orbit-web.*kho-hang.*Thêm hoặc bỏ dự án thì làm trên máy tính/);
  assert.equal(await sheet.getByRole("button", { name: /orbit-web/ }).getAttribute("aria-current"), "true");
  await sheet.getByRole("button", { name: /kho-hang/ }).tap();
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#project span").innerText(), "kho-hang");
  assert.equal(await draftOf(page).inputValue(), "");
  await connected(page);
  await s.say("Tin của kho", "other");
  await page.getByText("Tin của kho", { exact: true }).waitFor();
  await page.reload();
  await connected(page);
  assert.equal(await page.locator("#project span").innerText(), "kho-hang");
  const empty = await studio(t, { projects: [] }), other = await pair(empty, await empty.phone());
  assert.match(await flat(other.locator("#log")), /Chưa có dự án nào.*trên máy tính/);
  assert.equal(await other.locator("#log button").count(), 0);
});

test("AC-REM-05 AC-DESK-03 a phone and the computer open the same project first and list all in the same order; a choice on the phone changes nothing there", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "studio-phone-order-")), ids = {}; let path;
  const s = await studio(t, { desktop: true, projects: [], picker: async ({ nonce }) => ({ nonce, path }) });
  for (const name of ["orbit-web", "kho-hang", "so-quy"]) { path = join(root, name); mkdirSync(path); ids[name] = (await s.desktop("/api/projects/select", { mode: "open" })).project.id; }
  await s.desktop("/api/projects/open", { projectId: ids["kho-hang"] });
  const phone = await pair(s, await s.phone()), computer = await s.computer(), order = ["kho-hang", "so-quy", "orbit-web"];
  const rows = (page) => page.locator("dialog[open] [data-project]").evaluateAll((list) => list.map((row) => row.innerText.trim().split("\n")[0]));
  for (const page of [phone, computer]) {
    assert.equal(await page.locator("#project span").innerText(), "kho-hang");
    await page.locator("#project").click();
    assert.deepEqual(await rows(page), order);
  }
  await phone.locator("#projects").getByRole("button", { name: /orbit-web/ }).tap();
  await phone.locator("#log").filter({ hasText: "Chưa có tin nào trong orbit-web" }).waitFor();
  assert.deepEqual((await s.desktop("/api/projects")).projects.map(({ name }) => name), order);
  // The order changes on the computer while the list is open on the phone: the focus stays on the project, not on the place.
  let go; const held = new Promise((done) => { go = done; });
  await phone.route("**/api/projects", async (route) => { await held; await route.continue(); });
  await s.desktop("/api/projects/open", { projectId: ids["so-quy"] });
  await phone.locator("#project").tap();
  await phone.locator("#projects").getByRole("button", { name: /kho-hang/ }).focus();
  go();
  await phone.locator("#project-list button").first().filter({ hasText: "so-quy" }).waitFor();
  assert.equal(await phone.evaluate(() => document.activeElement.querySelector("span")?.firstChild.textContent), "kho-hang");
});

test("AC-REM-05 the list of projects says where something waits for Sếp", async (t) => {
  const { page } = await deciding(t);
  await page.locator("#project").tap();
  await page.getByRole("button", { name: /orbit-web.*Có việc chờ Sếp duyệt/ }).waitFor();
});

test("AC-MOB-01 what only the computer can put right says so on the phone", async (t) => {
  const stop = (n, reason) => ({ messageId: "00000000-0000-4000-8000-00000000000" + n, projectId: "demo", seq: n, order: n, time: Date.now(), author: "qa", kind: "reply", state: "failed", runtime: "agy", text: "", mentions: [], reason });
  const { page } = await deciding(t, { job: { status: "blocked", taskId: TASK, reason: "login_required", canCancel: true, cancelId: "c1" }, messages: [stop(1, "login_required"), stop(2, "budget_exhausted")] });
  const rows = page.locator("#log .event.error");
  await rows.nth(2).waitFor();
  assert.match(await flat(rows.nth(0)), /QA dừng: Cần đăng nhập.*Mở Agent Studio trên máy tính, vào Kết nối, đăng nhập lại Antigravity\. Xong thì Sếp gửi lại tin\..*Làm trên máy tính/);
  assert.equal(await rows.nth(0).locator(".on-desktop svg").count(), 1);
  assert.match(await flat(rows.nth(1)), /giới hạn token.*Làm trên máy tính/);
  assert.match(await flat(rows.nth(2)), /Muốn chạy tiếp việc này thì Sếp làm trên máy tính/);
  assert.equal(await button(rows.nth(2), "Hủy task").isVisible(), true);
  assert.equal(await page.getByRole("button", { name: /Kết nối|Tiếp tục/ }).count(), 0);
});

test("AC-MOB-01 in a narrow window on the computer the same hints say to widen the window", async (t) => {
  const stop = (n, reason) => ({ messageId: "00000000-0000-4000-8000-00000000000" + n, projectId: "demo", seq: n, order: n, time: Date.now(), author: "qa", kind: "reply", state: "failed", runtime: "agy", text: "", mentions: [], reason });
  const s = await studio(t, { on: false, onCommand: async () => ({ status: "blocked", taskId: TASK, reason: "login_required", canCancel: true, cancelId: "c1" }) }), page = await s.phone({ viewport: { width: 420, height: 800 }, touch: false });
  await page.route("**/api/chat?*", (route) => route.fulfill({ json: { messages: [stop(1, "login_required"), stop(2, "quota_exhausted")], hasMore: false, seq: 2 } }));
  await page.goto(s.local);
  await connected(page);
  await page.locator("#log .event.error").nth(2).waitFor();
  const seen = await flat(page.locator("#log"));
  assert.match(seen, /Nới rộng cửa sổ này, vào Kết nối, đăng nhập lại Antigravity.*Nới rộng cửa sổ để xử lý.*Muốn chạy tiếp việc này thì Sếp nới rộng cửa sổ này/);
  assert.doesNotMatch(seen, /trên máy tính/);
  await page.locator("#project").click();
  assert.match(await flat(page.locator("#projects")), /Thêm hoặc bỏ dự án thì nới rộng cửa sổ này/);
});

for (const [viewport, left, top] of [[{ width: 390, height: 844 }, 500, 60], [{ width: 844, height: 390 }, 180, 20]])
  test(`AC-MOB-01 with the keyboard open at ${viewport.width}x${viewport.height} the box, the send button and the box for changes stay in view, with letters of 16 px`, async (t) => {
    const { page, look, dialog } = await deciding(t, { viewport, storage: keyboard });
    const inView = async (locator, what) => {
      const b = await locator.boundingBox();
      assert.ok(b && b.y >= top - 1 && b.y + b.height <= top + left + 1, `${what}: ${JSON.stringify(b)} not in ${top}..${top + left}`);
    };
    const letters = (locator) => locator.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
    await draftOf(page).tap();
    await page.evaluate(([h, y]) => window.keyboard(h, y), [left, top]);
    await inView(draftOf(page), "box");
    await inView(button(page, "Gửi"), "send");
    await page.keyboard.type("Dòng một\nDòng hai\nDòng ba\nDòng bốn\nDòng năm\nDòng sáu\n@");
    await inView(draftOf(page), "a long text");
    await inView(button(page, "Gửi"), "send");
    await inView(page.getByRole("option").first(), "the list after @");
    assert.ok((await letters(draftOf(page))) >= 16);
    await page.keyboard.press("Escape");
    await draftOf(page).blur();
    await page.evaluate((h) => window.keyboard(h), viewport.height);
    await look.click();
    await button(dialog, "Cần sửa").click();
    await page.evaluate(([h, y]) => window.keyboard(h, y), [left, top]);
    await inView(dialog.getByRole("textbox"), "changes");
    await inView(button(dialog, "Gửi yêu cầu sửa"), "send changes");
    assert.ok((await letters(dialog.getByRole("textbox"))) >= 16);
    assert.deepEqual(page.errors, []);
  });

test("AC-MOB-01 the box grows with its words and shrinks again, also in a browser that cannot do so by itself", async (t) => {
  const s = await studio(t, { on: false }), page = await s.phone({ storage: () => { const ask = CSS.supports.bind(CSS); CSS.supports = (...given) => !/field-sizing/.test(given.join()) && ask(...given); } });
  await page.goto(s.local);
  await connected(page);
  await page.evaluate(() => { document.querySelector("#draft").style.fieldSizing = "fixed"; });
  const height = () => draftOf(page).evaluate((n) => n.offsetHeight);
  await draftOf(page).fill("Một dòng");
  const one = await height();
  await draftOf(page).fill("Một\nHai\nBa\nBốn");
  const four = await height();
  assert.ok(one <= 50 && four > one + 40, `${one} → ${four}`);
  await button(page, "Gửi").click();
  await page.waitForFunction((h) => document.querySelector("#draft").offsetHeight === h, one);
});

test("AC-MOB-01 AC-REM-05 the phone shows that another project waits for Sếp, at the button and in the list", async (t) => {
  const s = await studio(t), page = await s.phone();
  await page.route("**/api/projects", (route) => route.fulfill({ json: { fixture: true, projects: [{ id: "demo", name: "orbit-web", attention: null }, { id: "other", name: "kho-hang", attention: "blocked" }] } }));
  await pair(s, page);
  await page.locator("#project .alert").waitFor({ timeout: 5000 });
  assert.equal(await page.locator("#project").getAttribute("aria-description"), "Dự án khác đang chờ Sếp: kho-hang");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator("#project").click();
  const items = page.locator("#project-list button");
  assert.match(await items.nth(1).innerText(), /kho-hang\s+Đã dừng/);
  await items.nth(1).click();
  await page.waitForFunction(() => document.querySelector("#project span").textContent === "kho-hang");
  assert.equal(await page.locator("#project .alert").isVisible(), false);
});
