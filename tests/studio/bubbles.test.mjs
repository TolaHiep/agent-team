import test from "node:test";
import assert from "node:assert/strict";
import { emit, event, head, openOffice, signs } from "./office-page.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const bubbles = (page) => page.locator(".bubble:visible").evaluateAll((all) => all.map((n) => {
  const r = n.getBoundingClientRect();
  return { who: n.querySelector("b").textContent, text: n.querySelector("span").textContent, l: r.left, r: r.right, t: r.top, b: r.bottom, tail: n.classList.contains("away") ? -1 : r.left + parseFloat(n.style.getPropertyValue("--tail")) };
}));
// The tail points at the head and the card sits just above it, or under the chin when there is no room above.
async function near(page, role, bubble) {
  const [x, y] = await head(page, role);
  assert.ok(Math.abs(bubble.tail - x) <= 16, role + " tail " + JSON.stringify({ bubble, x }));
  assert.ok((bubble.b <= y && y - bubble.b <= 80) || (bubble.t >= y && bubble.t - y <= 80), role + " next to the head " + JSON.stringify({ bubble, y }));
}
// Drags the scene until the head of a role is at a place in the canvas (0, 0 is its top left corner).
async function bring(page, role, left, top) {
  const room = await page.locator("#scene").boundingBox();
  for (let i = 0; i < 6; i++) {
    const [x, y] = await head(page, role), dx = room.x + left - x, dy = room.y + top - y, far = Math.max(Math.abs(dx) / 300, Math.abs(dy) / 200, 1);
    if (Math.hypot(dx, dy) < 6) return;
    const from = [room.x + room.width / 2, room.y + room.height / 2 + 40];
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + dx / far / 2, from[1] + dy / far / 2);
    await page.mouse.move(from[0] + dx / far, from[1] + dy / far);
    await page.mouse.up();
  }
}
const apart = (all) => all.forEach((a, i) => all.slice(i + 1).forEach((b) =>
  assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, JSON.stringify([a, b]))));

test("AC-UX-05 a talk event shows as a bubble over the speaker, as plain text, and hides after five seconds", async (t) => {
  const page = await openOffice(t, { clock: true });
  const text = '<img src=x onerror="window.hacked=1"> kiểm giúp em phần giá';
  await emit(page, event("talk", "coder", "reviewer", { text }));
  await page.locator(".bubble").waitFor();
  const [bubble] = await bubbles(page);
  assert.deepEqual([bubble.who, bubble.text], ["Coder", text]);
  await near(page, "coder", bubble);
  assert.equal(await page.locator("#room img").count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  // Screen readers hear it; the status chip and the role status are not overwritten by small talk.
  assert.equal(await page.locator("#talk").textContent(), "Coder nói với Reviewer: " + text);
  assert.match(await page.locator("#details").innerText(), /Sẵn sàng/);
  await page.clock.fastForward(5100);
  await page.locator(".bubble").waitFor({ state: "detached" });
  assert.deepEqual(page.errors, []);
});

test("AC-UX-05 bubbles follow rotation and zoom, never overlap, and wait when three are open", async (t) => {
  const page = await openOffice(t, { clock: true });
  const lines = [["lead", "coder", "@coder thêm sắp xếp theo giá, Sếp đã duyệt T-05."], ["coder", "lead", "Rõ, em bắt đầu với phần danh sách trước."], ["reviewer", "coder", "Nhớ thêm test khi danh sách rỗng nhé."], ["qa", "coder", "Xong thì báo em chạy thử."]];
  for (const [actor, recipient, text] of lines) await emit(page, event("talk", actor, recipient, { text }));
  const shown = async () => { const all = await bubbles(page); apart(all); return all; };
  assert.deepEqual((await shown()).map((b) => b.who), ["Trưởng phòng", "Coder", "Reviewer"]);
  const roles = { "Trưởng phòng": "lead", Coder: "coder", Reviewer: "reviewer", QA: "qa" };
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 50));
  for (const step of ["Xoay phải", "Xoay phải", "Thu nhỏ", "Xoay phải", "Phóng to", "Góc nhìn ban đầu"]) {
    await button(page, step).click();
    const all = await shown();
    assert.ok(all.length >= 2, step + " " + all.length);
    for (const bubble of all.filter(({ tail }) => tail >= 0)) await near(page, roles[bubble.who], bubble);
  }
  await page.clock.runFor(5100);
  assert.deepEqual((await shown()).map((b) => b.who), ["QA"]);
  await page.clock.runFor(5100);
  assert.deepEqual(await bubbles(page), []);
});

