import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { launchBrowser } from "./browser.mjs";
import { createStudioServer } from "../../tools/studio/server.mjs";
import { compare } from "../../tools/studio/public/review.mjs";
import { button, msg, shell, TASK } from "./chat-page.mjs";

const all = ["approve", "revise", "reject"];
const origin = { messageId: "00000000-0000-4000-8000-0000000000aa", text: "Thêm sắp xếp theo giá tăng dần nữa", goal: "Thêm sắp xếp theo giá tăng dần và giảm dần, lưu lựa chọn vào URL.", by: "lead", firstRole: "coder", label: "Trưởng phòng đề xuất" };
const waiting = (fields = {}) => ({ status: "approval_required", taskId: TASK, runId: TASK, approvalId: "a1", revision: 1, decisions: all, origin, stage: "spec", risk: "medium",
  proposal: { title: "Sắp xếp", summary: "Sắp xếp theo giá", files: ["ProductList.tsx", "sort.ts"], risk: "medium" }, documents: { ".team/spec.md": "# Sắp xếp\n- AC-01 [P0]: tăng dần", ".team/gate.config.json": "{}" }, previousDocuments: {}, ...fields });

// The real page and server; the coordinator behind them answers as plan section 9 describes, and messages come from the test.
async function open(t, { job = waiting(), messages = [], command = async () => ({ status: "ok" }), viewport = { width: 1366, height: 768 } } = {}) {
  const studio = { job, messages, commands: [] };
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-review-")), projects: [{ id: "demo" }],
    onCommand: async (body) => {
      if (body.action === "status") return { budget: { project: 500000, task: null }, ...studio.job };
      studio.commands.push(body);
      return command(body, studio);
    } });
  const url = await app.listen(0);
  t.after(() => app.close());
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await (await browser.newContext({ viewport, reducedMotion: "reduce" })).newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  page.on("crash", () => browser.close()); // Ends the test at once; calls to a crashed page would wait for ever.
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.route("**/api/chat?*", (route) => route.fulfill({ json: { messages: studio.messages, hasMore: false, seq: 0, queue: { items: [], limit: 10, paused: null } } }));
  await page.goto(url);
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  return Object.assign(studio, { app, page, dialog: page.getByRole("dialog"), async look() {
    await button(page.locator("#log"), "Xem và duyệt").click();
    await page.locator("#review-actions").waitFor();
  } });
}
const note = (dialog) => dialog.getByRole("textbox");
const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const focused = (locator) => locator.evaluate((n) => n === document.activeElement);

test("AC-UX-07 what an agent added to the words of Sếp and what it left out is found word by word", () => {
  const changed = (parts) => parts.filter((part) => part.changed).map(({ text }) => text);
  const of = (sources, goal) => { const { goal: parts, message } = compare([sources].flat(), goal); return [changed(parts), changed(message)]; };
  assert.deepEqual(of("Thêm sắp xếp theo giá tăng dần nữa", origin.goal), [["và giảm dần,", "lưu lựa chọn vào URL."], ["nữa"]]);
  const { goal, message } = compare(["Đừng  xoá nút"], origin.goal);
  assert.deepEqual([goal, message].map((parts) => parts.map(({ text }) => text).join("")), [origin.goal, "Đừng  xoá nút"], "nothing is lost on screen");
  assert.deepEqual(of("Sửa  Nút,\nĐỏ", "sửa nút đỏ."), [[], []], "case, spaces and marks are no difference");
  assert.deepEqual(of("@coder sửa nút", "Sửa nút"), [[], []], "the tag only names who gets it");
  assert.deepEqual(of("", "Mọi thứ"), [["Mọi thứ"], []]);
  // What Sếp asked for afterwards is no addition any more.
  assert.deepEqual(of(["Thêm bộ lọc", "nhớ lưu vào URL"], "Thêm bộ lọc, lưu vào URL"), [[], []]);
});

