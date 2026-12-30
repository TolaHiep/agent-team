// What each agent is doing, as pure functions over the events and /api/job. The Chi tiết tab, Kết nối and Lịch sử
// share them, with the words and small building blocks they all show. Text from events only becomes text nodes.
import { roles } from "./roster.mjs";

// In the order the pages list them.
export const runtimeNames = { claude: "Claude Code", codex: "Codex", agy: "Antigravity" };
const apiUnreachable = "Không gọi được địa chỉ API mà công cụ đang dùng, hoặc API báo lỗi máy chủ. Kiểm tra mạng và chương trình giữ địa chỉ đó trên máy, rồi chạy lại.";
const configInvalid = "Cấu hình riêng của công cụ trên máy thiếu model, sai địa chỉ API, khoá bị từ chối hoặc nằm trong địa chỉ. Sửa ~/.claude/settings.json (Claude Code) hoặc ~/.codex/config.toml (Codex), rồi bấm Kiểm tra lại. Khoá phải ở trường khoá hoặc header; khoá lấy từ biến môi trường của Windows mà vừa đổi thì dừng Studio rồi mở lại.";
export const reasons = {
  missing_cli: "Chưa tìm thấy CLI",
  login_required: "Cần đăng nhập",
  quota_exhausted: "Hết hạn mức",
  rate_limited: "Bị giới hạn tạm thời",
  fallback_unavailable: "Không còn công cụ nào chạy được bước này. Kiểm tra trang Kết nối rồi bấm Tiếp tục sau đối chiếu.",
  revision_limit: "Reviewer đã trả sửa hết số vòng cho phép, cần Sếp xem lại.",
  budget_exhausted: "Đã chạm giới hạn token. Tăng hoặc xoá giới hạn trong Chi tiết rồi tiếp tục.",
  budget_required: "Việc cũ thiếu giới hạn token. Nay không còn bắt buộc, Sếp giao lại là được.",
  budget_unverifiable: "Trần không kiểm được đầy đủ vì có lượt chưa đo được token.",
  timeout: "Quá thời gian",
  stream_error: "Lỗi luồng",
  interrupted: "Đã ngắt",
  permission_denied: "Chưa đủ quyền hoặc cấu hình",
  answer_rejected: "Kết quả của agent bị từ chối",
  approval_mode_changed: "Mức duyệt vừa đổi nên chưa có gì được duyệt. Xem lại rồi bấm lại.",
  gate_place_changed: "Nơi chạy gate vừa đổi nên chưa có gì được duyệt. Xem lại rồi bấm lại.",
  review_changes: "Reviewer yêu cầu sửa",
  gate_failed: "Gate chưa đạt",
  gate_dependencies: "Thư viện của dự án chưa dùng được trong gate",
  journal_damaged: "Nhật ký dự án có dòng bị hỏng",
  approval_required: "Cần Sếp duyệt",
  approval_stale: "Bản này đã được quyết định ở nơi khác.",
  request_conflict: "Mã yêu cầu này đã dùng cho một quyết định khác. Mở lại bản duyệt rồi quyết định.",
  reconciling: "Studio đang đối chiếu tiến trình của lượt trước. Sếp thử lại sau vài giây.",
  task_starting: "Việc vừa rời hàng đợi và đang khởi động. Sếp thử lại sau vài giây.",
  unmeasured: "Chưa đo",
  api_unreachable: apiUnreachable,
  cli_config_invalid: configInvalid,
  model_capability_required: "Danh mục AGY chưa xác minh được model đủ năng lực cho việc lập trình này.",
  model_catalog_required: "CLI chưa cung cấp danh mục model có thể xác minh; chưa thể giao việc.",
  project_changed: "Nội dung dự án đã thay đổi từ lúc duyệt. Hủy task để giữ nguyên tệp rồi giao việc mới.",
  project_moved: "Thư mục dự án đã bị đổi tên, di chuyển hoặc thay thế. Hãy chọn lại qua hộp thoại Windows.",
  gate_inputs_changed: "Tệp kiểm thử hoặc cấu hình chạy test đã duyệt bị sửa (hoặc có đề xuất sửa) nên Studio từ chối. Khôi phục tệp hoặc huỷ task rồi giao việc mới.",
  gate_config_invalid: "Cấu hình gate đã duyệt thiếu hoặc khai đường dẫn kết quả ra ngoài dự án. Sửa qua bước duyệt yêu cầu rồi giao lại.",
  tool_isolation_unavailable: "Codex trên máy chưa khoá được công cụ hoặc sandbox nên Studio không giao việc cho Codex. Cập nhật Codex rồi kiểm tra lại kết nối.",
  codex_unified_exec: "Codex còn chạy lệnh chỉ đọc được trên máy.",
  agy_web_search: "Một phần nội dung dự án có thể nằm trong câu tìm kiếm. Studio không tắt được.",
  project_busy: "Dự án đang được sử dụng bởi một lượt việc khác.",
  symlink_unsupported: "Dự án có liên kết tệp chưa được hỗ trợ. Hãy kiểm tra phạm vi dự án.",
  no_model_candidate: "Không có model phù hợp trong danh mục được phép.",
  operation_failed: "Không thể hoàn tất thao tác. Hãy kiểm tra quyền truy cập, dung lượng đĩa và nhật ký Studio.",
  config_unavailable: "Chưa kiểm được cấu hình CLI và Docker trên máy (quá thời gian hoặc lỗi). Bấm Kiểm tra lại ở trang Kết nối; chi tiết trong logs/studio.log.",
  project_exists: "Tên dự án đã tồn tại. Chọn tên khác để giữ dữ liệu hiện có.",
  project_protected: "Không dùng được thư mục này vì đó là thư mục của xưởng, của Studio, hoặc thư mục đang chứa chúng. Hãy chọn thẳng thư mục dự án.",
  project_name_invalid: "Tên dự án chưa dùng được. Tên có 1 đến 80 ký tự, chỉ gồm chữ, số, dấu cách, - và _, không kết thúc bằng dấu cách và không trùng tên riêng của Windows như CON.",
  picker_open: "Hộp chọn thư mục của Windows đang mở. Chọn thư mục hoặc đóng hộp đó rồi thử lại.",
  picker_timeout: "Hộp chọn thư mục đã đóng vì quá 5 phút chưa chọn. Bấm lại để mở hộp mới.",
  picker_unavailable: "Không mở được hộp chọn thư mục của Windows. Hãy thử lại. Vẫn lỗi thì dừng Studio rồi mở lại từ Desktop.",
  browser_denied: "Sếp đã chọn Không hoặc đóng hộp hỏi nên trình duyệt này chưa vào được.",
  browser_timeout: "Quá 60 giây chưa chọn nên hộp hỏi đã đóng.",
  browser_resting: "Vừa có một lần hỏi không được cho phép nên Studio tạm nghỉ.",
  browser_ask_open: "Đang có hộp hỏi của nơi khác, không phải của trang này. Hãy chọn Không ở hộp đó rồi bấm lại.",
  browser_unavailable: "Không mở được hộp hỏi của Windows. Nhấp đúp lối tắt Agent Studio trên Desktop để vào.",
  // Only in histories written before 24/12/2026.
  router_error: apiUnreachable,
  router_config_invalid: configInvalid,
  routes_invalid: "Tệp cài đặt cũ routes.json bị hỏng. Studio không còn dùng tệp này, Sếp chạy lại là được.",
};
export function reasonText(code, runtime) {
  const text = code ? reasons[code] ?? reasons.operation_failed : "";
  return code === "api_unreachable" && runtimeNames[runtime] ? text.replace("công cụ", runtimeNames[runtime]) : text;
}
// The tool an error is about, when an answer of the server says which ones were tried.
export const failedTool = ({ error, reason = error, attempts }) => attempts?.find((tried) => tried.reason === reason)?.runtime;
// Why a job stopped: the reason, then the help of the server. A reason that is a whole sentence only says in general what the
// help says about this job, so the help takes its place.
export function stopReasons(job, runtime = failedTool(job)) {
  const reason = reasonText(job.error ?? job.reason, runtime);
  return [!(job.help && reason.endsWith(".")) && reason, job.help].filter(Boolean);
}
// Decides whether Antigravity may take the work, so it is shown wherever the user approves or limits it.
export const riskText = (risk) => ({ low: "Thấp", medium: "Vừa", high: "Cao" })[risk];
export const roleName = (id) => roles.find((role) => role.id === id)?.label ?? id ?? "";
export const number = new Intl.NumberFormat("vi-VN");
export const time = (at) => new Date(at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
// Task ids are UUIDs in real runs; the first block is enough to tell tasks apart on screen.
export const shortId = (id) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id ?? "") ? id.slice(0, 8) : id);
const pad = (n) => String(n).padStart(2, "0");
const parts = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]; };
export const elapsed = (ms) => parts(ms).map(pad).join(":");
export const countdown = (ms) => { const [h, m, s] = parts(ms); return pad(h * 60 + m) + ":" + pad(s); };
export function spell(ms) {
  const [h, m, s] = parts(ms), minutes = h * 60 + m;
  return [minutes && minutes + " phút", (s || !minutes) && s + " giây"].filter(Boolean).join(" ");
}
// Runs without a measurement are counted next to the measured tokens, never added to them.
export function tokensText({ measured, unmeasured }) {
  return [measured && "đã đo " + number.format(measured), unmeasured && "chưa đo " + unmeasured + " lượt"].filter(Boolean).join(", ") || "chưa có lượt nào";
}
// Events carry no title for a task, so its first goal stands for it.
export const taskGoal = (events, task) => events.find((e) => e.taskId === task && e.goal)?.goal;

