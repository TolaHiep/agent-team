// The dialog "Mở trên điện thoại" on the computer: switch phone access on and off, pair a phone, see and remove phones.
// The name of a device comes from that device, so it is only ever a text node. The code itself is never shown as words.
import { h, icon, time } from "./agents.mjs";
import { qrCode } from "./assets/qr.mjs";

const TTL = 120; // Seconds a code lives; the server decides, this is only for the bar.
const DAY = 86400000;
const date = (at) => [new Date(at).getDate(), new Date(at).getMonth() + 1].map((n) => String(n).padStart(2, "0")).join("/");
const spaced = (number) => number.slice(0, 3) + " " + number.slice(3);
const mmss = (seconds) => [seconds / 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, "0")).join(":");
// The three states of Tailscale that are put right in the same way, in the words of the approved design.
const notRunning = ["tailscale_missing", "tailscale_stopped", "tailscale_login_required"];
const refusals = {
  device_limit: "Đã ghép đủ 5 thiết bị. Gỡ một thiết bị rồi bấm Tạo mã mới.",
  pair_invalid: "Yêu cầu ghép này không còn hiệu lực. Bấm Tạo mã mới rồi quét lại.",
  remote_off: "Truy cập từ điện thoại vừa tắt.",
  device_not_found: "Thiết bị này đã được gỡ trước đó.",
};

