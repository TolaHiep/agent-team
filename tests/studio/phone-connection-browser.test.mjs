// Điện thoại: mất kết nối, đọc bù và lệnh gửi lại.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFrames } from "../../tools/studio/public/agents.mjs";
import { button, TASK } from "./chat-page.mjs";
import { address, connected, pair, studio } from "./phone-page.mjs";
import { draftOf, words, times, flat, pause, axe, deciding } from "./phone-kit.mjs";

// ---- Losing the connection ------------------------------------------------------------------------------------------
test("AC-REM-04 a lost connection shows at once, keeps the words, sends nothing, and reads up what was missed without a second copy", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone());
  await s.say("Trước khi mất mạng");
  await page.getByText("Trước khi mất mạng", { exact: true }).waitFor();
  s.tailscale.down = true;
  s.tailscale.cut();
  await page.locator('#net[data-net="off"]').waitFor();
  assert.match(await flat(page.locator("#net-banner")), /Không nối được với máy tính\. Tin đang soạn vẫn được giữ\. Kiểm tra mạng và Tailscale\. Thử lại ngay/);
  await draftOf(page).fill("Soạn lúc mất mạng");
  const send = button(page, "Gửi");
  assert.equal(await send.getAttribute("aria-disabled"), "true");
  await send.click({ force: true });
  assert.equal(await page.locator("#compose-error").innerText(), "Chưa gửi được vì đang mất kết nối. Nội dung vẫn được giữ, nối lại xong Sếp bấm gửi lại.");
  assert.equal(await draftOf(page).inputValue(), "Soạn lúc mất mạng");
  assert.deepEqual(await axe(page), []);
  await s.say("Trong lúc mất mạng");
  const retry = button(page, "Thử lại ngay");
  assert.equal(await retry.isVisible(), true);
  s.tailscale.down = false;
  // Pressed inside the page: the page also tries again by itself, and the button may be gone before a mouse gets there.
  await retry.or(page.locator("#net-retry")).first().evaluate((node) => node.click());
  await connected(page);
  await page.getByText("Trong lúc mất mạng", { exact: true }).waitFor();
  assert.equal(await page.locator("#net-banner").isVisible(), false);
  assert.equal(await page.locator("#compose-error").innerText(), "");
  assert.equal(await times(page, "Soạn lúc mất mạng"), 0, "nothing was put in a queue");
  await send.click();
  await page.locator(".msg.user .text").filter({ hasText: "Soạn lúc mất mạng" }).waitFor();
  s.tailscale.cut();
  await page.locator('#net:not([data-net="on"])').waitFor();
  await connected(page);
  for (const text of ["Trước khi mất mạng", "Trong lúc mất mạng", "Soạn lúc mất mạng"]) assert.equal(await times(page, text), 1, text);
});

test("AC-REM-04 a page out of sight does not fight for the connection and reads up when it is seen again", async (t) => {
  const s = await studio(t), page = await s.phone({ storage: () => {
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden });
    Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
    window.sight = (seen) => { hidden = !seen; document.dispatchEvent(new Event("visibilitychange")); };
  } });
  await pair(s, page);
  await page.evaluate(() => window.sight(false));
  s.tailscale.cut();
  const streams = () => s.tailscale.requests.filter((r) => r.includes("/api/events")).length, before = streams();
  await s.say("Khi khoá màn hình");
  await pause(3500);
  assert.equal(streams(), before);
  await page.evaluate(() => window.sight(true));
  await page.getByText("Khi khoá màn hình", { exact: true }).waitFor();
  await connected(page);
  assert.equal(await times(page, "Khi khoá màn hình"), 1);
});

test("AC-REM-04 a stream that says nothing for 35 seconds counts as lost and is opened anew", async (t) => {
  const s = await studio(t), page = await s.phone();
  await page.clock.install();
  await pair(s, page);
  const streams = () => page.files.filter((path) => path === "/api/events").length, before = streams();
  // The pings of the server follow its own clock, so nothing arrives while the clock of the page runs ahead.
  await page.clock.runFor(33000);
  assert.equal(streams(), before);
  await page.clock.runFor(6000);
  for (let i = 0; i < 50 && streams() === before; i++) await page.clock.runFor(200);
  assert.ok(streams() > before);
  await connected(page);
});