test("AC-UX-05 a bubble moves with its speaker while walking", async (t) => {
  const page = await openOffice(t, { clock: true });
  await emit(page, event("handoff", "lead", "coder"));
  await page.locator("#marker").waitFor();
  assert.equal(await page.locator("#marker").textContent(), "Trưởng phòng · T-05");
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 100));
  await emit(page, event("talk", "lead", "coder", { text: "Em mang việc qua cho Coder." }));
  const places = [];
  for (let i = 0; i < 3; i++) {
    await page.clock.runFor(1200);
    const [bubble] = await bubbles(page);
    await near(page, "lead", bubble);
    // The bubble replaces the name tag of the same person.
    assert.equal(await page.locator("#marker").isVisible(), false);
    places.push(await page.evaluate(() => window.officeProbe.walker()));
  }
  assert.ok(new Set(places.map(String)).size === 3, JSON.stringify(places));
});

test("AC-UX-05 reload lists old lines without replaying them", async (t) => {
  const history = [event("talk", "lead", "coder", { text: "Câu cũ thứ nhất" }), event("talk", "coder", "lead", { text: "Câu cũ thứ hai" })];
  const page = await openOffice(t, { history });
  assert.equal(await page.locator(".bubble").count(), 0);
  assert.equal(await page.locator("#talk").textContent(), "");
  await emit(page, history[1]); // Delivered again by the stream.
  assert.equal(await page.locator(".bubble").count(), 0);
  await button(page, "Danh sách").click();
  const items = await page.locator("#talk-list li").allInnerTexts();
  assert.equal(items.length, 2);
  assert.match(items[0], /Coder với Trưởng phòng: Câu cũ thứ hai/);
  assert.match(items[1], /Trưởng phòng với Coder: Câu cũ thứ nhất/);
});

for (const [name, options] of [["reduced motion", { reducedMotion: "reduce" }], ["no WebGL", { webgl: false }]])
  test(`AC-UX-05 AC-STU-10 with ${name} the lines go to the list and the handoff shows as text at once`, async (t) => {
    const page = await openOffice(t, options);
    await emit(page, event("handoff", "lead", "coder"));
    await emit(page, event("talk", "lead", "coder", { text: "<b>Giao</b> việc T-05" }));
    assert.equal(await page.locator("#report").textContent(), "Trưởng phòng → Coder · T-05");
    assert.equal(await page.locator("#marker").isVisible(), false);
    assert.equal(await page.locator(".bubble").count(), 0);
    if (options.webgl !== false) await button(page, "Danh sách").click();
    else assert.equal(await page.locator("#list").isVisible(), false);
    assert.match(await page.locator("#talk-list").innerText(), /Trưởng phòng với Coder: <b>Giao<\/b> việc T-05/);
    assert.equal(await page.locator("#report").isVisible(), true);
  });

test("AC-UX-05 changing project clears lines and bubbles of the previous one", async (t) => {
  const page = await openOffice(t);
  await emit(page, event("talk", "lead", "coder", { text: "Chuyện của dự án demo" }));
  await page.locator(".bubble").waitFor();
  await page.locator("#project").click();
  await button(page, "other").click();
  await page.locator(".bubble").waitFor({ state: "detached" });
  assert.equal(await page.locator("#talk-list li").count(), 0);
});

test("AC-UX-05 AC-STU-10 events the stream delivers late after a lost connection are listed, not replayed", async (t) => {
  const page = await openOffice(t, { clock: true });
  const time = (await page.evaluate(() => Date.now())) - 3 * 3600e3;
  for (let i = 0; i < 60; i++) await emit(page, event("talk", "lead", "coder", { text: "câu cũ " + i, time }));
  await emit(page, event("handoff", "lead", "coder", { taskId: "LATE", time }));
  await page.clock.runFor(500);
  assert.equal(await page.locator(".bubble").count(), 0);
  assert.equal(await page.locator("#talk").textContent(), "");
  assert.equal(await page.locator("#marker").textContent(), "");
  // The status is still up to date.
  assert.equal(await page.locator("#report").textContent(), "Trưởng phòng → Coder · LATE");
  assert.match(await page.locator("#details").innerText(), /LATE/);
  // The list keeps the fifty newest lines, newest first.
  await button(page, "Danh sách").click();
  const lines = await page.locator("#talk-list li").allInnerTexts();
  assert.equal(lines.length, 50);
  assert.match(lines[0], /câu cũ 59$/);
  assert.match(lines[49], /câu cũ 10$/);
});

test("AC-UX-05 a burst of lines keeps only the newest ones waiting for a place", async (t) => {
  const page = await openOffice(t, { clock: true });
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500));
  for (let i = 0; i < 30; i++) await emit(page, event("talk", "coder", "reviewer", { text: "câu " + i }));
  const seen = [];
  for (let round = 0; round < 4; round++) {
    seen.push(...(await page.locator(".bubble span").allTextContents()));
    await page.clock.runFor(5100);
  }
  assert.deepEqual(seen, [0, 1, 2, 24, 25, 26, 27, 28, 29].map((i) => "câu " + i));
});