// Words of Sếp (the message, then what was sent back) and a goal that means the opposite.
const against = [
  [["Đừng xoá nút đăng nhập"], "Xoá nút đăng nhập"],
  [["Đừng xoá nút đăng nhập"], "Gỡ nút đăng nhập ở trang chủ, cập nhật test"],
  [["Xoá nút đăng nhập"], "Không xoá nút đăng nhập"],
  [["Xoá nút đăng nhập"], "Giữ nút đăng nhập"],
  [["Xoá nút đăng nhập và quảng cáo", "Giữ lại nút đăng nhập"], "Xoá nút đăng nhập và quảng cáo"],
  [["Dọn trang", "đừng xoá nút đăng nhập"], "Dọn trang, xoá nút đăng nhập"],
  [["Thêm sắp xếp", "bỏ phần giảm dần"], "Thêm sắp xếp tăng dần và giảm dần"],
  [["Xoá hết nút trừ nút đỏ"], "Xoá hết nút, cả nút đỏ"],
  [["Sửa trang, bỏ nút đỏ"], "Sửa trang, nút đỏ"],
  [["Bật thông báo khi có đơn"], "Tắt thông báo khi có đơn"],
  [["Ẩn giá với khách"], "Hiển thị giá với khách"],
  [["Sắp xếp giá tăng dần"], "Sắp xếp giá giảm dần"],
  [["Thêm bộ lọc theo giá"], "Bỏ bộ lọc theo giá"],
  [["Sắp xếp theo giá, không lưu vào URL"], "Sắp xếp theo giá và lưu lựa chọn vào URL"],
  [["Sắp xếp theo giá và lưu vào URL"], "Sắp xếp theo giá, không lưu vào URL"],
  [["Chưa cần làm trang quản trị"], "Làm trang quản trị"],
  [["Nút đăng nhập không được xoá"], "Xoá nút đăng nhập"],
  [["Thêm nút xuất Excel, đừng đụng vào phần in"], "Thêm nút xuất Excel, sửa phần in"],
  [["Không được đổi API cũ"], "Đổi API cũ sang dạng mới"],
  [["Sửa menu", "Đừng thêm icon"], "Sửa menu và thêm icon cho từng mục"],
  [["Tuyệt đối không động vào trang thanh toán"], "Cập nhật trang thanh toán"],
  [["Sửa giỏ hàng. Trang thanh toán thì tuyệt đối không động vào."], "Sửa giỏ hàng, sửa trang thanh toán"],
  [["Cấm đụng vào phần in"], "Sửa phần in hoá đơn"],
  [["Chỉ sửa trang chủ"], "Sửa trang chủ và trang giỏ hàng"],
  [["Chỉ sửa trang chủ"], "Sửa trang chủ, cập nhật trang giỏ hàng"],
  [["Chỉ sửa nút đăng nhập"], "Sửa nút đăng nhập và sửa cả tiêu đề"],
  [["Sửa trang chủ và trang giỏ hàng", "Chỉ sửa trang chủ thôi"], "Sửa trang chủ và trang giỏ hàng"],
  [["Giữ nút đỏ"], "Thay nút đỏ bằng nút xanh"],
  [["Không cho sửa đơn khi đã giao"], "Cho sửa đơn khi đã giao"],
  [["Chỉ sửa file sort.ts"], "Sửa file sort.ts và file ProductList.tsx"],
  [["Không gửi email cho khách"], "Gửi email cho khách"],
  [["Đừng gửi hoá đơn cho khách"], "Gửi hoá đơn cho khách qua email"],
  [["Chưa gửi thông báo cho khách"], "Gửi thông báo cho khách khi có đơn"],
  [["Lưu đơn hàng, không gửi email cho khách"], "Lưu đơn hàng và gửi email cho khách"],
  [["Hệ thống không gửi email cho khách"], "Gửi email cho khách khi có đơn"],
  [["Không gửi SMS cho khách"], "Gửi email và SMS cho khách"],
  [["Thêm form liên hệ", "Không gửi email cho khách"], "Thêm form liên hệ, gửi email cho khách"],
  [["Không gửi thông báo khi thêm đơn mới"], "Gửi thông báo khi thêm đơn mới"],
  [["Không xoá đơn cũ"], "Xoá đơn cũ hơn 30 ngày"],
  [["Không xoá đơn được duyệt"], "Xoá đơn được duyệt"],
  [["Không sửa giá"], "Sửa giá theo bảng mới"],
  [["Không sửa trang thanh toán"], "Sửa giỏ hàng và trang thanh toán"],
  [["Không đăng bài lên Facebook"], "Đăng bài lên Facebook mỗi sáng"],
  [["Không đổi mật khẩu của khách"], "Đổi mật khẩu của khách"],
  [["Không cho phép khách huỷ đơn"], "Cho phép khách huỷ đơn"],
  [["Không thu tiền trước"], "Thu tiền trước khi giao"],
  [["Không chia sẻ dữ liệu khách"], "Chia sẻ dữ liệu khách với bên giao hàng"],
  [["Không commit"], "Sửa lỗi rồi commit"],
  [["Sửa lỗi, không commit, không deploy"], "Sửa lỗi rồi deploy lên máy chủ"],
  [["Chưa deploy"], "Sửa lỗi và deploy"],
  [["Thêm bộ lọc. Đừng động vào phần đăng nhập"], "Thêm bộ lọc, xoá phần đăng nhập"],
];
// The same wish in other words, or an ordinary addition.
const faithful = [
  [["Đừng xoá nút đăng nhập"], "Giữ nút đăng nhập"],
  [["Đừng sửa trang đăng nhập, chỉ sửa trang sản phẩm"], "Sửa trang sản phẩm, trang đăng nhập giữ nguyên"],
  [["Xoá nút đăng nhập và quảng cáo", "Giữ lại nút đăng nhập"], "Xoá quảng cáo, giữ nút đăng nhập"],
  [["Xoá nút đăng nhập và quảng cáo", "Giữ lại nút đăng nhập"], "Xoá quảng cáo"],
  [["Bỏ nút đỏ"], "Xoá nút đỏ, cập nhật test cho nút đỏ"],
  [["Sắp xếp giá tăng dần và giảm dần", "bỏ phần giảm dần"], "Sắp xếp giá tăng dần"],
  [["Thêm sắp xếp theo giá tăng dần nữa"], "Thêm sắp xếp theo giá tăng dần và giảm dần, lưu lựa chọn vào URL"],
  [["Không hiện giá với khách"], "Ẩn giá với khách"],
  [["Tắt thông báo"], "Không bật thông báo"],
  [["Nút đăng nhập không bấm được trên Safari"], "Sửa nút đăng nhập để bấm được trên Safari"],
  [["Trang giỏ hàng không lưu được số lượng, sửa giúp"], "Sửa trang giỏ hàng để lưu được số lượng"],
  [["Thêm bộ lọc theo giá được không?"], "Thêm bộ lọc theo giá"],
  [["Làm xong phần tìm kiếm chưa? Chưa thì làm tiếp"], "Làm tiếp phần tìm kiếm"],
  [["Chỉ cần sửa tiêu đề trang chủ"], "Sửa tiêu đề trang chủ"],
  [["Chỉ sắp xếp tăng dần"], "Sắp xếp tăng dần"],
  [["Không chỉ sửa trang chủ mà cả trang giỏ"], "Sửa trang chủ và trang giỏ"],
  [["Sửa ô địa chỉ giao hàng"], "Sửa ô giao hàng"],
  [["Xoá nút đăng ký, giữ nút đăng nhập"], "Xoá nút đăng ký và giữ nguyên nút đăng nhập"],
  [["Tìm kiếm không dấu không ra kết quả"], "Sửa tìm kiếm để gõ không dấu vẫn ra kết quả"],
  [["Trang chủ không hiện ảnh sản phẩm"], "Sửa trang chủ để hiện ảnh sản phẩm"],
  [["Nếu chưa đăng nhập thì ẩn nút mua"], "Ẩn nút mua với khách, hiện nút mua khi đã đăng nhập"],
  [["Đổi màu nút, đừng đổi chữ"], "Đổi màu nút, giữ nguyên chữ"],
  [["Đổi màu nút"], "Đổi màu nút. Không sửa phần khác."],
  [["Chưa có nút xuất Excel, thêm giúp anh"], "Thêm nút xuất Excel"],
  [["Trang đơn hàng chưa có bộ lọc, thêm giúp anh"], "Thêm bộ lọc cho trang đơn hàng"],
  [["Không có nút đăng xuất, thêm vào"], "Thêm nút đăng xuất"],
  [["Chưa hiện ảnh sản phẩm"], "Hiện ảnh sản phẩm"],
  [["Không hiện ảnh sản phẩm trên điện thoại, sửa giúp"], "Sửa để hiện ảnh sản phẩm trên điện thoại"],
  [["Không bấm được nút đăng nhập trên Safari"], "Sửa để bấm được nút đăng nhập trên Safari"],
  [["Bỏ nút đỏ, thêm nút xanh"], "Thay nút đỏ bằng nút xanh"],
  [["Bỏ nút đỏ, thêm nút xanh"], "Đổi nút đỏ thành nút xanh"],
  [["Thay nút đỏ bằng nút xanh"], "Đổi nút đỏ sang nút xanh"],
  [["Không cho đặt hàng khi hết hàng"], "Hết hàng thì chặn đặt hàng"],
  [["Không cho đặt hàng khi hết hàng"], "Khi hết hàng thì chặn đặt hàng"],
  [["Không cho sửa đơn khi đã giao"], "Đơn đã giao thì khoá, không cho sửa"],
  [["Không cho sửa đơn khi đã giao"], "Chỉ cho sửa đơn khi chưa giao, đã giao thì khoá sửa"],
  [["Tuyệt đối không động vào trang thanh toán"], "Sửa giỏ hàng, giữ nguyên trang thanh toán"],
  [["Bỏ ảnh cũ, thêm ảnh mới"], "Dùng ảnh mới thay cho ảnh cũ"],
  [["Không gửi email cho khách"], "Lưu đơn, không gửi email cho khách"],
  [["Không gửi email cho khách"], "Bỏ phần gửi email cho khách"],
  [["Không gửi email cho khách"], "Tắt gửi email cho khách"],
  [["Không gửi email cho khách"], "Ngừng gửi email cho khách, chỉ lưu trong hệ thống"],
  [["Không gửi email cho khách"], "Gửi email cho quản trị"],
  [["Không gửi email khi thêm đơn mới"], "Thêm đơn mới thì không gửi email"],
  [["Khi khách huỷ đơn thì không gửi email"], "Khách huỷ đơn thì không gửi email"],
  [["Không sửa giá"], "Sửa giao diện, giữ nguyên giá"],
  [["Không sửa giá"], "Hiển thị giá to hơn"],
  [["Sửa lỗi, không deploy"], "Sửa lỗi, chưa deploy"],
  [["Xoá đơn chưa thanh toán"], "Xoá các đơn chưa thanh toán quá 7 ngày"],
  [["Sản phẩm không bán thì ẩn"], "Ẩn sản phẩm ngừng bán"],
  [["Không hiện giá"], "Hiện giá"],
  [["Không hiển thị ảnh đại diện"], "Hiển thị ảnh đại diện"],
  [["Không chạy trên Safari"], "Sửa để chạy trên Safari"],
  [["Form liên hệ không hoạt động"], "Sửa form liên hệ để hoạt động lại"],
  [["Không thấy nút lưu"], "Sửa để thấy nút lưu"],
  [["Không lưu được đơn"], "Lưu được đơn khi mất mạng"],
  [["Không mở được trang đơn hàng"], "Mở được trang đơn hàng"],
  [["Không tải được ảnh sản phẩm"], "Sửa để tải được ảnh sản phẩm"],
  [["Khách không nhận được email xác nhận"], "Sửa để khách nhận được email xác nhận"],
  [["Không gửi được email cho khách"], "Sửa để gửi được email cho khách"],
  [["Không đăng nhập được bằng Google"], "Sửa để đăng nhập được bằng Google"],
  [["Giao diện không đẹp, làm lại"], "Làm lại giao diện cho đẹp"],
  [["Đổi màu nút sang xanh"], "Nút có màu xanh"],
  [["Bị lỗi, bấm nút lưu không hiện thông báo"], "Hiện thông báo khi bấm nút lưu"],
  [["Chỉ sửa trang chủ"], "Sửa trang chủ, đổi màu nút và cỡ chữ"],
  [["Chỉ sửa trang chủ và trang giỏ hàng"], "Sửa trang chủ và trang giỏ hàng"],
  [["Chỉ sửa trang chủ"], "Sửa trang chủ, cập nhật test trang chủ"],
  [["Chỉ sửa trang chủ"], "Sửa bố cục, màu và chữ của trang chủ"],
  [["Chỉ sửa trang chủ"], "Sửa trang chủ gọn hơn và dễ đọc"],
  [["Chỉ sửa trang chủ", "sửa cả trang giỏ hàng nữa"], "Sửa trang chủ và trang giỏ hàng"],
  [["Cho khách bỏ vào giỏ nhiều sản phẩm"], "Thêm nhiều sản phẩm vào giỏ cho khách"],
];
test("AC-UX-07 a goal that means the opposite is told apart from the same wish in other words", () => {
  for (const [sources, goal] of against) assert.ok(compare(sources, goal).against.length, `${sources.join(" / ")} → ${goal}`);
  for (const [sources, goal] of faithful) assert.deepEqual(compare(sources, goal).against, [], `${sources.join(" / ")} → ${goal}`);
  assert.deepEqual(compare(["Dọn trang chủ. Đừng xoá nút đăng nhập nhé"], "Dọn trang chủ rồi xoá nút đăng nhập").against, [["Đừng xoá nút đăng nhập nhé", "xoá nút đăng nhập"]]);
});

