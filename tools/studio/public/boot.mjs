// Decides which page this is before anything else is fetched: the office on a computer, or the chat alone on a phone, in a
// narrow window and at the address Tailscale serves. The phone page never asks for the office or its 3D library.
// Only that address is https. It is always a phone page, whatever its width: the API behind it knows nothing else.
const remote = location.protocol === "https:";
// The one-time code leaves the address bar and the history before any request, so nobody can use it again.
const credentials = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
history.replaceState({}, "", location.pathname + location.search);

export async function request(path, { body, headers, signal } = {}) {
  const r = await fetch(path, { signal, headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  // Status first: a proxy or crash page is not JSON and must not surface as a parser error.
  if (r.ok) return r;
  const { error: code, ...details } = await r.json().catch(() => ({}));
  throw Object.assign(Error(r.status === 401 ? "Phiên hết hạn. Mở lại Agent Studio từ Desktop." : "Yêu cầu bị từ chối (" + r.status + ")"), { status: r.status, code, details });
}
export async function api(path, body) {
  const r = await request(path, { body });
  try { return await r.json(); } catch { throw Error("Studio trả về phản hồi không đọc được. Tải lại trang hoặc mở lại Agent Studio."); }
}
// The session of a page on this computer. The code is always spent, even with a live cookie.
export async function signIn() {
  const data = credentials.code ? await api("/api/bootstrap", credentials).catch(() => null) : null;
  // Only sample mode has a fixture endpoint; a live Studio keeps the session-expired message.
  return data ?? api("/api/projects").catch(async (error) => {
    if (!(await api("/health").catch(() => ({}))).fixture) throw error;
    return api("/api/bootstrap", await api("/api/fixture-bootstrap"));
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
