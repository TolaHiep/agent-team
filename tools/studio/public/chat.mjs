// The group chat of one project: messages, the box to write in, the list after @ and what Sếp can do about the current job.
// It builds its own elements inside `root` and reaches the outside only through `transport`, so the desktop page and the
// phone use the same file. Words of Sếp, agents and projects only become text nodes. Who wrote a message and what kind it
// is always comes from the fields the server sets, never from the words.
import { avatar, chip, countdown, failedTool, failedView, h, icon, number, problemText, reasonText, reasons, roleName, runtimeNames, shortId, time } from "./agents.mjs";
import { boss, parseMentions, roles } from "./roster.mjs";

const maxMentions = 3, maxText = 8000;
export const tooLong = (text) => (text.length > maxText ? `Nội dung dài ${number.format(text.length)} ký tự, tối đa ${number.format(maxText)}. Sếp rút gọn rồi gửi.` : "");
// The phone gets paths outside the project as "…\\name". Such words must not be sent back as if Sếp had written them.
export const masked = (text) => text.includes("…\\");
// Words that are not sent yet. What the browser cannot store lives as long as the page.
const memory = new Map();
export const vault = {
  get(key) { if (memory.has(key)) return memory.get(key); try { return localStorage.getItem(key); } catch { return null; } },
  set(key, text) { try { localStorage.setItem(key, text); memory.delete(key); } catch { memory.set(key, text); } },
  remove(key) { memory.delete(key); try { localStorage.removeItem(key); } catch { /* Nothing was stored. */ } },
};
const role = (id) => roles.find((item) => item.id === id);
const names = (ids) => ids.map(roleName).join(", ");
const fold = (text) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
const day = (at) => new Date(at).toDateString();
function dayName(at) {
  const now = Date.now();
  return day(at) === day(now) ? "Hôm nay" : day(at) === day(now - 86400000) ? "Hôm qua" : new Date(at).toLocaleDateString("vi-VN");
}
const decisions = ["approval", "revision_request", "rejection"];
// Failures that are put right on the page Kết nối.
const connectionFaults = ["missing_cli", "login_required", "quota_exhausted", "fallback_unavailable", "api_unreachable", "cli_config_invalid", "model_capability_required", "model_catalog_required", "tool_isolation_unavailable", "no_model_candidate", "config_unavailable"];
// Other failures a phone can only name: what puts them right is on the computer (AC-MOB-01).
const computerFaults = [...connectionFaults, "budget_exhausted", "project_moved", "gate_config_invalid", "gate_inputs_changed", "gate_dependencies", "symlink_unsupported", "operation_failed"];
const asks = {
  spec: "Việc này sửa tệp nên cần Sếp duyệt yêu cầu trước khi bắt đầu.",
  mockup: "Cần Sếp duyệt thiết kế trước khi viết code.",
  start: "Việc này sửa tệp nên cần Sếp duyệt trước khi bắt đầu. Chưa có tệp nào bị sửa.",
  gate: "Code đã qua Reviewer và QA. Cần Sếp duyệt để chạy gate trong môi trường cô lập.",
};
const refusals = {
  invalid_mention: ({ tags: [tag] = [] }) => `Không có vai trò @${tag}. Chọn một vai trò trong gợi ý.`,
  role_inactive: ({ roles: [id] = [] }) => `${roleName(id)} chưa dùng trong Studio. Bỏ tag này hoặc nhắn Trưởng phòng.`,
  too_many_mentions: () => `Mỗi tin gọi tối đa ${maxMentions} vai trò. Sếp bỏ bớt tag rồi gửi lại.`,
  message_conflict: () => "Tin này đã được gửi với nội dung khác. Bấm Gửi lần nữa để gửi thành tin mới.",
};
export const resultText = (result) => result.help || (Object.hasOwn(reasons, result.error ?? "") ? reasonText(result.error, failedTool(result)) : result.error);
// A request that brought no answer to a command. lost: nobody knows whether Studio got it, so the caller may try again
// under the same request id.
export const failure = (e) => ({ ...(Object.hasOwn(reasons, e.code ?? "") ? { error: e.code, help: e.details.help } : { error: e.message }), lost: !(e.status < 500) });