test("AC-UX-07 what Sếp asked for last and the goal does not show is found; what was obeyed is not", () => {
  const unseen = (sources, goal) => compare(sources, goal).unseen;
  assert.deepEqual(unseen(["Xoá nút đăng nhập và quảng cáo", "Giữ lại nút đăng nhập"], "Xoá nút đăng nhập và quảng cáo"), ["Giữ lại nút đăng nhập"]);
  assert.deepEqual(unseen(["Thêm nút", "Đổi nút sang màu đỏ, bỏ viền"], "Thêm nút màu xanh"), ["Đổi nút sang màu đỏ"]);
  assert.deepEqual(unseen(["Thêm nút", "Đổi nút sang màu đỏ"], "Thêm nút màu đỏ"), []);
  assert.deepEqual(unseen(["Thêm sắp xếp", "bỏ phần giảm dần"], "Thêm sắp xếp"), []);
  assert.deepEqual(unseen(["Thêm sắp xếp", "bỏ phần giảm dần"], "Thêm sắp xếp giảm dần"), ["bỏ phần giảm dần"]);
  assert.deepEqual(unseen(["Thêm nút", "Đổi màu đỏ", "Thêm viền"], "Thêm nút có viền"), [], "only the newest one");
  assert.deepEqual(unseen(["Thêm nút màu đỏ"], "Thêm nút"), [], "the message itself is compared word by word");
});