for (const [place, left, top] of [["under the chip in the top left corner", 60, 106], ["right under the top edge", 420, 24], ["under the label in the top right corner", 900, 90], ["at the left edge", 14, 300], ["just above the tools at the bottom", 120, 620]])
  test(`AC-UX-05 a speaker ${place} still has the bubble within reach, with the tail on the head`, async (t) => {
    const page = await openOffice(t);
    await emit(page, event("handoff", "coder", "coder", { taskId: "GAN" })); // Fills the label on the right; nobody walks.
    await bring(page, "coder", left, top);
    const [x, y] = await head(page, "coder"), room = await page.locator("#scene").boundingBox();
    assert.ok(Math.hypot(x - room.x - left, y - room.y - top) < 30, "the speaker is where the test wants it " + [x - room.x, y - room.y]);
    await emit(page, event("talk", "coder", "reviewer", { text: "Em gửi phần bộ lọc để rà." }));
    await page.locator(".bubble:visible").waitFor();
    const [bubble] = await bubbles(page);
    await near(page, "coder", bubble);
    assert.ok(bubble.l >= room.x && bubble.t >= room.y && bubble.r <= room.x + room.width, JSON.stringify(bubble));
    // Nothing is drawn over the words.
    const onTop = await page.evaluate(() => { const span = document.querySelector(".bubble span").getBoundingClientRect(); document.querySelector("#bubbles").style.pointerEvents = document.querySelector(".bubble").style.pointerEvents = "auto";
      return !!document.elementFromPoint((span.left + span.right) / 2, (span.top + span.bottom) / 2).closest(".bubble"); });
    assert.equal(onTop, true);
  });

test("AC-UX-05 a line of somebody outside the frame stays at the edge with the name, for its full time", async (t) => {
  const page = await openOffice(t, { clock: true });
  await bring(page, "coder", -500, 300);
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500));
  await emit(page, event("talk", "coder", "reviewer", { text: "Em gửi phần bộ lọc để rà." }));
  const room = await page.locator("#scene").boundingBox();
  for (let i = 0; i < 3; i++) {
    const [bubble] = await bubbles(page);
    assert.equal(bubble?.who, "Coder", "after " + i * 1500 + " ms");
    assert.ok(bubble.l >= room.x && bubble.l < room.x + 40 && bubble.r <= room.x + room.width, "at the edge on the side of the speaker " + JSON.stringify(bubble));
    assert.equal(bubble.tail, -1, "nothing here to point at");
    await page.clock.runFor(1500);
  }
  await page.clock.runFor(1000);
  assert.deepEqual(await bubbles(page), []);
});

test("AC-UX-08 AC-OFF-03 the names of people never cover a name board, in whatever zone and direction", async (t) => {
  const page = await openOffice(t);
  const labels = () => page.locator(".seat-sign:visible").evaluateAll((all) => all.map((n) => { const r = n.getBoundingClientRect(); return { name: n.textContent, l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
  const room = await page.locator("#scene").boundingBox();
  let seen = 0;
  for (const zone of ["Phân tích", "Sản phẩm", "Kiểm định", "Kỹ thuật", "Nội dung"]) {
    await page.getByRole("button", { name: zone, exact: true }).first().press("Enter");
    for (let turn = 0; turn < 4; turn++) {
      const all = await labels(), boards = (await signs(page)).map((s) => ({ name: s.zone, l: s.l + room.x, r: s.r + room.x, t: s.t + room.y, b: s.b + room.y }));
      apart(all);
      seen += all.length;
      for (const a of all) for (const b of boards) assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, zone + " " + turn + " " + JSON.stringify([a, b]));
      await button(page, "Xoay phải").click();
    }
    await button(page, "Toàn cảnh").click();
  }
  assert.ok(seen >= 30, "the names are still there: " + seen);
});

for (const [place, left, top] of [["behind the tools at the bottom", 120, 655], ["with nothing but the hair in the frame", 420, 690]])
  test(`AC-UX-05 a speaker ${place} counts as outside: name at the edge, no tail`, async (t) => {
    const page = await openOffice(t);
    await bring(page, "coder", left, top);
    await emit(page, event("talk", "coder", "reviewer", { text: "Em gửi phần bộ lọc để rà." }));
    await page.locator(".bubble:visible").waitFor();
    const [bubble] = await bubbles(page);
    assert.deepEqual([bubble.who, bubble.tail], ["Coder", -1]);
  });
