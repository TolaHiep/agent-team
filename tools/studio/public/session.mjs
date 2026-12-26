// What covers a page on this computer whose session is over, or that never had one. A phone has its own way back.
import { h, reasons } from "./agents.mjs";
import { api, blockedText, canKeep, keepSession, KEY, request } from "./boot.mjs";

let cover;
// Shown here and in the question of Windows, so the user sees that it is about this page. Without characters that look alike.
const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => letters[n % letters.length]).join("");
export const sessionOver = () => Boolean(cover?.open);
// Nothing on the page works without a session, so it covers everything, open dialogs too. What was typed is kept by the chat
// and the review for the page that comes after.
// why: another reason than a missing session, which a question of Windows would not mend.
export function endSession(why) {
  if (sessionOver()) return;
  const known = !why && localStorage.getItem(KEY); // This browser has been in before.
  const said = h("p", { role: "status" }), use = h("button", { class: "primary", type: "button", onclick: ask }, "Dùng trình duyệt này");
  const again = h("button", { class: "ghost", type: "button", onclick: () => location.reload() }, "Thử lại");
  async function ask() {
    if (!canKeep()) { said.textContent = blockedText; return; }
    const code = newCode();
    use.disabled = again.disabled = true;
    said.replaceChildren("Windows đang hỏi trên máy này. Hộp hỏi hiện đúng mã này thì chọn Cho phép, khác mã thì chọn Không:", h("b", { class: "code" }, code), "Hộp tự đóng sau 60 giây.");
    const { status, error, seconds, key } = await api("/api/browser-access", { code }).catch((failure) => ({ error: failure.message }));
    // Tried before the key is kept: without the cookie the page would only come back here.
    const lost = status === "allowed" && await request("/api/projects", { headers: { "X-Studio-Session-Key": key } }).then(() => false, (failure) => failure.status === 401);
    if (status === "allowed" && !lost) { keepSession({ key }); return location.reload(); }
    use.disabled = again.disabled = false;
    said.textContent = lost ? "Windows đã cho phép nhưng trình duyệt không giữ cookie của trang 127.0.0.1. Cho phép cookie cho trang này rồi bấm lại, hoặc dùng trình duyệt khác." : (reasons[error] ?? error) + (seconds ? ` Thử lại sau ${seconds} giây.` : "");
    use.focus();
  }
  cover = h("dialog", { id: "ended", "aria-labelledby": "ended-title", "aria-describedby": "ended-help", closedby: "none" }, h("h2", { id: "ended-title" }, why ? "Chưa vào được Studio" : known ? "Phiên hết hạn" : "Trình duyệt này chưa vào Studio"),
    h("p", { id: "ended-help" }, why ?? "Bấm Dùng trình duyệt này để vào ngay. Nhấp đúp lối tắt Agent Studio trên Desktop rồi dùng tab vừa mở cũng được. Chữ đang soạn vẫn được giữ."),
    h("div", { class: "choices" }, !why && use, again), said);
  document.body.append(cover);
  // Another tab of this browser has just been let in, and this one with it.
  addEventListener("storage", (e) => { if (e.key === KEY && e.newValue) location.reload(); });
  cover.onclose = () => cover.showModal(); // For a browser that does not know closedby.
  cover.showModal();
}