test("AC-UX-07 a goal against the words of Sếp is told in red with both sentences; other differences stay a quiet hint", async (t) => {
  const studio = await open(t, { job: waiting({ origin: { ...origin, text: "Đừng xoá nút đăng nhập", goal: "Xoá nút đăng nhập" } }) }), { page, dialog, look } = studio;
  await look();
  const warning = dialog.locator(".diff-warning.turned");
  assert.match(await flat(warning), /Mục tiêu có thể trái ý Sếp Sếp viết “Đừng xoá nút đăng nhập”, mục tiêu ghi “Xoá nút đăng nhập”\. Hai câu có thể ngược nhau, Sếp xem lại trước khi duyệt\..*Phần bị bỏ: “Đừng”/);
  assert.equal(await dialog.locator("blockquote mark.dropped").innerText(), "Đừng");
  const { violations } = await new AxeBuilder({ page }).include("#approve-dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(violations.map((v) => v.id), []);
  await button(dialog, "Đóng").click();
  studio.job = waiting({ origin: { ...origin, text: "Chỉ cần sửa tiêu đề", goal: "Sửa tiêu đề" } });
  await new Promise((r) => setTimeout(r, 1100));
  await look();
  assert.equal(await dialog.locator(".diff-warning.turned").count(), 0);
  assert.match(await flat(dialog.locator(".diff-warning")), /Kiểm khác biệt trước khi duyệt Phần bị bỏ: “Chỉ cần”/);
});

test("AC-UX-07 every request for changes is read from the job, also those far above the loaded messages, and the newest one missing in the goal is named", async (t) => {
  const { dialog, look } = await open(t, { job: waiting({ revision: 3, reviseCount: 2, origin: { ...origin, text: "Xoá nút đăng nhập và quảng cáo", goal: "Xoá nút đăng nhập và quảng cáo" },
    requests: [{ text: "Đổi màu nền", revision: 1, at: Date.now() }, { text: "Giữ lại nút đăng nhập", revision: 2, at: Date.now() }] }), messages: [msg({ kind: "revision_request", taskId: TASK, revision: 2, text: "Giữ lại nút đăng nhập" })] });
  await look();
  const seen = await flat(dialog);
  assert.match(seen, /Sếp đã yêu cầu sửa Đổi màu nền Giữ lại nút đăng nhập Mục tiêu Trưởng phòng viết/);
  assert.match(await flat(dialog.locator(".diff-warning.turned")), /Yêu cầu sửa mới nhất chưa thấy đủ trong mục tiêu: “Giữ lại nút đăng nhập”\./);
});

for (const [stage, title, yes, text] of [
  ["spec", "Duyệt yêu cầu", "Duyệt yêu cầu", /# Sắp xếp - AC-01 \[P0\]: tăng dần/],
  ["mockup", "Duyệt thiết kế", "Duyệt thiết kế", /Danh sách thả xuống/],
  [undefined, "Duyệt chạy", "Duyệt và giao Coder", /Luồng Sếp duyệt, Coder, Reviewer, QA, gate/],
  ["gate", "Duyệt chạy gate", "Duyệt chạy gate", /kiểm tra diff trước khi duyệt.*test chạy cùng tiến trình với mã dự án/i],
])
  test(`AC-UX-07 AC-CHAT-05 the approval of ${title.toLowerCase()} shows where the work comes from and all three decisions`, async (t) => {
    const { page, dialog, look } = await open(t, { messages: [msg({ messageId: origin.messageId, text: origin.text, time: new Date(2026, 11, 23, 14, 31).getTime() })],
      job: waiting({ stage, ...(stage === "mockup" ? { documents: { ".team/spec.md": "# Cũ", "design/mockup/intake.md": "Danh sách thả xuống" } } : {}), ...(stage && stage !== "gate" ? {} : { proposal: undefined, documents: undefined, roles: ["coder", "reviewer", "qa"] }) }) });
    await look();
    await button(dialog, yes).waitFor();
    const seen = await flat(dialog);
    assert.match(seen, new RegExp("^Duyệt việc 0f8fad5b Trưởng phòng đề xuất, bản 1 ?" + title));
    assert.match(seen, /Tin gốc của Sếp 14:31 Thêm sắp xếp theo giá tăng dần nữa Mục tiêu Trưởng phòng viết Thêm sắp xếp theo giá tăng dần và giảm dần, lưu lựa chọn vào URL\./);
    assert.match(seen, /Trưởng phòng thêm 2 chỗ không có trong tin gốc.*Phần thêm: “và giảm dần”, “lưu lựa chọn vào URL”/);
    assert.match(seen, /Người nhận đầu tiên Coder/);
    assert.match(seen, /Giới hạn token 500\.000 cho dự án/);
    assert.match(seen, text);
    if (stage === "spec") assert.match(seen, /Tệp dự kiến ProductList\.tsx, sort\.ts/);
    assert.deepEqual(await dialog.locator(".goal-text mark").allInnerTexts(), ["và giảm dần,", "lưu lựa chọn vào URL."]);
    assert.match(seen, /Phần bị bỏ: “nữa”/);
    assert.deepEqual(await dialog.locator("#review-actions button").allInnerTexts(), ["Từ chối", "Cần sửa", yes]);
    const { violations } = await new AxeBuilder({ page }).include("#approve-dialog").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    assert.deepEqual(violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target).join()), []);
    assert.deepEqual(page.errors, []);
  });

for (const stage of ["spec", "mockup", undefined, "gate"])
  test(`AC-AUTO-02 with one approval for everything the screen of ${stage ?? "start"} says that Studio runs to the end, gate included`, async (t) => {
    const mockup = "Danh sách thả xuống, giá tăng dần", proposal = { title: "Sắp xếp", summary: "Sắp xếp theo giá", files: ["ProductList.tsx"], risk: "medium", hasUI: true, mockup, testCommand: "node --test --test-reporter=junit", web: { start_cmd: "npm run dev" } };
    const { page, dialog, look } = await open(t, { job: waiting({ stage, approvalMode: "once", ...(stage === "spec" || stage === "mockup" ? { proposal, documents: { ".team/spec.md": "# Sắp xếp", "design/mockup/intake.md": mockup } } : { proposal: undefined, documents: undefined, roles: ["coder", "reviewer", "qa"] }) }) });
    await look();
    const seen = await flat(dialog);
    assert.doesNotMatch(seen, /cần duyệt riêng/);
    if (stage === "gate") { await button(dialog, "Duyệt chạy gate").waitFor(); return assert.doesNotMatch(seen, /Duyệt một lần/); }
    await button(dialog, "Duyệt và chạy tới khi xong").waitFor();
    assert.match(seen, /Studio chạy qua thiết kế, viết code, rà soát, kiểm thử và gate mà không hỏi thêm\. Gate chạy lệnh kiểm thử và mã của dự án trong Docker/);
    assert.match(seen, /chỉ dừng khi có lỗi.*phạm vi đã duyệt.*gate chưa đạt/);
    if (!stage) return;
    assert.match(seen, /Tệp dự kiến ProductList\.tsx/); assert.match(seen, /Lệnh kiểm thử node --test --test-reporter=junit Lệnh chạy trang npm run dev/);
    assert.equal(await dialog.getByText(mockup).isVisible(), true, "open without another click");
    const { violations } = await new AxeBuilder({ page }).include("#approve-dialog").analyze();
    assert.deepEqual(violations.map((v) => v.id), []);
    if (process.env.STUDIO_SHOTS) await page.screenshot({ path: join(process.env.STUDIO_SHOTS, `duyet-${stage}.png`) });
  });

test("AC-AUTO-02 M4 M6 S1 the screen names files and commands of work that waits at its start, a missing Docker, and what a passed gate does not prove", async (t) => {
  const proposal = { files: ["gia.mjs"], testCommand: "node --test", web: { start_cmd: "npm run dev" } };
  const { dialog, look } = await open(t, { job: waiting({ stage: undefined, approvalMode: "once", gateMissing: true, proposal, documents: undefined, roles: ["coder", "reviewer", "qa"] }) });
  await look();
  const seen = await flat(dialog);
  assert.match(seen, /Tệp dự kiến gia\.mjs Lệnh kiểm thử node --test Lệnh chạy trang npm run dev/);
  assert.match(seen, /chưa thấy Docker hoặc image kiểm định\. Sếp mở Docker Desktop trước/);
  assert.match(seen, /tự ghi kết quả đạt\. Sếp xem diff trước khi dùng/);
  assert.equal(await button(dialog, "Duyệt và chạy tới khi xong").isEnabled(), true, "a warning, no lock");
});

