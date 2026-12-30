import "./assets/kit.mjs";
import extraIcons from "./assets/icons-extra.mjs";
import { mountAccess } from "./access.mjs";
import { agentDetails, attentionChip, avatar, chainView, chip, elapsed, failedTool, h, icon, LAST_PROJECT, markOthers, nowAndThen, number, paced, reasons, reasonText, readFrames, riskLine, roleName, runtimeNames, shortId, taskSwitches, time, tokensText } from "./agents.mjs";
import { api as call, awayText, request, signIn } from "./boot.mjs";
import { failure, mountChat, resultText } from "./chat.mjs";
import { historyPage } from "./history.mjs";
import { createOfficeState } from "./office.mjs";
import { mountOffice } from "./office-ui.mjs";
import { mountReview } from "./review.mjs";
import { roles, zones } from "./roster.mjs";
import { endSession, sessionOver } from "./session.mjs";
const $ = (s) => document.querySelector(s);
const el = (tag, text = "", cls) => h(tag, { class: cls }, text);
const button = (text, fn, cls) => h("button", { class: cls, onclick: fn }, text);
const icons = () => Kit.createIcons({ icons: { ...Kit, ...extraIcons }, attrs: { "aria-hidden": "true" } });
const titles = { "/connections": "Kết nối", "/history": "Lịch sử" };
const setTitle = (path) => (document.title = (titles[path] || "Văn phòng") + " · Agent Studio");
const main = $("main"),
  modal = $("dialog"),
  secondary = $("#secondary");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const state = createOfficeState({ reducedMotion });
// The chip on the scene: what the newest event means for the session.
const statuses = {
  started: ["Đang chạy"],
  status: ["Đang chạy"],
  handoff: ["Đã nhận việc"],
  revision: ["Cần sửa", "wait"],
  completed: ["Xong một bước"],
  blocked: ["Bị chặn", "bad"],
  approval: ["Chờ Sếp duyệt", "wait"],
  interrupted: ["Đã ngắt", "bad"],
  failover: ["Đã chuyển công cụ", "wait"],
  wait: ["Đang chờ thử lại", "wait"],
};
const gates = { PASS: ["Kiểm định đạt"], FAIL: ["Kiểm định chưa đạt", "bad"] };
let projects = [],
  desktop = false,
  projectId,
  sessionId,
  events = [],
  source,
  selected = "coder",
  job = {},
  // Events up to the item selected in Lịch sử; null shows the live session.
  replay = null,
  // Redraws the chains while Kết nối is open.
  repaint = () => {};
let noticeRevision = 0;
function notice(text) {
  noticeRevision++;
  $("#notice").textContent = $("#notice").title = text; // One line; what does not fit shows on hover.
}
function openDialog(title, nodes) {
  $("#modalTitle").textContent = title;
  $(".body").replaceChildren(...nodes);
  modal.showModal();
}
$("#modalClose").onclick = () => modal.close();
// Every request of this page goes through here, so an ended session or a Studio that is off is noticed whoever asked.
async function api(path, body) {
  try { return await call(path, body); } catch (error) {
    if (error.status === 401) sessionEnded();
    if (error.away) studioAway();
    throw error;
  }
}
function sessionEnded() {
  source?.close();
  endSession();
}
// Looks until Studio answers, then reads again what could not be read meanwhile.
let looking;
function studioAway() {
  notice(awayText);
  looking ??= setInterval(async () => {
    if (!(await fetch("/health").catch(() => null))?.ok || !looking) return;
    looking = clearInterval(looking);
    if (!sessionId) return location.reload();
    await lookAround(); // Studio may have been started again: then this session is over.
    if (sessionOver()) return;
    if (location.pathname !== "/" && secondary.textContent.includes(awayText)) show(location.pathname, false);
    else if (projectId && location.pathname !== "/history" && (loadFailed || source?.closed)) loadProject(); // Says that it is connected.
    else if ($("#notice").textContent === awayText) notice("Đã kết nối");
  }, 2000);
}
let projectVersion = 0, jobRequest = 0;
async function reconcileJob(id = projectId, version = projectVersion) {
  const request = ++jobRequest, at = Date.now();
  const current = () =>
    request === jobRequest &&
    id === projectId &&
    version === projectVersion &&
    location.pathname !== "/history";
  try {
    const result = await api("/api/job?projectId=" + encodeURIComponent(id));
    if (result.error && !['blocked', 'approval_required'].includes(result.status)) throw Error(reasons[result.error] || result.error);
    if (current()) {
      job = { ...result, at };
      renderDetails();
      review.update(job);
      repaint();
      return result;
    }
  } catch (error) {
    if (current()) {
      job = { ...job, status: "unknown" };
      renderDetails();
    }
    throw error;
  }
}
async function command(action, extra = {}) {
  const id = projectId,
    version = projectVersion,
    path = location.pathname;
  const changesJob = !["check-connection", "login"].includes(action);
  try {
    notice("Đang xử lý…");
    if (changesJob) readSoon(); // An approval answers when the work is done, minutes later.
    const result = await api("/api/commands", {
      action,
      projectId: id,
      requestId: crypto.randomUUID(),
      ...extra,
    });
    if (
      projectId !== id ||
      projectVersion !== version ||
      (!changesJob && location.pathname !== path) ||
      location.pathname === "/history"
    )
      return result;
    // Reading the status again can fail; that says nothing about the command, which the server has answered.
    if (changesJob) await reconcileJob(id, version).catch(() => {});
    // Guidance is longer than a line; it belongs next to the stopped job.
    const advised = changesJob && result.error && result.help && chat.advise(job.taskId, result.help);
    notice(
      result.error
        ? advised && Object.hasOwn(reasons, result.error) ? reasonText(result.error, failedTool(result)) : resultText(result)
        : result.status === "completed"
          ? "Hoàn tất"
          : "Đã cập nhật",
    );
    return result;
  } catch (e) {
    if (
      projectId === id &&
      projectVersion === version &&
      (changesJob || location.pathname === path) &&
      location.pathname !== "/history"
    ) {
      if (changesJob) {
        try {
          await reconcileJob(id, version);
        } catch {
          /* Keep unknown until an explicit status retry. */
        }
      }
      notice(e.message);
    }
    return failure(e);
  }
}
// The right column: tabs, width by pointer and keyboard, a rail when collapsed, an overlay on narrow windows.
const sidebar = (() => {
  const shell = $("#shell"), handle = $("#resizer"), chatbar = $("#chatbar"), tabs = [$("#tab-chat"), $("#tab-details")];
  const narrow = matchMedia("(max-width: 1023px)");
  const MIN = 320, MAX = 560, OFFICE = 640, WIDTH = "studio-panel-width";
  let wanted = 384;
  try { wanted = Number(localStorage.getItem(WIDTH)) || wanted; } catch { /* Storage can be blocked; the default width is fine. */ }
  function showTab(name, focus = false) {
    for (const tab of tabs) {
      const on = tab.getAttribute("aria-controls") === name;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      $("#" + tab.getAttribute("aria-controls")).hidden = !on;
      if (on && focus) tab.focus({ preventScroll: true });
    }
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => showTab(tab.getAttribute("aria-controls"));
    tab.onkeydown = (e) => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      showTab(tabs[1 - i].getAttribute("aria-controls"), true);
    };
  });
  // The chosen width is kept; a smaller window shows as much of it as leaves the office its 640 px.
  function setWidth(chosen) {
    const most = Math.max(MIN, Math.min(MAX, innerWidth - OFFICE));
    if (chosen !== undefined) {
      wanted = Math.round(Math.max(MIN, Math.min(most, chosen)));
      try { localStorage.setItem(WIDTH, String(wanted)); } catch { /* See above. */ }
    }
    const width = Math.max(MIN, Math.min(most, wanted));
    shell.style.setProperty("--panel-w", width + "px");
    for (const [key, value] of [["valuenow", width], ["valuemax", most], ["valuetext", width + " px"]]) handle.setAttribute("aria-" + key, String(value));
  }
  const width = () => Number(handle.getAttribute("aria-valuenow"));
  let grip = null;
  handle.onpointerdown = (e) => {
    if (e.button) return;
    handle.setPointerCapture(e.pointerId);
    grip = e.clientX + width();
  };
  handle.onpointermove = (e) => { if (grip !== null) setWidth(grip - e.clientX); };
  handle.onlostpointercapture = () => { grip = null; };
  handle.onkeydown = (e) => {
    const to = { ArrowLeft: width() + 16, ArrowRight: width() - 16, PageUp: width() + 64, PageDown: width() - 64, Home: MIN, End: MAX }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setWidth(to);
  };
  const collapse = (on) => shell.classList.toggle("collapsed", on);
  $("#collapse").onclick = () => { collapse(true); $("#expand-chat").focus(); };
  $("#expand-chat").onclick = () => { collapse(false); showTab("chat"); chat.focus(); };
  $("#expand-details").onclick = () => { collapse(false); showTab("details", true); };
  // While the overlay is open the page behind it takes no input.
  function overlay(on, tab, focus = true) {
    document.body.classList.toggle("panel-open", on);
    $("#room").inert = $("header").inert = chatbar.inert = on;
    if (tab) showTab(tab, focus);
    else if (!on && focus) chatbar.focus({ preventScroll: true });
  }
  chatbar.onclick = () => { overlay(true, "chat"); chat.focus(); };
  $("#back").onclick = () => overlay(false);
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !$("dialog[open]") && document.body.classList.contains("panel-open")) overlay(false);
  });
  narrow.onchange = () => overlay(false, undefined, false);
  addEventListener("resize", () => setWidth());
  setWidth();
  return {
    showTab,
    close: () => overlay(false, undefined, false),
    // Opens the column on a tab, whatever its shape right now.
    open(tab) {
      if (narrow.matches) return overlay(true, tab);
      collapse(false);
      showTab(tab);
    },
    get narrow() { return narrow.matches; },
  };
})();

