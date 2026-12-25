import test from "node:test";
import assert from "node:assert/strict";
import { zones } from "../../tools/studio/public/roster.mjs";
import { at, emit, event, head, openOffice, signs, view } from "./office-page.mjs";

const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
const floorAt = (page, point) => page.evaluate((p) => window.officeProbe.floorAt(...p), point);
const pressed = (page) => page.locator('#zones [aria-pressed="true"]').getAttribute("aria-label");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const wheel = async (page, point, delta) => {
  const before = await view(page);
  await page.mouse.move(...point);
  await page.mouse.wheel(0, delta);
  await page.waitForFunction((zoom) => window.officeProbe.view().zoom !== zoom, before.zoom, { timeout: 5000 });
  return (await view(page)).zoom / before.zoom;
};

test("AC-UX-04 the wheel zooms both ways around the pointer over the scene, a board, a desk label and a bubble, never over the toolbar", async (t) => {
  const page = await openOffice(t);
  // Make the page itself scrollable, so a wheel event that is not consumed would move it.
  await page.evaluate(() => { const tall = document.createElement("div"); tall.style.cssText = "flex:none;height:2000px"; document.body.append(tall); });
  await button(page, "Kỹ thuật").click();
  await page.locator('.seat-sign[data-role="reviewer"]').waitFor();
  await emit(page, event("talk", "coder", "reviewer", { text: "Em gửi phần bộ lọc." }));
  await page.locator(".bubble").waitFor();
  const room = await page.locator("#room").boundingBox();
  const targets = {
    ".bubble": middle(await page.locator(".bubble").boundingBox()),
    "#scene": [room.x + 60, room.y + room.height / 2],
    ".zone-sign": middle(await button(page, "Kỹ thuật").boundingBox()),
    ".seat-sign": middle(await page.locator('.seat-sign[data-role="reviewer"]').boundingBox()),
  };
  for (const [selector, point] of Object.entries(targets)) {
    // Bubbles let the pointer through on purpose; the others are the element under the pointer.
    if (selector !== ".bubble") assert.ok(await page.evaluate(([x, y, s]) => !!document.elementFromPoint(x, y).closest(s), [...point, selector]), selector + " is under the pointer");
    const floor = await floorAt(page, point);
    assert.ok(await wheel(page, point, -120) > 1.05, selector + " zooms in");
    const kept = await floorAt(page, point);
    assert.ok(Math.hypot(kept[0] - floor[0], kept[1] - floor[1]) < 0.05, selector + " keeps the floor under the pointer");
    assert.ok(await wheel(page, point, 120) < 0.95, selector + " zooms out");
  }
  const { zoom } = await view(page);
  for (const selector of [".camera", "#overview", ".session"]) {
    await page.mouse.move(...middle(await page.locator(selector).boundingBox()));
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(100);
    assert.equal((await view(page)).zoom, zoom, selector + " does not zoom");
    await page.evaluate(() => scrollTo(0, 0));
  }
  await wheel(page, targets["#scene"], 120);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("AC-UX-04 the default view can be made clearly smaller by wheel and by the minus button until all six zones show", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const start = await view(page), minus = button(page, "Thu nhỏ"), plus = button(page, "Phóng to");
  assert.equal(start.zoom, 1);
  assert.equal(await minus.getAttribute("aria-disabled"), "false");
  await minus.click();
  assert.ok((await view(page)).zoom <= 0.81);
  while (await minus.isEnabled()) await minus.click();
  const smallest = await view(page);
  assert.equal(smallest.zoom, smallest.min);
  assert.equal(await minus.getAttribute("aria-disabled"), "true");
  assert.equal(await plus.getAttribute("aria-disabled"), "false");
  const room = await page.locator("#room").boundingBox();
  for (const { rect: [x0, z0, x1, z1] } of (await import("../../tools/studio/public/office.mjs")).zones)
    for (const corner of [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]]) {
      const [x, y] = await at(page, corner);
      assert.ok(x >= room.x && x <= room.x + room.width && y >= room.y && y <= room.y + room.height, corner.join());
    }
  await button(page, "Góc nhìn ban đầu").click();
  await wheel(page, middle(room), 3000);
  assert.equal((await view(page)).zoom, smallest.min);
  await wheel(page, middle(room), -9000);
  assert.equal((await view(page)).zoom, 3);
  assert.equal(await plus.getAttribute("aria-disabled"), "true");
  assert.equal(await minus.getAttribute("aria-disabled"), "false");
});