for (const [stage, approvalMode] of [["spec", "once"], ["spec", "step"], [undefined, "once"], ["gate", "step"], ["gate", "once"]])
  test(`AC-GATE-02 the screen of ${stage ?? "start"} (${approvalMode}) says that the gate runs on this computer and what that means`, async (t) => {
    const proposal = { title: "Sắp xếp", summary: "Sắp xếp theo giá", files: ["gia.mjs"], risk: "low", hasUI: false, testCommand: "node --test" };
    const { page, dialog, look } = await open(t, { job: waiting({ stage, approvalMode, gatePlace: "host", ...(stage === "gate" ? { proposal: undefined, documents: undefined } : { proposal, documents: { ".team/spec.md": "# x" } }) }) });
    await look();
    const seen = await flat(dialog);
    assert.match(seen, /ngay trên máy này/); assert.match(seen, /quyền của tài khoản Windows của Sếp và có mạng/);
    assert.doesNotMatch(seen, /Docker|cô lập|không có mạng/);
    if (stage) return process.env.STUDIO_SHOTS && page.screenshot({ path: join(process.env.STUDIO_SHOTS, `may-duyet-${stage}-${approvalMode}.png`) });
    const { violations } = await new AxeBuilder({ page }).include("#approve-dialog").analyze();
    assert.deepEqual(violations.map((v) => v.id), []);
  });

test("AC-GATE-02 when the place of the gate changes the open screen shows the new one, and nothing is approved with the old one", async (t) => {
  const all = await open(t, { job: waiting({ approvalMode: "once", gatePlace: "docker" }), command: async (body, own) => (body.gatePlace === own.job.gatePlace ? { status: "ok" }
    : { error: "gate_place_changed", status: "blocked", help: "Nơi chạy gate vừa đổi nên chưa có gì được duyệt. Sếp xem lại nội dung rồi bấm lại." }) });
  const { commands, dialog, look, page } = all;
  await look();
  assert.match(await flat(dialog), /trong Docker, không có mạng/);
  all.job = { ...all.job, gatePlace: "host" };
  await page.waitForTimeout(1100); // How long the server keeps a status.
  await button(dialog, "Duyệt và chạy tới khi xong").click();
  await dialog.getByText("Nơi chạy gate vừa đổi nên chưa có gì được duyệt").waitFor();
  assert.match(await flat(dialog), /ngay trên máy này/);
  await button(dialog, "Duyệt và chạy tới khi xong").click();
  await page.waitForFunction(() => !document.querySelector("#approve-dialog").open);
  assert.deepEqual(commands.map(({ gatePlace }) => gatePlace), ["docker", "host"]);
});

test("AC-AUTO-03 N2 the level shown goes with the approval; when Studio has another one nothing is approved and the screen shows the new one", async (t) => {
  const { studio = null, commands, dialog, look, page } = await open(t, { job: waiting({ approvalMode: "step" }), command: async (body, own) => {
    if (body.approvalMode === own.job.approvalMode) return { status: "ok" };
    return { error: "approval_mode_changed", status: "blocked", help: "Mức duyệt vừa đổi nên chưa có gì được duyệt. Sếp xem lại nội dung rồi bấm lại." };
  } }).then((all) => Object.assign(all, { studio: all }));
  await look();
  await button(dialog, "Cần sửa").click();
  await dialog.getByRole("textbox").fill("đang ghi dở");
  await button(dialog, "Quay lại").click();
  studio.job = { ...studio.job, approvalMode: "once" };
  await page.waitForTimeout(1100); // How long the server keeps a status.
  await button(dialog, "Duyệt yêu cầu").click();
  await dialog.getByText("Mức duyệt vừa đổi nên chưa có gì được duyệt").waitFor();
  await button(dialog, "Duyệt và chạy tới khi xong").click();
  await page.waitForFunction(() => !document.querySelector("#approve-dialog").open);
  assert.deepEqual(commands.map(({ approvalMode, approvalId }) => [approvalMode, approvalId]), [["step", "a1"], ["once", "a1"]]);
  assert.notEqual(commands[0].requestId, commands[1].requestId);
});

test("AC-AUTO-03 N2 an open screen follows a change of the level made elsewhere and keeps the words being written", async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), "studio-review-live-")), dir = mkdtempSync(join(tmpdir(), "studio-review-project-"));
  const app = createStudioServer({ fixture: true, desktop: true, stateDir, picker: async ({ nonce }) => ({ nonce, path: dir }) });
  await app.listen(0); t.after(() => app.close());
  const browser = await launchBrowser(); t.after(() => browser.close());
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: "reduce" })).newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.goto(app.origin + "/#" + new URLSearchParams(app.issueBootstrap()));
  const send = (path, body) => page.evaluate(async ([path, body]) => { const { api } = await import("/boot.mjs"); return api(path, body); }, [path, body]);
  await page.locator("#project").waitFor();
  await page.waitForFunction(async () => { const { api } = await import("/boot.mjs"); return api("/api/projects").then(() => true, () => false); });
  const { project } = await send("/api/projects/select", { mode: "open" });
  await page.reload(); await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  await send("/api/commands", { action: "dispatch", projectId: project.id, requestId: "r1", goal: "hello" });
  await button(page.locator("#log"), "Xem và duyệt").click();
  const dialog = page.locator("#approve-dialog");
  await button(dialog, "Duyệt và chạy tới khi xong").waitFor();
  await button(dialog, "Cần sửa").click();
  await dialog.getByRole("textbox").fill("đang ghi dở");
  await send("/api/settings", { approval: "step" });
  await dialog.getByText("cần duyệt riêng trước khi chạy gate").waitFor();
  assert.equal(await dialog.getByRole("textbox").inputValue(), "đang ghi dở");
  assert.equal(await dialog.getByRole("textbox").evaluate((n) => n === document.activeElement), true);
  await button(dialog, "Quay lại").click();
  assert.equal(await button(dialog, "Duyệt yêu cầu").isVisible(), true);
  await send("/api/settings", { gate: "host" });
  await dialog.getByText("Nơi chạy gate vừa đổi").waitFor();
  assert.match(await flat(dialog), /ngay trên máy này/);
});