test("AC-REM-04 three open pages of one phone do not push each other out over and over", async (t) => {
  const s = await studio(t), first = await pair(s, await s.phone()), pages = [first];
  for (let i = 0; i < 2; i++) { const page = await first.context().newPage(); await page.goto(address); await connected(page); pages.push(page); }
  const streams = () => s.tailscale.requests.filter((r) => r.includes("/api/events")).length;
  await pause(6000);
  const before = streams();
  await pause(6000);
  assert.ok(streams() - before <= 2, `${streams() - before} new streams in six seconds`);
});

test("AC-REM-04 an approval whose answer got lost goes out again under the same id; one decided on the computer is gone from the phone", async (t) => {
  const s = await deciding(t), { page, dialog, look } = s, sent = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/commands")) sent.push(r.postDataJSON().requestId); });
  s.tailscale.swallow = (path) => path === "/api/commands";
  await look.tap();
  await button(dialog, "Duyệt yêu cầu").tap();
  await dialog.getByRole("status").filter({ hasText: "Chưa chắc Studio đã nhận" }).waitFor();
  s.tailscale.swallow = () => false;
  await button(dialog, "Duyệt yêu cầu").tap();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1]);
  assert.equal(s.commands.length, 1, "the work ran once");
  await look.tap();
  await button(dialog, "Duyệt yêu cầu").waitFor();
  await pause(1100);
  s.change({ status: "running", taskId: TASK });
  await dialog.getByRole("status").filter({ hasText: "không còn chờ duyệt" }).waitFor();
  assert.equal(await button(dialog, "Duyệt yêu cầu").isVisible(), false);
  await button(dialog, "Đóng").tap();
  await look.waitFor({ state: "detached" });
});

test("AC-REM-04 nothing is approved while the connection is lost", async (t) => {
  const s = await deciding(t), { page, dialog, look } = s;
  await look.tap();
  await button(dialog, "Duyệt yêu cầu").waitFor();
  s.tailscale.down = true; s.tailscale.cut();
  await page.locator('#net[data-net="off"]').waitFor();
  await button(dialog, "Duyệt yêu cầu").tap();
  assert.match(await dialog.getByRole("status").innerText(), /Chưa gửi được vì đang mất kết nối/);
  await button(dialog, "Cần sửa").tap();
  await dialog.getByRole("textbox").fill("Chỉ tăng dần");
  await button(dialog, "Gửi yêu cầu sửa").tap();
  assert.match(await dialog.getByRole("alert").innerText(), /Chưa gửi được vì đang mất kết nối/);
  assert.equal(await dialog.getByRole("textbox").inputValue(), "Chỉ tăng dần");
  assert.deepEqual(s.commands, []);
});

test("AC-REM-04 words with odd line breaks, as copied from other programs, reach the phone and keep the connection", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone()), text = "Dòng một\u2028dòng hai\u2029dòng ba";
  await s.say(text);
  await page.locator(".msg.user .text").first().waitFor();
  assert.equal(await page.locator(".msg.user .text").first().textContent(), text);
  await pause(1500);
  assert.equal(await page.locator("#net").getAttribute("data-net"), "on");
  const seen = [];
  await readFrames(new Response(`event: chat\ndata: ${JSON.stringify({ text, link: "a: b" })}\n\n`).body, (frame) => seen.push(frame));
  assert.deepEqual(seen, [{ event: "chat", data: { text, link: "a: b" } }]);
});

