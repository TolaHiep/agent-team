// Floor plan of the open office and the state fed by events. No DOM here.
// Units are metres on the floor: x to the east, z to the south, y up.
import { roles, zones as rosterZones } from "./roster.mjs";

export const FLOOR = { x0: -15, x1: 15, z0: -15.5, z1: 14.3 };
// The building continues around the six zones, so the frame stays covered when zoomed out.
export const OUTER = { x0: -48, x1: 48, z0: -48.6, z1: 47.4 };
export const CORRIDOR = { x0: -15, x1: 15, z0: -1.2, z1: 1.2 };
export const DOOR = { x0: 1.35, x1: 2.55, z: -1.6 };
export const RADIUS = 0.22; // Space a walking person needs on each side.
export const CENTER = [0, -0.6];
const GAP = 8.35; // Side zones are entered between their two desks at x = ±GAP.

// rect is [x0, z0, x1, z1]; focus is where the camera goes when the zone is selected; row is the desk line.
const layout = {
  analysis: { rect: [-15, -15.5, -3.9, -1.2], color: 0xb5c2c7, focus: [-GAP, -4.6], cx: -GAP, row: -4.2 },
  director: { rect: [-3.9, -11, 3.9, -1.6], color: 0x8a5f43, focus: [0, -5.6], cx: 0, row: -6.8 },
  product: { rect: [3.9, -15.5, 15, -1.2], color: 0xc9b9a6, focus: [GAP, -4.6], cx: GAP, row: -4.2 },
  quality: { rect: [-15, 1.2, -3.9, 14.3], color: 0xa9b6a2, focus: [-GAP, 4.9], cx: -GAP, row: 4.4 },
  engineering: { rect: [-3.9, 1.2, 3.9, 14.3], color: 0x8fa2b4, focus: [0, 4.9], cx: 0, row: 4.4 },
  content: { rect: [3.9, 1.2, 15, 14.3], color: 0xd3c4ad, focus: [GAP, 4.9], cx: GAP, row: 4.4 },
};
export const zones = rosterZones.map((zone) => ({ ...zone, ...layout[zone.id] }));

// One desk per role. A person sits behind the desk facing +z, towards the default camera.
export const desks = Object.fromEntries(zones.flatMap(({ id, members, cx, row }) =>
  members.map((role, k) => [role, id === "director" ? { x: cx, z: row, w: 2.77 } : { x: cx + (k ? 1.55 : -1.55), z: row, w: 2.18 }])));
export const seatOf = (role) => [desks[role].x + 0.18, desks[role].z - 0.52];
const besideOf = (role) => [desks[role].x + 0.85, desks[role].z - 0.45];

// Low shelves and planters between zones and the shared aisle.
export const partitions = [
  ["credenza", -12.6, -9.15, -1.67, -1.23], ["credenza", -7.55, -4.3, -1.67, -1.23],
  ["credenza", 4.3, 7.55, -1.67, -1.23], ["credenza", 9.15, 12.6, -1.67, -1.23],
  ["planter", -12.6, -9.15, 1.25, 1.75], ["planter", -7.55, -4.4, 1.25, 1.75],
  ["planter", -3.4, -0.8, 1.25, 1.75], ["planter", 0.8, 3.4, 1.25, 1.75],
  ["planter", 4.4, 7.55, 1.25, 1.75], ["planter", 9.15, 12.6, 1.25, 1.75],
  ["shelf", -4.12, -3.68, 2.4, 13.2], ["shelf", 3.68, 4.12, 2.4, 13.2],
].map(([kind, x0, x1, z0, z1]) => ({ kind, rect: [x0, z0, x1, z1] }));
export const furniture = [
  ["meeting", -9.6, 9.4], ["sofa", 8.6, 9.8], ["bench", 0, 9.6],
  ["meeting", -8.35, -9.6], ["lounge", 8.35, -9.8], ["shelf-wall", -8.35, -14.8], ["shelf-wall", 8.35, -14.8],
  ["pantry", 0, -14.6], ["shelf-side", -14.5, -7], ["shelf-side", 14.5, -7], ["shelf-side", -14.5, 7.5], ["shelf-side", 14.5, 7.5],
];
const furnitureSize = { meeting: [2.6, 2.2], sofa: [3.2, 2.6], lounge: [3.2, 2.6], bench: [3.4, 1.4], "shelf-wall": [5.6, 1], pantry: [6.8, 1.2], "shelf-side": [1, 4.2] };

