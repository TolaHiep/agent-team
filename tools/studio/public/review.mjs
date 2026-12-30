// The approval dialog: what Sếp asked, what an agent made of it, and the decisions the server allows for this version.
// "Cần sửa" and "Từ chối" are written in the dialog itself. Used by the desktop page and the phone through `transport`.
// Everything shown comes from /api/job and becomes text nodes; the page decides nothing about what may be approved.
import { failedView, h, icon, number, riskLine, roleName, shortId, stopReasons, time } from "./agents.mjs";
import { masked, resultText, tooLong, vault } from "./chat.mjs";
import { boss, roles } from "./roster.mjs";

// Everything up to the result of the gate follows from the approval on this screen (the level Sếp chose on the Kết nối page).
const onceText = `Sau khi ${boss} duyệt, Studio chạy qua thiết kế, viết code, rà soát, kiểm thử và gate mà không hỏi thêm.`;
// Where the gate runs, as Sếp chose on the Kết nối page. A server without the field only knows Docker.
const placeTexts = { docker: "Gate chạy lệnh kiểm thử và mã của dự án trong Docker, không có mạng.",
  host: `Gate chạy lệnh kiểm thử và mã AI vừa viết ngay trên máy này, với quyền của tài khoản Windows của ${boss} và có mạng.` };
const placeText = (job) => placeTexts[job.gatePlace] ?? placeTexts.docker;
const onceTrust = `Mã của dự án chạy cùng tiến trình với test nên có thể tự ghi kết quả đạt. ${boss} xem diff trước khi dùng.`;
const onceStops = `Studio chỉ dừng khi có lỗi, khi Reviewer hết lượt trả sửa, khi cần làm ngoài phạm vi đã duyệt hoặc khi gate chưa đạt.`;
const steps = { spec: "Duyệt yêu cầu", mockup: "Duyệt thiết kế", start: "Duyệt chạy", gate: "Duyệt chạy gate" };
const manyRevisions = 4; // From the fifth revision on the dialog warns about the tokens; it never blocks.
const plain = (word) => word.normalize("NFC").toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const read = (text) => {
  const tokens = text.split(/(\s+)/); // Words, with the spaces between them at the odd places.
  // A tag names who gets the message and is no part of the work.
  return { tokens, words: tokens.map((token, i) => (i % 2 || roles.some(({ tag }) => token.toLowerCase() === "@" + tag) ? "" : plain(token))) };
};
// Marks the words two texts have in common, in the same order (longest common sequence).
function match(from, to) {
  const a = from.words.flatMap((word, i) => (word ? [i] : [])), b = to.words.flatMap((word, i) => (word ? [i] : []));
  const same = (i, j) => from.words[a[i]] === to.words[b[j]], width = b.length + 1, common = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    common[i * width + j] = same(i, j) ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  const kept = new Set(), taken = new Set();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(i, j)) { kept.add(a[i++]); taken.add(b[j++]); } else if (common[(i + 1) * width + j] >= common[i * width + j + 1]) i++; else j++;
  }
  return { kept, taken };
}
// Neighbouring words that changed form one part; a mark at the end of a word ends the part.
function parts({ tokens, words }, changed) {
  const all = [];
  tokens.forEach((token, i) => {
    if (i % 2) return;
    const last = all.at(-1), now = changed(i), joins = last?.changed && now && !/[.,;:!?]$/.test(last.text), space = tokens[i - 1] ?? "";
    if (joins) last.text += space + token;
    else for (const [text, flag] of [[space, false], [token, now]]) {
      if (!text) continue;
      if (all.at(-1)?.changed === flag && !flag) all.at(-1).text += text; else all.push({ text, changed: flag });
    }
  });
  return all;
}
// The goal an agent wrote next to the words of Sếp: the message first, then what was sent back with earlier versions.
// goal and message: their parts, the ones only one side has marked. For against and unseen see meaning().
export function compare([message, ...requests], goal) {
  const to = read(goal), sources = [message, ...requests].map((text) => { const from = read(text); return { ...from, ...match(from, to) }; });
  return {
    goal: parts(to, (i) => !!to.words[i] && !sources.some(({ taken }) => taken.has(i))),
    message: parts(sources[0], (i) => !!sources[0].words[i] && !sources[0].kept.has(i)), ...meaning([message, ...requests], goal),
  };
}

