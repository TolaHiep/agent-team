import { avatar, chip, elapsed, h, icon, number, ownerOf, reasonText, roleName, runtimeNames, shortId, spell, taskGoal, time } from "./agents.mjs";
import { boss, roles } from "./roster.mjs";

export function eventsAt(events, seq) {
  return events.filter((e) => e.seq <= seq);
}
// One entry per CLI run; a run that started and never reported tokens stays unmeasured.
function runsOf(events) {
  const runs = new Map();
  for (const e of events) {
    const key = [e.projectId, e.sessionId, e.taskId, e.runId].join(":");
    if (e.type !== "approval") runs.set(key, { ...runs.get(key), ...e, ...(e.type === "started" ? { started: true } : {}) });
  }
  return [...runs.values()].filter((run) => run.started || run.tokens !== undefined);
}
export function summarize(events) {
  const measuredTokens = {};
  let unmeasured = 0;
  for (const run of runsOf(events)) {
    if (run.tokens === undefined) unmeasured++;
    else measuredTokens[run.runtime] = (measuredTokens[run.runtime] || 0) + run.tokens;
  }
  return {
    measuredTokens,
    unmeasured,
    revisions: events.filter((e) => e.type === "revision").length,
    duration: events.length ? events.at(-1).time - events[0].time : 0,
  };
}
// Measured tokens and unmeasured runs per runtime or per task, as [key, measured, unmeasured].
export function tally(events, key) {
  const rows = new Map();
  for (const run of runsOf(events)) {
    const row = rows.get(run[key]) ?? [run[key], 0, 0];
    if (run.tokens === undefined) row[2]++;
    else row[1] += run.tokens;
    rows.set(run[key], row);
  }
  return [...rows.values()];
}

const kinds = {
  started: ["Bắt đầu", "queued"], completed: ["Kết quả", "done"], approval: ["Trình duyệt", "review"], handoff: ["Bàn giao", "queued"],
  revision: ["Trả sửa", "review"], talk: ["Agent nói với nhau", "queued"], wait: ["Chờ 429", "review"], failover: ["Chuyển công cụ", "review"],
  gate: ["Gate"], status: ["Cảnh báo", "review"], blocked: ["Lỗi", "failed"], interrupted: ["Đã ngắt", "failed"],
};
// One line of the timeline: who, to whom, what was said or happened. `from` null is the gate itself.
function describe(e, events) {
  const from = e.type === "gate" ? null : ownerOf(e, events), a = roleName(from), b = roleName(e.recipient);
  const old = runtimeNames[e.previousRuntime], tool = runtimeNames[e.runtime], step = e.step ? " " + e.step[0].toLowerCase() + e.step.slice(1) : "";
  const [title, text = "", extra = []] = {
    started: () => [a + " bắt đầu" + step, e.goal],
    completed: () => [a + " xong bước", e.summary],
    approval: () => [a + " trình " + boss + " duyệt", taskGoal(events, e.taskId)],
    handoff: () => [e.recipient === from ? a + " nhận việc" : a + " giao cho " + b],
    revision: () => [a + " trả " + b + " sửa", reasonText(e.reason)],
    talk: () => [a + " nói với " + b, e.text],
    wait: () => [a + " chờ thử lại", tool + " báo giới hạn tạm thời, chờ " + spell(e.waitUntil - e.time) + " rồi thử lại.", [["Lần thử", e.attempt + "/3"], ["Thời gian chờ", spell(e.waitUntil - e.time)]]],
    failover: () => [a + " chuyển công cụ", old + (e.reason === "rate_limited" ? " vẫn bị giới hạn" : " hết hạn mức") + ", chuyển sang " + tool + ".", [["Từ", old], ["Sang", tool], ["Lý do", reasonText(e.reason)]]],
    gate: () => ["Gate chấm " + shortId(e.taskId), e.gate === "PASS" ? "Đạt" : "Không đạt"],
    status: () => [e.reason === "budget_unverifiable" ? "Cảnh báo giới hạn token" : a + " dừng một lượt chạy", reasonText(e.reason)],
    blocked: () => [a + " báo lỗi", reasonText(e.reason, events.findLast((x) => x.runId === e.runId && x.runtime && x.seq < e.seq)?.runtime)],
    interrupted: () => [a + " bị ngắt", reasonText(e.reason)],
  }[e.type]();
  const [name, tone = e.gate === "PASS" ? "done" : "failed"] = kinds[e.type];
  return { event: e, from, to: e.type === "approval" ? "boss" : e.recipient, name, tone, title, text, extra };
}
const fact = (label, value, cls) => [h("dt", {}, label), h("dd", { class: cls }, value)];