test("AC-REM-04 an address that never answers is given up after 15 seconds, and trying again is offered from the first visit on", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone());
  let silent = true;
  await page.clock.install();
  await page.route("**/api/**", (route) => (silent ? undefined : route.continue()));
  await page.reload();
  const again = button(page, "Thử lại ngay"), net = page.locator("#net");
  await page.locator('#net[data-net="start"]').waitFor();
  await page.clock.runFor(3500);
  assert.equal(await again.isVisible(), true, "the first visit does not wait in silence");
  assert.match(await flat(page.locator("#net-banner")), /Đang kết nối với máy tính/);
  await page.clock.runFor(12000);
  await page.locator('#net[data-net="off"]').waitFor();
  assert.match(await flat(page.locator("#net-banner")), /Không nối được với máy tính/);
  silent = false;
  await again.click();
  await connected(page);
  // The same for a connection that was there before.
  silent = true;
  s.tailscale.cut();
  await page.locator('#net:not([data-net="on"])').waitFor();
  assert.equal(await again.isVisible(), true);
  await page.clock.runFor(1500);
  await page.clock.runFor(18000);
  await page.locator('#net[data-net="off"]').waitFor();
  silent = false;
  await again.click();
  await connected(page);
  assert.equal(await net.innerText(), "Đã kết nối");
});

test("AC-REM-04 a long page of messages on a slow line is read to the end; only silence is given up", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone()), text = "Tin ở cuối đường truyền chậm";
  await s.say(text);
  await page.getByText(text, { exact: true }).waitFor();
  s.tailscale.drip = (path) => path.startsWith("/api/chat?");
  await page.clock.install();
  await page.reload();
  const piece = async () => { for (let i = 0; i < 100 && !s.tailscale.next; i++) await pause(50); s.tailscale.next(); await pause(200); };
  for (let i = 0; i < 4; i++) { await piece(); await page.clock.runFor(9000); }
  assert.equal(await page.getByText("Không tải được tin nhắn").count(), 0);
  await piece();
  await page.getByText(text, { exact: true }).waitFor();
  await connected(page);
  delete s.tailscale.next;
  await page.reload();
  await piece();
  await page.clock.runFor(17000);
  await page.getByText("Không tải được tin nhắn").waitFor();
});

test("AC-REM-04 AC-REM-05 a refusal of Studio is told in words: not accepted, only on the computer, too many requests", async (t) => {
  const s = await deciding(t, { job: { status: "running", taskId: TASK } }), { page } = s, answers = {};
  await page.route("**/api/{events,chat,commands}*", (route) => { const found = answers[new URL(route.request().url()).pathname + " " + route.request().method()]; return found ? route.fulfill({ status: found[0], json: { error: found[1] } }) : route.fallback(); });
  answers["/api/chat POST"] = [429, "request_rejected"];
  await draftOf(page).fill("Gửi dồn dập");
  await button(page, "Gửi").click();
  await page.locator("#compose-error").filter({ hasText: "Studio đang nhận quá nhiều yêu cầu. Chờ một lát rồi thử lại." }).waitFor();
  assert.equal(await draftOf(page).inputValue(), "Gửi dồn dập");
  answers["/api/commands POST"] = [403, "desktop_only"];
  await button(page.locator("#log"), "Ngắt công việc").click();
  await page.locator("#compose-error").filter({ hasText: "Việc này chỉ làm được trên máy tính." }).waitFor();
  answers["/api/events GET"] = [403, "request_rejected"];
  s.tailscale.cut();
  await page.locator("#net-banner").filter({ hasText: "Máy tính không nhận điện thoại này. Xem “Mở trên điện thoại” trên máy tính." }).waitFor();
  assert.equal(await button(page, "Thử lại ngay").isVisible(), true);
  answers["/api/events GET"] = [429, "request_rejected"];
  await button(page, "Thử lại ngay").click();
  await page.locator("#net-banner").filter({ hasText: "Studio đang nhận quá nhiều yêu cầu" }).waitFor();
  delete answers["/api/events GET"];
  await connected(page);
});