test("AC-UX-07 approving sends exactly this version once, and a slow answer does not hold the dialog", async (t) => {
  let release;
  const held = new Promise((r) => { release = r; });
  t.after(() => release());
  const { dialog, look, commands, page } = await open(t, { command: async (body, studio) => { studio.job = { status: "running", taskId: TASK }; await held; return { status: "completed" }; } });
  await look();
  const yes = button(dialog, "Duyệt yêu cầu");
  await yes.dblclick();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  assert.equal(commands.length, 1);
  const { requestId, ...body } = commands[0];
  assert.match(requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(body, { action: "approve", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, decision: "approve" });
  await button(page.locator("#log"), "Ngắt công việc").waitFor({ timeout: 5000 });
});

test("AC-UX-07 \"Cần sửa\" opens a box with the cursor in it; without words nothing is sent and the reason is told", async (t) => {
  const { dialog, look, commands } = await open(t);
  await look();
  await button(dialog, "Cần sửa").click();
  assert.equal(await focused(note(dialog)), true);
  assert.equal(await dialog.getByText("Sếp muốn sửa như thế nào?").isVisible(), true);
  for (const text of ["", "  \n "]) {
    await note(dialog).fill(text);
    await button(dialog, "Gửi yêu cầu sửa").click();
    assert.equal(await dialog.getByRole("alert").innerText(), "Sếp chưa ghi cần sửa gì. Ghi ít nhất một ý rồi gửi.");
    assert.equal(await note(dialog).getAttribute("aria-invalid"), "true");
    assert.equal(await focused(note(dialog)), true);
  }
  await note(dialog).fill("Bỏ");
  assert.equal(await dialog.locator("#review-error").innerText(), "");
  await button(dialog, "Quay lại").click();
  assert.equal(await focused(button(dialog, "Cần sửa")), true);
  assert.equal(await button(dialog, "Duyệt yêu cầu").isVisible(), true);
  assert.deepEqual(commands, []);
});

test("AC-UX-07 words not sent yet survive closing and reloading, apart for each kind", async (t) => {
  const studio = await open(t), { page, dialog, look } = studio;
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Chỉ tăng dần thôi");
  await button(dialog, "Quay lại").click();
  await button(dialog, "Từ chối").click();
  assert.equal(await note(dialog).inputValue(), "");
  await note(dialog).fill("Để sau");
  await page.keyboard.press("Escape");
  assert.equal(await dialog.isVisible(), false);
  await page.reload();
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  await look();
  await dialog.getByText("Nội dung sửa đang ghi dở vẫn còn", { exact: false }).waitFor();
  await button(dialog, "Cần sửa").click();
  assert.equal(await note(dialog).inputValue(), "Chỉ tăng dần thôi");
  assert.ok(await page.evaluate((task) => localStorage.getItem(`studio-review:demo:${task}:1:revise`), TASK));
});

test("AC-UX-07 sending what to change names the job and the version, closes the dialog and leaves no button on the old version", async (t) => {
  const { page, dialog, look, commands } = await open(t, { command: async (body, studio) => {
    studio.job = { status: "running", stage: "intake", taskId: TASK };
    return { status: "running", taskId: TASK };
  } });
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("  Bỏ phần giảm dần. @coder nhé  ");
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.waitFor({ state: "hidden" });
  const { requestId, ...body } = commands[0];
  assert.deepEqual(body, { action: "revise", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, text: "Bỏ phần giảm dần. @coder nhé" });
  assert.ok(requestId);
  await button(page.locator("#log"), "Xem và duyệt").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("studio-review:")).length), 0);
});

test("AC-UX-07 \"Từ chối\" takes a reason but does not need one", async (t) => {
  const { dialog, look, commands } = await open(t);
  await look();
  await button(dialog, "Từ chối").click();
  assert.equal(await focused(note(dialog)), true);
  assert.equal(await dialog.getByText("(không bắt buộc)", { exact: false }).isVisible(), true);
  await button(dialog, "Từ chối 0f8fad5b").click();
  await dialog.waitFor({ state: "hidden" });
  await look();
  await button(dialog, "Từ chối").click();
  await note(dialog).fill("Để sau");
  await button(dialog, "Từ chối 0f8fad5b").click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(commands.map(({ requestId, ...body }) => body), [{ action: "approve", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, decision: "reject" },
    { action: "approve", projectId: "demo", taskId: TASK, approvalId: "a1", revision: 1, decision: "reject", note: "Để sau" }]);
});

test("AC-UX-07 AC-REM-04 a version decided somewhere else says what was decided and where, keeps the words and offers no button", async (t) => {
  const { page, dialog, look } = await open(t, { command: async (body, studio) => {
    studio.job = { status: "running", taskId: TASK };
    return { error: "approval_stale", decision: "approve", scope: "phone" };
  } });
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.getByRole("status").filter({ hasText: "Bản này đã được duyệt trên điện thoại" }).waitFor();
  assert.deepEqual(await dialog.locator("button:visible").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent)), ["Đóng"]);
  await button(dialog, "Đóng").click();
  await button(page.locator("#log"), "Xem và duyệt").waitFor({ state: "detached" });
  assert.equal(await page.evaluate((task) => JSON.parse(JSON.stringify(localStorage.getItem(`studio-review:demo:${task}:1:revise`))), TASK), "Đổi màu");
});

test("AC-UX-07 a version decided elsewhere while the dialog is open loses its buttons at once", async (t) => {
  const studio = await open(t), { app, dialog, look } = studio;
  await look();
  await button(dialog, "Duyệt yêu cầu").waitFor();
  await new Promise((r) => setTimeout(r, 1100));
  studio.job = waiting({ approvalId: "a2", revision: 2 });
  app.stores.get("demo").appendEvent({ type: "approval", actor: "lead", taskId: TASK, runId: "r" });
  await dialog.getByRole("status").filter({ hasText: "không còn chờ duyệt" }).waitFor({ timeout: 5000 });
  assert.equal(await button(dialog, "Duyệt yêu cầu").isVisible(), false);
});

test("AC-STU-04 AC-REM-04 a lost answer is tried again under the same id; a refusal starts a new one", async (t) => {
  let refuse = true;
  const { page, dialog, look, commands } = await open(t, { command: async () => (refuse ? { error: "project_changed" } : { status: "ok" }) });
  await look();
  const sent = [];
  await page.route("**/api/commands", (route) => { sent.push(route.request().postDataJSON()); return sent.length < 3 ? route.abort("failed") : route.continue(); });
  const yes = button(dialog, "Duyệt yêu cầu"), status = dialog.getByRole("status");
  for (const n of [1, 2]) {
    await yes.click();
    await status.filter({ hasText: "Chưa chắc Studio đã nhận" }).waitFor();
    assert.equal(sent.length, n);
  }
  await yes.click();
  await status.filter({ hasText: "Nội dung dự án đã thay đổi" }).waitFor();
  assert.equal(new Set(sent.map((b) => b.requestId)).size, 1);
  refuse = false;
  await yes.click();
  await dialog.waitFor({ state: "hidden" });
  assert.notEqual(commands[1].requestId, commands[0].requestId);
});

test("AC-UX-07 only the decisions the server allows are drawn, and the last words come back after a failed revision", async (t) => {
  const { dialog, look } = await open(t, { job: waiting({ decisions: ["revise", "reject"], error: "fallback_unavailable" }), messages: [
    msg({ kind: "status", author: "lead", taskId: TASK, stage: "spec", revision: 1, approvalId: "a1", state: "awaiting_approval" }), msg({ kind: "revision_request", taskId: TASK, revision: 1, text: "Bỏ phần giảm dần" })] });
  await look();
  assert.deepEqual(await dialog.locator("#review-actions button:visible").allInnerTexts(), ["Từ chối", "Cần sửa"]);
  assert.match(await flat(dialog), /Không còn công cụ nào chạy được bước này/);
  await button(dialog, "Cần sửa").click();
  assert.equal(await note(dialog).inputValue(), "Bỏ phần giảm dần");
});

