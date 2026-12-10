---
name: personalize
description: Dùng ở phiên đầu khi chưa có personal/profile.md, hoặc khi người dùng nói "cá nhân hoá lại": đọc memory và repo của người dùng trên máy, hỏi vài câu, rồi viết hồ sơ và skill riêng vào personal/
---

# Cá nhân hoá xưởng

Chạy ở **phiên chính** (cần hỏi người dùng). Mọi thứ đọc và ghi đều ở máy người dùng. Không gửi nội dung đi đâu, không commit `personal/` (đã nằm trong `.gitignore`).

## 1. Đọc trước khi hỏi (chỉ đọc, bỏ qua file không có)

| Nguồn | Lấy gì |
|---|---|
| `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` | Ngôn ngữ, cách xưng hô, luật làm việc, danh tính git theo thư mục |
| `~/.claude/projects/*/memory/MEMORY.md` rồi các file nó trỏ tới | Dự án đang có, quyết định đã chốt, phản hồi người dùng từng đưa (loại `feedback`, `user`) |
| `~/.gitconfig` (chỉ `includeIf` và đường dẫn) | Thư mục dự án cá nhân / công ty |
| 3–5 repo sửa gần nhất trong các thư mục trên | README, cấu hình lint/format, cấu trúc thư mục, `git log -30 --format=%s` (kiểu commit), stack hay dùng |
| Trang web hoặc ảnh giao diện người dùng chỉ ra | Gu màu, font, mật độ, icon, chuyển động |

Ghi chú tóm tắt, **không chép nguyên văn** memory. Không ghi secret, token, mật khẩu, số điện thoại, email của người khác.

## 2. Hỏi (tối đa 5 câu, mỗi lần một câu)

Chỉ hỏi điều nguồn trên chưa trả lời. Mỗi câu đưa A/B/C kèm `Đề xuất: X — vì …`, trả "ok" là nhận đề xuất. Gợi ý thứ tự:
1. Gọi người dùng thế nào, xưng hô ra sao, trả lời bằng ngôn ngữ nào.
2. Dự án mới đặt ở đâu; việc công ty ở đâu.
3. Gu giao diện: một trang/app họ thấy đẹp và một cái họ ghét; giao diện cũ nào **không** được bắt chước.
4. Tài liệu hay viết cho ai (khách, sếp, đội) và định dạng (.docx, Markdown, Google Docs).
5. Điều gì làm họ bực nhất khi agent làm việc (hỏi nhiều, tự ý, viết dài…).

## 3. Ghi

1. `personal/profile.md`:
   ```markdown
   # Hồ sơ người dùng
   - Tên gọi: …  · Xưng hô: …  · Ngôn ngữ trả lời: …
   - Múi giờ: …
   - Việc công ty: thư mục …, (quy ước riêng nếu có)
   - Git: danh tính theo thư mục do git quyết định; không đặt user.email từng repo
   - Điều cần tránh: …
   - Nguồn đã đọc: … (ngày)
   ```
2. `workshop.local.json`: `roots.personal`, `roots.company`, `search` (thư mục hay để repo), `dirs` (thư mục cho phép truy cập).
3. Với mỗi skill dưới đây, **chỉ khi** người dùng khác bản mặc định: chép `.agents/skills/<tên>/SKILL.md` sang `personal/skills/<tên>/SKILL.md`, giữ nguyên frontmatter `name`, sửa các mục khác cho đúng người dùng (ghi rõ rút từ đâu).
   - `ui-standard`: mục Gu (màu, font, icon, mẫu cấm bắt chước). Giữ nguyên quy tắc đo được và rubric C12.
   - `code-standards`: cấu trúc theo loại dự án, stack, đặt tên, kiểu commit, ngôn ngữ README.
   - `docs-standard`: định dạng, giọng văn, bộ tài liệu bàn giao.
   - `requirements`: cách hỏi (A/B/C hay câu mở), mức chi tiết khi trình duyệt.
   - `conventions`: điểm dừng thêm, quy ước git/thư mục riêng.
4. Chạy `npm run sync` rồi `npm run check`.
5. Báo người dùng ≤ 10 dòng: đã đọc nguồn nào, đã cá nhân hoá skill nào, điều gì còn để mặc định. Không dán nội dung memory.

## Làm lại

"Cá nhân hoá lại": đọc `personal/profile.md` hiện có, chỉ hỏi phần người dùng muốn đổi, sửa đè đúng chỗ, rồi `npm run sync`.