test("AC-UX-08 AC-OFF-03 a press on a board or on the floor selects that zone at all four rotations", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const room = await page.locator("#room").boundingBox(), heading = page.locator("#details h2");
  // Free floor in each zone, away from desks and boards.
  const spots = { analysis: [-12.5, -12], director: [-2.8, -9.4], product: [12.5, -12], quality: [-12.5, 12.4], engineering: [0, 12.6], content: [12.5, 12.4] };
  for (let turn = 0; turn < 4; turn++) {
    if (turn) await button(page, "Xoay phải").click();
    for (const { id, label } of zones) {
      await page.mouse.move(...middle(room));
      await page.mouse.wheel(0, 5000);
      await page.waitForFunction(() => window.officeProbe.view().zoom === window.officeProbe.view().min);
      const [x, z] = spots[id];
      await page.mouse.click(...await at(page, [x, 0, z]));
      assert.equal(await heading.innerText(), label, "sàn, xoay " + turn);
      assert.equal(await pressed(page), label);
    }
    await page.mouse.wheel(0, 5000);
    for (const { label } of zones.toReversed()) {
      await page.mouse.move(...middle(room));
      await page.mouse.wheel(0, 5000);
      await page.waitForFunction(() => window.officeProbe.view().zoom === window.officeProbe.view().min);
      await button(page, label).click();
      assert.equal(await heading.innerText(), label, "bảng, xoay " + turn);
    }
  }
});

test("AC-UX-04 AC-UX-08 a drag that starts on a board moves the floor and does not count as a press", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const before = await pressed(page), sign = middle(await button(page, "Nội dung").boundingBox());
  const start = await view(page);
  await page.mouse.move(...sign);
  await page.mouse.down();
  await page.mouse.move(sign[0] - 80, sign[1] - 60, { steps: 4 });
  await page.mouse.up();
  assert.notDeepEqual((await view(page)).target, start.target);
  assert.equal(await pressed(page), before);
  assert.equal((await view(page)).zoom, 1);
  // A press without movement still selects.
  await button(page, "Nội dung").click();
  assert.equal(await pressed(page), "Nội dung");
});

test("AC-UX-08 AC-UX-04 the keyboard selects a zone and a desk, and moves and zooms the scene", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  await button(page, "Kiểm định").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#details h2").innerText(), "Kiểm định");
  assert.equal(await button(page, "Kiểm định").getAttribute("aria-pressed"), "true");
  await page.locator('.seat-sign[data-role="security"]').press("Enter");
  assert.equal(await page.locator('.seat-sign[data-role="security"]').getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator('#details .members [aria-pressed="true"]').innerText(), "Security");
  const scene = page.locator("#scene");
  await button(page, "Toàn cảnh").click();
  const start = await view(page);
  await scene.focus();
  await page.keyboard.press("ArrowRight");
  assert.notDeepEqual((await view(page)).target, start.target);
  await page.keyboard.press("+");
  assert.ok((await view(page)).zoom > start.zoom);
});

test("AC-UX-06 a press on a person selects that agent, also from the list", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const member = page.locator('#details .members [aria-pressed="true"]');
  for (const [role, label] of [["reviewer", "Reviewer"], ["qa", "QA"], ["lead", "Trưởng phòng"]]) {
    const [x, y] = await head(page, role);
    await page.mouse.click(x, y + 12);
    assert.equal(await member.innerText(), label);
    assert.equal(await page.locator(".seat-sign:visible").innerText(), label);
  }
  await button(page, "Danh sách").click();
  await page.locator("#zone-list").getByRole("button", { name: "Writer", exact: true }).click();
  assert.equal(await member.innerText(), "Writer");
  assert.deepEqual(await page.locator("#zone-list b").allInnerTexts(), zones.map((zone) => zone.label));
});

test("AC-UX-04 pinching with two fingers zooms both ways", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce", touch: true });
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = middle(await page.locator("#room").boundingBox());
  const touch = (type, gap) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x - gap, y, id: 1 }, { x: x + gap, y, id: 2 }] });
  const pinch = async (from, to) => {
    await touch("touchStart", from);
    for (let i = 1; i <= 4; i++) await touch("touchMove", from + ((to - from) * i) / 4);
    await touch("touchEnd");
    await page.waitForTimeout(100);
    return (await view(page)).zoom;
  };
  const larger = await pinch(60, 120);
  assert.ok(larger > 1.4, String(larger));
  assert.ok(await pinch(150, 50) < larger * 0.6);
});