// opener: the button in the header, with a dot that says whether phones may come in. api: see boot.mjs.
export function mountAccess({ opener, api, icons }) {
  const warningTitle = h("b"), warningText = h("p"), again = h("button", { class: "ghost", onclick: () => enable() }, icon("rotate-cw"), "Kiểm tra lại");
  const warning = h("div", { id: "ts-down", class: "diff-warning", role: "note", hidden: true }, icon("triangle-alert"), h("div", {}, warningTitle, warningText, again));
  const word = h("span", { class: "switch-text", "aria-hidden": "true" }), hint = h("p", { id: "access-note", role: "status" });
  const toggle = h("button", { id: "access-switch", role: "switch", "aria-checked": "false", "aria-labelledby": "access-label", "aria-describedby": "access-note",
    onclick: () => (status.enabled ? disable() : enable()) }, h("span", { class: "track" }, h("span")), word);
  const qr = h("div", { id: "qr", role: "img" }), bar = h("div", { class: "bar", id: "qr-bar", role: "progressbar", "aria-label": "Thời gian còn lại của mã", "aria-valuemin": "0", "aria-valuemax": TTL }, h("span"));
  const left = h("p", { id: "qr-time" }), renew = h("button", { class: "ghost", id: "qr-new", onclick: () => newCode() }, "Tạo mã mới"), spoken = h("p", { id: "qr-status", class: "sr-only", role: "status" });
  const address = h("code", { class: "mono", id: "address" }), copied = h("span", {}, "Chép");
  const grid = h("div", { id: "pair-grid", class: "pair-grid", hidden: true }, h("div", { class: "qr-card" }, qr, bar, left, renew, spoken),
    h("div", { class: "pair-how" }, h("h3", {}, "Ghép điện thoại mới"), h("ol", {}, ["Cài Tailscale trên điện thoại, đăng nhập cùng tài khoản với máy này.", "Mở camera điện thoại, quét mã bên cạnh rồi bấm vào liên kết hiện ra.", "Hai bên hiện cùng một số thì bấm Cho phép tại đây."].map((text) => h("li", {}, text))),
      h("h3", {}, "Địa chỉ"), h("div", { class: "address" }, address, h("button", { class: "ghost", onclick: copy }, icon("copy"), copied)),
      h("p", { class: "pair-note" }, "Lần sau mở thẳng địa chỉ này. Dùng được tối đa 30 ngày; nếu trình duyệt xoá dữ liệu trang thì phải quét lại. Đóng hộp thoại thì mã QR mất hiệu lực.")));
  const number = h("b", { id: "ask-number" }), who = h("h3", { id: "ask-title" }), compare = h("p");
  const deny = h("button", { class: "ghost", onclick: () => answer(false) }, "Từ chối"), allow = h("button", { class: "primary", onclick: () => answer(true) }, "Cho phép");
  const ask = h("div", { id: "pair-ask", class: "pair-ask", role: "group", "aria-labelledby": "ask-title", hidden: true }, h("div", { class: "ask-number" }, h("span", {}, "Số ghép"), number),
    h("div", { class: "ask-text" }, who, compare, h("div", { class: "ask-buttons" }, deny, allow)));
  const outcome = h("p", { id: "pair-result", role: "status" }), list = h("ul", { id: "devices" }), listNote = h("p", { id: "devices-status", role: "status" });
  const title = h("h2", { id: "access-title", tabindex: "-1", autofocus: true }, "Mở trên điện thoại");
  const dialog = h("dialog", { id: "access-dialog", "aria-labelledby": "access-title" },
    h("div", { class: "dialog-head" }, title, h("button", { class: "close", "aria-label": "Đóng", title: "Đóng", onclick: () => dialog.close() }, icon("x"))),
    h("div", { class: "access-body", tabindex: "0", role: "region", "aria-label": "Truy cập từ điện thoại" }, warning,
      h("div", { class: "switch-row" }, h("div", {}, h("b", { id: "access-label" }, "Cho phép điện thoại truy cập"), hint), toggle),
      grid, ask, outcome, h("section", { class: "devices", "aria-labelledby": "devices-title" }, h("h3", { id: "devices-title" }, "Thiết bị đã ghép"), list, listNote)));
  document.body.append(dialog);

  // status: the last answer of the server. busy: "enable" or "disable" while it works on that. code: the one on screen,
  // { expiresAt, used }. asking: the phone that waits for an answer. tried: access was switched on here, so its failure
  // belongs here; an older one does not.
  let status = { devices: [] }, busy = "", code = null, asking = null, tried = false, removing = null, poll, clock, change = 0, opening = 0, line = Promise.resolve(), drawnDevices;
  const result = (text, bad = false) => { outcome.textContent = text; outcome.classList.toggle("bad", bad); };
  // An answer that left before the last change says nothing about it. A refusal of the server comes back as { error }.
  async function send(action, fields) {
    change++;
    try { return await api("/api/remote", { action, ...fields }); } catch (error) { return { error: error.code ?? "failed", help: error.details?.help || error.message }; } finally { change++; }
  }
  // One after the other: a late "cancel-pair" of the code before would otherwise end the new one.
  const inTurn = (action) => (line = line.then(() => send(action)));
  const says = ({ error, help }) => help || refusals[error] || "Studio không làm được việc này. Thử lại sau vài giây.";

  function draw() {
    const { enabled, active, error, help } = status, failed = !busy && error && (enabled || tried), down = failed && notRunning.includes(error);
    warning.hidden = !failed;
    if (failed) {
      warningTitle.textContent = down ? "Tailscale chưa chạy trên máy này" : "Chưa mở được cho điện thoại";
      warningText.textContent = down ? "Mở ứng dụng Tailscale ở khay hệ thống Windows, đăng nhập tài khoản của Sếp, rồi bấm Kiểm tra lại. Chưa có thì cài từ tailscale.com." : help ?? says(status);
    }
    const on = busy ? busy === "enable" : enabled;
    toggle.disabled = !!busy || (down && !enabled);
    toggle.setAttribute("aria-checked", String(!!on));
    word.textContent = on ? "Bật" : "Tắt";
    hint.textContent = busy === "enable" ? "Đang mở địa chỉ qua Tailscale, có thể mất hơn 10 giây." : busy ? "Đang tắt và ngắt mọi điện thoại."
      : failed && enabled ? "Đang bật nhưng điện thoại chưa vào được. Studio tự thử lại vài lần, hoặc Sếp bấm Kiểm tra lại."
        : down ? "Cần Tailscale chạy trên máy này trước khi bật."
          : active ? "Chỉ thiết bị đăng nhập cùng tài khoản Tailscale và đã ghép mới mở được. Tắt thì mọi điện thoại mất kết nối ngay."
            : enabled ? "Đang bật, chờ Tailscale mở địa chỉ." : "Đang tắt, không điện thoại nào mở được. Bật lên để lấy địa chỉ và mã ghép.";
    grid.hidden = !!busy || !active || !!asking;
    ask.hidden = !active || !asking;
    address.textContent = status.url ?? "";
    opener.querySelector(".dot").hidden = !enabled;
    opener.title = enabled ? "Đang cho phép điện thoại truy cập" : "Điện thoại chưa truy cập được";
    drawDevices();
  }

  // ---- Devices: removing asks once more in the same row, because the phone is out at once. ---------------------------
  function drawDevices() {
    const now = Date.now(), today = new Date(now).toDateString();
    const about = ({ createdAt, expiresAt, lastSeen }) => (expiresAt - createdAt < DAY ? "Đang chờ điện thoại nhận khoá."
      : `Ghép ${date(createdAt)}, còn ${Math.ceil((expiresAt - now) / DAY)} ngày. Dùng gần nhất ${new Date(lastSeen).toDateString() === today ? "hôm nay " + time(lastSeen) : date(lastSeen)}.`);
    const rows = status.devices.map((device) => ({ ...device, about: about(device) })), key = JSON.stringify([rows.map(({ id, name, about }) => [id, name, about]), removing]);
    if (key === drawnDevices) return;
    drawnDevices = key;
    const focus = list.contains(document.activeElement) && document.activeElement.dataset.key;
    list.replaceChildren(...rows.map(({ id, name, about }) => h("li", {}, icon("smartphone"),
      h("div", {}, h("b", {}, name), h("p", {}, id === removing ? "Gỡ thiết bị này? Nó mất quyền ngay, muốn dùng lại phải quét mã mới." : about)),
      id === removing ? h("div", { class: "confirm" }, h("button", { class: "ghost", "data-key": "keep", onclick: () => confirm(null, "remove" + id) }, "Giữ lại"),
        h("button", { class: "ghost remove", "data-key": "revoke", onclick: (e) => revoke(e.currentTarget, id, name) }, "Gỡ thiết bị"))
        : h("button", { class: "ghost", "data-key": "remove" + id, "aria-label": "Gỡ " + name, onclick: () => confirm(id, "keep") }, "Gỡ"))),
    ...(rows.length ? [] : [h("li", {}, icon("smartphone"), h("p", {}, "Chưa có điện thoại nào được ghép."))]));
    icons();
    if (focus) (list.querySelector(`[data-key="${focus}"]`) ?? title).focus({ preventScroll: true });
  }
  function confirm(id, focus) {
    removing = id;
    note("");
    drawDevices();
    list.querySelector(`[data-key="${focus}"]`)?.focus();
  }
  const note = (text, bad = false) => { listNote.textContent = text; listNote.classList.toggle("bad", bad); };
  async function revoke(pressed, id, name) {
    pressed.disabled = true;
    const answer = await send("revoke", { id }), gone = !answer.error || answer.error === "device_not_found";
    removing = null;
    if (gone) status = { ...status, devices: status.devices.filter((device) => device.id !== id) };
    note(gone ? `Đã gỡ ${name}.` : "Chưa gỡ được: " + says(answer), !gone);
    drawDevices();
    title.focus({ preventScroll: true });
  }

  // ---- Pairing ------------------------------------------------------------------------------------------------------
  function drawCode(url) {
    const rows = qrCode(url), size = rows.length + 8, node = (tag, attrs) => { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, value); return n; };
    const svg = node("svg", { viewBox: `-4 -4 ${size} ${size}`, "shape-rendering": "crispEdges", "aria-hidden": "true" });
    svg.append(node("path", { fill: "#162742", d: rows.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("") }));
    qr.replaceChildren(svg);
  }
  function tick() {
    const seconds = code ? Math.min(TTL, Math.max(0, Math.ceil((code.expiresAt - Date.now()) / 1000))) : 0, old = !seconds, used = !!code?.used;
    qr.classList.toggle("old", old);
    if (used) qr.dataset.why = "Mã đã dùng"; else delete qr.dataset.why;
    qr.setAttribute("aria-label", used ? "Mã QR đã dùng" : old ? "Mã QR đã hết hạn" : "Mã QR để ghép điện thoại");
    bar.setAttribute("aria-valuenow", String(seconds));
    bar.firstChild.style.transform = `scaleX(${seconds / TTL})`;
    left.replaceChildren(...(used ? ["Mã này đã dùng xong."] : old ? ["Tạo mã khác để ghép tiếp."] : ["Dùng một lần, còn ", h("b", {}, mmss(seconds))]));
    spoken.textContent = code && old && !used ? "Mã ghép đã hết hạn" : "";
  }
  const expire = (used) => { code = { expiresAt: 0, used }; tick(); };
  async function newCode() {
    const mine = opening;
    result("");
    renew.disabled = true;
    const answer = await inTurn("pair");
    if (mine !== opening || !dialog.open) return; // Closed meanwhile, which ends this code as well.
    renew.disabled = false;
    if (answer.error) { expire(); result(says(answer), true); return; }
    code = { expiresAt: answer.expiresAt };
    drawCode(answer.url);
    tick();
  }
  function question(pairing) {
    asking = { number: pairing.number, name: pairing.name };
    who.textContent = pairing.name + " muốn ghép với máy này";
    number.textContent = spaced(pairing.number);
    compare.textContent = `Chỉ bấm Cho phép khi điện thoại trong tay Sếp cũng hiện ${spaced(pairing.number)}. Khác số hoặc không phải máy của Sếp thì bấm Từ chối.`;
    deny.disabled = allow.disabled = false;
    result("");
    draw();
    // Not on a button: Enter pressed at this moment must not decide.
    if (grid.contains(document.activeElement) || document.activeElement === document.body) title.focus({ preventScroll: true });
  }
  async function answer(yes) {
    const { name, number: shown } = asking;
    deny.disabled = allow.disabled = true;
    const got = yes ? await send("allow", { number: shown }) : await inTurn("cancel-pair");
    asking = null;
    expire(true);
    if (got.device) status = { ...status, devices: [...status.devices.filter(({ id }) => id !== got.device.id), got.device] };
    draw();
    result(got.error ? (yes ? "Chưa cho phép được: " : "Chưa từ chối được: ") + says(got) : yes ? `Đã cho phép ${name}. Điện thoại vào được chat ngay.` : `Đã từ chối ${name}. Thiết bị đó không đọc được gì.`, !!got.error || !yes);
    renew.focus();
  }

  // ---- What the server says while the dialog is open. Asking with ?pairing=1 keeps the code alive. -------------------
  async function look() {
    const seen = change, before = status.active;
    const answer = await api("/api/remote?pairing=1").catch(() => null);
    if (!answer?.devices || seen !== change || busy || !dialog.open) return;
    status = answer;
    const { pairing } = answer;
    if (pairing.state === "claimed") { if (asking?.number !== pairing.number) return question(pairing); } else if (asking) {
      asking = null; expire();
      result(refusals.pair_invalid, true);
    } else if (code && !code.used && code.expiresAt > Date.now() && pairing.expiresAt !== code.expiresAt) expire(); // Ended, or replaced by another window.
    draw();
    if (answer.active && !before) newCode(); // Tailscale is back.
  }
  async function turn(action) {
    busy = action; tried = true; asking = null;
    result(""); draw();
    const answer = await send(action);
    busy = "";
    // An answer that got lost: the status tells how it went.
    status = answer.devices ? answer : { ...status, ...(await api("/api/remote").catch(() => ({}))), ...(answer.error ? { error: answer.error, help: answer.help } : {}) };
    draw();
    if (!dialog.open) return;
    if (!toggle.disabled) toggle.focus(); else again.focus();
    if (status.active) await newCode();
  }
  const enable = () => turn("enable"), disable = () => { code = null; return turn("disable"); };
  async function copy() {
    try { await navigator.clipboard.writeText(status.url); copied.textContent = "Đã chép"; } catch { copied.textContent = "Không chép được"; }
    setTimeout(() => { copied.textContent = "Chép"; }, 2000);
  }
  async function refresh() {
    const answer = await api("/api/remote").catch(() => null);
    if (answer?.devices) status = answer;
    draw();
  }

  opener.onclick = async () => {
    const mine = ++opening;
    asking = removing = code = null; tried = renew.disabled = false;
    qr.replaceChildren();
    result(""); note(""); tick(); draw();
    dialog.showModal();
    icons();
    clearInterval(poll); clearInterval(clock);
    poll = setInterval(look, 2000);
    clock = setInterval(() => { if (code && !code.used && !qr.classList.contains("old")) tick(); }, 1000);
    if (busy) return;
    await refresh();
    if (status.active && dialog.open && mine === opening && !code) newCode();
  };
  dialog.onclose = () => {
    clearInterval(poll); clearInterval(clock);
    asking = null;
    if (status.active) inTurn("cancel-pair");
  };
  draw();
  return { refresh };
}