// ---- Does the goal say the opposite? Sentences are cut into clauses, and each clause says what happens to which words.
// No grammar, only the pairs and small words that turn a wish around. "Không gửi email" against "Gửi email" is always
// told; only words about how something is or fails ("không hiện ảnh") may as well report a fault and stay a quiet hint.
const list = (words) => new Set(words.split(" "));
// Words that carry no wish of their own.
const filler = list("thì là của cho ở trong vào ra lên lại đi nhé nha ạ giúp hãy nhớ vẫn cần phải nên được để các những cái phần mục này kia đó nữa thôi luôn hết cả mọi theo với từ sang một chỉ em anh sếp mình tôi bị có tiếp nguyên muốn thấy");
const general = list("sửa đổi thay làm dùng đụng động chạm chuyển cập nhật chỉnh"); // Doing something to what follows.
// Each verb with its family and direction; opposite directions of one family exclude each other.
const verbs = { giữ: ["exist", 1], thêm: ["exist", 1], xoá: ["exist", -1], xóa: ["exist", -1], bỏ: ["exist", -1], gỡ: ["exist", -1], bớt: ["exist", -1], hiện: ["show", 1], hiển: ["show", 1], ẩn: ["show", -1], bật: ["on", 1], tắt: ["on", -1], tăng: ["move", 1], giảm: ["move", -1] };
const compound = /^(?:hiện (?:tại|có|nay|đang|hành)|bỏ (?:vào|qua))$|^(?:phát|thực|thể|biểu) hiện$/;
const stops = list("chặn ngăn khoá khóa ngừng ngưng dừng tránh huỷ hủy"); // "không cho sửa" and "khoá sửa" are the same wish.
// After "không": how something is, not what somebody should do.
const states = list("có chỉ những thì hiện hiển chạy hoạt thấy nhận ra lên vào tải load mở phản khớp đúng đủ đẹp đều rõ tốt ổn giống nhanh mượt hợp hiểu biết còn bắt dấu");
const able = /^\S+ (?:nhập|ký|xuất|toán|động|lại|hàng|kiếm|nhật|nối|cập) được$/; // "không đăng nhập được"
const cut = /[.,;:!?]+(?=\s|$)|\n+|\s(?:và|nhưng|rồi|còn|hoặc|mà|trừ)(?=\s)/giu;
const isVerb = (word) => Object.hasOwn(verbs, word ?? "");
const content = (words) => new Set(words.filter((word) => !filler.has(word)));
const specific = (words) => new Set([...words].filter((word) => !general.has(word)));
const gist = (words) => { const rest = specific(words); return rest.size ? rest : words; };
const within = (a, b) => a.size > 0 && [...a].every((word) => b.has(word));
const same = (a, b) => within(a, b) || within(b, a);
const first = ([word]) => word;