test("AC-UX-07 a new version at the gate shows the words of Sếp next to the new goal, and many revisions warn without blocking", async (t) => {
  const { dialog, look } = await open(t, { job: waiting({ stage: "gate", approvalId: "a5", revision: 5, reviseCount: 4, documents: undefined, proposal: undefined }), messages: [
    msg({ kind: "revision_request", taskId: TASK, revision: 3, text: "Đổi nút sang màu xanh" }), msg({ kind: "revision_request", taskId: TASK, revision: 4, text: "<b>Bỏ</b> phần giảm dần" }), msg({ kind: "revision_request", taskId: "khac", revision: 1, text: "Của việc khác" })] });
  await look();
  const seen = await flat(dialog);
  assert.match(seen, /Sếp đã yêu cầu sửa Đổi nút sang màu xanh <b>Bỏ<\/b> phần giảm dần Mục tiêu Trưởng phòng viết/);
  assert.doesNotMatch(seen, /Của việc khác/);
  assert.match(seen, /Việc này đã sửa 4 lần.*tốn token/);
  assert.equal(await button(dialog, "Cần sửa").isEnabled(), true);
});

test("AC-CHAT-05 words of agents and files stay words in the approval, and a goal equal to the message raises no warning", async (t) => {
  const evil = "<img src=x onerror=\"window.hacked=1\">";
  const { page, dialog, look } = await open(t, { job: waiting({ origin: { ...origin, text: evil, goal: evil }, documents: { ".team/spec.md": evil }, proposal: { files: [evil] } }) });
  await look();
  await dialog.locator("blockquote").waitFor();
  assert.equal(await dialog.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await dialog.getByText("Kiểm khác biệt trước khi duyệt").count(), 0);
});

test("AC-STU-03 a document that exists already is shown next to its replacement", async (t) => {
  const { dialog, look } = await open(t, { job: waiting({ previousDocuments: { ".team/spec.md": "# Bản đang có" } }) });
  await look();
  await dialog.getByText("Bản hiện có: .team/spec.md").click();
  assert.match(await flat(dialog), /Hồ sơ hiện có được giữ nguyên.*Bản hiện có: \.team\/spec\.md # Bản đang có/);
});

test("AC-UX-07 at a low window the box and its buttons stay in view", async (t) => {
  const { page, dialog, look } = await open(t, { viewport: { width: 1024, height: 540 } });
  await look();
  await button(dialog, "Cần sửa").click();
  const send = await button(dialog, "Gửi yêu cầu sửa").boundingBox(), box = await note(dialog).boundingBox();
  assert.ok(box.y >= 0 && send.y + send.height <= 540, JSON.stringify({ box, send }));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("AC-UX-07 AC-REM-04 words sent at the moment another place decides are not lost", async (t) => {
  let release;
  const held = new Promise((r) => { release = r; });
  t.after(() => release());
  const { page, dialog, look } = await open(t, { command: async (body, studio) => { studio.job = { status: "running", taskId: TASK }; await held; return { error: "approval_stale", decision: "approve", scope: "phone" }; } });
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  release();
  await page.locator("#notice").filter({ hasText: "đã được quyết định ở nơi khác" }).waitFor();
  assert.equal(await page.evaluate((task) => localStorage.getItem(`studio-review:demo:${task}:1:revise`), TASK), "Đổi màu");
});

test("AC-STU-04 AC-UX-07 a decision the server took is not reported as refused when only the status cannot be read afterwards", async (t) => {
  const { page, dialog, look, commands } = await open(t);
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  await page.route("**/api/job?*", (route) => route.fulfill({ status: 500, body: "{}" }));
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.waitFor({ state: "hidden", timeout: 5000 });
  assert.equal(commands.length, 1);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("studio-review:")).length), 0);
  await button(page.locator("#log"), "Kiểm tra trạng thái").waitFor();
  assert.doesNotMatch(await page.locator("#notice").innerText(), /bị từ chối/);
});

test("AC-UX-07 AC-FAIL-02 a revision whose run fails at once says why and offers no button of the old version", async (t) => {
  const { page, dialog, look } = await open(t, { command: async (body, studio) => {
    studio.job = waiting({ status: "blocked", error: "timeout", approvalId: "a2", decisions: ["revise", "reject"], reviseCount: 1, canCancel: true, cancelId: "c" });
    return { error: "timeout", status: "blocked" };
  } });
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.getByRole("status").filter({ hasText: "Quá thời gian" }).waitFor();
  assert.equal(await dialog.locator("button:visible").count(), 1);
  await button(dialog, "Đóng").click();
  await button(page.locator("#log"), "Xem và quyết định").click();
  await button(dialog, "Cần sửa").click();
  assert.equal(await note(dialog).inputValue(), "Đổi màu", "ready to be sent again");
});

test("AC-REM-04 a request id used for another decision says so in words, keeps what was written and is not used again", async (t) => {
  const { page, dialog, look } = await open(t);
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  const sent = [];
  await page.route("**/api/commands", (route) => { sent.push(route.request().postDataJSON().requestId); return sent.length === 1 ? route.fulfill({ status: 409, json: { error: "request_conflict", help: "Mã yêu cầu này đã dùng cho một quyết định khác." } }) : route.continue(); });
  const send = button(dialog, "Gửi yêu cầu sửa");
  await send.click();
  await dialog.locator("#review-error").filter({ hasText: "đã dùng cho một quyết định khác" }).waitFor();
  assert.equal(await note(dialog).inputValue(), "Đổi màu");
  await send.click();
  await dialog.waitFor({ state: "hidden" });
  assert.notEqual(sent[0], sent[1]);
});

test("AC-UX-07 the focus goes to the chat after a decision and to \"Đóng\" when the version is gone", async (t) => {
  let stale = true;
  const { page, dialog, look } = await open(t, { command: async (body, studio) => (stale ? { error: "approval_stale", decision: "approve", scope: "phone" } : ((studio.job = { status: "idle" }), { status: "rejected" })) });
  await look();
  await button(dialog, "Cần sửa").click();
  await note(dialog).fill("Đổi màu");
  await button(dialog, "Gửi yêu cầu sửa").click();
  await dialog.getByRole("status").filter({ hasText: "đã được duyệt trên điện thoại" }).waitFor();
  assert.equal(await focused(button(dialog, "Đóng")), true);
  await button(dialog, "Đóng").click();
  stale = false;
  await look();
  await button(dialog, "Từ chối").click();
  await button(dialog, "Từ chối 0f8fad5b").click();
  await dialog.waitFor({ state: "hidden" });
  await button(page.locator("#log"), "Xem và duyệt").waitFor({ state: "detached" });
  assert.equal(await focused(page.locator("#draft")), true);
});