const transfer = (e) => e.type === "handoff" || e.type === "revision";
const stops = (e) => e.type === "blocked" || e.type === "interrupted";
const passed = (e) => e.type === "gate" && e.gate === "PASS";
// A stop without an actor belongs to the agent whose run it cut off; everything else without one is for Trưởng phòng.
export function ownerOf(e, events) {
  if (e.actor || !stops(e)) return e.actor ?? "lead";
  const run = events.filter((x) => x.runId === e.runId && x.actor);
  return run.some((x) => x.type === "completed") ? "lead" : run.findLast((x) => x.type === "started")?.actor ?? "lead";
}

const stateOf = { started: "working", failover: "working", status: "working", wait: "waiting", completed: "idle", approval: "review", blocked: "failed", interrupted: "failed" };
const approvals = { spec: " yêu cầu", mockup: " thiết kế", gate: " chạy gate" };
function resultText(e, mine, runtime) {
  if (!e) return null;
  if (e.type === "completed") return e.summary ?? "Đã xong, không có tóm tắt.";
  if (e.type === "gate") return e.gate === "PASS" ? "Gate đạt" : "Gate chưa đạt";
  return (e.type === "revision" && mine.findLast((x) => x.runId === e.runId && x.summary)?.summary) || reasonText(e.reason, runtime);
}