// order: the words of the goal, where every "không" is meant as one.
function clauses(text, order = false) {
  const found = [];
  let from = 0, joint = "";
  for (const { index, 0: mark } of [...text.matchAll(cut), { index: text.length, 0: "" }]) {
    const own = text.slice(from, index).trim(), said = own.normalize("NFC").replace(/tuyệt đối (?:không|đừng)/giu, "đừng");
    const raw = said.split(/\s+/).filter((word) => !roles.some(({ tag }) => word.toLowerCase() === "@" + tag)).map(plain).filter(Boolean);
    if (raw.length) found.push({ text: own, raw, joint: joint.trim().toLowerCase() });
    from = index + mark.length; joint = raw.length || mark.trim() !== "trừ" ? mark : joint;
  }
  let before;
  return found.map((part) => (before = clause(part, before, order)));
}
// Is the "không", "đừng" … at i a wish? "Nút không bấm được", "nếu chưa đăng nhập" and "không chỉ" are not.
function forbidding(raw, i, order) {
  const word = raw[i], next = raw[i + 1], before = raw.slice(0, i);
  if (!next || !["đừng", "cấm", "không", "chưa"].includes(word)) return false;
  if (["đừng", "cấm"].includes(word)) return true;
  // Conditions: "khi chưa thanh toán", "sản phẩm không bán thì ẩn".
  if (Math.max(...["nếu", "khi", "lúc"].map((w) => before.lastIndexOf(w))) > before.lastIndexOf("thì") || raw.indexOf("thì", i) > 0) return false;
  if (raw[i + 2] === "được" || able.test(raw.slice(i + 1, i + 4).join(" ")) || (next === "được" && !raw[i + 2])) return false;
  if (word === "chưa") return ["cần", "nên"].includes(next) || (before.every((w) => filler.has(w)) && next !== "được" && (order || !states.has(next)));
  return !(order ? list("có chỉ những") : states).has(next);
}
/*
 facts: [{ family, sign, about }]; family "do" is anything without a verb of its own. hands: not even to be touched.
   swap: comes from "thay A bằng B", which says no more than that.
 there: what the clause names without a "không" in front. verb: its first verb; does: the same, taken over after "và".
 touches: it changes what it names. asks: and does not remove it. plain: nor hides or replaces it, so it will be there.
 only: { verb, about } of "chỉ sửa A".
*/
function clause({ text, raw, joint }, before, order) {
  const at = raw.findIndex((_, i) => forbidding(raw, i, order)), denied = raw.findIndex((word) => ["không", "chưa"].includes(word)), told = at < 0 && denied >= 0;
  const facts = [], act = raw.findIndex((word, i) => i > at && !filler.has(word)), direct = raw[at + 1] === "cho" || isVerb(raw[act]);
  let turn = at >= 0 ? -1 : 1;
  raw.forEach((word, i) => {
    if (!isVerb(word) || compound.test(word + " " + raw[i + 1]) || compound.test(raw[i - 1] + " " + word) || (told && i > denied) || (at >= 0 && i > at && !direct)) return;
    const [family, direction] = verbs[word], after = content(raw.slice(i + (word === "hiển" ? 2 : 1))), about = after.size ? after : content(raw.slice(0, i).filter((_, j) => j !== at));
    facts.push({ family, sign: direction * (i > at ? turn : 1), about });
    if (family === "exist" && direction < 0) turn = -turn; // "bỏ phần giảm dần" is against going down.
  });
  // "Thay A bằng B", "đổi nút đỏ thành nút xanh": one goes, the other comes.
  const swap = at < 0 ? raw.findIndex((word) => word === "thay" || word === "đổi") : -1, into = swap < 0 ? -1 : raw.findIndex((word, i) => i > swap + 1 && ["bằng", "thành", "sang"].includes(word));
  if (into > 0) {
    const [old, next] = [raw.slice(swap + 1, into), raw.slice(into + 1)].map((words) => specific(content(words)));
    if (old.size && next.size && ((raw[swap] === "thay" && raw[into] === "bằng") || first(old) === first(next)))
      facts.push({ family: "exist", sign: -1, about: old, swap: true }, { family: "exist", sign: 1, about: next, swap: true });
  }
  const named = content(raw.slice(at + 1)), verb = raw.find((word) => general.has(word) || isVerb(word)), joins = ["và", ",", "trừ"].includes(joint) && ![...named].some((word) => general.has(word));
  // "Xoá A và B", "xoá hết trừ B", "không gửi A và B": the verb before counts for B as well.
  const lead = !facts.length && at < 0 && joins && before?.facts[0];
  if (lead) facts.push({ ...lead, sign: joint === "trừ" ? -lead.sign : lead.sign, about: lead.family === "do" && !lead.hands ? new Set([first(lead.about), ...named]) : named });
  if (at >= 0 && !(direct && facts.length)) {
    const about = specific(named); // "Trang chủ thì đừng động vào" names it before.
    facts.push({ family: "do", sign: -1, about: about.size ? about : specific(content(raw.slice(0, at))), hands: raw.slice(at + 1).some((word) => general.has(word)) });
  }
  // The words after a "không" are not there, up to the "thì" that ends a condition.
  const no = at >= 0 ? at : denied, then = raw.indexOf("thì", no), said = no < 0 ? raw : [...raw.slice(0, no), ...(then > 0 ? raw.slice(then + 1) : [])];
  const there = content(joint === "và" && !verb && at < 0 && before?.start ? [before.start, ...said] : said);
  const touches = (at < 0 || said.some((word) => word === verb)) && !raw.includes("giữ") && !raw.some((word) => stops.has(word)), against = (families) => facts.some(({ family, sign, swap }) => families.includes(family) && sign < 0 && !swap);
  const asks = at < 0 && touches && !against(["exist"]) && !(told && raw.slice(0, denied).every((word) => filler.has(word)));
  const only = raw.indexOf("chỉ"), about = specific(content(raw.slice(only + 1)));
  return { text, raw: said, joint, facts, words: named, there, touches, asks, plain: touches && !against(["exist", "show", "on"]) && into < 0 && !raw.includes("thay"),
    start: no < 0 ? raw.find((word) => !filler.has(word)) : undefined, verb, does: verb ?? (joins && at < 0 ? before?.does : undefined),
    only: only >= 0 && about.size && general.has(raw[only + 1]) && raw.slice(0, only).every((word) => filler.has(word)) ? { verb: raw[only + 1], about } : null };
}
// Is what a wish rules out in this clause of the goal all the same?
function comesBack({ family, sign, hands, about }, part) {
  if (sign > 0 || !within(about, part.there)) return false;
  if (family === "exist") return part.plain;
  if (hands) return part.touches && (general.has(part.does) || ["exist", "move"].includes(verbs[part.does]?.[0]));
  // "Ngừng gửi email", "bỏ phần gửi email" name it as well.
  return family === "do" && !part.raw.slice(0, part.raw.indexOf(first(about))).some((word) => word === "thay" || stops.has(word) || (isVerb(word) && verbs[word][1] < 0));
}
const agree = (a, b) => a.family === b.family && a.sign === b.sign && same(a.about, b.about);
// "Chỉ sửa trang chủ": is this clause of the goal about something else of the same kind, or put next to it with "và"?
function besides({ verb, about }, part, before) {
  const object = specific(part.there);
  if (!part.touches || !object.size || within(about, part.there) || within(object, about) || object.has("test")) return false;
  if (first(object) === first(about)) return true;
  const alone = before && specific(before.words);
  return part.joint === "và" && !!alone && within(alone, about) && within(about, alone) && [undefined, verb].includes(part.verb);
}
// against: [words of Sếp, words of the goal] for every wish the goal turns around. unseen: clauses of the newest request
// that the goal does not show. The first message is not among them: it is compared word by word already.
function meaning(texts, goal) {
  const wanted = texts.map((text) => clauses(text)), now = clauses(goal, true), against = [], lost = new Set();
  const told = now.flatMap((part) => part.facts), words = new Set(now.flatMap((part) => [...part.words]));
  wanted.forEach((all, n) => all.forEach((wish) => {
    const others = wanted.slice(n).flatMap((some, later) => some.filter((other) => other !== wish).map((other) => ({ other, later })));
    // What Sếp said later about the same thing counts more; in the same message, only what is as exact.
    const revoked = (fact, by) => others.some(({ other, later }) => other.facts.some((o) => agree(o, by) && (later || within(fact.about, o.about))));
    const reversed = (a, part) => part.facts.some((b) => a.family === b.family && a.sign === -b.sign && same(a.about, b.about) && !revoked(a, b));
    const opposite = (part, i) => wish.facts.some((a) => !a.swap && !told.some((b) => agree(a, b)) && (reversed(a, part) || comesBack(a, part)))
      || (wish.asks && wish.plain && part.facts.some((b) => b.family === "do" && within(b.about, wish.there)))
      || (wish.only && besides(wish.only, part, now[i - 1]) && !others.some(({ other }) => within(specific(part.there), other.words)));
    const part = now.find(opposite);
    if (part) { against.push([wish.text, part.text]); lost.add(wish); }
  }));
  const unseen = (texts.length > 1 ? wanted.at(-1) : []).filter((wish) => lost.has(wish)
    || (wish.asks && !wish.facts.some((a) => told.some((b) => agree(a, b))) && [...gist(wish.words)].some((word) => !words.has(word) && !isVerb(word))));
  return { against, unseen: unseen.map(({ text }) => text) };
}

