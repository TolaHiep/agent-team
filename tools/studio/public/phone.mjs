// The page of a phone: pairing, then the chat and nothing else. chat.mjs and review.mjs do the work as on the computer;
// this file gives them a connection that breaks and comes back, a choice of project and a screen with a keyboard on it.
// It also runs in a narrow window on the computer itself, with the session of that page instead of a paired device.
import { attentionChip, h, icon, LAST_PROJECT as CHOSEN, markOthers, nowAndThen, paced } from "./agents.mjs";
import { drawIcons } from "./assets/icons-phone.mjs";
import { failure, mountChat } from "./chat.mjs";
import { mountReview } from "./review.mjs";

const KEY = "studio-device-key";
const LIMIT = 15000; // Nothing heard for this long: the answer is not coming, asking again is.
const SLOW = 3000; // The first visit waits this long before it says that it waits.
const SILENCE = 35000; // The server says something every 15 seconds at least.
const STEADY = 60000; // A connection that lasted this long was a good one; the next loss starts with short waits again.
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* Not needed to go on. */ } };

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
async function* chunks(body) {
  const reader = body.getReader();
  for (let part; !(part = await reader.read()).done;) yield part.value;
}

// alive: something arrived. A long answer on a slow line takes its time.
async function readJson({ body }, alive) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of chunks(body)) { alive(); text += decoder.decode(chunk, { stream: true }); }
  return JSON.parse(text + decoder.decode());
}

const steps = {
  new: ["Điện thoại này chưa ghép", "Trên máy tính, bấm “Mở trên điện thoại” trong Agent Studio rồi quét mã QR hiện ra bằng camera của điện thoại này."],
  start: ["Đang ghép với máy tính", "Chờ một chút."],
  waiting: ["Đang chờ Sếp cho phép trên máy tính", "So số trên với số máy tính đang hiện. Giống nhau thì Sếp bấm “Cho phép”, khác thì bấm “Từ chối”."],
  denied: ["Máy tính đã từ chối", "Điện thoại này chưa được ghép: Sếp bấm “Từ chối” hoặc hộp thoại trên máy tính đã đóng. Muốn thử lại, trên máy tính bấm “Tạo mã mới” rồi quét lại."],
  expired: ["Mã ghép đã hết hạn", "Mỗi mã chỉ dùng một lần trong 2 phút và mất hiệu lực khi đóng hộp thoại. Trên máy tính, bấm “Tạo mã mới” rồi quét lại bằng điện thoại này."],
  blocked: ["Trình duyệt đang chặn lưu dữ liệu", "Agent Studio cần lưu khoá ghép trên điện thoại này. Tắt chế độ duyệt riêng tư hoặc cho phép trang lưu dữ liệu, rồi quét lại mã QR trên máy tính."],
};
// No answer of Studio itself: no network, or Tailscale answers in its place because phone access is off.
const away = ({ status }) => status === undefined || status >= 502;
// What Sếp sees next to the number on the computer. The browser does not tell the exact model.
function deviceName({ userAgent: ua, maxTouchPoints }) {
  const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1) ? "iPad" : /Android/.test(ua) ? "Điện thoại Android" : "Thiết bị khác";
  const browser = [[/EdgA?|EdgiOS/, "Edge"], [/SamsungBrowser/, "Samsung Internet"], [/FxiOS|Firefox/, "Firefox"], [/CriOS|Chrome/, "Chrome"], [/Safari/, "Safari"]].find(([mark]) => mark.test(ua))?.[1];
  return [device, browser].filter(Boolean).join(", ");
}