// Name boards: two arms at right angles per zone, each a two-sided sloped board. The scene shows the arm that faces
// the camera, so a name is always readable without the board turning. axis x: faces north/south, axis z: east/west.
export const BOARD = { em: 0.5, height: 0.74, tilt: 0.38, depth: 0.3 };
const side = 2.75, wide = 3.5;
export const signs = {
  analysis: [{ x: -4.5 - side / 2, z: -1.45, axis: "x", len: side, y: 1, mount: 0.86 }, { x: -4.5, z: -1.75 - side / 2, axis: "z", len: side, y: 1, mount: 0 }],
  director: [{ x: -0.6, z: -1.6, axis: "x", len: wide, y: 0.95, mount: 0, wall: true }, { x: 3.9, z: -7.4, axis: "z", len: wide, y: 0.95, mount: 0, wall: true }],
  product: [{ x: 4.5 + side / 2, z: -1.45, axis: "x", len: side, y: 1, mount: 0.86 }, { x: 4.5, z: -1.75 - side / 2, axis: "z", len: side, y: 1, mount: 0 }],
  quality: [{ x: -4.55 - side / 2, z: 2, axis: "x", len: side, y: 0.7, mount: 0 }, { x: -4.55, z: 2.3 + side / 2, axis: "z", len: side, y: 1.05, mount: 0 }],
  engineering: [{ x: 3.35 - side / 2, z: 2, axis: "x", len: side, y: 0.7, mount: 0 }, { x: 3.35, z: 5.4 + side / 2, axis: "z", len: side, y: 1.2, mount: 0 }],
  content: [{ x: 4.55 + side / 2, z: 2, axis: "x", len: side, y: 0.7, mount: 0 }, { x: 4.55, z: 2.3 + side / 2, axis: "z", len: side, y: 1.05, mount: 0 }],
};

// Shared lounge, cafe and reception around the six zones: no names, no agents. 9 m tiles that leave a walkway.
const tiles = [-40.3, -31.3, -22.3, -13.4, -4.5, 4.5, 13.4, 22.3, 31.3, 40.3];
const ringOf = (v) => (Math.abs(v) < 18 ? 0 : Math.abs(v) < 27 ? 1 : Math.abs(v) < 36 ? 2 : 3);
export const annex = [];
tiles.forEach((x, i) => tiles.forEach((dz, j) => {
  const ring = Math.max(ringOf(x), ringOf(dz)), z = CENTER[1] + dz, odd = (i + j) % 2;
  if (!ring || (j === 7 && i === 5)) return;
  if (j === 7 && i === 4) { annex.push({ kind: "reception", x: 0, z, turn: 0 }); return; }
  const kind = ring === 2 ? (odd ? "cafe" : "waiting") : odd ? "garden" : "salon";
  annex.push({ kind, x, z, turn: Math.abs(x) > Math.abs(dz) ? (x < 0 ? 1 : 3) : dz < 0 ? 0 : 2 });
}));
const columns = [-35.8, -26.8, -17.8, -8.95, 0, 8.95, 17.8, 26.8, 35.8];
for (const x of columns) for (const dz of columns)
  if (Math.max(Math.abs(x), Math.abs(dz)) > 25) annex.push({ kind: "column", x, z: CENTER[1] + dz, turn: 0 });