// fromAgent: a person, desk or list entry was pressed. On a narrow window a zone only moves the camera.
function select(id, fromAgent) {
  selected = id;
  renderDetails();
  if (fromAgent || !sidebar.narrow) sidebar.open("details");
  $("#details").scrollTop = 0;
}

// The rail and the bar at the bottom of a narrow window say when something waits for Sếp, or how many answers are new.
let unread = 0;
function renderWaiting() {
  const waiting = location.pathname !== "/history" && ["approval_required", "blocked", "unknown"].includes(job.status);
  const label = "Mở Chat" + (waiting ? ", có việc chờ Sếp" : unread ? ", " + unread + " tin mới" : "");
  $("#expand-chat").setAttribute("aria-label", label);
  $("#expand-chat").title = label;
  for (const node of [$("#tab-chat"), $("#expand-chat")]) node.classList.toggle("waiting", waiting);
  $("#tab-chat").setAttribute("aria-description", waiting ? "Có việc chờ Sếp" : "");
  $("#chatbar span").textContent = waiting ? "Có việc chờ Sếp" : "Chat với Trưởng phòng";
  for (const count of document.querySelectorAll(".count")) { count.textContent = unread; count.hidden = !unread; }
}

const chips = { idle: "Đang rảnh", queued: "Chờ nhận", working: "Đang làm", waiting: "Đang chờ", review: "Chờ duyệt", done: "Kết quả", failed: "Lỗi", stopped: "Đã dừng", passed: "Đã chuyển việc" };
const seen = () => replay ?? events;
const clock = () => (replay ? replay.at(-1)?.time ?? 0 : Date.now());
let agent = {};
function renderDetails() {
  renderWaiting();
  chat.setJob(replay ? {} : job);
  renderAgent();
  renderUsage();
}
function renderAgent() {
  const role = roles.find(({ id }) => id === selected), zone = zones.find(({ id }) => id === role.zone), box = $("#agent");
  const focused = box.contains(document.activeElement);
  agent = agentDetails(selected, { events: seen(), job, now: clock() });
  const a = agent, idle = a.state === "idle", none = "Chưa có", name = shortId(a.task);
  const row = (label, value, cls) => [h("dt", {}, label), h("dd", { class: cls }, value)];
  const facts = (result, more) => h("dl", {},
    row("Runtime", [runtimeNames[a.runtime] ?? none, a.switched && h("span", { class: "switched" }, "tự chuyển")]),
    row("Model thực", a.model ?? none, a.model && "mono"),
    a.requestedModel && a.requestedModel !== a.model ? row("Model yêu cầu", a.requestedModel, "mono") : null,
    more, row("Token đã đo", tokensText(a.tokens)), row(result, a.result ?? none));
  const files = a.files.length ? [h("p", { class: "muted small" }, "Tệp liên quan"), h("ul", { class: "files" }, a.files.map((file) => h("li", { class: "mono" }, file)))] : null;
  const goal = a.goal && h("p", { class: "goal" }, a.goal);
  const ran = row("Đã chạy", h("span", { id: "ran" }, a.ran !== null ? elapsed(a.ran) : a.state === "queued" ? "Chưa bắt đầu" : "Không rõ"), "mono");
  const now = !a.task && idle ? h("p", { class: "muted" }, "Chưa có việc nào. Sẵn sàng nhận việc.")
    : idle ? [h("p", { class: "muted" }, "Việc gần nhất"),
      h("div", { class: "row start" }, h("span", { class: "task" }, name), chip(a.outcome, chips[a.outcome]), h("time", {}, time(a.finished))), goal, facts("Kết quả", ran), files]
    : [h("div", { class: "row start" }, h("span", { class: "task" }, name), h("span", { class: "muted small" }, a.step)), goal,
      facts("Kết quả gần nhất", ran), files];
  const switches = !a.task ? [] : taskSwitches(seen(), a.task, clock());
  const given = [...new Set(switches.filter((s) => s.kind === "switch").map((s) => runtimeNames[s.previousRuntime]))];
  const block = (id, title, content, cls) => h("section", { class: "block", "aria-labelledby": id }, h("h3", { id, class: cls }, title), content);
  box.replaceChildren(...[
    // The zone is the heading over its agents; CSS draws the name of the agent above it.
    h("div", { class: "agent-head" }, avatar(role.id),
      h("div", { class: "agent-name" }, h("div", { class: "muted small" }, h("h2", {}, zone.label), " · " + role.vi), h("h3", { id: "agent-name" }, role.label)),
      role.active ? chip(a.state, chips[a.state]) : null),
    h("div", { class: "members", role: "group", "aria-label": "Agent trong khu " + zone.label, hidden: zone.members.length < 2 }, zone.members.map((id) =>
      h("button", { "aria-pressed": String(id === selected), onclick: () => { office.select(id); select(id, false); } }, roleName(id)))),
    ...(!role.active ? [h("div", { class: "block" }, h("p", { class: "muted" }, "Vai này chưa dùng trong Studio. Bàn vẫn có trên mặt bằng để mở rộng sau."))] : [
      block("now-title", idle ? "Đang rảnh" : "Đang làm", now, !idle && "sr-only"),
      block("said-title", "Câu nói gần nhất", a.said
        ? h("figure", { class: "said" }, h("blockquote", {}, a.said.text), h("figcaption", {}, "Với " + roleName(a.said.recipient) + " ", h("time", {}, time(a.said.time))))
        : h("p", { class: "muted small" }, "Chưa nói gì với agent khác.")),
      (switches.length || (!idle && a.task)) && block("switch-title", "Tự chuyển runtime của " + name,
        [switches.length ? h("ol", { class: "switches" }, switches.map((s) => h("li", {}, icon(s.kind === "wait" ? "hourglass" : "arrow-right-left"),
          h("div", {}, h("div", { class: "row" }, h("b", {}, s.title), h("time", {}, time(s.time))), h("p", {}, s.text))))) : h("p", { class: "muted small" }, "Chưa có lần tự chuyển nào."),
        given.length ? h("p", { class: "muted small" }, "Các vai sau trong " + name + " bỏ qua " + given.join(", ") + ". Việc mới vẫn thử " + given[0] + " trước.") : null]),
    ]),
  ].filter(Boolean));
  if (focused) box.querySelector('.members [aria-pressed="true"]').focus();
  icons();
}
// Clocks move in place, so nothing else is redrawn every second.
setInterval(() => {
  if (replay || $("#details").hidden || document.hidden) return;
  if (agent.since) $("#ran").textContent = elapsed(Date.now() - agent.since);
  if (agent.state === "waiting") taskSwitches(events, agent.task).forEach(({ text }, i) => { $("#agent .switches").children[i].querySelector("p").textContent = text; });
}, 1000);