// request, signIn: see boot.mjs. remote: the address Tailscale serves, where a paired device and its key count.
export async function start({ request, signIn, remote, code }) {
  delete document.body.dataset.page;
  document.title = "Chat · Agent Studio";
  document.querySelector("meta[name=viewport]").content += ",viewport-fit=cover";
  const show = (page) => { document.documentElement.className = "handheld " + page; document.body.append($(`#${page}-page`).content); };

  // answer: what to take from the response. limit: how long nothing may arrive, 0 for an answer that may take minutes.
  async function ask(path, { body, stop = new AbortController(), limit = LIMIT, answer = readJson } = {}) {
    let timer;
    const alive = () => { clearTimeout(timer); if (limit) timer = setTimeout(() => stop.abort(), limit); };
    alive();
    try {
      const response = await request(path, { body, signal: stop.signal, headers: remote ? { "X-Studio-Device-Key": stored(KEY) ?? "" } : {} });
      alive();
      return await answer(response, alive);
    } catch (error) {
      if (remote && error.status === 401) { // Removed, expired or wiped: start over, with nothing of the project on the phone.
        try { for (const key of Object.keys(localStorage)) if (key.startsWith("studio-")) localStorage.removeItem(key); } catch { /* Then there is nothing. */ }
        location.reload();
        return new Promise(() => {}); // Nobody goes on with this page, so nothing is stored again.
      }
      const says = away(error) ? "Không nối được với máy tính." : error.code === "desktop_only" ? "Việc này chỉ làm được trên máy tính."
        : error.status === 403 ? "Máy tính không nhận điện thoại này. Xem “Mở trên điện thoại” trên máy tính." : error.status === 429 ? "Studio đang nhận quá nhiều yêu cầu. Chờ một lát rồi thử lại." : error.message;
      throw Object.assign(Error(says), { status: error.status, code: error.code, details: error.details });
    } finally { clearTimeout(timer); }
  }
  const read = (path, body) => ask(path, { body });

  if (remote && (code || !stored(KEY))) {
    show("pair");
    if (!(await pair())) return;
    $("#pair").remove();
  }
  show("phone");
  chatPage();

  // ---- Pairing: the code once, then the number until Sếp has decided on the computer. ------------------------------
  async function pair() {
    function tell(step, { number, why } = {}) {
      document.documentElement.dataset.step = step;
      [$("#pair-title").textContent, $("#pair-help").textContent] = [steps[step][0], why ?? steps[step][1]];
      $("#pair-number").hidden = !number;
      $("#pair-number b").textContent = number ? number.slice(0, 3) + " " + number.slice(3) : "";
      return false;
    }
    if (!code) return tell("new");
    // Tried before the code is spent: a key that cannot be kept is of no use.
    try { localStorage.setItem("studio-test", ""); localStorage.removeItem("studio-test"); } catch { return tell("blocked"); }
    tell("start");
    const claim = await read("/api/pair", { code, name: deviceName(navigator) }).catch((error) => ({ error: error.message }));
    if (claim.error && stored(KEY)) return true; // An old code on a phone that is paired already.
    if (claim.error) return claim.error === "pair_invalid" ? tell("expired") : tell("expired", { why: claim.error + " Trên máy tính, bấm “Tạo mã mới” rồi quét lại." });
    tell("waiting", { number: claim.number });
    // The clock of the phone may be wrong, so only its own passing of time counts. The key is handed out once.
    for (const began = Date.now(); ;) {
      await wait(2000);
      const { state, key } = await read("/api/pair", { ticket: claim.ticket }).catch(() => ({}));
      if (state === "allowed") { localStorage.setItem(KEY, key); return true; }
      if (state === "cancelled" || Date.now() - began > 270000) return tell(Date.now() - began > 115000 ? "expired" : "denied");
    }
  }

  // ---- The chat ----------------------------------------------------------------------------------------------------
  function chatPage() {
    let projects, project, job = {}, chat, review;
    const log = () => $("#log");

    // The connection. on: the stream is open. start: not yet. retry and off: broken, trying at once or after a while.
    let net = "start", late = false, turn = 0, live, timer, tries = 0, heard = 0, journal = 0;
    let follow; // { projectId, chatAfter, onMessage, onGap } of the chat; chatAfter moves on with every message.
    function setNet(next, error) {
      net = next;
      const end = atEnd(), known = !!error && !away(error);
      $("#net").dataset.net = $("#net-banner").dataset.net = next;
      $("#net span").textContent = { on: "Đã kết nối", start: "Đang kết nối", retry: "Đang nối lại", off: "Mất kết nối" }[next];
      $("#net-banner").hidden = next === "on" || (next === "start" && !late);
      $("#net-title").textContent = { start: "Đang kết nối với máy tính.", retry: "Đang nối lại với máy tính." }[next] ?? (known ? error.message : remote ? "Không nối được với máy tính." : "Không nối được với Agent Studio.");
      $("#net-text").textContent = "Tin đang soạn vẫn được giữ." + (next !== "off" || known ? "" : remote ? " Kiểm tra mạng và Tailscale." : " Kiểm tra Agent Studio còn chạy trên máy này.");
      chat?.block(stopped());
      if (end) toEnd();
    }
    // Sent late, a message or a decision could count twice or come too late, so nothing is kept for sending later.
    const stopped = () => (["retry", "off"].includes(net) ? "Chưa gửi được vì đang mất kết nối. Nội dung vẫn được giữ, nối lại xong Sếp bấm gửi lại." : "");
    function lost(error, before) {
      setNet(before && navigator.onLine ? "retry" : "off", error);
      // Studio keeps two streams per phone and closes the oldest for a new one, so pages out of sight stay quiet and the
      // others wait longer each time. Otherwise they would push each other out for ever.
      if (!document.hidden) timer = setTimeout(resume, Math.min(30, 2 ** tries++) * 1000);
    }
    async function connect() {
      const mine = ++turn, target = follow, { projectId, chatAfter } = target;
      clearTimeout(timer); live?.abort();
      live = new AbortController();
      let opened = 0, problem;
      try {
        const body = await ask("/api/events?" + new URLSearchParams({ projectId, after: journal, ...(chatAfter === undefined ? {} : { chatAfter }) }), { stop: live, answer: (r) => r.body });
        if (mine !== turn) return;
        opened = heard = Date.now();
        setNet("on");
        readSoon();
        await readFrames(body, (frame) => { if (mine === turn) receive(target, frame); }, () => { heard = Date.now(); });
      } catch (error) { problem = error; }
      if (mine !== turn) return;
      if (opened && Date.now() - opened > STEADY) tries = 0;
      lost(problem, opened);
    }
    function receive(target, { event, id, data }) {
      if (event === "chat") { target.chatAfter = Math.max(target.chatAfter, data.seq); target.onMessage(data); }
      if (event === "chat-gap") { target.chatAfter = data.seq; target.onGap(); }
      if (id) journal = Number(id);
      if (event === "job" || id) readSoon();
    }
    // Messages that could not be read before are read now; otherwise the stream brings what was missed.
    const resume = () => { clearTimeout(timer); return !projects ? enter() : !follow || follow.chatAfter === undefined ? open() : connect(); };
    function again() { setNet("retry"); resume(); }
    setInterval(() => { if (net === "on" && project && !document.hidden && Date.now() - heard > SILENCE) again(); }, 1000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && net !== "start" && (net !== "on" || Date.now() - heard > 20000)) again(); });
    addEventListener("online", () => { if (net !== "on") again(); });
    addEventListener("offline", () => { turn++; live?.abort(); clearTimeout(timer); lost(undefined, false); });
    $("#net-retry").onclick = again;
    setTimeout(() => { late = true; if (net === "start") setNet("start"); }, SLOW);

    // The current job, asked for once things have settled.
    let asked = 0;
    const readSoon = paced(readJob);
    async function readJob() {
      const mine = ++asked, at = Date.now();
      if (!project) return;
      const answer = await read("/api/job?projectId=" + encodeURIComponent(project.id)).catch((error) => ({ error }));
      if (mine !== asked) return;
      if (answer.error && !["blocked", "approval_required"].includes(answer.status)) { if (net === "on") chat.setJob((job = { ...job, status: "unknown" })); return; }
      job = { ...answer, at };
      chat.setJob(job);
      review.update(job);
    }
    // An approval answers when the work is done, minutes later; what changed meanwhile comes with the stream.
    async function command(body) {
      readSoon();
      const result = await ask("/api/commands", { body: { requestId: crypto.randomUUID(), ...body }, limit: 0 }).catch(failure);
      await readJob();
      if (result.error && result.help) chat.advise(job.taskId, result.help);
      return result;
    }

    // Everything that needs the first answer of Studio.
    async function enter() {
      const mine = ++turn;
      const data = await (remote ? read("/api/projects") : signIn()).catch((error) => ({ error }));
      if (mine !== turn) return;
      if (data.error) return lost(data.error, false);
      ({ projects } = data);
      mount();
      project = projects.find(({ id }) => id === stored(CHOSEN)) ?? projects[0];
      await open();
    }
    async function open() {
      $("#project").disabled = !project;
      $("#project span").textContent = project ? project.name || project.id : "Chưa có dự án";
      markOthers($("#project"), projects, project?.id);
      if (!project) { chat.open(null); return setNet("on"); }
      readJob();
      await chat.open({ id: project.id, name: project.name || project.id });
    }
    function mount() {
      review = mountReview({ transport: { job: (id) => read("/api/job?projectId=" + encodeURIComponent(id)), command }, icons: drawIcons, blocked: stopped,
        find: (id) => chat.find(id), requests: (taskId) => chat.requests(taskId), refocus: () => log().focus({ preventScroll: true }) }); // Not the box: that would open the keyboard.
      chat = mountChat({ root: $("#chat"), icons: drawIcons, enterSends: false, narrow: !remote,
        transport: {
          page: (id, before) => read("/api/chat?" + new URLSearchParams({ projectId: id, ...(before ? { before } : {}) })),
          send: (body) => read("/api/chat", body), command,
          stream(projectId, handlers) { follow = { projectId, ...handlers }; connect(); },
        },
        openReview: (approvalId, mode) => review.open({ projectId: project.id, approvalId, mode }), recheck: () => (net === "on" ? readJob() : again()),
        pickProject: projects.length ? chooseProject : null, onTask: readSoon, onSettled: (...how) => review.settle(...how) });
      Object.assign($("#draft"), { rows: 1, placeholder: "Nhắn Trưởng phòng hoặc gõ @" }).removeAttribute("aria-describedby");
      $("#send").onmousedown = (e) => e.preventDefault(); // The box keeps the focus, so the keyboard stays.
      chat.block(stopped());
    }

    // ---- Choosing a project: a sheet from the bottom.
    const sheet = $("#projects");
    if (!remote) $("#projects-note").textContent = "Thêm hoặc bỏ dự án thì nới rộng cửa sổ này.";
    const news = { approval_required: "Có việc chờ Sếp duyệt", blocked: "Có việc đang dừng, chờ Sếp", running: "Đang làm việc", idle: "Không có việc đang chạy" };
    function drawProjects(found = {}) {
      $("#project-list").replaceChildren(...projects.map((item) => h("button", { "aria-current": item.id === project.id ? "true" : undefined, onclick: () => pick(item) },
        icon("folder"), h("span", {}, item.name || item.id, attentionChip(item) ?? h("small", {}, news[found[item.id]] ?? "")), item.id === project.id && icon("check"))));
      drawIcons();
    }
    async function lookAround() {
      const data = await read("/api/projects").catch(() => ({}));
      if (!Array.isArray(data.projects)) return;
      ({ projects } = data);
      markOthers($("#project"), projects, project?.id);
    }
    nowAndThen(() => { if (net === "on" && project) lookAround(); });
    async function chooseProject() {
      drawProjects({ [project.id]: job.status });
      sheet.showModal();
      await lookAround();
      const found = await Promise.all(projects.map(async ({ id }) => [id, (await read("/api/job?projectId=" + encodeURIComponent(id)).catch(() => ({}))).status]));
      if (!sheet.open) return;
      const at = [...$("#project-list").children].indexOf(document.activeElement);
      drawProjects(Object.fromEntries(found));
      if (at >= 0) $("#project-list").children[at]?.focus();
    }
    function pick(item) {
      sheet.close();
      if (item.id === project.id) return;
      project = item; job = {}; follow = undefined; journal = 0; asked++;
      store(CHOSEN, item.id);
      open();
    }
    $("#project").onclick = chooseProject;
    $("#projects-close").onclick = () => sheet.close();
    sheet.onclick = (e) => { if (e.target === sheet) sheet.close(); };

    // ---- The part of the screen the keyboard leaves. Safari on iOS only makes visualViewport smaller, Chrome on Android
    // the whole page; visualViewport is right for both.
    const root = document.documentElement, view = window.visualViewport;
    const atEnd = () => !!log() && log().scrollHeight - log().scrollTop - log().clientHeight < 60;
    const toEnd = () => { if (log()) log().scrollTop = log().scrollHeight; };
    let tallest = innerHeight;
    function fit() {
      if (!view || view.scale > 1.01) return; // Zoomed in to read: the page keeps its shape.
      const end = atEnd(), typing = document.activeElement?.matches("textarea");
      root.style.setProperty("--vvh", view.height + "px");
      root.style.setProperty("--vvt", view.offsetTop + "px");
      root.classList.toggle("kb", !!typing && Math.max(innerHeight, tallest) - view.height > 120);
      root.classList.toggle("short", view.height < 260);
      if (end) toEnd();
    }
    addEventListener("orientationchange", () => { tallest = 0; setTimeout(() => { tallest = innerHeight; fit(); }, 300); });
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    document.addEventListener("focusin", fit);
    document.addEventListener("focusout", () => setTimeout(fit, 50));
    fit();
    drawIcons();
    enter();
  }
}