// Everything a walking person must go around, as [x0, z0, x1, z1].
const centred = (x, z, w, d) => [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
export const obstacles = [
  ...Object.entries(desks).flatMap(([role, { x, z, w }]) => [
    { kind: "desk:" + role, rect: [x - w / 2, z - 0.07, x + w / 2, z + 0.85] },
    { kind: "chair:" + role, rect: [x - 0.2, z - 0.85, x + 0.55, z - 0.2] },
  ]),
  { kind: "wall:west", rect: [-3.96, -11, -3.84, -1.6] },
  { kind: "wall:east", rect: [3.84, -11, 3.96, -1.6] },
  { kind: "wall:north", rect: [-3.9, -11.08, 3.9, -10.92] },
  { kind: "wall:south", rect: [-3.9, -1.66, DOOR.x0, -1.54] },
  { kind: "wall:south", rect: [DOOR.x1, -1.66, 3.9, -1.54] },
  { kind: "door-leaf", rect: [DOOR.x0 - 0.04, -2.75, DOOR.x0 + 0.04, -1.6] },
  ...[-1, 1].flatMap((s) => [
    { kind: "visitor-chair", rect: centred(s * 0.75, -5.1, 0.72, 0.72) },
    { kind: "plant", rect: centred(s * 3.25, -10.2, 0.8, 0.8) },
  ]),
  ...partitions,
  ...furniture.map(([kind, x, z]) => ({ kind, rect: centred(x, z, ...furnitureSize[kind]) })),
  ...Object.entries(signs).flatMap(([zone, arms]) => arms.map((a) => ({
    kind: "sign:" + zone, rect: a.axis === "x" ? centred(a.x, a.z, a.len, BOARD.depth * 2) : centred(a.x, a.z, BOARD.depth * 2, a.len),
  }))),
];

// Way points: seat → beside the desk → way through the zone → shared aisle → door of Phòng Trưởng phòng.
const nodes = {
  "lead:back": [0.18, -8.3], "lead:aisle": [1.95, -8.3], "door:inside": [1.95, -2.4], "door:outside": [1.95, -0.3],
  "hall:west": [-GAP, -0.3], "hall:middle": [0, -0.3], "hall:east": [GAP, -0.3],
};
const edges = [
  ["lead:seat", "lead:back"], ["lead:back", "lead:aisle"], ["lead", "lead:aisle"], ["lead:aisle", "door:inside"], ["door:inside", "door:outside"],
  ["door:outside", "hall:middle"], ["hall:middle", "hall:west"], ["door:outside", "hall:east"],
];
for (const { id } of roles) {
  nodes[id] = besideOf(id);
  nodes[id + ":seat"] = seatOf(id);
  if (id !== "lead") edges.push([id + ":seat", id]);
}
for (const { id, members: [a, b], cx, row } of zones) {
  if (id === "director") continue;
  const back = row < 0, hall = cx < 0 ? "hall:west" : cx > 0 ? "hall:east" : "hall:middle";
  // Back zones are entered between the desks and walked behind the chairs; front zones along the planters.
  const inner = back ? id + ":behind" : id + ":gate";
  nodes[id + ":gate"] = [cx, back ? -2.6 : 2.7];
  nodes[b + ":aisle"] = [besideOf(b)[0], back ? -5.5 : 2.9];
  edges.push([hall, id + ":gate"], [inner, a], [inner, b + ":aisle"], [b + ":aisle", b]);
  if (back) { nodes[inner] = [cx, -5.5]; edges.push([id + ":gate", inner]); }
}
const between = (a, b) => Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]);

// Shortest way from the actor's seat to the side of the recipient's desk.
export function route(actor, recipient) {
  if (!desks[actor] || !desks[recipient]) throw Error("invalid_role");
  const start = actor + ":seat", dist = { [start]: 0 }, previous = {}, open = new Set(Object.keys(nodes));
  while (open.size) {
    const u = [...open].filter((n) => n in dist).sort((a, b) => dist[a] - dist[b])[0];
    if (u === recipient) break;
    open.delete(u);
    for (const edge of edges) {
      if (!edge.includes(u)) continue;
      const v = edge[0] === u ? edge[1] : edge[0], d = dist[u] + between(u, v);
      if (!(d >= dist[v])) { dist[v] = d; previous[v] = u; }
    }
  }
  const path = [recipient];
  while (path[0] !== start) path.unshift(previous[path[0]]);
  return path.map((n) => nodes[n]);
}

