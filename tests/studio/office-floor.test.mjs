import test from "node:test";
import assert from "node:assert/strict";
import * as plan from "../../tools/studio/public/office.mjs";
import * as roster from "../../tools/studio/public/roster.mjs";
import { openOffice, signs, view } from "./office-page.mjs";

const inside = ([x, z], [x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
const zoneOf = (id) => plan.zones.find((zone) => zone.id === id);

test("AC-OFF-02 AC-OFF-03 the floor plan takes zones and names from the roster and gives each role one desk in its own zone", () => {
  assert.deepEqual(plan.zones.map(({ id, label, members }) => ({ id, label, members })), roster.zones);
  assert.deepEqual(Object.keys(plan.desks).sort(), roster.roles.map((role) => role.id).sort());
  for (const role of roster.roles) assert.ok(inside([plan.desks[role.id].x, plan.desks[role.id].z], zoneOf(role.zone).rect), role.id);
  // Zones do not overlap, so a floor point belongs to one zone.
  for (const a of plan.zones) for (const b of plan.zones) if (a !== b)
    assert.ok(a.rect[2] <= b.rect[0] || b.rect[2] <= a.rect[0] || a.rect[3] <= b.rect[1] || b.rect[3] <= a.rect[1], a.id + " " + b.id);
  // Both boards of a zone stand on its own floor or on its edge.
  for (const zone of plan.zones) for (const board of plan.signs[zone.id])
    assert.ok(inside([board.x, board.z], [zone.rect[0] - 0.01, zone.rect[1], zone.rect[2] + 0.01, zone.rect[3]]) || Math.abs(board.z - zone.rect[3]) < 0.5, zone.id);
});

// The four corners of the frame, projected on the floor.
function corners({ target: [tx, tz], halfX, halfY }, azimuth, pitch) {
  const s = Math.sin(azimuth), c = Math.cos(azimuth);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const u = a * halfX, v = (b * halfY) / Math.sin(pitch);
    return [tx + u * c + v * s, tz - u * s + v * c];
  });
}
const frames = [[1366, 768], [806, 768], [640, 768], [1045, 699], [982, 699]];

test("AC-OFF-01 AC-UX-04 fitView keeps every corner of the frame on the floor at all rotations, zooms and frame sizes", () => {
  const floor = [plan.OUTER.x0, plan.OUTER.z0, plan.OUTER.x1, plan.OUTER.z1];
  for (const [width, height] of frames) for (let turn = 0; turn < 4; turn++) for (const zoom of [0, 1, 3, 99])
    for (const target of [[0, 0], [99, 99], [-99, 99], [99, -99], [-99, -99]]) {
      const azimuth = 0.3 + (turn * Math.PI) / 2, pitch = 0.8;
      const fit = plan.fitView({ width, height, azimuth, pitch, zoom, target });
      for (const corner of corners(fit, azimuth, pitch)) assert.ok(inside(corner, floor), JSON.stringify({ width, height, turn, zoom, target, corner }));
      assert.ok(fit.zoom >= fit.minZoom && fit.zoom <= 3);
    }
});

test("AC-UX-04 the smallest zoom is clearly smaller than the default and shows all six zones", () => {
  for (const [width, height] of frames) for (let turn = 0; turn < 4; turn++) {
    const azimuth = 0.3 + (turn * Math.PI) / 2, pitch = 0.8;
    const fit = plan.fitView({ width, height, azimuth, pitch, zoom: 0, target: [15, -15] });
    assert.ok(fit.minZoom < 0.8, JSON.stringify({ width, height, turn, min: fit.minZoom }));
    const { x0, z0, x1, z1 } = plan.FLOOR, s = Math.sin(azimuth), c = Math.cos(azimuth);
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) {
      const dx = x - fit.target[0], dz = z - fit.target[1];
      assert.ok(Math.abs(dx * c - dz * s) <= fit.halfX, "ngang " + JSON.stringify({ width, height, turn }));
      assert.ok(Math.abs(dx * s + dz * c) * Math.sin(pitch) <= fit.halfY, "dọc " + JSON.stringify({ width, height, turn }));
    }
  }
});