function renderUsage() {
  $("#usage").hidden = !!replay;
  if (replay) return;
  const task = job.status !== "idle" && job.taskId, { usage } = job, project = "dự án " + projectName();
  // Without an answer from the server there is no number to show, not even a zero.
  const unread = job.status ? "Không đọc được" : "Đang đọc";
  const total = (part) => (part ? tokensText(part) : unread);
  $("#usage-now").replaceChildren(
    h("dl", { class: "usage" }, task ? [h("dt", {}, "Việc " + shortId(task)), h("dd", {}, total(usage?.task))] : null, h("dt", {}, "Dự án " + projectName()), h("dd", {}, total(usage?.project))),
    h("table", { class: "runtimes" }, h("caption", { class: "sr-only" }, "Token theo runtime của dự án"),
      h("thead", {}, h("tr", {}, ["Runtime", "Đã đo", "Chưa đo"].map((text) => h("th", { scope: "col" }, text)))),
      h("tbody", {}, Object.entries(runtimeNames).map(([id, name]) => {
        const { measured = 0, unmeasured = 0 } = usage?.project?.byRuntime?.[id] ?? {};
        return h("tr", {}, h("th", { scope: "row" }, name), h("td", { class: "num" }, measured ? number.format(measured) : "—"), h("td", { class: "num" }, !usage ? "—" : unmeasured ? unmeasured + " lượt" : "0"));
      }))),
    h("p", { class: "muted small" }, "Lượt chưa đo không được cộng vào tổng."));
  limitRow($("#limit-project"), project, undefined, job.budget ? job.budget.project : unread);
  limitRow($("#limit-task"), "việc " + shortId(task || ""), task, job.budget ? job.budget.task : unread);
  $("#limit-task").hidden = !task;
  $("#risk").replaceChildren(...(task ? riskLine(job.proposal?.risk ?? job.risk) : []));
}
function limitStatus(text, bad = false) {
  $("#limit-status").textContent = text;
  $("#limit-status").classList.toggle("bad", bad);
}
// Kept as it is until its value changes, so a number being typed survives every update of the job.
// current: the limit, null for none, or a sentence while it could not be read.
function limitRow(row, name, taskId, current) {
  const key = JSON.stringify([projectId, taskId, current ?? null]), label = name[0].toUpperCase() + name.slice(1);
  if (row.dataset.key === key) return;
  row.dataset.key = key;
  if (typeof current === "string") return row.replaceChildren(h("span", {}, label), h("span", { class: "muted" }, current));
  // "Xoá" appears where "Đặt" was. The second press of a double click must not undo what the first one saved.
  const saved = row.saving ? performance.now() : -Infinity, deliberate = () => performance.now() - saved > 700;
  const save = async (tokens, message) => {
    const id = projectId;
    if (row.saving) return;
    row.saving = true;
    const { error, help } = await command("set-budget", { ...(taskId ? { taskId } : {}), tokens });
    row.saving = false;
    if (id !== projectId) return;
    limitStatus(error ? help || reasons[error] || error : message, !!error);
    if (!error && row.contains(row.drawn) && [document.body, null].includes(document.activeElement)) row.drawn.focus();
  };
  if (current) {
    // The focus rests on the number: Enter pressed again does nothing there.
    row.drawn = h("b", { class: "mono", tabindex: "-1" }, number.format(current) + " token");
    return row.replaceChildren(h("span", {}, label), row.drawn, h("button", { class: "ghost", "aria-label": "Xoá giới hạn của " + name,
      onclick: () => { if (deliberate()) save(null, "Đã xoá giới hạn của " + name + ". Không còn giới hạn token."); } }, "Xoá"));
  }
  const input = row.drawn = h("input", { inputmode: "numeric", autocomplete: "off", placeholder: "Không giới hạn", "aria-label": "Giới hạn token cho " + name });
  const set = () => {
    const value = input.value.trim();
    if (!deliberate()) return;
    if (!value) return limitStatus("Để trống nghĩa là không giới hạn.");
    // Dots only group thousands; "1.5" is a mistake, not 15.
    if (!/^[1-9](\d*|\d{0,2}(\.\d{3})+)$/.test(value)) return limitStatus("Giới hạn phải là số nguyên dương, ví dụ 50000 hoặc 50.000, hoặc để trống.", true);
    const tokens = Number(value.replaceAll(".", ""));
    if (tokens > 1e9) return limitStatus("Giới hạn tối đa " + number.format(1e9) + " token.", true);
    save(tokens, "Đã đặt giới hạn cho " + name + ".");
  };
  input.onkeydown = (e) => { if (e.key === "Enter" && !e.repeat) set(); };
  row.replaceChildren(h("span", {}, label), input, h("button", { class: "ghost", "aria-label": "Đặt giới hạn cho " + name, onclick: set }, "Đặt"));
}