// zoom 1 is the default view, where the frame just fits inside the six zones; the smallest zoom shows all six; the
// largest is 3. At every zoom the target is clamped so the four corners of the frame stay on the building floor.
const MAX_ZOOM = 3, WALL = 2.8;
export function fitView({ width, height, azimuth, pitch, zoom = 1, target = CENTER }) {
  const sp = Math.sin(pitch), c = Math.abs(Math.cos(azimuth)), s = Math.abs(Math.sin(azimuth));
  const cover = (f) => Math.max((width * c + (height * s) / sp) / (f.x1 - f.x0), (width * s + (height * c) / sp) / (f.z1 - f.z0));
  const W = FLOOR.x1 - FLOOR.x0, D = FLOOR.z1 - FLOOR.z0;
  const contain = Math.min((width - 12) / (W * c + D * s), (height - 12) / ((W * s + D * c) * sp + WALL * Math.cos(pitch)));
  const base = cover(FLOOR), least = Math.min(base, Math.max(cover(OUTER) * 1.001, contain));
  const minZoom = least / base, level = Math.max(minZoom, Math.min(MAX_ZOOM, zoom)), scale = base * level;
  const halfX = width / 2 / scale, halfY = height / 2 / scale, deep = halfY / sp;
  const reachX = halfX * c + deep * s, reachZ = halfX * s + deep * c;
  const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  // Below the default zoom the target is drawn back to the middle, so the smallest zoom always shows the six zones.
  const free = base > least ? Math.min(1, (scale - least) / (base - least)) : 1;
  const mx = (FLOOR.x0 + FLOOR.x1) / 2, mz = (FLOOR.z0 + FLOOR.z1) / 2;
  return {
    scale, zoom: level, minZoom, maxZoom: MAX_ZOOM, halfX, halfY,
    target: [
      clamp(clamp(target[0], mx - (W / 2) * free, mx + (W / 2) * free), OUTER.x0 + reachX, OUTER.x1 - reachX),
      clamp(clamp(target[1], mz - (D / 2) * free, mz + (D / 2) * free), OUTER.z0 + reachZ, OUTER.z1 - reachZ),
    ],
  };
}

const MAX_QUEUED = 5; // Walks that wait; an older one is dropped, its status is already on screen.
export function createOfficeState({ reducedMotion = false } = {}) {
  const seen = new Set(),
    roles = {},
    queue = [];
  function accept(event, animate = true) {
    const key = [event.projectId, event.sessionId, event.eventId].join(":");
    if (seen.has(key)) return false;
    seen.add(key);
    // A line said to another agent is not a change of work, so it leaves the role's status alone.
    if (event.type === "talk") return true;
    if (event.actor) {
      const previous = roles[event.actor];
      const sameRun =
        previous &&
        ["projectId", "sessionId", "taskId", "runId"].every(
          (key) => previous[key] === event[key],
        );
      roles[event.actor] = { ...(sameRun ? previous : {}), ...event };
    }
    if (
      ["handoff", "revision"].includes(event.type) &&
      event.confirmed === true &&
      desks[event.actor] &&
      desks[event.recipient]
    ) {
      roles[event.recipient] = { ...event };
      // Handing work to oneself needs no walk.
      if (animate && !reducedMotion && event.actor !== event.recipient) {
        queue.push(event);
        queue.sort((a, b) => a.seq - b.seq);
        if (queue.length > MAX_QUEUED) queue.shift();
      }
    }
    return true;
  }
  return {
    roles,
    queue,
    accept,
    take: () => queue.shift(),
    seek(events) {
      seen.clear();
      queue.length = 0;
      for (const k of Object.keys(roles)) delete roles[k];
      events.forEach((e) => accept(e, false));
    },
  };
}