// Liang–Barsky on a rectangle grown by the walker's radius.
function hits([ax, az], [bx, bz], [x0, z0, x1, z1], grow) {
  let near = 0, far = 1;
  for (const [p, q] of [[ax - bx, ax - x0 + grow], [bx - ax, x1 + grow - ax], [az - bz, az - z0 + grow], [bz - az, z1 + grow - az]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    if (p < 0) near = Math.max(near, q / p); else far = Math.min(far, q / p);
  }
  return near < far;
}

test("AC-OFF-04 AC-STU-10 every handoff walks around desks, walls and shelves and uses the Trưởng phòng door only", () => {
  const roles = roster.roles.map((role) => role.id), { DOOR, RADIUS, CORRIDOR } = plan;
  for (const actor of roles) for (const recipient of roles) {
    if (actor === recipient) continue;
    const path = plan.route(actor, recipient), name = actor + "→" + recipient;
    const seat = [plan.desks[actor].x + 0.18, plan.desks[actor].z - 0.52], desk = plan.desks[recipient];
    assert.deepEqual(path[0], seat, name + " starts at the seat");
    assert.ok(Math.hypot(path.at(-1)[0] - desk.x, path.at(-1)[1] - desk.z) < 1.1, name + " ends beside the desk");
    for (let i = 1; i < path.length; i++) for (const { kind, rect } of plan.obstacles) {
      if (i === 1 && kind === "chair:" + actor) continue; // Standing up from one's own chair.
      assert.equal(hits(path[i - 1], path[i], rect, RADIUS), false, name + " crosses " + kind);
    }
    const [from, to] = [actor, recipient].map((id) => roster.roles.find((role) => role.id === id).zone);
    if (from !== to) assert.ok(path.some(([, z]) => z >= CORRIDOR.z0 && z <= CORRIDOR.z1), name + " uses the shared aisle");
    if (from === "director" || to === "director") {
      const crossings = path.slice(1).flatMap((b, i) => {
        const a = path[i], z = DOOR.z;
        return (a[1] - z) * (b[1] - z) <= 0 && a[1] !== b[1] ? [a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1])] : [];
      });
      // The line of the south wall is also crossed further out, at the entrance of a side zone.
      const wall = crossings.filter((x) => Math.abs(x) <= zoneOf("director").rect[2]);
      assert.equal(wall.length, 1, name + " " + crossings);
      assert.ok(wall[0] > DOOR.x0 + RADIUS && wall[0] < DOOR.x1 - RADIUS, name + " " + crossings);
    }
  }
});

const holes = (page) => page.evaluate(() => {
  const canvas = document.querySelector("#scene"), copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, copy.width, copy.height);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) count++;
  const box = canvas.getBoundingClientRect(), room = document.querySelector("#room").getBoundingClientRect();
  return { count, pixels: data.length / 4, covers: Math.abs(box.width - room.width) < 1 && Math.abs(box.height - room.height) < 1 };
});

test("AC-OFF-01 AC-OFF-03 AC-UX-04 AC-UX-08 the drawn floor leaves no empty pixel and every board is readable", async (t) => {
  const page = await openOffice(t, { reducedMotion: "reduce" });
  const full = async (name) => {
    const { count, pixels, covers } = await holes(page);
    assert.ok(pixels > 1e5 && covers, name + " canvas covers the room");
    assert.equal(count, 0, name);
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  await full("mặc định");
  // Names, position and size of the boards at the default view.
  const boards = await signs(page), room = await page.locator("#room").boundingBox();
  assert.deepEqual(boards.map((board) => board.zone), roster.zones.map((zone) => zone.id));
  for (const board of boards) {
    assert.ok(board.font >= 12, board.zone + " " + board.font);
    assert.ok(board.l >= 0 && board.t >= 0 && board.r <= room.width && board.b <= room.height, board.zone + " nằm trọn trong khung");
  }
  assert.deepEqual(await page.locator("#zones button").evaluateAll((all) => all.map((n) => n.getAttribute("aria-label"))), roster.zones.map((zone) => zone.label));
  // Dragging far past the edge stops at the edge of the floor.
  const drag = async (dx, dy) => {
    const [x, y] = [room.x + room.width / 2, room.y + room.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up();
  };
  for (let turn = 0; turn < 4; turn++) {
    await full("xoay " + turn);
    for (const [dx, dy] of [[500, 340], [-500, -340]]) { await drag(dx, dy); await drag(dx, dy); await full("kéo " + turn); }
    await page.locator("#scene").focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("-");
    assert.equal((await view(page)).zoom, (await view(page)).min);
    await full("nhỏ nhất " + turn);
    for (let i = 0; i < 12; i++) await page.keyboard.press("+");
    assert.equal((await view(page)).zoom, 3);
    await drag(500, 340);
    await full("lớn nhất " + turn);
    await button("Góc nhìn ban đầu").click();
    for (let i = 0; i <= turn; i++) await button("Xoay phải").click();
  }
  await button("Góc nhìn ban đầu").click();
  for (const width of [1100, 1024, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    await page.waitForFunction(() => { const c = document.querySelector("#scene"); return Math.abs(c.width / c.height - c.clientWidth / c.clientHeight) < 0.01; });
    await full("bề rộng " + width);
  }
  assert.deepEqual(page.errors, []);
});