function setLive(text, tone = "") {
  $(".live span").textContent = text;
  $(".live").dataset.tone = tone;
}
const report = (e) => ($("#report").textContent = roleName(e.actor) + " → " + roleName(e.recipient) + " · " + shortId(e.taskId));
// After a lost connection the stream first delivers what was missed. That is history: it updates the status and the
// list, but nobody walks or speaks again. Server and page run on the same machine, so their clocks agree.
const FRESH_MS = 10000;
function receive(e, live = true) {
  const fresh = live && Date.now() - e.time < FRESH_MS;
  if (!state.accept(e, fresh && office.animates())) return;
  events.push(e);
  if (live) {
    renderDetails();
    repaint();
  }
  if (e.type === "talk") return office.say(e, fresh);
  if (["handoff", "revision"].includes(e.type)) report(e);
  $(".session b").textContent = "Phiên " + sessionId.slice(0, 8);
  setLive(...(gates[e.gate] ?? statuses[e.type] ?? ["Đã kết nối"]));
  if (fresh) office.play();
  if (!live) return;
  if (["approval", "blocked", "interrupted", "gate"].includes(e.type)) reconcileJob().catch((error) => notice(error.message));
  readSoon();
}
const readSoon = paced(() => reconcileJob());
const projectName = () => projects.find((p) => p.id === projectId)?.name || projectId;
// The version whose load owns the page: another page may have cut it short before its stream was open.
let loadedVersion = 0, loadFailed = false, loading = Promise.resolve();
const loadProject = () => (loading = load());
// The name at the top is always the project the chat sends to; the note says when it has not been read (yet).
const nameProject = (note = "") => { $("#project span").textContent = projectName() + note; };
let toldOpened; // The project the server was last told about; reading it again is not opening it.
function projectRead() {
  nameProject();
  markOthers($("#project"), projects, projectId);
  if (desktop && toldOpened !== projectId) {
    toldOpened = projectId;
    projects.sort((a, b) => (b.id === projectId) - (a.id === projectId));
    api("/api/projects/open", { projectId }).catch(() => { /* Then the order goes by what the server knew. */ });
  }
  try { localStorage.setItem(LAST_PROJECT, projectId); } catch { /* Then the first one opens next time. */ }
}
async function load() {
  const id = projectId,
    version = loadedVersion = ++projectVersion;
  const current = () => id === projectId && version === projectVersion;
  loadFailed = false;
  source?.close();
  readSoon.cancel();
  office.reset();
  $("#report").textContent = "";
  events = [];
  replay = null;
  state.seek([]);
  job = {};
  limitStatus("");
  live = null;
  caughtUp = false;
  // The messages do not wait for the job, so they are there even when its status cannot be read.
  const opening = chat.open({ id, name: projectName() });
  nameProject(" (đang tải)");
  renderDetails();
  setLive("Đang kết nối", "quiet");
  $(".session b").textContent = "Phiên " + sessionId.slice(0, 8);
  try {
    await reconcileJob(id, version);
    if (!current()) return;
    const snap = await api("/api/snapshot?projectId=" + encodeURIComponent(id));
    if (!current()) return;
    projectRead();
    snap.events.forEach((e) => receive(e, false));
    renderDetails();
    caughtUp = true;
    if (live) connect();
    await opening;
  } catch (error) {
    if (!current()) return;
    loadFailed = true;
    nameProject(" (chưa tải được)");
    notice(error.message);
  }
}
// One stream carries the events and the chat, so it opens once both have been read up to now. A connection that broke
// continues after the last event by itself; chat changes come again from the first one on and are known by their number.
let live = null, caughtUp = false;
function stream(id, handlers) {
  live = handlers;
  if (caughtUp) connect();
}
function connect() {
  const id = projectId, version = projectVersion, { chatAfter, onMessage, onGap } = live;
  const current = () => id === projectId && version === projectVersion;
  source?.close();
  const stop = new AbortController(), mine = source = { closed: false, close() { mine.closed = true; stop.abort(); } };
  const query = { projectId: id, after: events.at(-1)?.seq ?? 0, ...(chatAfter === undefined ? {} : { chatAfter }) };
  const receiveFrame = ({ event, id: seq, data }) => {
    if (seq) query.after = seq;
    if (!current()) return;
    if (event === "message") receive(data);
    else if (event === "chat") onMessage(data);
    else if (event === "job") readSoon();
    else if (event === "chat-gap") onGap();
  };
  (async () => {
    for (let wait = 3000; !mine.closed;) {
      let said = "Mất kết nối · đang nối lại.", busy = false;
      try {
        const { body } = await request("/api/events?" + new URLSearchParams(query), { signal: stop.signal });
        wait = 3000;
        if (current()) {
          notice("Đã kết nối");
          if (!events.length) setLive("Sẵn sàng");
        }
        await readFrames(body, receiveFrame);
      } catch (error) {
        busy = error.status === 429; // Too many tabs or requests: that passes. After any other refusal asking again changes nothing.
        if (error.status) { said = error.message; mine.closed ||= !busy; }
      }
      if (!current() || stop.signal.aborted) return;
      notice(said);
      if (!busy) lookAround(); // Tells an ended session and a Studio that is off from a short break.
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (busy) wait = Math.min(wait * 2, 15000);
    }
  })();
}
// The first status decides whether the page was loaded at all; without it there are no live updates either.
const recheck = () => (loadFailed ? loadProject() : reconcileJob()).catch((e) => notice(e.message));