/*
 transport: job(projectId) → a fresh /api/job answer; command(body) → the answer of /api/commands. An answer with
   `lost: true` never came back, so the same request is sent again under the same id.
 find(messageId) and requests(taskId) come from the chat: the time of the message, and the words sent back before for a
   server that does not list them in the job.
 blocked() → why nothing can be sent right now, "" when it can.
 refocus() takes the focus after a decision, or when the button that opened the dialog is gone.
*/
export function mountReview({ transport, icons, find = () => {}, requests = () => [], blocked = () => "", refocus = () => {} }) {
  const title = h("h2", { id: "approve-title", tabindex: "-1", autofocus: true }), badges = h("div");
  const body = h("div", { id: "approve-body", class: "approve-body", tabindex: "0", role: "region", "aria-label": "Nội dung cần duyệt" });
  const status = h("p", { id: "approve-status", role: "status" });
  const label = h("span"), optional = h("span", { id: "review-optional" }), problem = h("p", { id: "review-error", role: "alert" });
  const note = h("textarea", { id: "review-note", rows: "4", "aria-describedby": "review-error" });
  const sendNote = h("button", { class: "primary", onclick: () => write() });
  const form = h("div", { id: "review-form" }, h("label", { for: "review-note" }, label, optional), note, problem,
    h("div", { class: "review-buttons" }, h("button", { onclick: () => setMode(null) }, "Quay lại"), sendNote));
  const reject = h("button", { onclick: () => setMode("reject") }, "Từ chối"), revise = h("button", { onclick: () => setMode("revise") }, "Cần sửa");
  const approve = h("button", { class: "primary", onclick: () => decide({ action: "approve", decision: "approve" }) });
  const actions = h("div", { id: "review-actions", class: "review-buttons" }, reject, revise, approve);
  const closeButton = h("button", { class: "close", "aria-label": "Đóng", title: "Đóng", onclick: () => dialog.close() }, icon("x"));
  const dialog = h("dialog", { id: "approve-dialog", "aria-labelledby": "approve-title" },
    h("div", { class: "dialog-head" }, h("div", {}, title, badges), closeButton),
    body, status, form, actions);
  document.body.append(dialog);
  // The browser gives the focus back to the button pressed before; a decision takes that button away.
  let done = false;
  dialog.onclose = () => { if (done || [document.body, null].includes(document.activeElement)) refocus(); done = false; };
  const finish = () => { done = true; dialog.close(); };

  // One opening of the dialog. mode: null, "revise" or "reject". closed: decided already, nothing can be sent any more.
  let turn = 0, projectId, approvalId, opened, job, mode, sending = false, closed = true, gone = false, attempt = {};
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle("bad", bad); };
  const complain = (text) => { problem.textContent = text; note.setAttribute("aria-invalid", String(!!text)); };

  // ---- Words not sent yet -----------------------------------------------------------------------------------------
  // Kept until the server has taken them, so a decision that came too late loses nothing.
  const prefix = () => `studio-review:${projectId}:${job.taskId}:`;
  function kept(kind) {
    // Restarting Studio numbers the same request anew, so words written for an earlier version are found as well.
    // Emptied words count as well: they must not make room for older ones.
    for (let n = job.revision ?? 0; n >= 0; n--) { const text = vault.get(prefix() + n + ":" + kind); if (text !== null) return text; }
    return null;
  }
  const keep = (kind, text) => vault.set(prefix() + (job.revision ?? 0) + ":" + kind, text);
  function forget(words, revision = 0) {
    for (let n = revision; n >= 0; n--) for (const kind of ["revise", "reject"]) vault.remove(words + n + ":" + kind);
  }
  note.oninput = () => { keep(mode, note.value); complain(tooLong(note.value)); };

  // ---- Content ----------------------------------------------------------------------------------------------------
  const section = (heading, ...content) => h("section", {}, h("h3", {}, heading), content);
  const warning = (heading, { cls }, ...content) => h("div", { class: "diff-warning " + cls, role: "note" }, icon("triangle-alert"), h("div", {}, h("b", {}, heading), content));
  const row = (name, value, cls) => value && [h("dt", {}, name), h("dd", { class: cls }, value)];
  const marked = (all, cls) => all.map(({ text, changed }) => (changed ? h("mark", { class: cls }, text) : text));
  const quoted = (list, max = 8) => list.slice(0, max).map((text) => "“" + text + "”").join(", ") + (list.length > max ? ` và ${list.length - max} chỗ khác` : "");
  function goalSection(found, by, again) {
    const [added, dropped] = [found.goal, found.message].map((all) => all.filter((part) => part.changed).map((part) => part.text.replace(/[.,;:!?]+$/, ""))), who = roleName(by), { against, unseen } = found;
    return [section("Mục tiêu " + who + " viết", h("p", { class: "goal-text" }, marked(found.goal))),
      added.length + dropped.length + unseen.length + against.length ? warning(against.length ? "Mục tiêu có thể trái ý " + boss : "Kiểm khác biệt trước khi duyệt", { cls: against.length ? "turned" : "" },
        against.slice(0, 3).map(([wish, part]) => h("p", { class: "strong" }, `${boss} viết “${wish}”, mục tiêu ghi “${part}”. Hai câu có thể ngược nhau, ${boss} xem lại trước khi duyệt.`)),
        unseen.length > 0 && h("p", { class: "strong" }, `Yêu cầu sửa mới nhất chưa thấy đủ trong mục tiêu: ${quoted(unseen)}.`),
        added.length > 0 && h("p", {}, `${who} thêm ${added.length} chỗ không có trong ${again ? "lời " + boss : "tin gốc"} (tô vàng). Nội dung trong dự án có thể khiến ${who} thêm việc ${boss} không yêu cầu.`),
        added.length > 0 && h("p", { class: "added" }, "Phần thêm: " + quoted(added) + "."),
        dropped.length > 0 && h("p", { class: "added" }, "Phần bị bỏ: " + quoted(dropped) + ".")) : null];
  }
  function documents(stage) {
    const before = job.previousDocuments ?? {}, page = (name, text, open) => h("details", { class: "document", open }, h("summary", {}, name), h("pre", {}, text));
    const once = job.approvalMode === "once";
    const all = Object.entries(job.documents ?? {}).filter(([path]) => stage === "spec" || path.startsWith("design/mockup/"));
    return all.length ? section("Hồ sơ để duyệt", Object.keys(before).length ? h("p", { class: "muted small" }, "Hồ sơ hiện có được giữ nguyên. Bản cập nhật dưới đây chỉ áp dụng cho việc này và bản sao kiểm thử.") : null,
      all.flatMap(([path, text], i) => [before[path] !== undefined && page("Bản hiện có: " + path, before[path], false), page(path, text, !i || (once && path.startsWith("design/mockup/")))])) : null;
  }
  const sentBack = () => job.requests ?? requests(job.taskId); // The chat only knows the messages it has loaded.
  function draw() {
    const { origin, proposal, budget, roles } = job, stage = job.stage ?? "start", files = proposal?.files ?? [], again = sentBack(), first = origin?.firstRole ?? roles?.find((id) => id !== "lead");
    const at = origin && find(origin.messageId)?.time, version = job.revision ? "bản " + job.revision : "", decisions = job.decisions ?? ["approve", "reject"]; // A server without the field knows these two.
    const once = job.approvalMode === "once" && stage !== "gate" && decisions.includes("approve");
    title.textContent = "Duyệt việc " + shortId(job.taskId ?? "");
    badges.replaceChildren(...[[origin?.label, version].filter(Boolean).join(", ")].filter(Boolean).map((text) => h("span", { class: "badge" }, text[0].toUpperCase() + text.slice(1))), h("span", { class: "badge stage" }, steps[stage]));
    const limits = budget && ([budget.project && number.format(budget.project) + " cho dự án", budget.task && number.format(budget.task) + " cho việc này"].filter(Boolean).join(", ") || "Không đặt");
    const found = origin && compare([origin.text, ...again.map((m) => m.text)], origin.goal);
    const stopped = (job.status === "blocked" || !decisions.includes("approve")) && (job.error || job.reason);
    body.replaceChildren(...[
      stopped ? warning("Lượt vừa rồi bị dừng", { cls: "" }, stopReasons(job).map((text) => h("p", {}, text)))
        : job.help && warning("Xem lại trước khi quyết định", { cls: "" }, h("p", {}, job.help)),
      job.failedTests?.length > 0 && h("section", {}, failedView(job.failedTests)),
      job.reviseCount >= manyRevisions && warning(`Việc này đã sửa ${job.reviseCount} lần`, { cls: "" }, h("p", {}, `Mỗi lần sửa chạy lại nhiều vai và tốn token. ${boss} ghi thật rõ ý muốn sửa, hoặc từ chối rồi giao việc mới.`)),
      once && warning("Duyệt một lần cho cả việc", { cls: "" }, h("p", {}, onceText), h("p", {}, placeText(job)), h("p", {}, onceStops), h("p", {}, onceTrust)),
      once && job.gateMissing && warning("Docker chưa sẵn sàng", { cls: "" }, h("p", {}, `Lần kiểm gần nhất Studio chưa thấy Docker hoặc image kiểm định. ${boss} mở Docker Desktop trước, hoặc chọn “Chạy trên máy” ở trang Kết nối, nếu không việc sẽ dừng ở bước gate.`)),
      stage === "gate" && decisions.includes("approve") && warning("Gate chạy mã của dự án", { cls: "" }, h("p", {}, placeText(job)), h("p", {}, "Kiểm tra diff trước khi duyệt vì test chạy cùng tiến trình với mã dự án.")),
      origin && section(["Tin gốc của " + boss, at && h("time", {}, time(at))], h("blockquote", {}, marked(found.message, "dropped"))),
      again.length && section(boss + " đã yêu cầu sửa", again.map((m) => h("blockquote", {}, m.text))),
      origin && goalSection(found, origin.by, again.length > 0),
      h("dl", { class: "plan" }, row("Người nhận đầu tiên", first && roleName(first)), row("Luồng", roles?.length && [boss + " duyệt", ...roles.map(roleName), "gate"].join(", ")),
        row("Tệp dự kiến", files.join(", "), "mono"),
        row("Lệnh kiểm thử", proposal?.testCommand, "mono"), row("Lệnh chạy trang", proposal?.web?.start_cmd, "mono"), row("Giới hạn token", limits)),
      h("div", {}, riskLine(proposal?.risk ?? job.risk)),
      documents(stage),
      stage === "spec" && !once && h("p", { class: "muted small" }, placeText(job) + " Cần duyệt riêng trước khi chạy gate."),
      files.length && stage !== "gate" && h("p", { class: "muted small diff-note" }, icon("file-diff"), h("span", {}, `Sau khi Coder xong, Studio đối chiếu diff với danh sách tệp này. Sửa ngoài danh sách thì dừng và chờ ${boss}.`)),
    ].flat(2).filter(Boolean));
    approve.textContent = once ? "Duyệt và chạy tới khi xong" : stage === "start" ? "Duyệt và giao " + (roleName(first) || "việc") : steps[stage];
    for (const [name, control] of [["approve", approve], ["revise", revise], ["reject", reject]]) control.hidden = !decisions.includes(name);
    // After a failed gate, or when there is nothing left to approve, the next step is to say what to change.
    const main = decisions.includes("revise") && (job.failedTests?.length || !decisions.includes("approve")) ? revise : approve;
    for (const control of [approve, revise]) control.classList.toggle("primary", control === main);
    icons();
  }

  // ---- Deciding ---------------------------------------------------------------------------------------------------
  function setMode(next) {
    const from = mode;
    mode = next;
    form.hidden = closed || !next;
    actions.hidden = closed || !!next;
    complain("");
    if (next) {
      const revising = next === "revise";
      label.textContent = revising ? boss + " muốn sửa như thế nào?" : "Lý do từ chối";
      optional.textContent = revising ? "" : " (không bắt buộc)";
      note.placeholder = revising && job.failedTests?.length ? "Ví dụ: sửa để các test trượt ở trên đạt" : revising ? "Ví dụ: chỉ sắp xếp tăng dần, bỏ phần giảm dần" : "Ví dụ: để sau khi xong việc khác rồi làm";
      sendNote.textContent = revising ? "Gửi yêu cầu sửa" : "Từ chối " + shortId(job.taskId);
      sendNote.classList.toggle("danger", !revising);
      // After a revision that failed, the words of last time are the best start.
      const last = revising && job.decisions && !job.decisions.includes("approve") ? sentBack().at(-1)?.text ?? "" : "";
      note.value = kept(next) ?? (masked(last) ? "" : last);
      body.scrollTop = 0;
      say("");
      note.focus({ preventScroll: true });
      note.setSelectionRange(note.value.length, note.value.length);
    } else if (from && !closed) (from === "revise" ? revise : reject).focus();
  }
  function decidedText(decision, scope) {
    const what = { approve: "được duyệt", revise: "được trả lại để sửa", reject: "bị từ chối" }[decision];
    return what ? `Bản này đã ${what}${{ phone: " trên điện thoại", desktop: " trên máy tính" }[scope] ?? ""}.` : "Bản này không còn chờ duyệt.";
  }
  // This version cannot be decided here any more; what was written stays stored.
  function close(text) {
    closed = true;
    setMode(null);
    say(text, true);
    closeButton.focus();
  }
  function write() {
    const text = note.value.trim();
    if (mode === "revise" && !text) {
      complain(`${boss} chưa ghi cần sửa gì. Ghi ít nhất một ý rồi gửi.`);
      return note.focus();
    }
    if (tooLong(text)) { complain(tooLong(text)); return note.focus(); }
    return decide(mode === "revise" ? { action: "revise", text } : { action: "approve", decision: "reject", ...(text ? { note: text } : {}) });
  }
  async function decide(choice) {
    const mine = turn, report = (text) => (mode ? complain(text) : say(text, true));
    if (sending || closed) return;
    if (blocked()) return report(blocked());
    const request = { ...choice, projectId, taskId: job.taskId, approvalId, ...(job.revision ? { revision: job.revision } : {}),
      ...(choice.decision === "approve" ? { ...(job.approvalMode ? { approvalMode: job.approvalMode } : {}), ...(job.gatePlace ? { gatePlace: job.gatePlace } : {}) } : {}) }, key = JSON.stringify(request);
    if (attempt.key !== key) attempt = { key, id: crypto.randomUUID() };
    const words = prefix(), { revision } = job;
    sending = true; gone = false;
    for (const control of [approve, revise, reject, sendNote]) control.disabled = true;
    say("Đang gửi…");
    const result = await transport.command({ ...request, requestId: attempt.id }).catch((error) => ({ error: error.message, lost: true })) ?? {};
    if (!result.lost) attempt = {};
    if (!result.error) forget(words, revision);
    if (mine !== turn) return; // Closed meanwhile.
    ready();
    say("");
    if (!result.error) return finish();
    if (result.error === "approval_stale") {
      return close(decidedText(result.decision, result.scope));
    }
    if (["approval_mode_changed", "gate_place_changed"].includes(result.error)) {
      const found = await transport.job(projectId).catch(() => null);
      if (mine !== turn || closed) return;
      if (found?.approvalId === approvalId) redraw(found);
      return report(resultText(result));
    }
    // The decision was taken, only the run after it failed; this version is no longer the one that waits.
    if (gone && !result.lost) return close(resultText(result));
    report(result.lost ? `Chưa chắc Studio đã nhận. ${resultText(result)} Bấm lại để gửi lại, việc không chạy hai lần.` : resultText(result));
  }
  // The same version, read again. What Sếp is writing stands outside of what is drawn.
  function redraw(next) { job = next; draw(); }
  function ready() {
    sending = false;
    for (const control of [approve, revise, reject, sendNote]) control.disabled = false;
  }
  function settle(id, kind, scope) {
    if (!dialog.open || closed || id !== approvalId) return;
    if (!sending) return close(decidedText({ approval: "approve", revision_request: "revise", rejection: "reject" }[kind], scope));
    // Approving runs the work and can take minutes to answer. Any other answer is about to arrive and says more than this.
    const mine = turn;
    gone = true;
    setTimeout(() => {
      if (mine !== turn || !sending) return;
      turn++;
      ready();
      finish();
    }, 1500);
  }

  return {
    async open(next) {
      const mine = ++turn;
      ({ projectId, approvalId } = next);
      opened = Date.now(); job = {}; closed = true;
      ready(); setMode(null); say("");
      title.textContent = "Duyệt việc"; badges.replaceChildren();
      body.replaceChildren(h("p", { class: "muted", role: "status" }, "Đang tải nội dung cần duyệt"));
      if (!dialog.open) dialog.showModal();
      icons();
      try {
        let found = await transport.job(projectId);
        // The server keeps a status for a second, so it can be older than the message that was just pressed.
        if (found.approvalId !== approvalId) { await new Promise((r) => setTimeout(r, 1100)); found = await transport.job(projectId); }
        if (mine !== turn || !dialog.open) return;
        if (found.approvalId !== approvalId) { body.replaceChildren(); return close("Bản này không còn chờ duyệt."); }
        job = found; closed = false;
        draw(); setMode(next.mode === "revise" && job.decisions?.includes("revise") ? "revise" : null);
        if (!mode && kept("revise")?.trim()) say("Nội dung sửa đang ghi dở vẫn còn. Bấm “Cần sửa” để ghi tiếp.");
      } catch (error) {
        if (mine !== turn) return;
        body.replaceChildren(); close(error.message);
      }
    },
    // The chat saw this approval being decided, here or somewhere else.
    settle,
    // A later answer of /api/job, with `at` = when it was asked for.
    update(next) {
      const moved = (key) => next[key] !== job[key];
      if (next.approvalId === approvalId && !closed && !sending && ["approvalMode", "gatePlace", "gateMissing"].some(moved)) {
        const words = moved("approvalMode") ? "Mức duyệt vừa đổi. Nội dung và nút duyệt đã cập nhật theo mức mới." : moved("gatePlace") && "Nơi chạy gate vừa đổi. Nội dung đã cập nhật theo nơi mới.";
        redraw(next);
        if (words) say(words);
      }
      if (next.status && next.status !== "unknown" && (sending || next.at - opened > 1000) && next.approvalId !== approvalId) settle(approvalId);
    },
  };
}