// An answer to a chat message runs beside the job, under the id of that message; /api/job knows nothing about it.
const answering = (events) => new Set(events.filter((e) => e.source === "chat").map((e) => e.taskId));

// What an agent does now. It can answer a message while its step of the job goes on, so the newest work that is still
// open counts, else the newest work of all.
// state: idle, queued, working, waiting, review or failed. `job` is the last /api/job answer, with `at` = when it was
// asked for; without a status (Lịch sử) only the events decide. ran = null when the end of the run is unknown.
// outcome of an idle agent: done, failed, stopped (ended without a result) or passed (only handed work on).
export function agentDetails(role, { events, job = {}, now = Date.now() }) {
  const chats = answering(events), said = events.findLast((e) => e.type === "talk" && e.actor === role);
  const mine = events.filter((e) => e.type !== "talk" && (ownerOf(e, events) === role || (transfer(e) && e.recipient === role)));
  const deciding = role === "lead" && job.status === "approval_required";
  const proposing = role === "lead" && job.status === "running" && job.stage === "intake";
  const last = mine.at(-1), other = last && mine.findLast((e) => chats.has(e.taskId) !== chats.has(last.taskId));
  const tasks = (deciding || proposing) && job.taskId ? [job.taskId] : [last?.taskId, other?.taskId].filter(Boolean);
  const views = tasks.map((task) => work(role, task, mine.filter((e) => e.taskId === task), chats, { events, job, now, deciding }));
  if (proposing && !["working", "waiting"].includes(views[0]?.state))
    return { state: "working", task: job.taskId, step: "Lập đề xuất", files: [], model: null, ran: null, tokens: { measured: 0, unmeasured: 0 }, result: null, said };
  return { ...(views.find(({ state }) => state !== "idle") ?? views[0] ?? { state: deciding ? "review" : "idle", files: [], ran: null, tokens: { measured: 0, unmeasured: 0 } }), said };
}
function work(role, task, mine, chats, { events, job, now, deciding }) {
  const last = mine.at(-1), received = last && transfer(last) && last.recipient === role, chat = chats.has(task);
  let state = !last ? "review" : received ? "queued" : last.type === "gate" ? (passed(last) ? "idle" : "failed") : transfer(last) ? "idle" : stateOf[last.type];
  // Approved once for the whole work, the gate begins without an event of its own.
  const gating = !!last && job.status === "running" && job.taskId === task && (state === "review" || (role === "lead" && state === "idle" && job.stage === "gate"));
  if (gating) state = "working";
  if (deciding) state = "review";
  const cut = job.status === "blocked" && job.taskId === task && ["working", "waiting", "queued"].includes(state);
  if (cut) state = "failed";
  // One job at a time writes to a project, so a newer job proves that an older one is over. So does a status read later.
  const known = job.status && job.status !== "unknown" && !(job.at <= last?.time);
  const over = chat ? state === "failed" : !!last && !deciding && (events.some((e) => e.seq > last.seq && e.taskId !== task && !chats.has(e.taskId) && e.type !== "talk")
    || (known && (job.status === "idle" || (!!job.taskId && job.taskId !== task))));
  const finished = mine.findLast((e) => !transfer(e)), idle = over || state === "idle";
  // The last thing that happened to the work, apart from passing it on. Only a completed step or a passed gate is a result.
  const outcomeOf = () => {
    if (received || !finished) return received ? "stopped" : "passed";
    if (finished.type === "completed" || passed(finished)) return "done";
    return finished.type === "gate" || stops(finished) ? "failed" : "stopped";
  };

  const start = mine.findLastIndex((e) => e.type === "started"), started = mine[start];
  const end = mine.slice(start + 1).find((e) => ["completed", "wait", "failover"].includes(e.type) || stops(e) || (e.type === "status" && e.tokens !== undefined));
  const running = started && !end && state === "working" && !gating && !over;
  // A handoff names the runtime of the one who receives it.
  const run = mine.findLast((e) => e.runtime && (!transfer(e) || e.recipient === role));
  const runs = new Map();
  for (const e of mine) if (e.type === "started" || e.tokens !== undefined) runs.set(e.runId, e.tokens ?? runs.get(e.runId));
  if (running) runs.delete(started.runId);
  const measured = [...runs.values()].filter((tokens) => tokens !== undefined);
  const outcome = idle ? outcomeOf() : undefined;
  const result = cut ? reasonText(job.reason ?? job.error ?? "interrupted", run?.runtime) : outcome === "stopped" ? "Việc đã dừng giữa chừng, không có kết quả."
    : resultText(mine.findLast((e) => ["completed", "gate"].includes(e.type) || stops(e) || (e.type === "revision" && e.actor === role)), mine, run?.runtime);
  // Events carry no help. The one of the job belongs to the agent that failed for the same reason.
  const helped = !idle && state === "failed" && job.status === "blocked" && job.taskId === task && job.help && result === reasonText(job.error ?? job.reason, run?.runtime);
  return {
    state: idle ? "idle" : state, outcome, finished: last?.time,
    task, files: mine.findLast((e) => e.files?.length)?.files ?? [],
    step: deciding ? "Điều phối, chờ Sếp duyệt" + (approvals[job.stage] ?? "") : gating ? (job.stage === "gate" ? "Chạy gate" : "Điều phối") : started?.step,
    goal: mine.findLast((e) => e.goal)?.goal ?? taskGoal(events, task),
    runtime: run?.runtime, requestedModel: run?.requestedModel,
    model: run ? mine.findLast((e) => e.runId === run.runId && e.modelVerified)?.actualModel ?? null : null,
    switched: mine.some((e) => e.type === "failover" && e.runtime === run?.runtime),
    ran: !started ? null : end ? end.time - started.time : running ? Math.max(0, now - started.time) : null,
    since: running ? started.time : undefined,
    tokens: { measured: measured.reduce((sum, n) => sum + n, 0), unmeasured: runs.size - measured.length },
    result: helped ? stopReasons(job, run?.runtime).join(". ") : result,
    ...(!idle && state === "waiting" ? { waitUntil: last.waitUntil, attempt: last.attempt } : {}),
  };
}

