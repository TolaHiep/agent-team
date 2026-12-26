// Decides which page this is before anything else is fetched: the office on a computer, or the chat alone on a phone, in a
// narrow window and at the address Tailscale serves. The phone page never asks for the office or its 3D library.
// Only that address is https. It is always a phone page, whatever its width: the API behind it knows nothing else.
const remote = location.protocol === "https:";
// The one-time code leaves the address bar and the history before any request, so nobody can use it again.
const credentials = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
history.replaceState({}, "", location.pathname + location.search);

// A session on this computer is a cookie and this key. Every port of 127.0.0.1 gets the cookie, only this page has the key.
// Read each time: a tab opened later may have started a new session for all of them.
export const KEY = "studio-session-key";
const keyHeader = () => { try { return { "X-Studio-Session-Key": localStorage.getItem(KEY) ?? "" }; } catch { return {}; } };
export const blockedText = "Trình duyệt đang chặn lưu dữ liệu nên Studio không giữ được khoá phiên. Cho phép trang 127.0.0.1 lưu dữ liệu (cookie và dữ liệu trang), hoặc dùng trình duyệt khác, rồi tải lại trang.";
// Asked before a code is spent or Windows asks: a key that cannot be kept is of no use.
export function canKeep() {
  try { localStorage.setItem("studio-test", ""); localStorage.removeItem("studio-test"); return true; } catch { return false; }
}
export function keepSession(data) {
  if (data.key) localStorage.setItem(KEY, data.key);
  delete data.key;
  return data;
}

export const fullText = "Đang mở quá 4 tab Studio nên tab này chưa nhận tin mới. Đóng bớt tab Studio thì tab này tự nhận lại.";
// The browser only says "Failed to fetch" when nothing answers. `away` tells it from an answer that refuses.
export const awayText = "Không gọi được Studio, Studio có thể đã tắt. Nhấp đúp lối tắt Agent Studio trên Desktop để mở lại.";
export async function request(path, { body, headers, signal } = {}) {
  const r = await fetch(path, { signal, headers: { ...(remote ? {} : keyHeader()), ...headers, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) })
    .catch((error) => { throw signal?.aborted ? error : Object.assign(Error(awayText), { away: true }); });
  // Status first: a proxy or crash page is not JSON and must not surface as a parser error.
  if (r.ok) return r;
  const { error: code, ...details } = await r.json().catch(() => ({}));
  throw Object.assign(Error(r.status === 401 ? "Phiên hết hạn. Mở lại Agent Studio từ Desktop." : code === "streams_full" ? fullText : "Yêu cầu bị từ chối (" + r.status + ")"), { status: r.status, code, details });
}
export async function api(path, body) {
  const r = await request(path, { body });
  try { return await r.json(); } catch { throw Error("Studio trả về phản hồi không đọc được. Tải lại trang hoặc mở lại Agent Studio."); }
}
// The session of a page on this computer. The code is always spent, even with a live cookie.
export async function signIn() {
  if (!canKeep()) {
    (await import("./session.mjs")).endSession(blockedText);
    throw Error(blockedText);
  }
  const data = credentials.code ? await api("/api/bootstrap", credentials).then(keepSession).catch(() => null) : null;
  // Only sample mode has a fixture endpoint; a live Studio keeps the session-expired message.
  return data ?? api("/api/projects").catch(async (error) => {
    if (!(await api("/health").catch(() => ({}))).fixture) {
      if (error.status === 401) (await import("./session.mjs")).endSession(); // In the office and in a narrow window alike.
      throw error;
    }
    return keepSession(await api("/api/bootstrap", await api("/api/fixture-bootstrap")));
  });
}

// The short side of the screen, not the height of the window: a keyboard makes the window of a tablet low.
const small = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 500;
const chatOnly = () => remote || innerWidth < 600 || small;
const phone = chatOnly();
// Kết nối and Lịch sử belong to the computer; their addresses lead to the chat here.
if (phone) history.replaceState({}, "", "/");
// A code scanned again into an open page only changes the part after #, which loads nothing by itself.
addEventListener("hashchange", () => { if (new URLSearchParams(location.hash.slice(1)).has("pair")) location.reload(); });
// Words being written are kept in the browser, so the other page can take over.
addEventListener("resize", () => { if (chatOnly() !== phone) location.reload(); });

const style = (name) => new Promise((done) => {
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: name + ".css", onload: done, onerror: done }));
});
await Promise.all((phone ? ["phone"] : ["office", "access"]).map(style));
// Not awaited: these pages import this file, which must have finished by then.
if (!phone) document.body.append(document.querySelector("#office-page").content);
(phone ? import("./phone.mjs").then(({ start }) => start({ request, signIn, remote, code: credentials.pair })) : import("./app.mjs")).catch((error) => {
  console.error(error);
  const make = (tag, props, ...inside) => { const node = Object.assign(document.createElement(tag), props); node.append(...inside); return node; };
  const box = make("div", { className: "empty" }, make("h2", {}, "Không mở được Agent Studio"), make("p", {}, "Tải lại trang. Vẫn không được thì cập nhật trình duyệt; iPhone cần iOS 15.4 trở lên."),
    make("button", { type: "button", className: "primary", onclick: () => location.reload() }, "Tải lại trang"));
  box.setAttribute("role", "alert");
  document.body.replaceChildren(box);
});