test("AC-STU-10 without WebGL a handoff opened from history leaves the list in place and offers no way to a missing scene", async (t) => {
  const page = await openOffice(t, { webgl: false, history: [event("handoff", "lead", "coder", { seq: 1 })] });
  await button(page, "Lịch sử").click();
  await button(page, "Xem bàn giao tại mốc này").click();
  assert.equal(await page.locator("#report").textContent(), "Trưởng phòng → Coder · T-05");
  assert.equal(await page.locator("#list").isVisible(), false);
  assert.equal(await page.locator("#overview").isVisible(), false);
  assert.equal(await page.locator("#fallback").isVisible(), true);
  assert.deepEqual(page.errors, []);
});

test("AC-UX-06 only the main mouse button selects a person or moves the floor", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const member = page.locator('#details .members [aria-pressed="true"]');
  const [x, y] = await head(page, "ba"), { target } = await view(page);
  for (const button of ["right", "middle"]) {
    await page.mouse.move(x, y + 12);
    await page.mouse.down({ button });
    await page.mouse.up({ button });
    assert.equal(await member.innerText(), "Coder", button);
    await page.mouse.down({ button });
    await page.mouse.move(x + 80, y + 60, { steps: 3 });
    await page.mouse.up({ button });
    assert.deepEqual((await view(page)).target, target, button);
  }
  await page.mouse.click(x, y + 12);
  assert.equal(await member.innerText(), "BA");
});

test("AC-UX-08 AC-STU-10 during a walk the keyboard focus stays on its zone and every zone can still be selected", async (t) => {
  const page = await openOffice(t);
  const zone = (name) => page.locator("#zones").getByRole("button", { name, exact: true });
  await zone("Kiểm định").focus();
  await emit(page, event("handoff", "lead", "architect"));
  await page.locator("#marker").waitFor();
  await page.waitForTimeout(2500); // The camera has moved to the walking person.
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Kiểm định");
  for (const { label } of zones) {
    await zone(label).focus();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), label);
  }
  await zone("Kiểm định").press("Enter");
  assert.equal(await page.locator("#details h2").innerText(), "Kiểm định");
  assert.equal(await page.locator("#marker").textContent(), "Trưởng phòng · T-05", "the walk goes on");
  // The focus also survives on the name of a person.
  const seat = page.locator('.seat-sign[data-role="qa"]');
  await seat.focus();
  await emit(page, event("handoff", "reviewer", "coder"));
  await page.waitForTimeout(600);
  assert.equal(await seat.evaluate((n) => n === document.activeElement), true);
});

test("AC-STU-10 handoffs that arrive while the list is open are not walked later, in either direction of the switch", async (t) => {
  const page = await openOffice(t, { clock: true });
  const toggle = page.locator("#list"), marker = page.locator("#marker");
  await emit(page, event("handoff", "coder", "qa", { taskId: "BEFORE-1" }));
  await emit(page, event("handoff", "coder", "qa", { taskId: "BEFORE-2" }));
  await toggle.click();
  for (let i = 0; i < 3; i++) await emit(page, event("handoff", "lead", "coder", { taskId: "OLD-" + i }));
  await toggle.click();
  await page.clock.runFor(500);
  assert.equal(await marker.textContent(), "");
  await emit(page, event("handoff", "qa", "lead", { taskId: "NEW" }));
  await page.clock.runFor(500);
  assert.equal(await marker.textContent(), "QA · NEW");
});

test("AC-UX-04 a walk in progress leaves the scene usable: moving or zooming hands the camera to the user", async (t) => {
  const page = await openOffice(t);
  await emit(page, event("handoff", "lead", "coder"));
  await page.locator("#marker").waitFor();
  await page.waitForTimeout(1500);
  const [x, y] = middle(await page.locator("#room").boundingBox());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y + 40, { steps: 3 });
  await page.mouse.up();
  const { target } = await view(page);
  await page.waitForTimeout(700);
  assert.deepEqual((await view(page)).target, target);
  assert.equal(await page.locator("#marker").isVisible(), true);
  assert.equal((await signs(page)).length, 6);
});
