// Điện thoại: ghép, gỡ và bị từ chối.
import test from "node:test";
import assert from "node:assert/strict";
import { button } from "./chat-page.mjs";
import { address, connected, numberOn, pair, studio } from "./phone-page.mjs";
import { draftOf, words, flat, pause, axe, waiting } from "./phone-kit.mjs";

// ---- Pairing --------------------------------------------------------------------------------------------------------
test("AC-REM-02 a phone that is not paired learns nothing but how to pair", async (t) => {
  const s = await studio(t), page = await s.phone();
  await page.goto(address + "/history");
  await page.getByRole("heading", { name: "Điện thoại này chưa ghép" }).waitFor();
  assert.match(await flat(page.locator("body")), /Trên máy tính, bấm “Mở trên điện thoại” trong Agent Studio rồi quét mã QR hiện ra bằng camera/);
  assert.equal(await page.locator("#chat, #project").count(), 0);
  assert.doesNotMatch(await page.content(), /orbit-web|kho-hang/);
  assert.deepEqual(page.files.filter((path) => path.startsWith("/api/")), []);
  assert.deepEqual(await axe(page), []);
});

test("AC-REM-02 both sides show one number, the phone waits for \"Cho phép\", and code and key never stay in the address, the page or the log", async (t) => {
  const s = await studio(t), logged = [];
  const page = await s.phone({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" });
  page.on("console", (m) => logged.push(m.text()));
  const { url } = await s.remote("pair"), code = new URL(url).hash.slice("#pair=".length);
  await page.goto(url);
  await page.getByRole("heading", { name: "Đang chờ Sếp cho phép trên máy tính" }).waitFor();
  assert.equal(page.url(), address + "/");
  const shown = await page.locator("#pair-number b").innerText(), { pairing } = await s.desktop("/api/remote?pairing=1");
  assert.match(shown, /^\d{3} \d{3}$/);
  assert.equal(shown.replace(" ", ""), pairing.number);
  assert.equal(pairing.name, "iPhone, Safari");
  assert.doesNotMatch(await page.content(), /orbit-web|kho-hang/);
  await s.remote("allow", { number: pairing.number });
  await connected(page);
  assert.equal(await page.locator("#project span").innerText(), "orbit-web");
  const key = await page.evaluate(() => Object.values(localStorage).find((value) => /^[\w-]{43}$/.test(value)));
  assert.ok(key);
  for (const secret of [code, key]) assert.equal((await page.content() + page.url() + logged.join() + s.tailscale.requests.join()).includes(secret), false);
  await page.reload();
  await connected(page); // The next visit needs no code.
});

test("AC-REM-02 a refused and a used code say what to do next", async (t) => {
  const s = await studio(t), page = await s.phone();
  const { url } = await s.remote("pair");
  await page.goto(url);
  await numberOn(page);
  await s.remote("cancel-pair");
  await page.getByRole("heading", { name: "Máy tính đã từ chối" }).waitFor();
  assert.equal(await page.locator("#pair-number").isVisible(), false);
  await page.goto(url);
  await page.getByRole("heading", { name: "Mã ghép đã hết hạn" }).waitFor();
  assert.match(await flat(page.locator("#pair")), /bấm “Tạo mã mới” rồi quét lại/);
  assert.equal(page.url(), address + "/");
});

test("AC-REM-02 an old code opened on a phone that is paired already does not cost it its pairing", async (t) => {
  const s = await studio(t), page = await s.phone(), { url } = await s.remote("pair");
  await page.goto(url);
  await s.remote("allow", { number: await numberOn(page) });
  await connected(page);
  const loads = page.files.filter((path) => path === "/boot.mjs").length;
  await page.goto(url);
  for (let i = 0; i < 60 && page.files.filter((path) => path === "/boot.mjs").length === loads; i++) await pause(50);
  assert.ok(page.files.filter((path) => path === "/boot.mjs").length > loads, "a scanned code is read although only the part after # is new");
  await connected(page);
  assert.equal((await s.desktop("/api/remote")).devices.length, 1);
});

test("AC-REM-01 AC-REM-04 with phone access switched off the phone says it cannot reach the computer, not a number", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone());
  await s.remote("disable");
  await page.locator('#net[data-net="off"]').waitFor();
  await page.waitForFunction(() => performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/events")).length > 1);
  await page.locator('#net[data-net="off"]').waitFor();
  assert.match(await flat(page.locator("#net-banner")), /^Không nối được với máy tính\. Tin đang soạn/);
  await s.remote("enable");
  await button(page, "Thử lại ngay").click();
  await connected(page);
});

test("AC-REM-02 a browser that keeps nothing is told so before the code is spent", async (t) => {
  const s = await studio(t), page = await s.phone({ storage: () => { Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } }); } });
  await page.goto((await s.remote("pair")).url);
  await page.getByRole("heading", { name: "Trình duyệt đang chặn lưu dữ liệu" }).waitFor();
  assert.deepEqual(page.files.filter((path) => path.startsWith("/api/")), []);
  assert.equal((await s.desktop("/api/remote?pairing=1")).pairing.state, "waiting");
});

test("AC-REM-02 a hiccup while waiting does not end the pairing", async (t) => {
  const s = await studio(t), page = await s.phone();
  await page.goto((await s.remote("pair")).url);
  const number = await numberOn(page);
  let asked = 0;
  await page.route("**/api/pair", (route) => { asked++; return asked === 1 ? route.abort("failed") : asked === 2 ? route.fulfill({ status: 500, json: { error: "remote_failed" } }) : route.continue(); });
  await s.remote("allow", { number });
  await connected(page);
  assert.ok(asked > 2);
});

test("AC-REM-02 a removed phone and one whose data was wiped go back to pairing, with nothing of the project left", async (t) => {
  const s = await studio(t), page = await pair(s, await s.phone());
  await s.say("Tin mật của dự án");
  await page.getByText("Tin mật của dự án", { exact: true }).waitFor();
  await draftOf(page).fill("Nháp mật");
  const { devices: [device] } = await s.desktop("/api/remote");
  await s.remote("revoke", { id: device.id });
  await page.getByRole("heading", { name: "Điện thoại này chưa ghép" }).waitFor();
  assert.doesNotMatch(await page.content(), /orbit-web|Tin mật/);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [], "neither the key nor the words being written stay");
  await pair(s, page);
  await page.evaluate(() => localStorage.clear());
  await draftOf(page).fill("Thử gửi");
  await button(page, "Gửi").click();
  await page.getByRole("heading", { name: "Điện thoại này chưa ghép" }).waitFor();
});
