import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AxeBuilder } from "@axe-core/playwright";
import { qrCode } from "../../tools/studio/public/assets/qr.mjs";
import { button } from "./chat-page.mjs";
import { address, connected, numberOn, pair, studio } from "./phone-page.mjs";

const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const axe = async (page) => (await new AxeBuilder({ page }).include("#access-dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target).join());
// The page on the computer with the dialog open. scanned(n): the address in the n-th code it was given.
async function open(t, options = {}) {
  const s = await studio(t, options), page = await s.computer(), dialog = page.getByRole("dialog", { name: "Mở trên điện thoại" }), urls = [];
  page.on("response", async (r) => { if (r.url().endsWith("/api/remote") && r.request().postDataJSON()?.action === "pair") urls.push((await r.json()).url); });
  const access = page.getByRole("button", { name: "Mở trên điện thoại" }), toggle = dialog.getByRole("switch", { name: "Cho phép điện thoại truy cập" });
  await access.click();
  await dialog.waitFor();
  const scanned = async (wanted = 1) => { for (let i = 0; i < 100 && urls.length < wanted; i++) await page.waitForTimeout(50); assert.equal(urls.length, wanted); return urls.at(-1); };
  return { ...s, page, dialog, access, toggle, scanned };
}

const drawn = (text) => qrCode(text).map((row) => row.map(Number).join("")).join("\n");
const sha = (text) => createHash("sha256").update(drawn(text)).digest("hex");

// Expected values: qrcode-generator by Kazuhiko Arase (the copy inside npm), error correction M, mask 0.
test("AC-REM-02 the QR code is the one a known generator draws, from the smallest size to the largest", () => {
  assert.equal(drawn("AC-REM-02"), `111111100111101111111
100000101000101000001
101110100100001011101
101110100001001011101
101110101110101011101
100000100000101000001
111111101010101111111
000000000001100000000
101010100011000010010
110000000010010011010
101110110100101011011
111110001010010001000
000111101110110100001
000000001001010110110
111111100111000011111
100000100001110000000
101110101101001101100
101110100100001101010
101110101100100110001
100000100110001000010
111111101100101110111`);
  assert.equal(sha("https://may-tinh.example.ts.net:10443/#pair=" + "A".repeat(43)), "ac185681cf60af77a684c0b2694b2d7fac1a2036ed8d107ead126f404c67752f");
  assert.equal(sha("x".repeat(122)), "91c925bdfb77e72b0588d633a6da626a8e78d53a86b2fc001044e012bc75568f");
  assert.equal(sha("x".repeat(213)), "f8a692e420006d88c10e55f6fb2f048c68ad07db0d7c3f134adf4ff3fc04aae2");
  assert.throws(() => qrCode("x".repeat(214)));
});

test("AC-REM-01 phone access is off until Sếp switches it on; then the code, the address and the mark in the header are there", async (t) => {
  const { page, dialog, access, toggle, scanned, desktop, tailscale } = await open(t, { on: false });
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  assert.match(await flat(dialog), /Đang tắt, không điện thoại nào mở được.*Chưa có điện thoại nào được ghép/);
  assert.equal(await dialog.locator("#qr").isVisible(), false);
  assert.equal(await access.locator(".dot").isVisible(), false);
  tailscale.slow = 300;
  await toggle.click();
  assert.equal(await toggle.isDisabled(), true, "opening the address takes a while");
  assert.match(await flat(dialog), /Đang mở địa chỉ qua Tailscale, có thể mất hơn 10 giây/);
  const url = await scanned();
  await dialog.locator("#qr svg").waitFor();
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  assert.equal(await access.locator(".dot").isVisible(), true);
  assert.match(url, new RegExp("^" + address + "/#pair=[\\w-]{43}$"));
  // What is drawn is exactly this address, and its secret is nowhere as words.
  const wanted = qrCode(url).flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  assert.equal(await dialog.locator("#qr path").getAttribute("d"), wanted);
  assert.equal(await dialog.locator("#qr svg").getAttribute("viewBox"), `-4 -4 ${qrCode(url).length + 8} ${qrCode(url).length + 8}`, "four white squares around it, as the standard asks");
  assert.equal((await page.content()).includes(url.split("=")[1]), false);
  assert.equal(await dialog.locator("#address").innerText(), address);
  assert.match(await flat(dialog), /Dùng một lần, còn 0[12]:\d\d Tạo mã mới/);
  assert.deepEqual(await axe(page), []);
  assert.equal(await dialog.locator(".access-body").evaluate((n) => n.scrollHeight <= n.clientHeight), true, "nothing to scroll at 1366x768");
  await toggle.click();
  await dialog.getByText("Đang tắt, không điện thoại nào mở được", { exact: false }).waitFor();
  assert.equal((await desktop("/api/remote")).enabled, false);
  assert.equal(await dialog.locator("#qr").isVisible(), false);
  assert.deepEqual(page.errors, []);
});

test("AC-REM-01 without Tailscale the dialog says what to do, and goes on once it runs", async (t) => {
  const { page, dialog, toggle, tailscale, scanned } = await open(t, { on: false });
  tailscale.stopped = true;
  await toggle.click();
  const box = dialog.locator("#ts-down");
  await box.waitFor();
  assert.match(await flat(box), /Tailscale chưa chạy trên máy này Mở ứng dụng Tailscale ở khay hệ thống Windows, đăng nhập tài khoản của Sếp, rồi bấm Kiểm tra lại\. Chưa có thì cài từ tailscale\.com\./);
  assert.equal(await toggle.isDisabled(), true);
  assert.match(await flat(dialog), /Cần Tailscale chạy trên máy này trước khi bật/);
  assert.deepEqual(await axe(page), []);
  tailscale.stopped = false;
  await button(box, "Kiểm tra lại").click();
  await scanned();
  await box.waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  assert.equal(await toggle.evaluate((n) => n === document.activeElement), true);
  // Another reason comes with the words of the server, and the switch can be tried again.
  const other = await open(t, { on: false, tailscale: {} });
  await other.toggle.click();
  await other.dialog.locator("#ts-down").waitFor();
  assert.match(await flat(other.dialog.locator("#ts-down")), /Chưa mở được cho điện thoại Bản Studio này chưa được chỉ định chương trình Tailscale/);
  assert.equal(await other.toggle.isDisabled(), false);
});

test("AC-REM-01 when Tailscale ends the address by itself the dialog says so and access can still be switched off", async (t) => {
  const { dialog, toggle, tailscale, scanned, desktop } = await open(t);
  await scanned();
  tailscale.stopped = true;
  tailscale.die();
  await dialog.locator("#ts-down").waitFor();
  assert.equal(await dialog.locator("#pair-grid").isVisible(), false, "a code nobody can use is not shown");
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  await toggle.click();
  await dialog.getByText("Đang tắt, không điện thoại nào mở được", { exact: false }).waitFor();
  assert.equal((await desktop("/api/remote")).enabled, false);
});

test("AC-REM-02 the phone in the hand shows the same number; \"Cho phép\" lets it in, \"Gỡ\" throws it out at once", async (t) => {
  const { page, dialog, scanned, phone } = await open(t), mobile = await phone();
  await mobile.goto(await scanned());
  const number = await numberOn(mobile), ask = dialog.locator("#pair-ask");
  await ask.waitFor();
  assert.equal(await dialog.locator("#ask-number").innerText(), number.slice(0, 3) + " " + number.slice(3));
  assert.match(await flat(ask), /muốn ghép với máy này.*Chỉ bấm Cho phép khi điện thoại trong tay Sếp cũng hiện/);
  assert.equal(await dialog.locator("#qr").isVisible(), false);
  assert.deepEqual(await axe(page), []);
  await button(ask, "Cho phép").click();
  await connected(mobile);
  assert.match(await dialog.locator("#pair-result").innerText(), /^Đã cho phép /);
  assert.equal(await dialog.locator("#qr").getAttribute("aria-label"), "Mã QR đã dùng");
  assert.equal(await button(dialog, "Tạo mã mới").evaluate((n) => n === document.activeElement), true);
  const device = dialog.locator("#devices li").filter({ hasText: "còn 30 ngày" });
  await device.waitFor();
  assert.match(await flat(device), /Ghép \d\d\/\d\d, còn 30 ngày\. Dùng gần nhất hôm nay \d\d:\d\d\./);
  await device.getByRole("button", { name: /^Gỡ/ }).click();
  assert.match(await flat(dialog.locator("#devices")), /Gỡ thiết bị này\? Nó mất quyền ngay/);
  await page.waitForTimeout(2500);
  assert.equal(await button(dialog, "Giữ lại").evaluate((n) => n === document.activeElement), true, "asking about the pairing does not take the question away");
  await button(dialog, "Giữ lại").click();
  await dialog.locator("#devices").getByRole("button", { name: /^Gỡ/ }).click();
  await button(dialog, "Gỡ thiết bị").click();
  await mobile.getByRole("heading", { name: "Điện thoại này chưa ghép" }).waitFor();
  await dialog.locator("#devices-status").filter({ hasText: /^Đã gỡ / }).waitFor();
  assert.match(await flat(dialog.locator("#devices")), /Chưa có điện thoại nào được ghép/);
  assert.deepEqual(page.errors, []);
});

const post = (page, body) => page.evaluate(async (body) => (await fetch("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(), body);
test("AC-REM-02 a refused phone gets nothing, a new code works, and the name of a device is only words", async (t) => {
  const { page, dialog, scanned, phone, desktop } = await open(t), mobile = await phone(), name = "<img src=x onerror=window.hacked=1>";
  await mobile.goto(address);
  const { ticket } = await post(mobile, { code: (await scanned()).split("=")[1], name }), ask = dialog.locator("#pair-ask");
  await ask.waitFor();
  assert.equal(await dialog.locator("#ask-title").innerText(), name + " muốn ghép với máy này");
  assert.equal(await dialog.locator("img").count(), 0);
  await button(ask, "Từ chối").click();
  await dialog.locator("#pair-result.bad").filter({ hasText: "Đã từ chối" }).waitFor();
  assert.equal((await post(mobile, { ticket })).state, "cancelled");
  await button(dialog, "Tạo mã mới").click();
  const url = await scanned(2);
  assert.equal(await dialog.locator("#pair-result").innerText(), "");
  await post(mobile, { code: url.split("=")[1], name });
  await button(ask, "Cho phép").click();
  await dialog.locator("#devices li").filter({ hasText: name }).waitFor();
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal((await desktop("/api/remote")).devices[0].name, name);
});

test("AC-REM-02 a device that could not be removed is not reported as removed", async (t) => {
  const s = await studio(t), mobile = await pair(s, await s.phone()), page = await s.computer(), dialog = page.locator("#access-dialog");
  await page.locator("#access").click();
  await dialog.getByRole("button", { name: /^Gỡ/ }).click();
  await page.route("**/api/remote", (route) => (route.request().postDataJSON()?.action === "revoke" ? route.fulfill({ status: 500, json: { error: "remote_failed", help: "Không đổi được truy cập điện thoại. Xem nhật ký Studio." } }) : route.continue()));
  await button(dialog, "Gỡ thiết bị").click();
  await dialog.locator("#devices-status.bad").filter({ hasText: "Chưa gỡ được: Không đổi được truy cập điện thoại" }).waitFor();
  assert.equal(await dialog.locator("#devices li").filter({ hasText: "còn 30 ngày" }).count(), 1);
  assert.equal(await mobile.locator("#net").getAttribute("data-net"), "on");
});

test("AC-REM-02 closing the dialog ends the code at once, and nobody else asks about the pairing", async (t) => {
  const { page, dialog, access, scanned, phone, desktop } = await open(t), asked = [], mobile = await phone();
  const first = await scanned();
  await dialog.locator("#qr svg").waitFor();
  page.on("request", (r) => { if (r.url().includes("/api/remote")) asked.push(r.method() + " " + new URL(r.url()).search); });
  await button(dialog, "Đóng").click();
  await page.waitForTimeout(2500);
  assert.deepEqual(asked, ["POST "]);
  assert.deepEqual((await desktop("/api/remote?pairing=1")).pairing, { state: "none" });
  await mobile.goto(first);
  await mobile.getByRole("heading", { name: "Mã ghép đã hết hạn" }).waitFor();
  await access.click();
  assert.notEqual(await scanned(2), first, "opening again gives a new code");
});

for (const [slow, delay] of [["cancel-pair", 0], ["cancel-pair", 15], ["cancel-pair", 600], ["pair", 600]])
  test(`AC-REM-02 closing and opening again at once leaves a code that works (${slow} takes ${delay} ms longer)`, async (t) => {
    const s = await studio(t), page = await s.computer(), dialog = page.locator("#access-dialog"), mobile = await s.phone(), urls = [];
    await page.route("**/api/remote", async (route) => {
      const { action } = route.request().postDataJSON() ?? {};
      if (action === slow) await new Promise((r) => setTimeout(r, delay));
      const response = await route.fetch();
      if (action === "pair") urls.push((await response.json()).url);
      await route.fulfill({ response });
    });
    // Three times, with nothing in between but the presses themselves.
    await page.evaluate(() => { for (let i = 0; i < 3; i++) { document.querySelector("#access").click(); document.querySelector("#access-dialog .close").click(); } document.querySelector("#access").click(); });
    await dialog.locator("#qr:not(.old) svg").waitFor();
    await button(dialog, "Đóng").click();
    await page.locator("#access").click();
    await page.waitForTimeout(3 * delay + 1200);
    await dialog.locator("#qr:not(.old) svg").waitFor();
    const drawn = qrCode(urls.at(-1)).flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
    assert.equal(await dialog.locator("#qr path").getAttribute("d"), drawn, "the last code is the one on the screen");
    await mobile.goto(urls.at(-1));
    await numberOn(mobile);
    await dialog.locator("#pair-ask").waitFor();
  });

test("AC-REM-02 the code counts down two minutes and then has to be made anew", async (t) => {
  const s = await studio(t), page = await s.computer(), dialog = page.locator("#access-dialog");
  await page.clock.install();
  await page.locator("#access").click();
  await dialog.locator("#qr-time b").waitFor();
  assert.match(await dialog.locator("#qr-time").innerText(), /còn 0[12]:\d\d/);
  await page.clock.fastForward(121000);
  await dialog.locator("#qr.old").waitFor();
  assert.match(await flat(dialog.locator(".qr-card")), /Tạo mã khác để ghép tiếp\. Tạo mã mới Mã ghép đã hết hạn/);
  assert.equal(await dialog.locator("#qr").getAttribute("aria-label"), "Mã QR đã hết hạn");
  assert.deepEqual(await axe(page), []);
});

test("AC-REM-02 a full list of devices says what to do", async (t) => {
  const s = await studio(t), page = await s.computer(), dialog = page.locator("#access-dialog"), mobile = await s.phone();
  for (let i = 0; i < 5; i++) await pair(s, mobile);
  await page.locator("#access").click();
  await dialog.locator("#pair-result").filter({ hasText: "Đã ghép đủ 5 thiết bị. Gỡ một thiết bị rồi bấm Tạo mã mới." }).waitFor();
  assert.equal(await dialog.locator("#devices li").count(), 5);
});