// Waits and switches of runtime inside one task, oldest first.
export function taskSwitches(events, task, now = Date.now()) {
  const steps = events.filter((e) => e.taskId === task);
  return steps.filter((e) => e.type === "wait" || e.type === "failover").map((e) => {
    const from = runtimeNames[e.previousRuntime], to = runtimeNames[e.runtime];
    if (e.type === "wait") {
      const open = e.waitUntil > now && steps.findLast((x) => x.actor === e.actor && x.type !== "talk") === e;
      return { kind: "wait", time: e.time, title: roleName(e.actor) + " chờ " + to,
        text: "Giới hạn tạm thời, lần thử " + e.attempt + "/3, " + (open ? "còn " + countdown(e.waitUntil - now) : "chờ " + spell(e.waitUntil - e.time)) };
    }
    const model = steps.find((x) => x.runId === e.runId && x.modelVerified)?.actualModel;
    return { kind: "switch", time: e.time, previousRuntime: e.previousRuntime, title: roleName(e.actor) + " chuyển từ " + from + " sang " + to,
      text: from + (e.reason === "rate_limited" ? " vẫn bị giới hạn sau 3 lần thử" : " hết hạn mức") + (model ? ", model thực " + model : "") };
  });
}

const problems = { login_required: "chưa đăng nhập", api_unreachable: "không gọi được địa chỉ API", rate_limited: "bị giới hạn tạm thời nhiều lần", no_model_candidate: "không có model phù hợp", model_capability_required: "chỉ nhận việc rủi ro thấp", tool_isolation_unavailable: "sandbox không đạt", missing_cli: "chưa cài", cli_config_invalid: "chưa đúng cấu hình",
  quota_exhausted: "hết hạn mức", timeout: "kiểm tra quá thời gian", model_catalog_required: "chưa có danh mục model" };