let opened = false;
function show(path, push = true) {
  opened = true;
  repaint = () => {};
  if (push && location.pathname !== path) history.pushState({}, "", path);
  sidebar.close();
  document.body.dataset.page = { "/connections": "connections", "/history": "history" }[path] ?? "office";
  main.hidden = path !== "/";
  office.stop();
  secondary.hidden = path === "/";
  setTitle(path);
  for (const [id, p] of [
    ["home", "/"],
    ["connect", "/connections"],
    ["history", "/history"],
  ]) {
    const b = $("#" + id);
    if (path === p) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  // Lịch sử ends the live stream; every other page continues it.
  if (path !== "/history" && projectId && (loadedVersion !== projectVersion || loadFailed || source?.closed)) loadProject();
  // Building the scene blocks the page, so the status and its buttons come first.
  if (path === "/") loading.then(() => { if (location.pathname === "/") office.start(); });
  if (path === "/connections") connections();
  if (path === "/history") showHistory();
}

// Short words for the chip; the line below the tool explains what to do.
const badges = {
  login_required: "Cần đăng nhập lại",
  tool_isolation_unavailable: "Bị loại khỏi chuỗi",
  missing_cli: "Chưa tìm thấy CLI",
  quota_exhausted: "Hết hạn mức",
  timeout: "Quá thời gian",
  cli_config_invalid: "Cấu hình chưa đúng",
  config_unavailable: "Chưa kiểm được",
  model_catalog_required: "Thiếu danh mục model",
};
const toolIcons = { claude: "code-xml", codex: "braces", agy: "workflow" };
const stepWords = { skip: ["ban", "Bỏ qua: "], stop: ["circle-alert", "Dừng: "], wait: ["hourglass", "Đang chờ: "], run: ["play", "Đang chạy "] };
const modelName = ({ id, name }) => (name && name !== id ? name + " (" + id + ")" : id);
// The last answer per tool, kept while Studio is open so the page does not forget a check.
const checks = {};
let checkedAt = 0;
// Choices of one out of two on the Kết nối page, by the name the server knows them by.
const cards = {
  approval: { title: "Mức duyệt", name: "mức duyệt", saved: "Đã lưu, áp dụng từ lần duyệt kế tiếp.", unread: "Không đọc được mức duyệt đã lưu nên Studio đang hỏi ở từng bước. Sếp chọn lại.", options: [
    ["once", "Duyệt một lần", "Sếp duyệt yêu cầu, Studio chạy tới khi có kết quả gate. Chỉ dừng khi có lỗi, khi cần làm ngoài phạm vi đã duyệt hoặc khi gate chưa đạt."],
    ["step", "Duyệt từng bước", "Sếp duyệt yêu cầu, thiết kế, lúc bắt đầu và trước khi chạy gate."]] },
  gate: { title: "Nơi chạy gate", name: "nơi chạy gate", saved: "Đã lưu, áp dụng từ lần chạy gate kế tiếp.", unread: "Không đọc được nơi chạy đã lưu nên Studio đang dùng Docker. Sếp chọn lại.", options: [
    ["docker", "Docker", "Test chạy trong container riêng, không có mạng. Cần mở Docker Desktop."],
    ["host", "Chạy trên máy", "Không cần Docker, như khi gõ lệnh ở terminal. Mã AI vừa viết chạy với quyền của tài khoản Windows của Sếp và có mạng."]] },
};
function connections() {
  notice("");
  const all = Object.keys(runtimeNames), notes = {}, busy = new Set(all);
  // failure: the last read of the table. answered: some tool was checked on this page since.
  let table = [], failure = "", answered = false, customOrder = false;
  const checked = h("p", { id: "checked", role: "status" });
  const checkAll = h("button", { class: "ghost", "data-key": "all", onclick: () => check(all) }, icon("rotate-cw"), "Kiểm tra tất cả");
  const tools = h("ul", { id: "tools" }), chains = h("tbody"), codex = h("section", { class: "card", "aria-labelledby": "codex-title" });
  const toolCard = h("section", { class: "card", id: "tools-card", "aria-labelledby": "tools-title" }, h("h3", { id: "tools-title" }, "Công cụ trên máy này"), tools,
    h("p", { class: "muted small foot" }, "Đăng nhập trong ứng dụng chính thức, Studio không nhận mật khẩu hay khoá API. Muốn đổi model, địa chỉ API hoặc khoá thì đổi trong cấu hình của công cụ đó rồi bấm Kiểm tra lại; lượt chạy kế tiếp dùng cấu hình mới."));
  // What Sếp chooses here is saved at once. The page shows it right away and takes the answer of the server once all is sent.
  const orderSaid = h("p", { class: "muted small", role: "status" }), chosen = {};
  const reset = h("button", { class: "ghost", "data-key": "reset", onclick: () => customOrder && save({ reset: true }) }, icon("rotate-ccw"), "Về mặc định");
  // Until something is chosen (not read yet, or not readable) no option is marked, so a click on either one counts.
  const choices = Object.entries(cards).map(([key, card]) => {
    const title = key + "-title", said = h("p", { class: "muted small", role: "status" });
    const inputs = card.options.map(([value]) => h("input", { type: "radio", name: key + "-choice", value, "aria-describedby": key + "-" + value, onchange: () => { chosen[key] = value; save({ [key]: value }); } }));
    return { key, card, said, inputs, node: h("section", { class: "card", "aria-labelledby": title }, h("h3", { id: title }, card.title),
      h("div", { role: "radiogroup", "aria-labelledby": title }, card.options.map(([value, name, text], i) => h("div", { class: "level" }, h("label", {}, inputs[i], name), h("p", { class: "muted", id: key + "-" + value }, text)))), said) };
  });
  let saves = Promise.resolve(), sending = 0;
  const unsaved = new Map(); // Orders that could not be saved, by name, until the same one is saved.
  function take({ roleRuntimes, customOrder: custom, unread = [], ...answer }) {
    if (Array.isArray(roleRuntimes)) table = roleRuntimes;
    customOrder = custom === true || unread.includes("order");
    for (const { key, card, said } of choices) {
      chosen[key] = unread.includes(key) ? null : answer[key] ?? chosen[key];
      if (unread.includes(key)) said.textContent = card.unread;
    }
    if (unread.includes("order") && !orderSaid.textContent) orderSaid.textContent = "Có thứ tự đã lưu không đọc được, vai đó đang dùng thứ tự mặc định.";
  }
  function save(change) {
    const choice = choices.find(({ key }) => change[key]), status = choice?.said ?? orderSaid, name = change.role && nameOf(change.role, change.low);
    sending++;
    status.textContent = "Đang lưu…";
    saves = saves.then(async () => {
      let answer, problem;
      try { answer = await api("/api/settings", change); } catch (error) {
        problem = error.message;
        answer = await api("/api/connections").catch(() => null);
      }
      sending--;
      // While more is on its way the next answer holds this change as well.
      if (answer && !sending) take(answer);
      if (!checked.isConnected) return;
      if (change.reset && !problem) unsaved.clear();
      if (!choice) { if (problem) unsaved.set(name ?? "thứ tự mặc định", problem); else unsaved.delete(name ?? "thứ tự mặc định"); }
      const failed = choice ? (problem ? [[choice.card.name, problem]] : []) : [...unsaved];
      status.textContent = failed.length ? `Chưa lưu được: ${failed.map(([what]) => what).join("; ")}. ${failed.at(-1)[1]}` + (answer || !problem ? " Đang hiện lựa chọn Studio đang dùng." : "")
        : choice ? choice.card.saved : "Đã lưu, áp dụng từ bước chạy kế tiếp.";
      status.classList.toggle("bad", failed.length > 0);
      if (!sending) drawChoices();
    });
  }
  const nameOf = (role, low) => roleName(role) + (low ? ", việc dễ" : "");
  // A new order of one row. `low`: the one for easy work.
  function reorder(role, low, chain) {
    table = table.map((item) => (item.role !== role ? item : { ...item, ...(low ? { lowDifficulty: chain[0], lowDifficultyChain: chain } : { runtime: chain[0], chain }) }));
    customOrder = true;
    save({ role, ...(low ? { low: true } : {}), chain });
    drawChoices();
  }
  secondary.replaceChildren(h("div", { class: "heading" }, h("h2", {}, "Kết nối"), checked, checkAll), toolCard,
    h("div", { class: "split" }, h("section", { class: "card", "aria-labelledby": "chain-title" }, h("div", { class: "row" }, h("h3", { id: "chain-title" }, "Thứ tự gọi AI theo vai trò"), reset),
      h("p", { class: "muted lead" }, "Studio gọi công cụ đầu tiên. Hết hạn mức thì tự chuyển sang công cụ kế tiếp. Lỗi khác, ví dụ hết đăng nhập, thì dừng và báo Sếp."), orderSaid,
      h("table", { id: "chains" }, h("thead", {}, h("tr", {}, ["Vai trò", "Thứ tự", "Lúc này"].map((text) => h("th", { scope: "col" }, text)))), chains)), h("div", { class: "side" }, choices.map(({ node }) => node), codex)));

  const fact = (label, value, cls) => h("dl", { class: "fact" }, h("dt", {}, label), h("dd", { class: cls }, value));
  const warning = (cls, symbol, title, text, role) => h("div", { class: cls, role }, icon(symbol), h("div", {}, h("b", {}, title), h("p", {}, text)));
  function toolRow(id) {
    const name = runtimeNames[id], result = checks[id], { error } = result ?? {}, checking = busy.has(id);
    const wait = checking ? "Đang đọc" : result ? null : "Chưa đọc", models = result?.models ?? [];
    const states = checking ? chip("queued", "Đang kiểm tra") : !result ? chip("queued", "Chưa kiểm tra")
      : [result.authenticated && chip("done", result.customApi ? "Đã cấu hình" : "Đã đăng nhập"), error ? chip("failed", badges[error] ?? "Lỗi") : !result.authenticated && chip("queued", "Chưa sẵn sàng")];
    const explained = !error || ["login_required", "tool_isolation_unavailable", "missing_cli"].includes(error);
    const note = notes[id] || (!checking && !explained && (result.help || reasonText(error)));
    const act = (key, text, fn, cls, symbol) => h("button", { class: cls, disabled: checking, "data-key": key + id, "aria-label": text + " " + name, onclick: fn }, symbol && icon(symbol), text);
    return h("li", {}, h("article", { class: "tool" },
      h("div", { class: "tool-name" }, icon(toolIcons[id]), h("div", {}, h("h4", {}, name), h("small", {}, !result ? "Chưa rõ cách kết nối" : result.customApi || error === "cli_config_invalid" ? "Cấu hình riêng trên máy" : "Tài khoản đăng nhập"))),
      h("div", { class: "tool-state" }, states),
      fact("Model", wait ?? (error === "login_required" ? "Đọc lại sau khi đăng nhập" : models.map(modelName).join(", ") || "Chưa có"), !wait && models.length ? "mono" : undefined),
      fact("Hạn mức", wait ?? (typeof result.quota === "string" ? result.quota : "Công cụ không báo số")),
      h("div", { class: "tool-actions" }, error === "login_required" && !checking && act("login-", "Đăng nhập", () => run(id, "login"), "primary", "log-in"),
        act("check-", result ? "Kiểm tra lại" : "Kiểm tra", () => check([id]), "ghost")),
      result?.warning === "agy_web_search" && warning("notice tool-note", "triangle-alert", "Antigravity có thể tự tìm web", reasonText(result.warning)),
      note && h("p", { class: "tool-note" }, note)));
  }
  function chainRow(item, low) {
    const { steps, tone, text } = chainView(item, { checks, events, job, low });
    const order = steps.map(({ runtime }) => runtime), who = nameOf(item.role, low), key = item.role + (low ? "-easy-" : "-");
    const swap = (i, j) => reorder(item.role, low, order.with(i, order[j]).with(j, order[i]));
    // A button that has nothing more to do keeps the focus, so it is not disabled for the browser.
    const act = (name, runtime, label, symbol, off, onclick, cls) => h("button", { class: cls, "data-key": key + name + "-" + runtime, "aria-label": label, title: label, "aria-disabled": off && "true", onclick: off ? () => {} : onclick }, icon(symbol));
    const acts = (runtime, i, name = runtimeNames[runtime]) => h("div", { class: "step-acts" },
      act("up", runtime, `Đưa ${name} lên trước, ${who}`, "chevron-left", !i, () => swap(i, i - 1)),
      act("down", runtime, `Đưa ${name} ra sau, ${who}`, "chevron-right", i === order.length - 1, () => swap(i, i + 1)),
      act("drop", runtime, order.length > 1 ? `Bỏ ${name}, ${who}` : "Mỗi vai cần ít nhất một công cụ", "x", order.length < 2, () => reorder(item.role, low, order.toSpliced(i, 1)), "drop"));
    const missing = Object.keys(runtimeNames).filter((runtime) => !order.includes(runtime));
    return h("tr", {}, h("th", { scope: "row" }, h("span", { class: "who" }, avatar(item.role), who)),
      h("td", {}, h("ol", { class: "chain", tabindex: "-1", "data-key": key + "list", "aria-label": "Thứ tự của " + who }, steps.map(({ runtime, state, why }, i) => h("li", { class: "step", "data-step": state },
        h("span", { class: "step-name" }, stepWords[state] && icon(stepWords[state][0]), h("b", {}, runtimeNames[runtime])),
        stepWords[state] && h("small", {}, stepWords[state][1] + why), i > 0 && runtime === "agy" && ["coder", "ui-designer"].includes(item.role) && h("small", {}, "Chỉ việc rủi ro thấp"), acts(runtime, i)))),
        missing.length > 0 && h("div", { class: "chain-add" }, missing.map((runtime) => h("button", { class: "ghost", "data-key": key + "add-" + runtime, "aria-label": `Thêm ${runtimeNames[runtime]}, ${who}`, onclick: () => reorder(item.role, low, [...order, runtime]) }, icon("plus"), runtimeNames[runtime])))),
      h("td", { class: "now", "data-tone": tone }, text));
  }
  // Every event draws the table anew, so the focus goes back to the same button. When that one is gone (its tool was taken
  // away or added) the list of the row gets it: pressing Enter again must not undo or change anything.
  function refocus(key) {
    const find = (name) => chains.querySelector(`[data-key="${name}"]`);
    (find(key) ?? find(key.replace(/(?:drop|add)-\w+$/, "list")))?.focus({ preventScroll: true });
  }
  function drawChoices() {
    for (const { key, inputs } of choices) for (const input of inputs) { input.checked = input.value === chosen[key]; input.disabled = chosen[key] === undefined; }
    reset.setAttribute("aria-disabled", String(!customOrder));
    drawChains();
  }
  function drawChains() {
    const key = chains.contains(document.activeElement) && document.activeElement.dataset.key;
    chains.replaceChildren(...table.flatMap((item) => [chainRow(item, false), ...(item.lowDifficultyChain ? [chainRow(item, true)] : [])]),
      ...(table.length ? [] : [h("tr", {}, h("td", { colspan: "3", class: "now" }, busy.size ? "Đang đọc thứ tự" : failure ? "Không đọc được thứ tự. " + failure : "Studio chưa trả bảng vai trò."))]));
    icons();
    if (key) refocus(key);
  }
  function drawCodex() {
    const result = checks.codex, checking = busy.has("codex"), out = !checking && result?.error === "tool_isolation_unavailable", proven = !checking && result?.isolation;
    codex.replaceChildren(...[h("div", { class: "row" }, h("h3", { id: "codex-title" }, "Codex đọc được tới đâu"),
      checking ? chip("queued", "Đang kiểm tra") : out ? chip("failed", "Bị loại") : proven ? chip("done", "Sandbox đạt") : chip("queued", result ? "Chưa kiểm được" : "Chưa kiểm tra")),
      out && warning("notice bad", "ban", "Codex bị loại khỏi mọi chuỗi dự phòng", result.help || reasonText(result.error), "alert"),
      !(proven && !proven.residual?.length) && warning("notice", "triangle-alert", "Đọc được mọi tệp mà tài khoản Windows của Sếp đọc được",
        "Kể cả ngoài dự án: ổ đĩa khác, khoá SSH, ~/.codex, ~/.claude, AppData, vùng trạng thái Studio. Nội dung dự án có cài lệnh lừa có thể khiến Codex đưa các tệp đó vào câu trả lời."),
      h("p", { class: "muted small" }, "Chỉ dùng Codex khi kiểm thấy sandbox chặn ghi tệp và chặn mạng. Codex chỉ gửi đề xuất sửa, Studio kiểm rồi mới áp vào dự án."),
    ].filter(Boolean));
  }
  function draw() {
    checked.textContent = busy.size ? "Đang kiểm tra" : failure && !answered ? "Lần kiểm gần nhất bị lỗi" : checkedAt ? "Kiểm tra lúc " + time(checkedAt) : "Chưa kiểm tra lần nào từ khi mở Studio";
    checkAll.disabled = busy.size > 0;
    checkAll.classList.toggle("primary", !checkedAt && !busy.size);
    toolCard.setAttribute("aria-busy", String(busy.size > 0));
    tools.replaceChildren(...(failure && !answered
      ? [h("li", { class: "tool-error" }, h("div", { class: "notice bad", role: "alert" }, icon("circle-alert"), h("div", {}, h("b", {}, "Không đọc được trạng thái công cụ"), h("p", {}, failure),
        h("button", { class: "ghost", onclick: connections }, icon("rotate-cw"), "Thử lại"))))]
      : all.map(toolRow)));
    drawCodex();
    drawChoices();
  }
  let pressed = null; // The control to return the focus to once the checks are done.
  async function run(id, action) {
    pressed = document.activeElement?.dataset.key ?? pressed;
    notes[id] = action === "login" ? "Studio đang mở ứng dụng chính thức. Sếp đăng nhập xong thì Studio tự kiểm tra lại." : "";
    busy.add(id);
    draw();
    const result = await command(action, { runtime: id });
    busy.delete(id);
    // Without a runtime the answer is about the request, not about the tool.
    if (result.runtime) { checks[id] = result; checkedAt = Date.now(); answered = true; }
    notes[id] = result.runtime ? "" : result.help || reasons[result.error] || result.error;
    if (!checked.isConnected) return;
    draw();
    if (busy.size || !pressed) return;
    if (document.activeElement === document.body) (secondary.querySelector(`[data-key="${pressed}"]`) ?? secondary.querySelector(`[data-key="check-${id}"]`)).focus();
    pressed = null;
  }
  async function check(ids) {
    await Promise.all(ids.map((id) => run(id, "check-connection")));
    if (!table.length && checked.isConnected) await read();
  }
  async function read() {
    try {
      const answer = await api("/api/connections"), { connections: found = [] } = answer;
      failure = "";
      if (!sending) take(answer);
      for (const result of found) checks[result.runtime] = result;
      if (found.length) checkedAt = Date.now();
    } catch (error) { failure = error.message; }
    if (checked.isConnected) draw();
  }

  repaint = drawChains;
  draw();
  read().finally(() => {
    busy.clear();
    if (checked.isConnected) draw();
  });
}

function showHistory() {
  const id = projectId, version = ++projectVersion;
  source?.close();
  readSoon.cancel();
  job = {};
  replay = [];
  notice("");
  if (!id) {
    secondary.replaceChildren(h("div", { class: "heading" }, h("h2", {}, "Lịch sử")), h("section", { class: "card blank" }, icon("history"), h("h3", {}, "Chưa chọn dự án"), h("p", { class: "muted" }, "Chọn dự án ở đầu trang để xem lịch sử.")));
    return icons();
  }
  historyPage({
    root: secondary, projectId: id, projectName: projectName(), icons,
    api: async (path) => { const answer = await api(path); if (id === projectId && version === projectVersion) projectRead(); return answer; },
    current: () => id === projectId && version === projectVersion && location.pathname === "/history",
    onOffice: () => show("/"),
    onSeek(slice) {
      replay = slice;
      $("#report").textContent = "";
      state.seek(slice);
      office.reset(slice);
      renderDetails();
    },
    onReplay(slice, handoff) {
      main.hidden = false;
      document.body.dataset.page = "replay";
      office.stop();
      office.start();
      state.seek(slice.filter((e) => e.seq < handoff.seq));
      state.accept(handoff, office.animates());
      report(handoff);
      setLive("Xem lại", "quiet");
      sidebar.showTab("details");
      office.overview();
      office.play();
      scrollTo(0, 0);
    },
  });
}

// Only the marks change, so an open list keeps its buttons and whatever is being typed.
function showWaiting() {
  markOthers($("#project"), projects, projectId);
  for (const node of modal.querySelectorAll("[data-project]")) {
    node.querySelector(".chip")?.remove();
    node.querySelector("span").after(attentionChip(projects.find((p) => p.id === node.dataset.project) ?? {}) ?? "");
  }
}
async function lookAround() {
  const data = sessionId && await api("/api/projects").catch(() => null);
  if (!Array.isArray(data?.projects)) return;
  projects = data.projects;
  showWaiting();
}
nowAndThen(lookAround);
// The folder dialog of Windows outlives this one: closed and opened again, it still waits.
let picking = false;
const pickNote = h("div", { role: "status" });
function showPicking(text, wait) {
  picking = Boolean(wait);
  pickNote.className = text ? (wait ? "notice" : "notice bad") : "";
  pickNote.replaceChildren(...(text ? [icon(wait ? "hourglass" : "circle-alert"), h("p", {}, text)] : []));
  for (const node of modal.querySelectorAll(".body :is(button, input)")) node.disabled = picking;
  icons();
  pickNote.scrollIntoView({ block: "nearest" });
}
// Why there is no list of projects to show: the page is still loading, or it could not sign in. "" once there is one.
const reading = "Đang tải danh sách dự án…";
let notReady = reading;
function ready(why = "") {
  const waiting = modal.open && notReady;
  notReady = why;
  if (waiting) { modal.close(); pickProject(); }
}
function pickProject() {
  if (notReady) {
    const failed = notReady !== reading;
    openDialog("Chọn dự án", [h("div", { class: failed ? "notice bad" : "notice", role: failed ? "alert" : "status" }, icon(failed ? "circle-alert" : "hourglass"), h("p", {}, notReady)),
      failed && button("Thử lại", () => location.reload())].filter(Boolean));
    return icons();
  }
  const open = async (id) => { projectId = id; modal.close(); await loadProject(); show(location.pathname); };
  const nodes = [projects.length ? h('ul', { class: 'project-list' }, projects.map((p) => h('li', {}, h('button', { 'data-project': p.id, 'aria-current': p.id === projectId && 'true', onclick: () => open(p.id) },
    icon('folder'), h('span', {}, p.name || p.id), p.id === projectId && icon('check'))))) : h('p', { class: 'muted' }, 'Chưa có dự án nào.')];
  if (desktop) {
    const name = h('input', { id: 'project-name', maxlength: 80, placeholder: 'Tên dự án mới', 'aria-label': 'Tên dự án mới', autocomplete: 'off' });
    const choose = async (mode, opener) => {
      showPicking('Đang chờ Sếp chọn thư mục trong cửa sổ Windows vừa mở. Muốn thôi thì đóng cửa sổ đó.', true);
      const result = await api('/api/projects/select', { mode, ...(mode === 'create' ? { name: name.value } : {}) }).catch((e) => ({ error: e.message }));
      const data = result.project && await api('/api/projects').catch((e) => ({ error: e.message }));
      const error = result.error || data?.error, text = reasons[error] || error || '';
      const why = result.folder ? text.replace('thư mục này', () => 'thư mục “' + result.folder + '”') : text;
      showPicking(why);
      if (error && !modal.open) notice(why);
      if (error || !data) { opener.focus(); return; }
      projects = data.projects;
      await open(result.project.id);
    };
    const create = h('form', { class: 'project-new', hidden: true, onsubmit: (e) => { e.preventDefault(); choose('create', name); } }, name, h('button', { type: 'submit', class: 'primary' }, 'Tạo'));
    const fold = (away) => { create.hidden = away; fresh.setAttribute('aria-expanded', String(!away)); (away ? fresh : name).focus(); };
    const fresh = h('button', { class: 'ghost', 'aria-expanded': 'false', onclick: () => fold(!create.hidden) }, icon('plus'), 'Dự án mới');
    // Esc first folds the name away; while Windows asks it closes the dialog as before.
    modal.oncancel = (e) => { if (create.isConnected && !create.hidden && !picking) { e.preventDefault(); fold(true); } };
    nodes.push(h('div', { class: 'project-add' }, h('button', { class: 'ghost', onclick: (e) => choose('open', e.currentTarget) }, icon('folder-plus'), 'Thêm thư mục'), fresh), create, pickNote);
  }
  openDialog('Chọn dự án', nodes);
  if (desktop) picking ? showPicking(pickNote.textContent, true) : showPicking('');
  showWaiting();
  lookAround();
}
$("#project").onclick = pickProject;
$("#home").onclick = () => show("/");
$("#connect").onclick = () => show("/connections");
$("#history").onclick = $("#replay").onclick = () => show("/history");
window.onpopstate = () => show(location.pathname, false);
const office = mountOffice({
  room: $("#room"),
  state,
  role: selected,
  reducedMotion,
  onSelect: ({ role, zone }) => select(role ?? zones.find(({ id }) => id === zone).members[0], !!role),
  onFallback: () => notice("Chế độ danh sách · đầy đủ phòng và thao tác"),
});
const review = mountReview({
  transport: { job: (id) => api("/api/job?projectId=" + encodeURIComponent(id)), command: ({ action, ...fields }) => command(action, fields) },
  icons, find: (id) => chat.find(id), requests: (taskId) => chat.requests(taskId), refocus: () => chat.focus(),
});
const chat = mountChat({
  root: $("#chat"),
  transport: {
    page: (id, before) => api("/api/chat?projectId=" + encodeURIComponent(id) + (before ? "&before=" + before : "")),
    send: (body) => api("/api/chat", body),
    command: ({ action, ...fields }) => command(action, fields),
    stream,
  },
  icons, recheck, pickProject,
  openReview: (approvalId, mode) => review.open({ projectId, approvalId, mode }),
  openConnections: () => show("/connections"),
  onTask: readSoon,
  onSettled: (...how) => review.settle(...how),
  onUnread(count) { unread = count; renderWaiting(); },
});
const access = mountAccess({ opener: $("#access"), api, icons });
main.hidden = location.pathname !== "/";
renderDetails();
setTitle(location.pathname);
icons();
async function boot() {
  const slow = setTimeout(() => ready("Studio chưa trả lời sau 10 giây. Studio có thể đang khởi động hoặc bị treo. Đợi thêm một lát, hoặc bấm Thử lại."), 10000);
  try {
    const data = await signIn();
    sessionId = data.sessionId;
    projects = data.projects;
    desktop = data.desktop === true;
    ready();
    access.refresh();
    if (data.fixture === true) window.officeProbe = office.probe;
    const startingNotice = noticeRevision;
    const canShowStartupNotice = () => noticeRevision === startingNotice && location.pathname !== '/connections';
    if (desktop) api('/api/connections').then(({ connections }) => {
      const failures = connections.filter((c) => c.error);
      if (failures.length && canShowStartupNotice()) notice(failures.map((c) => (runtimeNames[c.runtime] || c.runtime) + ': ' + (reasons[c.error] || c.error)).join(' · '));
    }).catch((e) => { if (canShowStartupNotice()) notice(e.message); });
    $(".example").textContent = data.fixture ? "Dữ liệu mẫu" : "Phiên local";
    if (!projects.length) {
      notice(
        desktop ? 'Thêm thư mục hoặc tạo dự án mới để bắt đầu.' : "Chưa có dự án cấu hình. Thêm dự án vào cấu hình host rồi khởi động lại.",
      );
      chat.open(null);
      show(location.pathname);
      return;
    }
    let last;
    try { last = localStorage.getItem(LAST_PROJECT); } catch { /* Not kept. */ }
    projectId = (projects.find(({ id }) => id === last) ?? projects[0]).id;
    await loadProject();
    // Another page may already be open; it must not start over.
    if (!opened) show(location.pathname);
  } catch (e) {
    notice(e.message);
    if (e.status === 401) sessionEnded(); // Nothing may open over it.
    else {
      if (e.away) studioAway();
      if (!sessionId) ready(e.message);
    }
    if (location.pathname === "/") office.start();
  } finally { clearTimeout(slow); }
}
boot();