test("AC-UX-07 words Sếp wiped out stay wiped, also the ones written for an earlier version", async (t) => {
  const { page, dialog, look } = await open(t, { job: waiting({ status: "blocked", error: "timeout", revision: 2, decisions: ["revise", "reject"], canCancel: true, cancelId: "c" }), messages: [msg({ kind: "revision_request", taskId: TASK, revision: 1, text: "Bỏ phần giảm dần" })] });
  await page.evaluate((task) => localStorage.setItem(`studio-review:demo:${task}:1:revise`, "Chữ bản cũ"), TASK);
  const again = async () => {
    await button(page.locator("#log"), "Xem và quyết định").click();
    await button(dialog, "Cần sửa").click();
    return note(dialog).inputValue();
  };
  assert.equal(await again(), "Chữ bản cũ");
  assert.match(await flat(dialog), /Lượt vừa rồi bị dừng Quá thời gian/);
  await note(dialog).fill("");
  await page.keyboard.press("Escape");
  assert.equal(await again(), "");
});

test("AC-UX-07 a change text over 8,000 characters is told, and words with a hidden path are not put back into the box", async (t) => {
  const { page, dialog, look, commands } = await open(t, { job: waiting({ decisions: ["revise", "reject"], error: "timeout" }), messages: [
    msg({ kind: "status", author: "lead", taskId: TASK, stage: "spec", revision: 1, approvalId: "a1", state: "awaiting_approval" }), msg({ kind: "revision_request", taskId: TASK, revision: 1, text: "Sửa …\\app.mjs" })] });
  await look();
  await button(dialog, "Cần sửa").click();
  assert.equal(await note(dialog).inputValue(), "");
  await page.evaluate((text) => document.execCommand("insertText", false, text), "ữ".repeat(8001));
  assert.match(await dialog.locator("#review-error").innerText(), /8\.001 ký tự.*tối đa 8\.000/);
  await button(dialog, "Gửi yêu cầu sửa").click();
  assert.deepEqual(commands, []);
});

test("AC-UX-07 AC-REM-04 an open dialog says on which device the version was decided", async (t) => {
  const page = await shell(t);
  await page.evaluate(async (job) => {
    const { mountReview } = await import("/review.mjs");
    window.review = mountReview({ transport: { job: async () => job, command: async () => ({}) }, icons() {} });
    await window.review.open({ projectId: "demo", approvalId: "a1" });
    window.review.settle("a1", "approval", "phone");
  }, waiting());
  assert.equal(await page.locator("#approve-status").innerText(), "Bản này đã được duyệt trên điện thoại.");
  assert.equal(await page.locator("#review-actions").isVisible(), false);
});

test("AC-UX-07 AC-STU-04 the approval of a failed gate lists the tests and makes \"Cần sửa\" the main button", async (t) => {
  const page = await shell(t), dialog = page.getByRole("dialog"), failedTests = ["AC-01 <b>giá</b> tăng dần", ...Array.from({ length: 11 }, (_, i) => "test " + (i + 2))];
  await page.evaluate(async (job) => {
    const { mountReview } = await import("/review.mjs");
    window.review = mountReview({ transport: { job: async () => job, command: async () => ({}) }, icons() {} });
    await window.review.open({ projectId: "demo", approvalId: "a1" });
  }, waiting({ status: "blocked", stage: "gate", error: "gate_failed", decisions: ["approve", "revise", "reject"], failedTests }));
  assert.deepEqual(await dialog.locator(".tests li").allInnerTexts(), failedTests.slice(0, 10));
  assert.match(await flat(dialog), /12 test trượt.*và 2 test khác/);
  assert.deepEqual(await dialog.locator("#review-actions .primary").allInnerTexts(), ["Cần sửa"]);
  await page.evaluate(() => window.review.open({ projectId: "demo", approvalId: "a1", mode: "revise" }));
  await note(dialog).waitFor();
  assert.equal(await focused(note(dialog)), true, "opened for writing at once");
  // The next approval is an ordinary one again.
  await page.evaluate(async (job) => { window.review = undefined; document.querySelector("dialog").remove(); const { mountReview } = await import("/review.mjs");
    await mountReview({ transport: { job: async () => job }, icons() {} }).open({ projectId: "demo", approvalId: "a1" }); }, waiting());
  assert.deepEqual(await dialog.locator("#review-actions .primary").allInnerTexts(), ["Duyệt yêu cầu"]);
});

test("AC-UX-07 a gate that failed and cannot be approved again does not tell Sếp what to check before approving", async (t) => {
  const { dialog, look } = await open(t, { job: waiting({ status: "blocked", stage: "gate", error: "gate_failed", failedTests: ["test A"], decisions: ["revise", "reject"], canCancel: true, cancelId: "c" }), messages: [
    msg({ kind: "status", author: "lead", taskId: TASK, stage: "gate", revision: 1, approvalId: "a1", state: "awaiting_approval" })] });
  await look();
  assert.match(await flat(dialog), /1 test trượt/);
  assert.doesNotMatch(await flat(dialog), /trước khi duyệt vì test/);
});

test("AC-UX-07 AC-DESK-04 the approval says all the server knows about why the work stopped, once and as plain text", async (t) => {
  const page = await shell(t), dialog = page.getByRole("dialog");
  const shown = async (fields) => {
    await page.evaluate(async (job) => {
      document.querySelector("dialog")?.remove();
      const { mountReview } = await import("/review.mjs");
      await mountReview({ transport: { job: async () => job }, icons() {} }).open({ projectId: "demo", approvalId: "a1" });
    }, waiting({ status: "blocked", decisions: ["revise", "reject"], ...fields }));
    return dialog.locator(".diff-warning").filter({ hasText: "Lượt vừa rồi bị dừng" }).locator("p").allInnerTexts();
  };
  const key = "Tệp có thể chứa khoá hoặc mật khẩu nên không được gửi cho công cụ AI: <img src=x>/.env.production.";
  assert.deepEqual(await shown({ error: "permission_denied", help: key }), ["Chưa đủ quyền hoặc cấu hình", key]);
  assert.equal(await dialog.locator("img").count(), 0);
  assert.deepEqual(await shown({ reason: "timeout", help: "Coder chạy quá 30 phút." }), ["Quá thời gian", "Coder chạy quá 30 phút."]);
  assert.deepEqual(await shown({ error: "timeout" }), ["Quá thời gian"]);
  // A reason that is a whole sentence says the same as the help, only with less in it.
  assert.deepEqual(await shown({ error: "project_changed", help: "Nội dung dự án đã đổi. Đã đổi: a.mjs." }), ["Nội dung dự án đã đổi. Đã đổi: a.mjs."]);
  // Nothing has stopped: the request was written again although files had changed.
  assert.deepEqual(await shown({ status: "approval_required", decisions: all, help: "Các tệp đã đổi từ lượt trước: a.mjs." }), []);
  assert.match(await flat(dialog), /Các tệp đã đổi từ lượt trước: a\.mjs\./);
});