export const problemText = (code) => problems[code] ?? "chưa sẵn sàng";
// One role's chain in the server's order: what is running, waited for, skipped, or would stop the work right now.
// checks: the last answer per runtime. low: the separate chain for easy work.
export function chainView(item, { checks, events, job, now = Date.now(), low = false }) {
  const list = (low ? item.lowDifficultyChain : item.chain) ?? [item.runtime];
  const steps = list.map((runtime) => ({ runtime, state: "idle", why: "" }));
  const mark = (runtime, state, why) => Object.assign(steps.find((s) => s.runtime === runtime) ?? {}, { state, why });
  const first = runtimeNames[list[0]];
  for (const { runtime } of steps) if (checks[runtime]?.error) mark(runtime, "skip", problemText(checks[runtime].error));
  const problem = steps[0].why;
  if (problem) steps[0].state = "stop";

  const agent = agentDetails(item.role, { events, job, now }), name = shortId(agent.task);
  // Events do not say how hard the work is; the runtime Coder tried first does.
  const begun = events.find((e) => e.taskId === agent.task && e.actor === item.role && ["started", "failover"].includes(e.type));
  const easy = !!item.lowDifficultyChain && (begun?.previousRuntime ?? begun?.runtime) === item.lowDifficultyChain[0];
  // Both orders may begin with the same tool; then both rows show the work.
  const here = (low === easy || item.chain?.[0] === item.lowDifficultyChain?.[0]) && ["waiting", "working", "failed"].includes(agent.state);
  // A runtime given up stays out for the rest of its task.
  const task = here ? agent.task : job.status && job.status !== "idle" ? job.taskId : undefined;
  const given = task ? taskSwitches(events, task, now).filter((s) => s.kind === "switch") : [];
  for (const { previousRuntime } of given) mark(previousRuntime, "skip", "đã bỏ trong " + shortId(task));
  const skipped = given.findLast((s) => list.includes(s.previousRuntime));
  const skipText = skipped && shortId(task) + " bỏ qua " + runtimeNames[skipped.previousRuntime] + " từ " + time(skipped.time) + " tới khi xong. Việc mới vẫn thử " + first + " trước.";
  if (here && agent.state === "waiting") {
    mark(agent.runtime, "wait", "giới hạn tạm thời");
    const next = steps.slice(steps.findIndex((s) => s.runtime === agent.runtime) + 1).find((s) => s.state === "idle");
    return { steps, tone: "wait", text: name + " chờ thử lại lần " + agent.attempt + "/3 (429). " + (next ? "Hết 3 lần mới chuyển sang " + runtimeNames[next.runtime] + "." : "Hết 3 lần vẫn lỗi thì dừng.") };
  }
  if (here && agent.state === "working" && agent.runtime) {
    mark(agent.runtime, "run", name);
    return { steps, tone: "run", text: skipText ?? name + " đang chạy bằng " + runtimeNames[agent.runtime] + "." };
  }
  if (here && agent.state === "failed") return { steps, tone: "stop", text: name + " đã dừng: " + agent.result };
  if (problem) return { steps, tone: "stop", text: "Việc mới sẽ dừng vì " + first + " " + problem + ". Lỗi này không tự chuyển công cụ." };
  if (!checks[list[0]]) return { steps, tone: "quiet", text: "Chưa rõ, cần kiểm tra công cụ trước." };
  return { steps, tone: "quiet", text: skipText ?? "Rảnh, việc mới bắt đầu bằng " + first + "." };
}