function sessionLabels(sessions) {
  const key = (s) => s.startedAt ?? (s.current ? Infinity : 0);
  return [...sessions].sort((a, b) => key(a) - key(b)).map((s, k) => {
    const id = "#" + String(k + 1).padStart(3, "0");
    const day = s.startedAt && new Date(s.startedAt).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
    return { sessionId: s.sessionId, id, label: [id, day, s.current && "hiện tại"].filter(Boolean).join(", ") };
  }).reverse();
}

// The Lịch sử page inside `root`. api(path) loads JSON; current() is false once the user left the page or project;
// onSeek(events) gets the events up to the selected item; onReplay(events, handoff) shows a handoff in the office.
export async function historyPage({ root, projectId, projectName, api, current, icons, onSeek, onReplay, onOffice }) {
  let events = [], lines = [], shown = [], at = -1, timer = 0, request = 0;
  const select = (label) => h("select", { "aria-label": label });
  const session = select("Phiên"), who = select("Người"), kind = select("Loại"), task = select("Việc");
  const clear = h("button", { class: "ghost", hidden: true, onclick: reset }, icon("funnel-x"), "Bỏ lọc");
  const filters = h("div", { class: "filters", role: "group", "aria-label": "Lọc lịch sử" }, [["Phiên", session], ["Người", who], ["Loại", kind], ["Việc", task]].map(([text, box]) => h("label", {}, text + " ", box)), clear);
  const list = h("ol", { id: "timeline", tabindex: "0", "aria-label": "Các mục trong phiên" });
  const play = h("button", { class: "ghost", id: "play" });
  const seek = h("input", { id: "seek", type: "range", min: "0", "aria-label": "Tua theo mục" }), position = h("span", { id: "position" });
  const player = h("div", { class: "player" }, play, seek, position);
  const detail = h("section", { class: "card", id: "event", "aria-live": "polite", "aria-label": "Chi tiết mục đang chọn" });
  const totals = h("section", { class: "card", id: "totals", "aria-labelledby": "totals-title" });
  const grid = h("div", { class: "history-grid" }, h("section", { class: "card timeline", "aria-label": "Dòng thời gian" }, list, player),
    h("div", { class: "side", tabindex: "0", role: "region", "aria-label": "Chi tiết và tổng kết" }, detail, totals));
  const heading = (...rest) => h("div", { class: "heading" }, h("h2", {}, "Lịch sử"), ...rest);

  function blank(name, title, text, attributes, action) {
    root.replaceChildren(heading(), h("section", { class: "card blank", ...attributes }, icon(name), h("h3", {}, title), h("p", { class: "muted" }, text), action));
    icons();
  }
  function stop() {
    clearInterval(timer);
    timer = 0;
    play.replaceChildren(icon("play"), "Tua lại");
    icons();
  }
  function show(i, scroll = true) {
    at = i;
    const { event: e, title, text, name, tone, extra } = shown[i], item = list.children[i];
    seek.value = String(i);
    seek.setAttribute("aria-valuetext", time(e.time) + " " + title);
    position.textContent = time(e.time) + ", mục " + (i + 1) + "/" + shown.length;
    [...list.children].forEach((li, k) => li.firstChild.setAttribute("aria-pressed", String(k === i)));
    // Only the list scrolls, never the page.
    if (scroll) {
      const top = item.offsetTop, end = top + item.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top - 8;
      else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight + 8;
    }
    const slice = eventsAt(events, e.seq);
    const handoff = slice.findLast((x) => ["handoff", "revision"].includes(x.type) && x.confirmed);
    const model = e.modelVerified ? e.actualModel : null;
    const tokens = e.tokens !== undefined ? number.format(e.tokens) : e.type === "completed" ? "Lượt này chưa đo được" : null;
    detail.replaceChildren(
      h("div", { class: "row" }, chip(tone, name), h("time", {}, new Date(e.time).toLocaleTimeString("vi-VN"))),
      h("h3", {}, title),
      ...(text ? [h("blockquote", {}, text)] : []),
      h("dl", {}, fact("Việc", [shortId(e.taskId), taskGoal(events, e.taskId)].filter(Boolean).join(" ")), extra.map((row) => fact(...row)),
        e.runtime && !e.previousRuntime ? fact("Công cụ", runtimeNames[e.runtime]) : null,
        e.requestedModel && e.requestedModel !== model ? fact("Model yêu cầu", e.requestedModel, "mono") : null,
        e.runtime ? fact("Model thực", model ?? "Chưa có", model && "mono") : null,
        tokens ? fact("Token đã đo", tokens) : null, e.files?.length ? fact("Tệp", e.files.join(", ")) : null),
      ...(handoff ? [h("button", { class: "ghost", onclick: () => { stop(); onReplay(slice, handoff); } }, "Xem bàn giao tại mốc này")] : []));
    icons();
    onSeek(slice);
    if (timer && i === shown.length - 1) stop();
  }
  function apply() {
    stop();
    const old = shown[at];
    shown = lines.filter((l) => (!who.value || l.from === who.value || l.to === who.value) && (!kind.value || l.name === kind.value) && (!task.value || l.event.taskId === task.value));
    const filtered = !!(who.value || kind.value || task.value);
    clear.hidden = !filtered;
    player.hidden = !shown.length;
    seek.max = String(Math.max(0, shown.length - 1));
    if (!shown.length) {
      at = -1;
      list.replaceChildren(h("li", { class: "none" }, icon(filtered ? "search-x" : "history"), h("b", {}, filtered ? "Không có mục nào khớp" : "Phiên này chưa có mục nào"),
        h("p", { class: "muted" }, filtered ? "Phiên này không có mục nào đủ các điều kiện đang chọn." : "Chọn phiên khác, hoặc giao việc ở Văn phòng rồi quay lại."), filtered && h("button", { class: "ghost", onclick: reset }, "Bỏ lọc")));
      detail.replaceChildren(h("p", { class: "muted" }, "Chọn một mục trong dòng thời gian để xem chi tiết."));
      icons();
      return onSeek([]);
    }
    list.replaceChildren(...shown.map((l, i) => h("li", {}, h("button", { "aria-pressed": "false", onclick: () => { stop(); show(i, false); } },
      h("time", {}, time(l.event.time)), avatar(l.from), h("span", { class: "line" }, h("b", {}, l.title), l.text && h("span", { class: "says" }, l.text)),
      h("span", { class: "tags" }, chip(l.tone, l.name), h("span", { class: "task" }, shortId(l.event.taskId)))))));
    show(shown.includes(old) ? shown.indexOf(old) : shown.length - 1);
  }
  function reset() {
    who.value = kind.value = task.value = "";
    apply();
    who.focus();
  }
  function fill() {
    const options = (box, rows) => box.replaceChildren(h("option", { value: "" }, "Tất cả"), ...rows.map(([value, text]) => h("option", { value }, text)));
    const people = new Set(lines.flatMap((l) => [l.from, l.to])), tasks = [...new Set(events.map((e) => e.taskId))];
    options(who, [["boss", boss], ...roles.map((role) => [role.id, role.label])].filter(([id]) => people.has(id)));
    options(kind, Object.values(kinds).map(([name]) => name).filter((name) => lines.some((l) => l.name === name)).map((name) => [name, name]));
    options(task, tasks.map((id) => [id, [shortId(id), taskGoal(events, id)].filter(Boolean).join(" ")]));
    // Totals always cover the whole session, whatever the filters show.
    const { measuredTokens, unmeasured, revisions, duration } = summarize(events), gate = events.findLast((e) => e.type === "gate")?.gate;
    const table = (head, rows) => h("table", { class: "runtimes" }, h("thead", {}, h("tr", {}, [head, "Đã đo", "Chưa đo"].map((text) => h("th", { scope: "col" }, text)))),
      h("tbody", {}, rows.map(([name, measured, count]) => h("tr", {}, h("th", { scope: "row" }, name), h("td", { class: "num" }, number.format(measured)), h("td", { class: "num" }, count ? count + " lượt" : "0")))));
    const tools = tally(events, "runtime"), rank = Object.keys(runtimeNames);
    totals.replaceChildren(h("h3", { id: "totals-title" }, "Token của phiên " + (session.selectedOptions[0]?.dataset.id ?? "")),
      h("p", { class: "big" }, h("b", {}, number.format(Object.values(measuredTokens).reduce((sum, n) => sum + n, 0))), " đã đo" + (unmeasured ? ", chưa đo " + unmeasured + " lượt" : "")),
      ...(tools.length ? [
        table("Công cụ", tools.sort((a, b) => rank.indexOf(a[0]) - rank.indexOf(b[0])).map(([id, ...rest]) => [runtimeNames[id] ?? "Không rõ", ...rest])),
        table("Việc", tally(events, "taskId").map(([id, ...rest]) => [[shortId(id), taskGoal(events, id)].filter(Boolean).join(" "), ...rest])),
        h("p", { class: "muted small" }, "Lượt chưa đo không được cộng vào tổng."),
      ] : []),
      h("dl", {}, fact("Thời gian", elapsed(duration)), fact("Lượt trả sửa", number.format(revisions)), fact("Gate", gate ? (gate === "PASS" ? "đạt" : "không đạt") : "chưa chạy")));
  }
  // The newest request wins: a slow answer for a session chosen earlier is dropped.
  async function load() {
    const mine = ++request, sessionId = session.value;
    stop();
    try {
      const snapshot = await api("/api/snapshot?" + new URLSearchParams({ projectId, sessionId }));
      if (!current() || mine !== request) return;
      events = snapshot.events;
      if (!events.length && session.options.length < 2)
        return blank("history", projectName + " chưa có phiên nào", "Sếp giao việc đầu tiên ở Văn phòng. Mọi bàn giao, câu trao đổi và lần duyệt sẽ được ghi lại ở đây.", {},
          h("button", { class: "primary", onclick: onOffice }, "Mở Văn phòng"));
      lines = events.map((e) => describe(e, events));
      shown = [];
      fill();
      apply();
    } catch (error) { failed(error); }
  }
  function failed(error) {
    if (!current()) return;
    blank("circle-alert", "Không tải được lịch sử", error.message, { role: "alert" }, h("button", { class: "primary", onclick: start }, "Thử lại"));
  }
  async function start() {
    blank("hourglass", "Đang tải lịch sử", "Phiên dài có thể mất vài giây.", { "aria-busy": "true" });
    try {
      const { sessions } = await api("/api/sessions?projectId=" + encodeURIComponent(projectId));
      if (!current()) return;
      session.replaceChildren(...sessionLabels(sessions).map(({ sessionId, id, label }) => h("option", { value: sessionId, "data-id": id }, label)));
      // The choice of session is usable while the first one is still loading.
      list.replaceChildren(h("li", { class: "none" }, h("p", { class: "muted" }, "Đang tải lịch sử")));
      player.hidden = true;
      root.replaceChildren(heading(filters), grid);
      await load();
    } catch (error) { failed(error); }
  }

  session.onchange = load;
  for (const box of [who, kind, task]) box.onchange = apply;
  seek.oninput = () => { stop(); show(Number(seek.value)); };
  play.onclick = () => {
    if (timer) return stop();
    if (shown.length < 2) return;
    if (at === shown.length - 1) show(0);
    play.replaceChildren(icon("pause"), "Tạm dừng");
    icons();
    timer = setInterval(() => (current() ? show(at + 1) : stop()), 1500);
  };
  list.addEventListener("keydown", (e) => {
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (next === undefined || !shown[next]) return;
    e.preventDefault();
    stop();
    show(next);
    list.children[next].firstChild.focus({ preventScroll: true });
  });
  await start();
}