/*
 transport (all but stream return promises; send and page throw an Error whose message can be shown):
   page(projectId, before?)  → { messages, hasMore, seq }
   send({ projectId, clientMessageId, text, replyTo? }) → the stored message; a refusal carries { code, details }
   command({ action, projectId, taskId?, … }) → the answer of /api/commands, { error, help? } when it was refused
   stream(projectId, { chatAfter, onMessage, onGap }) opens the live updates and replaces the ones open before.
     chatAfter is undefined when the messages could not be read: the rest of the page still wants its events.
 openReview(approvalId, mode) with mode "revise" to start writing at once, recheck() reads the job again, openConnections() or null on the phone, which has no such page,
 narrow: that phone page stands in a narrow window of the computer, so widening the window leads there,
 pickProject() or null when there is none to choose, onTask() a job may have changed, onSettled(approvalId, kind, scope) an approval was decided; kind is the message that says how and scope the place, if known, onUnread(count).
*/
export function mountChat({ root, transport, icons, openReview, recheck, openConnections = null, narrow = false, pickProject, onTask = () => {}, onSettled = () => {}, onUnread = () => {}, enterSends = true }) {
  const log = h("div", { id: "log", role: "log", "aria-live": "polite", tabindex: "0" });
  const list = h("div", { id: "mentions", role: "listbox", tabindex: "-1", "aria-label": "Gợi ý vai trò", "data-overlap-ok": true, hidden: true,
    onmousedown: (e) => e.preventDefault() }); // The box keeps the focus, so the list stays open.
  const draft = h("textarea", { id: "draft", "aria-label": "Tin nhắn cho nhóm", rows: "2", placeholder: "Nhắn Trưởng phòng để giao việc, hoặc gõ @ để gọi một vai trò", "aria-controls": "mentions", "aria-describedby": "compose-note" });
  const context = h("div", { id: "reply-to", hidden: true }), problem = h("p", { id: "compose-error", role: "alert" });
  const sendButton = h("button", { class: "primary", id: "send", onclick: () => send() }, icon("send"), "Gửi");
  root.replaceChildren(log, h("div", { id: "composer" }, list, context, draft,
    h("div", { class: "compose-row" }, h("p", { id: "compose-note" }, enterSends ? "Enter để gửi, Shift + Enter xuống dòng" : ""), sendButton), problem));

  draft.disabled = sendButton.disabled = true; // Until a project is open.
  let project = null, version = 0, messages = new Map(), hasMore = false, paged = false, loading = false, failure = "", job = {};
  // What is in the box: the id is kept while the same words are tried again, so they can never arrive twice.
  let saved = {}, sending = null;
  const say = (text) => { problem.textContent = text; };
  let barred = ""; // Why nothing can be sent right now. The words stay in the box; nothing is sent later by itself.
  const grows = CSS.supports("field-sizing", "content"); // Safari learned it late; there the height follows the words here.
  function fill(text = draft.value) {
    if (draft.value !== text) draft.value = text;
    if (grows) return;
    draft.style.height = "auto";
    draft.style.height = draft.scrollHeight + 2 + "px";
  }

  // ---- Messages -------------------------------------------------------------------------------------------------
  const sorted = () => [...messages.values()].sort((a, b) => a.order - b.order);
  function apply(m) {
    const old = messages.get(m.messageId);
    if (m.projectId !== project?.id || old?.seq >= m.seq) return false;
    // A change of a message above the loaded page would leave a hole; it comes along when that page is read.
    if (!old && hasMore && m.order < Math.min(...[...messages.values()].map((x) => x.order))) return false;
    messages.set(m.messageId, m);
    if (m.clientMessageId && m.clientMessageId === saved.id) { // It arrived, whatever became of the answer.
      if (!sending) { fill(""); say(""); }
      saved = {};
      store();
    }
    return !old;
  }
  function onMessage(m) {
    const before = messages.get(m.messageId), added = apply(m);
    if (messages.get(m.messageId) !== m) return;
    if (added && m.author !== "user" && !inSight) onUnread(++unread);
    if (before?.state === "awaiting_approval" && (m.state !== before.state || m.approvalId !== before.approvalId)) onSettled(before.approvalId, decisionOn(before)?.kind, decisionOn(before)?.scope);
    if (m.taskId) onTask();
    draw();
  }
  async function read(mine) {
    const live = { onMessage: (m) => mine === version && onMessage(m), onGap: () => mine === version && load(mine) };
    const seq = await load(mine);
    if (mine === version) transport.stream(project.id, { chatAfter: seq, ...live });
  }
  // Reads the newest page again; only changes newer than the answer are kept from before.
  async function load(mine) {
    loading = true; failure = "";
    draw();
    try {
      const page = await transport.page(project.id);
      if (!Array.isArray(page.messages)) throw Error("Studio trả về phản hồi không đọc được.");
      if (mine !== version) return;
      const newer = [...messages.values()].filter((m) => m.seq > page.seq);
      messages = new Map(); hasMore = false; paged = false;
      for (const m of page.messages) apply(m);
      hasMore = page.hasMore;
      for (const m of newer) apply(m); // Leaves out the ones above this page.
      return page.seq;
    } catch (error) { if (mine === version) failure = error.message; } finally {
      if (mine === version) { loading = false; draw(); }
    }
  }
  async function older(e) {
    const mine = version, pressed = e.currentTarget;
    pressed.disabled = true;
    try {
      const page = await transport.page(project.id, sorted()[0].order);
      if (mine !== version) return;
      hasMore = page.hasMore; paged = true;
      const height = log.scrollHeight, top = log.scrollTop;
      for (const m of page.messages) if (!messages.has(m.messageId)) messages.set(m.messageId, m);
      draw();
      log.scrollTop = top + log.scrollHeight - height;
    } catch (error) { if (mine === version) say(error.message); } finally { pressed.disabled = false; }
  }

  // ---- How a message looks ----------------------------------------------------------------------------------------
  // Known tags become labels; only the ones the server took from a message of Sếp stand out.
  function rich(text, mentioned) {
    const p = h("p", { class: "text" }), pattern = /(^|\s)@([a-z0-9-]+)/gi;
    let last = 0;
    for (let found; (found = pattern.exec(text));) {
      const item = roles.find(({ tag }) => tag === found[2].toLowerCase());
      if (!item || (mentioned && !mentioned.includes(item.id))) continue;
      const start = found.index + found[1].length;
      p.append(text.slice(last, start), h("span", { class: mentioned ? "mention" : "mention quiet", title: item.label + " · " + item.vi }, "@" + item.tag));
      last = start + 1 + found[2].length;
    }
    p.append(text.slice(last));
    return p;
  }
  const task = (id) => h("span", { class: "task" }, shortId(id));
  const link = (text, fn, attrs) => h("button", { class: "link", ...attrs, onclick: fn }, text);
  const action = (text, body, attrs) => link(text, (e) => run(e.currentTarget, body), attrs);
  async function run(pressed, body) {
    const mine = version;
    if (barred) return say(barred);
    pressed.disabled = true;
    say("");
    const result = await transport.command({ ...body, projectId: project.id }).catch((error) => ({ error: error.message }));
    pressed.disabled = false;
    if (result?.error && mine === version) say(resultText(result));
  }
  const waiting = () => job.queue?.items ?? [];
  // An answer to a message of a job that is still open is always a comment on that job.
  const openJob = (id) => !!id && ((job.taskId === id && ["running", "approval_required", "blocked"].includes(job.status))
    || waiting().some((item) => item.taskId === id) || [...messages.values()].some((m) => m.taskId === id && m.work === "task" && m.state === "queued"));
  function answerLink(m) {
    const comment = openJob(m.taskId);
    return link(comment ? "Góp ý" : "Trả lời", () => quote(m.messageId), { class: "link answer", "aria-label": comment ? "Góp ý cho việc " + shortId(m.taskId) : "Trả lời " + roleName(m.author),
      title: comment ? "Góp ý cho việc " + shortId(m.taskId) + ", không tạo việc mới" : "Trả lời tin này" });
  }
  const head = (name, at, more) => h("div", { class: "msg-head" }, h("b", {}, name), more, h("time", {}, time(at)));
  const card = (m, content, { answer = false, cls = "", meta = [m.runtime && runtimeNames[m.runtime], m.model].filter(Boolean).join(" · "), step = m.step } = {}) =>
    h("article", { class: "msg agent " + cls, "aria-label": roleName(m.author) + " lúc " + time(m.time) }, avatar(m.author),
      h("div", { class: "msg-body" }, head(roleName(m.author), m.time, answer && answerLink(m)), (meta || step) && h("p", { class: "meta" }, meta, step && h("span", { class: "doing" }, (meta ? " · " : "") + step)), content));
  // What Studio itself reports: a coloured edge and a sign instead of the initials of an agent.
  const report = (kind, symbol, title, at, ...content) => h("div", { class: "event " + kind, role: "group", "aria-label": title }, icon(symbol),
    h("div", {}, h("div", { class: "event-head" }, h("b", {}, title), at && h("time", {}, time(at))), content));
  const foot = (...content) => h("div", { class: "msg-foot" }, content);
  const fix = (reason) => (openConnections ? connectionFaults.includes(reason) && link("Mở Kết nối", () => openConnections())
    : computerFaults.includes(reason) && h("span", { class: "on-desktop" }, icon("monitor"), narrow ? "Nới rộng cửa sổ để xử lý" : "Làm trên máy tính"));

  function fromBoss(m) {
    const { receipts } = m, asked = m.mentions.length ? "Gửi cho " + names(m.mentions) : "Trưởng phòng sẽ trả lời hoặc phân công";
    let below;
    if (m.kind !== "message") below = [h("span", { class: "about" }, shortId(m.taskId) + (m.revision ? ", bản " + m.revision : "")), outcome(m)];
    else if (m.state === "sending") below = chip("queued", "Đang gửi");
    else if (receipts) {
      const about = "Góp ý cho " + shortId(m.taskId), who = Object.entries(receipts), name = (id) => (id === "any" ? "vai chạy kế tiếp" : roleName(id));
      const each = who.map(([id, state]) => name(id) + { pending: " chờ nhận", delivered: " đã nhận", applied: " đã áp dụng" }[state]).join(", ");
      below = m.state === "failed" ? [chip("failed", "Lỗi"), h("span", {}, about + " chưa tới nơi: việc đã dừng.")]
        : [m.state === "pending_delivery" ? chip("queued", "Chờ nhận") : m.state === "delivered" ? chip("working", "Đã chuyển") : chip("done", "Đã áp dụng"),
          h("span", {}, who.length > 1 ? about + ": " + each : m.state === "pending_delivery" ? about + ", chuyển cho " + name(who[0][0]) + " ở bước an toàn kế tiếp" : about)];
    } else if (["received", "working"].includes(m.state)) below = [chip(m.state === "working" ? "working" : "queued", m.state === "working" ? "Đang làm" : "Chờ nhận"), h("span", {}, asked),
      action("Dừng", { action: "interrupt", taskId: m.messageId }, { "aria-label": "Dừng trả lời" })];
    else if (m.state === "failed") below = [chip("failed", "Lỗi"), ![...messages.values()].some((x) => x.replyTo === m.messageId && x.state === "failed") && h("span", {}, reasonText(m.reason)),
      !masked(m.text) && link("Soạn lại", () => rewrite(m.text))];
    const text = m.text || (m.kind === "approval" ? "Duyệt việc " : "Từ chối việc ") + shortId(m.taskId) + ".";
    return h("article", { class: "msg user", "aria-label": boss + " lúc " + time(m.time) }, head(boss, m.time),
      m.replyTo && m.kind === "message" && messages.get(m.replyTo)?.author !== "user" && messages.has(m.replyTo) ? h("p", { class: "quoted" }, "Trả lời " + roleName(messages.get(m.replyTo).author)) : null,
      rich(text, m.mentions), below && foot(below));
  }
  // The decision Sếp took on an approval, and what an earlier version became since.
  const later = (m, match) => sorted().find((x) => x.taskId === m.taskId && x.order > m.order && match(x));
  const moved = (m) => later(m, (x) => x.approvalId || x.state === "failed");
  function outcome({ kind, ...m }) {
    if (kind === "approval") return chip("approved", "Đã duyệt");
    if (kind === "rejection") return chip("rejected", "Đã từ chối");
    return moved(m) ? chip("rejected", "Đã trả lại để sửa") : chip("revising", "Đang sửa theo ý " + boss);
  }
  // Work goes on, or asks for the next kind of approval, only after this one was given.
  const ranOn = (m) => later(m, (x) => x.kind === "status" && (x.gate || x.state !== "failed") && (!x.approvalId || x.stage !== m.stage));
  const decisionOn = (m) => later(m, (x) => decisions.includes(x.kind) && (m.revision === undefined || x.revision === m.revision));
  // Everything later messages change about how this one looks.
  const decided = (m) => { const by = m.approvalId ? decisionOn(m) : m; return [by?.messageId, !!(by && moved(by)), !!ranOn(m)]; };
  function approval(m) {
    const open = m.state === "awaiting_approval", decision = !open && decisionOn(m);
    const which = m.revision ? "Bản " + m.revision : "Bản này";
    return card(m, [h("p", { class: "about" }, asks[m.stage ?? "start"]), foot(task(m.taskId), open ? [chip("review", "Chờ duyệt"), link("Xem và duyệt", () => openReview(m.approvalId))]
      : [decision ? outcome(decision) : ranOn(m) ? chip("approved", "Đã duyệt") : chip("rejected", "Đã xử lý"), decision?.kind === "revision_request" ? h("span", {}, which + " hết hiệu lực duyệt") : decision?.kind === "rejection" ? h("span", {}, which + " đã đóng") : null])], { cls: "approval", meta: "" });
  }
  function stopped(m, title, again, parts) {
    const why = reasonText(m.reason, m.runtime), whole = why.endsWith("."); // Some reasons are a label, others already say what to do.
    const hint = m.reason === "login_required" && !openConnections ? (narrow ? "Nới rộng cửa sổ này" : "Mở Agent Studio trên máy tính") + ", vào Kết nối, đăng nhập lại" + (m.runtime ? " " + runtimeNames[m.runtime] : "") + ". Xong thì Sếp " + again + "."
      : m.reason === "login_required" ? "Không tự chuyển công cụ vì đây không phải lỗi hết hạn mức. Đăng nhập lại ở Kết nối rồi " + again + "."
      : whole ? why : again[0].toUpperCase() + again.slice(1) + (connectionFaults.includes(m.reason) ? " sau khi xử lý ở Kết nối" + (openConnections ? "." : narrow ? " (nới rộng cửa sổ này)." : " trên máy tính.") : " nếu vẫn cần.");
    // The advice of the job as it is now counts more than what the message was given when the job stopped.
    return report("error", "circle-alert", title + (whole || !why ? "" : ": " + why), m.time, !parts.help && (m.text || whole || !parts.acts.length) && h("p", {}, m.text || hint), parts.texts.filter((text) => parts.help || text !== m.text).map(line),
      foot(m.taskId && task(m.taskId), chip("failed", "Lỗi"), fix(m.reason), parts.acts));
  }
  function wait(m) {
    const who = roleName(m.author) + " chờ " + runtimeNames[m.runtime], attempt = /lần (\d+\/\d+)/.exec(m.text)?.[1];
    const waiting = m.state === "working" && m.waitUntil > m.time, total = Math.ceil((m.waitUntil - m.time) / 1000);
    return report("wait", "hourglass", who + " (429 tạm thời)", m.time, h("p", {}, task(m.taskId), " " + (attempt ? "Lần thử " + attempt : "Thử lại") + (waiting ? ", thử lại sau " : ", đã chờ xong."),
      waiting && h("span", { class: "countdown mono", "aria-live": "off", "data-until": m.waitUntil })),
    waiting && h("div", { class: "bar", role: "progressbar", "aria-label": "Thời gian chờ còn lại", "aria-valuemin": "0", "aria-valuemax": total, "aria-valuenow": total, "data-until": m.waitUntil }, h("span")));
  }
  function tick(within = log) {
    for (const node of within.querySelectorAll("[data-until]")) {
      const left = Math.max(0, Math.ceil((node.dataset.until - Date.now()) / 1000));
      if (node.role !== "progressbar") { node.textContent = countdown(left * 1000); continue; }
      node.setAttribute("aria-valuenow", left);
      node.firstChild.style.transform = `scaleX(${Math.min(1, left / node.ariaValueMax)})`;
    }
  }
  const none = { texts: [], acts: [] };
  // parts: what Sếp can do about the current job, shown on the message this is about.
  function render(m, parts = none) {
    if (m.author === "user") return fromBoss(m);
    const tokens = m.tokens !== undefined && h("span", { class: "mono" }, number.format(m.tokens) + " token");
    if (m.kind === "reply") {
      if (m.state === "failed") return stopped(m, roleName(m.author) + " dừng", "gửi lại tin", parts);
      if (m.state !== "done") return card(m, foot(chip(m.state === "working" ? "working" : "queued", m.state === "working" ? "Đang trả lời" : "Chờ nhận")));
      return card(m, [rich(m.text), tokens && foot(tokens)], { answer: true });
    }
    if (m.kind === "assignment") {
      const state = m.reason === "cancelled" ? chip("rejected", "Đã huỷ") : m.work !== "task" ? null
        : { queued: chip("queued", "Chờ nhận"), working: chip("working", "Đang lập đề xuất"), delivered: chip("working", "Đã nhận việc"), failed: chip("failed", "Lỗi") }[m.state];
      return card(m, [rich(m.text, m.mentions), parts.texts.map(line), (state || m.taskId) && foot(m.taskId && task(m.taskId), state, m.state === "failed" && m.reason !== "cancelled" && h("span", {}, reasonText(m.reason)),
        m.work === "task" && m.state === "queued" && action("Bỏ việc này", { action: "cancel", taskId: m.taskId }), parts.acts)], { answer: m.work === "task" && openJob(m.taskId) });
    }
    if (m.kind === "failover") {
      const from = runtimeNames[m.previousRuntime], to = runtimeNames[m.runtime];
      return report("failover", "arrow-right-left", from + (m.reason === "quota_exhausted" ? " hết hạn mức" : " bị giới hạn tạm thời nhiều lần") + ", chuyển " + roleName(m.author) + " sang " + to, m.time,
        h("p", {}, task(m.taskId), " " + from + " sang " + to), h("p", {}, "Chạy lại trọn bước từ cùng gói việc, không dùng phần sửa của lượt lỗi."));
    }
    if (m.kind === "wait") return wait(m);
    if (m.kind === "status" && m.approvalId) return approval(m);
    if (m.gate) return report(m.gate === "PASS" ? "good" : "error", m.gate === "PASS" ? "shield" : "circle-alert", m.text, m.time, parts.texts.map(line), foot(task(m.taskId), chip(m.gate === "PASS" ? "done" : "failed", m.gate === "PASS" ? "Kết quả" : "Lỗi"), parts.acts));
    if (m.kind === "status") {
      if (m.state === "failed") return stopped(m, roleName(m.author) + " dừng việc", "giao lại việc", parts);
      return card(m, [m.text ? rich(m.text) : null, foot(chip(m.state === "working" ? "working" : "done", m.state === "working" ? "Đang làm" : "Kết quả"), task(m.taskId), tokens, parts.acts)], { answer: openJob(m.taskId) });
    }
    // A question back from an agent is answered like any other message.
    return report("notice", "message-square", roleName(m.author) + " báo", m.time, h("p", {}, m.text),
      (m.reason === "choose_task" || m.reason === "queue_paused" || fix(m.reason)) && foot(m.reason === "choose_task" && answerLink(m), m.reason === "queue_paused" && action("Tiếp tục hàng đợi", { action: "resume-queue" }), fix(m.reason)));
  }

  // ---- The current job --------------------------------------------------------------------------------------------
  // What the answer to a command said about the stopped job; /api/job only knows the reason.
  let advice = {};
  const hints = { gate_failed: "Chi tiết trong .team/gate-report.json. Hủy task (tệp được giữ nguyên) rồi giao việc mới để sửa; Tiếp tục chỉ chạy lại gate trên đúng nội dung hiện tại." };
  const line = (text) => (text instanceof Node ? text : h("p", {}, text));
  function jobParts() {
    const { status, taskId } = job, texts = [], acts = [], intake = job.stage === "intake", reason = job.reason ?? job.error;
    const act = (text, body, attrs) => acts.push(action(text, body, attrs));
    if (status === "running") act("Ngắt công việc", { action: "interrupt", ...(taskId ? { taskId } : {}) });
    if (status !== "blocked") return { texts, acts, reason };
    const fixable = !!job.approvalId && reason === "gate_failed" && !!job.decisions?.includes("revise");
    texts.push(...failedView(job.failedTests));
    const help = job.help ?? (fixable ? "Bấm “Cần sửa” để ghi ý và sửa tiếp trong việc này, hoặc hủy task. Chi tiết trong .team/gate-report.json."
      : (advice.taskId === taskId ? advice.help : undefined) ?? hints[reason]);
    if (fixable) acts.push(h("button", { class: "primary", onclick: () => openReview(job.approvalId, "revise") }, "Cần sửa"));
    if (help) texts.push(help);
    if (job.attempts?.length) texts.push("Đã thử: " + job.attempts.map((a) => runtimeNames[a.runtime] + " (" + problemText(a.reason) + ")").join(", ") + ".");
    if (!job.canCancel) texts.push(intake ? "Chưa xác nhận cây tiến trình đã dừng." : "Chưa xác nhận tiến trình đã dừng.");
    else if (intake) texts.push(job.projectChanged ? "Dự án đã thay đổi từ lúc gửi việc. Hủy chỉ bỏ yêu cầu đang chờ, giữ nguyên mọi tệp." : "Đã đối chiếu tệp dự án. Hủy chỉ bỏ yêu cầu đang chờ.");
    else {
      if (job.cancelOnly) texts.push("Mã dự án đã thay đổi nên Sếp chỉ có thể hủy task này. Sau khi hủy, Sếp có thể giao việc mới.");
      else if (job.projectChanged) texts.push("Dự án đã thay đổi từ lúc duyệt nên không thể tiếp tục. Hủy task để giữ nguyên tệp rồi giao việc mới.");
      else if (!job.approvalId) { // Continuing is left to the computer (AC-REM-05).
        if (openConnections) act("Tiếp tục sau đối chiếu", { action: "resume", runId: job.runId });
        else texts.push("Muốn chạy tiếp việc này thì Sếp " + (narrow ? "nới rộng cửa sổ này." : "làm trên máy tính."));
      }
      texts.push("Hủy chỉ kết thúc yêu cầu đang chờ và giữ nguyên mọi tệp dự án.");
    }
    // A stopped job can still wait for new words or a refusal.
    if (job.approvalId) acts.push(link("Xem và quyết định", () => openReview(job.approvalId)));
    if (job.canCancel && job.cancelId) act(intake ? "Hủy yêu cầu bị ngắt" : "Hủy task", { action: intake ? "cancel-intake" : "cancel", taskId, cancelId: job.cancelId });
    if (!job.canCancel) acts.push(link("Đối chiếu lại", () => recheck()));
    return { texts, acts, reason, help };
  }
  // The message the current job is about, if there is one on the page.
  function jobMessage(all) {
    const states = { running: ["working"], blocked: ["failed"], approval_required: ["awaiting_approval"] }[job.status];
    return states && all.findLast((m) => m.taskId === job.taskId && m.author !== "user" && ["status", "assignment"].includes(m.kind) && states.includes(m.state) && (job.status !== "approval_required" || m.approvalId === job.approvalId));
  }
  function jobRow() {
    const { status, taskId } = job, { texts, acts, reason } = jobParts(), about = taskId && task(taskId), lines = texts.map(line);
    if (status === "unknown") return report("error", "circle-alert", "Không đọc được trạng thái công việc.", null, foot(link("Kiểm tra trạng thái", () => recheck())));
    if (status === "running") return report("notice", "play", job.stage === "intake" ? "Đang lập đề xuất…" : "Đang làm việc", null, foot(about, chip("working", "Đang làm"), acts));
    if (status === "approval_required") return approval({ author: "lead", taskId, approvalId: job.approvalId, stage: job.stage, revision: job.revision, state: "awaiting_approval", time: job.at ?? Date.now() });
    return report("error", "circle-alert", "Việc đang dừng", null, reason && h("p", {}, reasonText(reason, failedTool(job))), lines, foot(about, chip("failed", "Lỗi"), fix(reason), acts));
  }
  // The messages and the status arrive apart. When the messages know better, the status waits for its next reading.
  const behind = (all) => all.some((m) => m.approvalId && m.taskId === job.taskId && (m.state === "awaiting_approval" ? job.status === "running" : m.approvalId === job.approvalId && job.status === "approval_required"));
  const queuePaused = (all) => job.queue?.paused && !all.some((m) => m.reason === "queue_paused");

  // ---- Drawing ----------------------------------------------------------------------------------------------------
  let shown = new Map(), pinned = true;
  const blank = (title, text, ...more) => h("div", { class: "empty" }, icon("message-square"), h("h2", {}, title), h("p", {}, text), more);
  // Only what changed is made anew, so a screen reader hears each message once and a focused button stays.
  function draw() {
    const wanted = new Map(), all = sorted(), current = jobMessage(all), parts = JSON.stringify(jobKey()), focused = log.contains(document.activeElement) && document.activeElement.className;
    const put = (id, key, make) => {
      const old = shown.get(id), node = old?.key === key ? old.node : make();
      wanted.set(id, { key, node, fresh: node !== old?.node, old: old?.node });
    };
    if (!project) put("blank", "none", () => (!pickProject ? blank("Chưa có dự án nào", narrow ? "Nới rộng cửa sổ này để chọn hoặc tạo dự án." : "Mở Agent Studio trên máy tính để chọn hoặc tạo dự án, rồi mở lại trang này.")
      : blank("Chưa chọn dự án", "Chọn hoặc tạo dự án ở đầu trang rồi nhắn Trưởng phòng để giao việc.", h("button", { class: "primary", onclick: () => pickProject() }, "Chọn dự án"))));
    else if (loading && !all.length) put("loading", "", () => h("p", { class: "muted", role: "status" }, "Đang tải tin nhắn"));
    if (project && hasMore) put("older", "more" + all[0]?.order, () => h("button", { class: "older", onclick: older }, "Tải tin cũ hơn"));
    else if (paged) put("older", "end", () => h("p", { class: "older" }, "Đã tải hết tin cũ"));
    let last;
    for (const m of all) {
      if (day(m.time) !== last) put("day" + (last = day(m.time)), dayName(m.time), () => h("div", { class: "divider", role: "separator" }, h("span", {}, dayName(m.time))));
      const own = m === current ? parts : "", chosen = m.approvalId || decisions.includes(m.kind) ? decided(m) : "";
      put(m.messageId, [m.seq, openJob(m.taskId), own, chosen, m.replyTo && messages.has(m.replyTo)].join(), () => {
        const { texts, acts, reason, help } = own ? jobParts() : none;
        return render(m, own ? { texts: reason && reason !== m.reason ? [reasonText(reason, failedTool(job)), ...texts] : texts, acts, help } : none);
      });
    }
    // Older than the messages on the page, but Sếp can still drop it.
    for (const { taskId, role, goal } of waiting()) if (!all.some((m) => m.taskId === taskId && m.work === "task"))
      put("queued" + taskId, goal, () => report("notice", "hourglass", "Việc đang xếp hàng", null, h("p", {}, roleName(role) + ": " + goal), foot(task(taskId), chip("queued", "Chờ nhận"), action("Bỏ việc này", { action: "cancel", taskId }))));
    if (project && failure) put("failure", failure, () => report("error", "circle-alert", "Không tải được tin nhắn", null, h("p", {}, failure), foot(link("Thử lại", () => read(version)))));
    if (sending && !all.some((m) => m.clientMessageId === sending.clientMessageId)) put("sending", sending.clientMessageId, () => fromBoss(sending));
    if (project && !current && !behind(all) && ["unknown", "running", "blocked", "approval_required"].includes(job.status) && (job.status !== "approval_required" || job.approvalId)) put("job", parts, jobRow);
    if (queuePaused(all)) put("queue", "", () => report("notice", "message-square", "Hàng đợi đang tạm dừng", null, foot(action("Tiếp tục hàng đợi", { action: "resume-queue" }))));
    if (project && !wanted.size) put("blank", project.name, () => blank("Chưa có tin nào trong " + project.name, "Sếp nhắn Trưởng phòng để giao việc. Muốn hỏi thẳng một vai trò thì gõ @ rồi chọn tên."));

    const nodes = [...wanted.values()], stay = new Set(nodes.map(({ node }) => node));
    log.setAttribute("aria-busy", String(loading));
    let refocus;
    for (const { node, fresh, old } of nodes) if (fresh && old?.contains(document.activeElement)) refocus = [...node.querySelectorAll("button")].find((b) => b.className === focused) ?? log;
    for (const node of [...log.childNodes]) if (!stay.has(node)) node.remove();
    let at = log.firstChild;
    for (const { node } of nodes) if (node === at) at = at.nextSibling; else log.insertBefore(node, at);
    shown = wanted;
    if (focused !== false && !log.contains(document.activeElement)) (refocus ?? log).focus({ preventScroll: true });
    if (nodes.some(({ fresh }) => fresh)) { tick(); icons(); }
    if (pinned) toEnd();
  }
  const jobKey = () => [job.status, job.stage, job.taskId, job.runId, job.reason, job.error, job.attempts, job.canCancel, job.cancelId, job.approvalId, job.revision, job.cancelOnly, job.projectChanged, job.queue?.paused, job.help, job.failedTests, job.decisions, advice.help, waiting().map(({ taskId }) => taskId)];
  const toEnd = () => { log.scrollTop = log.scrollHeight; };
  log.onscroll = () => { pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 40; };
  new ResizeObserver(() => { if (pinned) toEnd(); }).observe(log);
  setInterval(() => { if (!document.hidden) tick(); }, 1000);
  let inSight = true, unread = 0;
  new IntersectionObserver((entries) => {
    inSight = entries.at(-1).isIntersecting;
    if (inSight && unread) onUnread(unread = 0);
  }).observe(root);

  // ---- Writing ----------------------------------------------------------------------------------------------------
  const storeKey = (id = project.id) => "studio-draft:" + id;
  // null, or { text, id, replyTo, failed }: failed says why these words did not go out.
  function readDraft(projectId) {
    try { return JSON.parse(vault.get(storeKey(projectId))); } catch { return null; }
  }
  function store() {
    const text = sending ? sending.text : draft.value;
    if ((text || saved.replyTo) && (!sending || saved.id)) vault.set(storeKey(), JSON.stringify({ text, ...saved }));
    else vault.remove(storeKey());
  }
  function restore() {
    const { text, id, replyTo, failed } = readDraft(project.id) ?? {};
    saved = { id, replyTo, failed };
    fill(typeof text === "string" ? text : "");
    say(typeof failed === "string" ? failed : "");
  }
  function drawContext() {
    const m = messages.get(saved.replyTo), comment = openJob(m?.taskId);
    context.hidden = !saved.replyTo;
    if (!saved.replyTo) return context.replaceChildren();
    context.replaceChildren(h("div", {}, h("b", {}, "Trả lời " + (m ? roleName(m.author) : "một tin cũ")), comment ? h("p", {}, "Góp ý cho việc " + shortId(m.taskId) + ", không tạo việc mới") : m?.text ? h("p", { class: "snippet" }, m.text) : null),
      h("button", { "aria-label": "Bỏ trả lời", title: "Bỏ trả lời", onclick: () => { quote(undefined); } }, icon("x")));
    icons();
  }
  function quote(messageId) {
    saved = { replyTo: messageId };
    store(); drawContext();
    draft.focus();
  }
  function rewrite(text) {
    if (draft.value.trim()) return say("Ô soạn đang có nội dung khác. Sếp gửi hoặc xoá phần đó trước.");
    fill(text); saved = {};
    store(); draft.focus();
  }
  function refusal(text) {
    const { valid, invalid, inactive } = parseMentions(text);
    if (!text.trim()) return "Tin nhắn đang trống.";
    if (tooLong(text)) return tooLong(text);
    if (invalid.length) return refusals.invalid_mention({ tags: invalid });
    if (inactive.length) return refusals.role_inactive({ roles: inactive });
    return valid.length > maxMentions ? refusals.too_many_mentions() : "";
  }
  async function send() {
    const text = draft.value, refused = barred || refusal(text), mine = version;
    if (sending || !project) return;
    say(refused);
    if (refused) return draft.focus();
    saved.id ??= crypto.randomUUID();
    const { id: clientMessageId, replyTo } = saved;
    sending = { messageId: "sending", clientMessageId, author: "user", kind: "message", state: "sending", text, replyTo, mentions: parseMentions(text).valid, time: Date.now() };
    store(); // Kept until the server has it, so a crash or a reload loses nothing.
    closeList();
    fill(""); draft.readOnly = true; context.hidden = true; pinned = true;
    draw();
    const target = project.id, here = () => project?.id === target;
    let failed, stored;
    try { stored = await transport.send({ projectId: target, clientMessageId, text, ...(replyTo ? { replyTo } : {}) }); } catch (error) { failed = error; }
    if (mine === version) { sending = null; draft.readOnly = false; }
    if (!failed) {
      if (here()) onMessage(stored); else if (readDraft(target)?.id === clientMessageId) vault.remove(storeKey(target));
    } else if (![...messages.values()].some((m) => m.clientMessageId === clientMessageId)) {
      const again = { id: failed.code === "message_conflict" ? undefined : clientMessageId, replyTo, failed: refusals[failed.code]?.(failed.details ?? {})
        ?? (failed.away ? "Tin này chưa gửi được vì mất kết nối với Studio. Khi Studio chạy lại thì bấm Gửi." : failed.message) };
      // Told where the message was written, also when Sếp is in another project by now.
      if (!here()) { if (readDraft(target)?.id === clientMessageId) vault.set(storeKey(target), JSON.stringify({ text, ...again })); } else {
        if (mine === version) fill(text);
        if (mine === version || saved.id === clientMessageId) saved = again;
        say(again.failed);
      }
    }
    if (here()) { store(); drawContext(); draw(); }
  }

  // ---- The list after @ -------------------------------------------------------------------------------------------
  let options = [], active = -1, token = null, caret = 0;
  function openList() {
    const before = draft.value.slice(0, draft.selectionStart), found = /(?:^|\s)@([\p{L}\p{N}\p{M}-]*)$/u.exec(before), words = found && fold(found[1]);
    if (!found) return closeList();
    token = before.length - found[1].length - 1; caret = before.length;
    options = roles.filter((r) => !words || [r.tag, fold(r.label), fold(r.vi)].some((name) => name.includes(words)));
    // Nothing typed yet: the agents that are not in use share one line.
    const idle = words ? [] : options.filter((r) => !r.active);
    options = options.filter((r) => !idle.includes(r));
    if (!options.length) return closeList();
    list.replaceChildren(...options.map((r) => h("div", { role: "option", id: "option-" + r.id, class: "option", "aria-selected": "false", "aria-disabled": r.active ? undefined : "true",
      onmousedown: () => { if (r.active) choose(r); } }, avatar(r.id), h("span", { class: "who" }, h("b", {}, r.label), h("small", {}, r.active ? r.vi : "Chưa dùng trong Studio")), h("span", { class: "tag mono" }, "@" + r.tag))),
    ...(idle.length ? [h("div", { role: "option", class: "option idle", "aria-selected": "false", "aria-disabled": "true" }, h("span", { class: "who" }, h("b", {}, names(idle.map(({ id }) => id))), h("small", {}, "Chưa dùng trong Studio")))] : []));
    list.hidden = false;
    list.tabIndex = list.scrollHeight > list.clientHeight + 1 ? 0 : -1;
    move(options.findIndex((r) => r.active));
  }
  function move(to) {
    active = to;
    options.forEach((r, i) => list.children[i].setAttribute("aria-selected", String(i === to)));
    if (to < 0) return draft.removeAttribute("aria-activedescendant");
    draft.setAttribute("aria-activedescendant", "option-" + options[to].id);
    list.children[to].scrollIntoView({ block: "nearest" });
  }
  function step(by) {
    for (let i = active, n = 0; n < options.length; n++) {
      i = (i + by + options.length) % options.length;
      if (options[i].active) return move(i);
    }
  }
  function closeList() { list.hidden = true; active = -1; draft.removeAttribute("aria-activedescendant"); }
  function choose(r) {
    // The whole word goes, also the part behind the cursor, and the space after it.
    const rest = /^[\p{L}\p{N}\p{M}-]*[^\S\n]?/u.exec(draft.value.slice(draft.selectionStart))[0].length;
    draft.setRangeText("@" + r.tag + " ", token, draft.selectionStart + rest, "end");
    closeList(); draft.focus(); edited();
  }
  function edited() { fill(); saved = { replyTo: saved.replyTo }; say(tooLong(draft.value)); store(); }
  draft.oninput = () => { edited(); openList(); };
  draft.onclick = openList;
  draft.onblur = closeList;
  // The list belongs to the word before the cursor, so it follows the cursor while it is open.
  const follow = () => { if (!list.hidden && draft.selectionStart !== caret) openList(); };
  draft.onkeyup = follow;
  draft.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return; // Safari ends a composed word with this code only.
    follow();
    const keys = list.hidden ? {} : { ArrowDown: () => step(1), ArrowUp: () => step(-1), Escape: closeList, ...(active >= 0 ? { Enter: () => choose(options[active]), Tab: () => choose(options[active]) } : {}) };
    const act = Object.hasOwn(keys, e.key) ? keys[e.key] : e.key === "Enter" && !e.shiftKey && enterSends ? send : null;
    if (!act) return;
    e.preventDefault();
    act();
  };

  return {
    // { id, name }, or null while no project is chosen. Opening the same project again only brings it up to date.
    async open(next) {
      const mine = ++version, same = next && next.id === project?.id;
      if (sending && same) fill(sending.text); // Taken out of the box again as soon as it is known to have arrived.
      project = next; sending = null; failure = ""; loading = false;
      if (!same) { messages = new Map(); shown = new Map(); hasMore = paged = false; job = {}; pinned = true; say(""); if (unread) onUnread(unread = 0); }
      closeList();
      draft.readOnly = false;
      draft.disabled = sendButton.disabled = !next;
      log.setAttribute("aria-label", next ? "Tin nhắn của dự án " + next.name : "Tin nhắn");
      if (next && !same) restore(); else if (!next) { fill(""); saved = {}; }
      if (!next) { drawContext(); return draw(); }
      await read(mine);
      if (mine === version) drawContext();
    },
    // The last answer of /api/job; { status: "unknown" } when it could not be read.
    setJob(next) {
      const before = JSON.stringify(jobKey());
      job = next;
      if (job.taskId && (job.taskId !== advice.taskId || !["blocked", "unknown"].includes(job.status))) advice = {};
      if (before !== JSON.stringify(jobKey())) { draw(); drawContext(); }
    },
    // Nothing is sent and no job is touched while there is a reason; "" ends it.
    block(reason) {
      if (barred && problem.textContent === barred) say(reason);
      barred = reason;
      sendButton.setAttribute("aria-disabled", String(!!reason));
    },
    // Guidance for the job that has just stopped; false when it is not the one shown.
    advise(taskId, help) {
      if (job.status !== "blocked" || !taskId || job.taskId !== taskId) return false;
      advice = { taskId, help };
      draw();
      return true;
    },
    find: (messageId) => messages.get(messageId),
    // The words Sếp sent back with earlier versions of a job, oldest first.
    requests: (taskId) => sorted().filter((m) => m.kind === "revision_request" && m.taskId === taskId),
    focus: () => draft.focus({ preventScroll: true }),
  };
}