// Reads something again soon after it may have changed: about `ms` after the first sign, however many more follow, never
// twice at once. A command gives its sign before its work begins, so a sign shortly before a look leads to one more look.
export function paced(read, ms = 1000) {
  let timer, first = 0, last = 0, reading = false;
  function plan() { if (first && !timer && !reading) timer = setTimeout(look, Math.max(0, first + ms - performance.now())); }
  async function look() {
    const now = performance.now();
    timer = undefined;
    first = last > now - ms * 0.9 ? now : 0;
    reading = true;
    try { await read(); } catch { /* The reader has shown what went wrong. */ }
    reading = false;
    plan();
  }
  const soon = () => { last = performance.now(); first ||= last; plan(); };
  soon.cancel = () => { clearTimeout(timer); timer = undefined; first = 0; };
  return soon;
}

// Building blocks for the pages (browser only).
export function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  if (tag === "button") node.type = "button";
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false || value === null) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...kids.flat(3).filter((kid) => kid !== null && kid !== undefined && kid !== false).map((kid) => (kid instanceof Node ? kid : String(kid))));
  return node;
}
export const riskLine = (risk) => (riskText(risk) ? [h("p", { class: "risk" }, "Mức rủi ro: " + riskText(risk)),
  h("p", { class: "muted small" }, "Khi Antigravity là công cụ dự phòng của Coder hoặc UI Designer thì chỉ nhận việc rủi ro thấp.")] : []);
export const icon = (name) => h("i", { "data-lucide": name });
export const chip = (state, text) => h("span", { class: "chip", "data-state": state }, h("i", { class: "dot" }), text);
export function avatar(id) {
  const role = roles.find((item) => item.id === id);
  return h("span", { class: "avatar", "data-zone": role ? role.zone : "system", "aria-hidden": "true" }, role ? role.short : icon("shield"));
}
// The server sends ten at most. Names come from the project under test, so there can be many and they are only text.
export const failedView = (names) => (names?.length ? [h("p", { class: "about" }, (names.length === 10 ? "Ít nhất " : "") + names.length + " test trượt:"), h("ul", { class: "tests" }, names.slice(0, 10).map((name) => h("li", {}, name))),
  names.length > 10 && h("p", {}, "và " + (names.length - 10) + " test khác")].filter(Boolean) : []);

// ---- Several projects: which one was open last, and which ones wait for Sếp.
export const LAST_PROJECT = "studio-project";
const attentions = { approval: ["review", "Chờ duyệt"], blocked: ["failed", "Đã dừng"] };
export const attentionChip = ({ attention }) => (Object.hasOwn(attentions, attention ?? "") ? chip(...attentions[attention]) : null);
// The dot at the button that opens the list. The project on screen speaks for itself.
export function markOthers(opener, projects, current) {
  const waiting = projects.filter((p) => p.id !== current && attentionChip(p)).map((p) => p.name || p.id);
  opener.querySelector(".alert").hidden = !waiting.length;
  if (waiting.length) opener.setAttribute("aria-description", "Dự án khác đang chờ Sếp: " + waiting.join(", "));
  else opener.removeAttribute("aria-description");
}
// The live updates only cover the project on screen, so the others are looked at now and then, and when the tab is seen again.
export function nowAndThen(look, ms = 15000) {
  let last = -Infinity;
  const run = () => { if (!document.hidden) { last = performance.now(); look(); } };
  setInterval(run, ms);
  document.addEventListener("visibilitychange", () => { if (performance.now() - last > 1000) run(); });
}

// ---- Event streams, read with fetch because EventSource cannot send a header.
// Splits the bytes of an event stream into frames, wherever they were cut. onBytes: the other side is alive.
export async function readFrames(body, onFrame, onBytes = () => {}) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of chunks(body)) {
    onBytes();
    const frames = (rest + decoder.decode(chunk, { stream: true })).split("\n\n");
    rest = frames.pop();
    for (const lines of frames) {
      const frame = { event: "message" };
      // Only "\n" ends a line here; messages may hold other line breaks, which a regular expression would stop at.
      for (const line of lines.split("\n")) { const at = line.indexOf(": "); if (at > 0) frame[line.slice(0, at)] = line.slice(at + 2); }
      if (frame.data) onFrame({ ...frame, data: JSON.parse(frame.data) });
    }
  }
}
// Safari cannot loop over a stream by itself yet.
export async function* chunks(body) {
  const reader = body.getReader();
  for (let part; !(part = await reader.read()).done;) yield part.value;
}
