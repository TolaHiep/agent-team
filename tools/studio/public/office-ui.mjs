// Everything the user does with the scene in #room: pointer, zoom, name boards, bubbles, walks and the plain list.
import { buildOffice } from "./assets/office-scene.mjs";
import { desks } from "./office.mjs";
import { roles, zones } from "./roster.mjs";

const BUBBLE_MS = 5000, MAX_BUBBLES = 3, MAX_WAITING = 6, MAX_LINES = 50;
const labelOf = (role) => roles.find((item) => item.id === role)?.label ?? role;
const zoneOf = (role) => roles.find((item) => item.id === role).zone;
const shortId = (id) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id ?? "") ? id.slice(0, 8) : id);

// state: createOfficeState(); role: selected at start; onSelect({ role } | { zone }) runs on a press or key by the user;
// onFallback() runs when the scene is lost while in use.
export function mountOffice({ room, state, role: selected, onSelect, onFallback, reducedMotion = false }) {
  const $ = (s) => room.querySelector(s);
  const canvas = $("#scene"), bubbleBox = $("#bubbles"), marker = $("#marker"), listButton = $("#list"), overviewButton = $("#overview"), talkList = $("#talk-list");
  // highlighted: a person was selected, not just a zone. zoomedZone: the camera is at this zone.
  // lost: there is no scene and there will be none, so the list stays.
  let view = null, lost = false, highlighted = null, zoomedZone = null, frame = 0;

  function make(tag, text = "", attributes = {}) {
    const n = document.createElement(tag);
    n.textContent = text;
    if (tag === "button") n.type = "button";
    for (const [key, value] of Object.entries(attributes)) n.setAttribute(key, value);
    return n;
  }
  // The visible names are painted on the 3D boards. These clear buttons cover them for the keyboard and screen readers.
  const zoneButtons = zones.map(({ id, label }) => {
    const b = make("button", "", { class: "zone-sign", "data-zone": id, "aria-label": label, title: "Xem khu " + label });
    b.onclick = () => pickZone(id);
    return b;
  });
  const seatButtons = roles.map(({ id, label }) => {
    const b = make("button", label, { class: "seat-sign", "data-role": id, title: "Xem " + label + " đang làm gì" });
    b.onclick = () => pickRole(id);
    return b;
  });
  $("#zones").append(...zoneButtons);
  $("#seats").append(...seatButtons);
  $("#zone-list").append(...zones.map(({ label, members }) => {
    const row = make("div", "", { class: "zone-row" }), agents = make("div", "", { class: "agents" });
    agents.append(...members.map((id) => {
      const b = make("button", labelOf(id), { "data-role": id });
      b.onclick = () => pickRole(id);
      return b;
    }));
    row.append(make("b", label), agents);
    return row;
  }));

  const listed = () => room.classList.contains("is-list");
  // False when a walk or bubble would not be seen: list, no WebGL, another page or a hidden tab.
  const animates = () => !lost && !listed() && !!canvas.clientWidth && !document.hidden;
  function frameOf(node, box) {
    const r = node.getBoundingClientRect();
    return { l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top };
  }
  // Controls on top of the scene, relative to the canvas: boards, labels and bubbles keep clear of them.
  function controls(box) {
    return [...room.querySelectorAll(".overlay, .overlay > *")].filter((n) => n.offsetParent).map((n) => frameOf(n, box));
  }
  // Only text: a bubble may lie on it when there is no other place next to the speaker. Never on the tools.
  const texts = (box) => [...room.querySelectorAll(".session, .demo > *")].filter((n) => n.offsetParent).map((n) => frameOf(n, box));
  const overlaps = (a, b, gap = 0) => a.l < b.r + gap && a.r > b.l - gap && a.t < b.b + gap && a.b > b.t - gap;
  function refresh() {
    if (!view?.view || listed()) return;
    const box = canvas.getBoundingClientRect(), blocks = controls(box), boards = zones.map(({ id }) => view.signBox(id));
    placeZoneButtons(box, blocks, boards);
    placeSeatButtons(box, blocks, boards);
    const { zoom, min, max } = view.view;
    // aria-disabled instead of disabled, so the button keeps the focus when the limit is reached.
    $("[data-cmd=out]").setAttribute("aria-disabled", String(zoom <= min + 1e-4));
    $("[data-cmd=in]").setAttribute("aria-disabled", String(zoom >= max - 1e-4));
    placeBubbles(box, boards);
  }
  // Small boards get a press area of at least 24 px (44 px on touch layouts); areas that then overlap are pushed apart.
  function placeZoneButtons(box, blocks, boards) {
    const least = innerWidth < 1024 ? 44 : 24;
    const areas = boards.map((s) => ({ x: (s.l + s.r) / 2, y: (s.t + s.b) / 2, w: Math.max(least, s.r - s.l + 4), h: Math.max(least, s.b - s.t + 4) }));
    for (let round = 0; round < 4; round++)
      areas.forEach((a, i) => areas.slice(i + 1).forEach((c) => {
        const ox = (a.w + c.w) / 2 - Math.abs(a.x - c.x), oy = (a.h + c.h) / 2 - Math.abs(a.y - c.y);
        if (ox <= 0 || oy <= 0) return;
        const axis = ox < oy ? "x" : "y", move = ((Math.min(ox, oy) + 1) / 2) * (a[axis] <= c[axis] ? 1 : -1);
        a[axis] -= move;
        c[axis] += move;
      }));
    areas.forEach(({ x, y, w, h }, i) => {
      const area = { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 };
      const free = area.l >= 2 && area.r <= box.width - 2 && area.t >= 2 && area.b <= box.height - 2 && !blocks.some((b) => overlaps(area, b));
      // A board outside the frame keeps its button at the nearest edge for the keyboard only, so the camera can move
      // during a walk without taking the focus away.
      const inside = (v, size, room) => Math.max(4, Math.min(room - size - 4, v)) + "px";
      Object.assign(zoneButtons[i].style, { width: w + "px", height: h + "px", left: inside(area.l, w, box.width), top: inside(area.t, h, box.height), pointerEvents: free ? "" : "none" });
    });
  }
  // Names over the desks of the zone in view, and always over the selected person.
  // Zoomed out they would be larger than the desks and hide the boards. The one with the focus never disappears.
  // A label that would cover a board or another label moves to the nearest place next to its person, never onto the face.
  function placeSeatButtons(box, blocks, boards) {
    const close = view.view.zoom >= 1, placed = [];
    $("#seats").hidden = false; // A hidden box has no size to measure.
    for (const b of seatButtons) {
      const { role } = b.dataset, { x, z } = desks[role];
      const focused = b === document.activeElement;
      b.hidden = !focused && (view.following || ((zoneOf(role) !== zoomedZone || !close) && role !== highlighted));
      if (b.hidden) continue;
      const p = view.project([x + 0.13, 1.95, z - 0.43]), w = b.offsetWidth / 2, h = b.offsetHeight, face = { l: p.x - 24, r: p.x + 24, t: p.y + 2, b: p.y + 44 };
      let area = { l: p.x - w, r: p.x + w, t: p.y - h, b: p.y }, least = Infinity;
      const taken = [...boards, ...placed];
      if (taken.some((c) => overlaps(area, c, 2))) {
        const first = area;
        for (let dy = -90; dy <= 90; dy += 6) for (let dx = -132; dx <= 132; dx += 6) {
          const far = Math.hypot(dx, dy), moved = { l: first.l + dx, r: first.r + dx, t: first.t + dy, b: first.b + dy };
          if (far < least && !overlaps(moved, face) && !taken.some((c) => overlaps(moved, c, 2)) && !blocks.some((c) => overlaps(moved, c, 6))) [area, least] = [moved, far];
        }
      }
      const free = area.l >= 4 && area.r <= box.width - 4 && area.t >= 4 && area.b <= box.height - 4 && !blocks.some((c) => overlaps(area, c, 6));
      const x0 = Math.max(w + 4, Math.min(box.width - w - 4, (area.l + area.r) / 2)), y0 = Math.max(h + 4, Math.min(box.height - 4, area.b));
      Object.assign(b.style, { left: x0 + "px", top: y0 + "px", visibility: free || focused ? "visible" : "hidden" });
      if (free) placed.push(area);
    }
    $("#seats").hidden = seatButtons.every((b) => b.hidden);
  }

  function show(role, person) {
    selected = role;
    highlighted = person ? role : null;
    const zone = zoneOf(role);
    zoneButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.zone === zone)));
    room.querySelectorAll("[data-role]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.role === role)));
    if (!view) return;
    view.select(zone, highlighted);
    view.draw();
  }
  function showOverviewButton(on) {
    if (lost) return;
    overviewButton.hidden = !on;
    listButton.hidden = on;
  }
  function pickZone(id) {
    zoomedZone = id;
    showOverviewButton(true);
    view?.focus(id);
    show(zones.find((zone) => zone.id === id).members[0], false);
    onSelect({ zone: id });
  }
  function pickRole(role) {
    show(role, true);
    onSelect({ role });
  }
  function overview() {
    zoomedZone = null;
    showOverviewButton(false);
    if (!view) return;
    view.focus();
    view.draw();
  }
  function toggleList(on) {
    stop();
    room.classList.toggle("is-list", on);
    $("#fallback").hidden = !on;
    $("#loading").hidden = on || !!view;
    if (!on) view?.draw();
  }

  // Bubbles: at most three at a time, each for five seconds; later lines wait for a free place.
  const open = [], waiting = [];
  function say({ actor, recipient, text, time = Date.now() }, live = true) {
    const li = make("li"), line = make("span");
    line.append(make("b", labelOf(actor) + " với " + labelOf(recipient) + ": "), text);
    li.append(make("time", new Date(time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })), line);
    talkList.prepend(li);
    while (talkList.childElementCount > MAX_LINES) talkList.lastChild.remove();
    $("#talk-empty").hidden = true;
    if (!live) return;
    $("#talk").textContent = labelOf(actor) + " nói với " + labelOf(recipient) + ": " + text;
    if (!view || reducedMotion || !animates()) return;
    waiting.push({ actor, text });
    if (waiting.length > MAX_WAITING) waiting.shift();
    nextBubble();
  }
  function nextBubble() {
    while (open.length < MAX_BUBBLES && waiting.length) {
      const bubble = waiting.shift();
      bubble.node = make("div", "", { class: "bubble", "data-overlap-ok": "" });
      bubble.node.append(make("b", labelOf(bubble.actor)), make("span", bubble.text));
      bubbleBox.append(bubble.node);
      open.push(bubble);
      bubble.timer = setTimeout(() => {
        bubble.node.remove();
        open.splice(open.indexOf(bubble), 1);
        nextBubble();
      }, BUBBLE_MS);
    }
    refresh();
  }
  function clearBubbles() {
    open.forEach(({ node, timer }) => {
      clearTimeout(timer);
      node.remove();
    });
    open.length = waiting.length = 0;
  }
  // Each bubble takes the best place next to the speaker's head, with the tail on the head: above, or under the chin when
  // there is no room. Tools, name labels and other bubbles are never covered; name boards and the texts in the corners
  // only when nothing else is near. Somebody outside the frame speaks from its edge, without a tail.
  const NEAR = 60;
  const orders = (all) => (all.length < 2 ? [all] : all.flatMap((one, i) => orders(all.filter((_, k) => k !== i)).map((rest) => [one, ...rest])));
  function placeBubbles(box, boards) {
    const tools = [...room.querySelectorAll(".toolbar > *")].filter((n) => n.offsetParent).map((n) => frameOf(n, box)), soft = [...boards.map((area) => [area, 100]), ...texts(box).map((area) => [area, 160])];
    const fixed = [...tools, ...seatButtons.filter((b) => !b.hidden && b.style.visibility === "visible").map((b) => frameOf(b, box))];
    const cards = open.map(({ actor, node }) => {
      node.hidden = false;
      const at = view.project(view.headOf(actor));
      // Behind the tools or with only the hair above the lower edge nobody sees who speaks.
      const away = !at.inside || at.y > box.height - 24 || tools.some((p) => at.x > p.l && at.x < p.r && at.y > p.t && at.y < p.b);
      return { node, away, w: node.offsetWidth, h: node.offsetHeight, x: Math.max(0, Math.min(box.width, at.x)), y: Math.max(0, Math.min(box.height, at.y)) };
    });
    function place({ away, w, h, ...head }, placed) {
      const inFrame = (v) => Math.max(8 + w / 2, Math.min(box.width - 8 - w / 2, v));
      // First the places next to the head; when other bubbles take them all, further away.
      for (const [reach, sides] of [[NEAR, w / 2 + 8], [box.height, w / 2 + 8], [box.height, box.width]]) {
        let best = null, cost = Infinity;
        for (let up = 0; up <= reach && up < cost; up += 10)
          for (let side = 0; side <= box.width; side += 14)
            for (const direction of side ? [-1, 1] : [1])
              for (const under of [false, true]) {
                const x = inFrame(head.x + direction * side), aside = Math.abs(x - head.x), t = under ? head.y + 34 + up : head.y - 10 - up - h, b = t + h;
                if ((aside > sides && !away) || (under && up + 24 > reach)) continue;
                // 11 px leave room for the tail.
                const covers = (p) => x - w / 2 < p.r + 4 && x + w / 2 > p.l - 4 && t - (under ? 11 : 4) < p.b && b + (under ? 4 : 11) > p.t;
                const price = up + aside * 0.7 + (under ? 60 : 0) + Math.max(0, aside - w / 2 + 14) * 3 + Math.max(0, ...soft.filter(([area]) => covers(area)).map(([, more]) => more));
                if (price >= cost || t <= 4 || b >= box.height - 4 || placed.some(covers)) continue;
                cost = price;
                best = { l: x - w / 2, r: x + w / 2, t, b, under, near: reach === NEAR };
              }
        if (best) return best;
      }
    }
    // The first bubble may take the only place of the next one, so then the other orders are tried too.
    let found, most = -1;
    for (const order of orders(cards)) {
      const placed = [...fixed], spots = new Map();
      for (const card of order) { const spot = place(card, placed); if (spot) { placed.push(spot); spots.set(card, spot); } }
      const near = [...spots.values()].filter((spot) => spot.near).length;
      if (near > most) [found, most] = [spots, near];
      if (most === cards.length) break;
    }
    for (const card of cards) {
      const { node, away, w, x } = card, spot = found.get(card);
      node.hidden = !spot;
      if (!spot) continue;
      node.classList.toggle("away", away);
      node.classList.toggle("under", spot.under);
      node.style.left = spot.l + w / 2 + "px";
      node.style.top = spot.b + "px";
      node.style.setProperty("--tail", Math.max(14, Math.min(w - 14, x - spot.l)) + "px");
    }
  }

  // Walks: one at a time, oldest event first.
  function next() {
    frame = 0;
    if (!view || view.walk || listed() || !canvas.clientWidth) return;
    const event = state.take();
    if (!event) return;
    const { actor } = event, duration = view.handoff(event), start = performance.now();
    const tick = (now) => {
      const ms = now - start;
      if (ms >= duration) {
        endWalk();
        return next();
      }
      view.step(Math.max(0, ms));
      const head = view.project(view.headOf(actor));
      // A bubble already carries the name of the person walking.
      marker.hidden = open.some((bubble) => bubble.actor === actor);
      marker.textContent = labelOf(actor) + (ms < view.walk.leave ? " · " + shortId(event.taskId) : "");
      marker.style.left = head.x + "px";
      marker.style.top = head.y + "px";
      frame = requestAnimationFrame(tick);
    };
    tick(start);
  }
  function endWalk() {
    cancelAnimationFrame(frame);
    frame = 0;
    marker.hidden = true;
    marker.textContent = "";
    if (view?.walk) view.rest();
  }
  // Lets the new status paint before the first frame of a walk can block the main thread.
  function play() {
    if (!frame) frame = requestAnimationFrame(() => setTimeout(next, 0));
  }
  function stop() {
    endWalk();
    clearBubbles();
    state.queue.length = 0;
  }
  // Handoffs that wait while nobody looks are not walked later.
  document.addEventListener("visibilitychange", () => { if (document.hidden) state.queue.length = 0; });
  // Clears the previous project or session and lists the lines already said in the given events, without replaying them.
  function reset(events = []) {
    stop();
    talkList.replaceChildren();
    $("#talk-empty").hidden = false;
    $("#talk").textContent = "";
    events.filter((event) => event.type === "talk").forEach((event) => say(event, false));
  }

  function fallback() {
    stop();
    lost = true;
    view = pieces = null;
    room.classList.add("is-list");
    $("#fallback").hidden = false;
    listButton.hidden = overviewButton.hidden = $(".camera").hidden = true;
    settled();
  }
  function settled() {
    $("#loading").hidden = true;
    room.removeAttribute("aria-busy");
  }
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    fallback();
    onFallback?.();
  });
  // The scene is built in short pieces with room for other work in between, and only while it is wanted: leaving the
  // office stops after the current piece, coming back goes on from there. It holds nothing of a project.
  let pieces = null, built = 0, wanted = false, building = false;
  // Not scheduler.yield(): it goes on before timers and network answers that are waiting, which would then wait for the
  // whole build. In the background everything else on the page comes first.
  const breathe = () => (globalThis.scheduler?.postTask ? scheduler.postTask(() => {}, { priority: "background" }) : new Promise((done) => setTimeout(done, 0)));
  async function build() {
    building = true;
    // The boards are painted once, so wait for Inter with Vietnamese marks, but never longer than three seconds.
    const names = zones.map((zone) => zone.label).join(" ");
    await Promise.race([document.fonts.load("700 64px Inter", names), new Promise((done) => setTimeout(done, 3000))]).catch(() => {});
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
    try {
      while (wanted && !view && !lost) {
        pieces ??= buildOffice(canvas);
        const { done, value } = pieces.next();
        built++;
        if (done) view = value;
        else await (value ?? breathe());
      }
      if (view) {
        view.onDraw(refresh);
        if (zoomedZone) view.focus(zoomedZone);
        show(selected, !!highlighted);
        settled();
        next();
      }
    } catch (error) {
      console.warn(error);
      fallback();
    }
    building = false;
  }
  function start() {
    wanted = true;
    if (!building && !view && !lost) build();
  }

  // Listening on the room, because boards, labels and bubbles lie on top of the canvas.
  const pointers = new Map();
  let moved = false, fromButton = false, dragEnd = -Infinity;
  room.addEventListener("pointerdown", (e) => {
    dragEnd = -Infinity;
    const button = e.target.closest(".zone-sign, .seat-sign");
    if (!view || e.button || !(button || e.target === canvas)) return;
    if (e.isPrimary) {
      pointers.clear();
      moved = false;
      fromButton = !!button;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size > 1) {
      moved = true;
      for (const id of pointers.keys()) canvas.setPointerCapture(id);
    } else if (!button) canvas.setPointerCapture(e.pointerId); // A button keeps its pointer until it is dragged, so it still gets a click.
  });
  room.addEventListener("pointermove", (e) => {
    if (!view) return;
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (e.target === canvas && !view.following) canvas.style.cursor = view.pick(e.clientX, e.clientY) ? "pointer" : "grab";
      return;
    }
    if (!e.buttons) return void pointers.delete(e.pointerId); // Released outside the window.
    const [a, b] = pointers.values();
    if (b) {
      if (p !== a && p !== b) return;
      const span = () => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), middle = () => [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const before = span(), from = middle();
      Object.assign(p, { x: e.clientX, y: e.clientY });
      return view.zoomAt(span() / before, ...middle(), ...from);
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!moved && Math.hypot(dx, dy) <= 4) return;
    if (!moved) {
      moved = true;
      canvas.setPointerCapture(e.pointerId);
    }
    Object.assign(p, { x: e.clientX, y: e.clientY });
    canvas.style.cursor = "grabbing";
    view.pan(dx, dy);
  });
  function release(e) {
    if (!pointers.delete(e.pointerId) || pointers.size) return;
    canvas.style.cursor = "grab";
    if (moved) dragEnd = e.timeStamp;
    else if (e.type === "pointerup" && view && !fromButton) {
      const hit = view.pick(e.clientX, e.clientY);
      if (hit?.role) pickRole(hit.role);
      else if (hit) pickZone(hit.zone);
    }
  }
  room.addEventListener("pointerup", release);
  room.addEventListener("pointercancel", release);
  // The release after a drag is not a press. A click from the keyboard has detail 0 and always passes.
  room.addEventListener("click", (e) => {
    if (!e.detail || e.timeStamp - dragEnd >= 300) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  room.addEventListener("wheel", (e) => {
    if (!view || listed() || e.target.closest(".overlay")) return;
    e.preventDefault();
    const pixels = e.deltaMode ? e.deltaY * 40 : e.deltaY; // Firefox reports lines.
    view.zoomAt(Math.exp(-pixels * 0.0015), e.clientX, e.clientY);
  }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const move = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] }[e.key];
    if (!view) return;
    if (move) {
      e.preventDefault();
      view.pan(...move);
    } else if (e.key === "+" || e.key === "=") view.zoomBy(1);
    else if (e.key === "-") view.zoomBy(-1);
  });
  const commands = { left: () => view.rotate(-1), right: () => view.rotate(1), out: () => view.zoomBy(-1), in: () => view.zoomBy(1), reset: overview };
  room.querySelectorAll("[data-cmd]").forEach((b) => (b.onclick = () => view && commands[b.dataset.cmd]()));
  listButton.onclick = () => toggleList(!listed());
  overviewButton.onclick = overview;
  show(selected, false);

  const toClient = ({ x, y }) => {
    const box = canvas.getBoundingClientRect();
    return [box.left + x, box.top + y];
  };
  return {
    // Builds the scene the first time the office is opened, so other pages load without WebGL.
    start, say, play, reset, overview, animates,
    stop() {
      wanted = false;
      stop();
    },
    // Follows a selection made outside the scene; does not call onSelect.
    select: (role) => show(role, true),
    // Read-only measurements for tests; app.mjs publishes them in sample mode only.
    probe: Object.freeze({
      view: () => ({ ...view.view }),
      signs: () => zones.map(({ id }) => ({ zone: id, ...view.signBox(id) })),
      point: (position) => toClient(view.project(position)),
      head: (role) => toClient(view.project(view.headOf(role))),
      floorAt: (x, y) => view.floorAt(x, y),
      steps: () => built,
      walker: () => view.walk && [view.walk.x, view.walk.z],
    }),
  };
}