test("AC-MOB-01 the phone page needs nothing newer than Safari 15.4, and a file that cannot be read is told instead of leaving an empty page", async (t) => {
  for (const name of ["boot", "phone", "chat", "review", "agents", "roster", "assets/icons-phone"]) {
    const code = readFileSync(new URL(`../../tools/studio/public/${name}.mjs`, import.meta.url), "utf8");
    assert.doesNotMatch(code, /\(\?<[=!]|AbortSignal\.(?:any|timeout)|\.to(?:Sorted|Reversed|Spliced)\(|\.groupBy\(|withResolvers|fromAsync|isWellFormed|\bstatic \{/, name);
  }
  const s = await studio(t, { on: false });
  for (const [viewport, file] of [[{ width: 390, height: 844 }, "review.mjs"], [{ width: 1366, height: 768 }, "app.mjs"]]) {
    const page = await s.phone({ viewport, touch: false });
    await page.route("**/" + file, (route) => route.fulfill({ contentType: "text/javascript", body: "const = ;" }));
    await page.goto(s.local);
    const told = page.getByRole("alert").filter({ hasText: "Không mở được Agent Studio" });
    await told.waitFor();
    assert.match(await flat(told), /Tải lại trang.*cập nhật trình duyệt/);
    await page.unroute("**/" + file);
    await button(told, "Tải lại trang").click();
    await page.locator("#chat").waitFor();
    await page.context().close();
  }
});

test("AC-REM-04 frames of the stream come through whatever way they are cut, also in the middle of a letter", async () => {
  const text = `: connected\n\nevent: chat\ndata: {"text":"Sửa giỏ hàng 🛒"}\n\nevent: ping\ndata: {}\n\nid: 7\ndata: {"seq":7}\n\nevent: chat\ndata: {"text":"đứt giữa`;
  const bytes = new TextEncoder().encode(text);
  for (const size of [1, 3, 7, 64, bytes.length]) {
    const seen = [];
    let heard = 0;
    await readFrames(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); } }), (frame) => seen.push(frame), () => heard++);
    assert.deepEqual(seen, [{ event: "chat", data: { text: "Sửa giỏ hàng 🛒" } }, { event: "ping", data: {} }, { event: "message", id: "7", data: { seq: 7 } }], "size " + size);
    assert.equal(heard, Math.ceil(bytes.length / size));
  }
});

test("AC-STU-02 AC-REM-04 the phone reads the status within about a second while events keep coming, never twice at once", async (t) => {
  const s = await deciding(t, { job: { status: "running", taskId: TASK } }), reads = [];
  await pause(1500);
  let pending = 0, peak = 0;
  await s.page.route("**/api/job?*", async (route) => { reads.push(Date.now()); peak = Math.max(peak, ++pending); await pause(200); await route.continue(); pending--; });
  const start = Date.now();
  for (let i = 0; i < 16; i++) { s.change(s.job); await pause(300); }
  const gaps = reads.map((at, i) => at - (reads[i - 1] ?? start));
  assert.ok(gaps.length && Math.max(...gaps) <= 1700, "at most about a second between two looks " + gaps);
  assert.ok(reads.length <= 6, "and not one per event " + reads.length);
  assert.equal(peak, 1);
});

test("AC-STU-02 AC-REM-05 work that starts while a slow status is being read shows its stop button, on the phone and on the computer", async (t) => {
  let job = { status: "idle" }, reading = () => {}, slow = 0;
  const s = await studio(t, { onCommand: async () => { const seen = job; reading(); await pause(slow); return seen; } });
  const change = (next, type) => { job = next; s.app.stores.get("demo").appendEvent({ type, actor: "coder", taskId: TASK, runId: "r" }); };
  for (const page of [await pair(s, await s.phone()), await s.computer()]) {
    [job, slow] = [{ status: "idle" }, 0];
    await pause(2500); // Everything read when the page opened is over.
    slow = 1200; // Asking Windows about processes takes that long. The news comes once, in the middle of it.
    const asked = new Promise((resolve) => { reading = resolve; });
    change(job, "completed");
    await asked;
    change({ status: "running", taskId: TASK }, "started");
    await button(page.locator("#log"), "Ngắt công việc").waitFor({ timeout: 8000 });
    await page.context().close();
  }
});
