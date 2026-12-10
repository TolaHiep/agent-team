---
name: conventions
description: Dùng ở mọi dự án và mọi agent: cách phân tuyến yêu cầu, điểm dừng hỏi người dùng, thư mục tự giải thích, CLAUDE.md có STATUS, git theo vị trí, file tạm, dữ liệu thật, chi phí cloud
---

# Quy ước làm việc của người dùng

## Điểm dừng hỏi người dùng

1. Duyệt yêu cầu (pha 1). 2. Duyệt mockup (pha 3, chỉ khi có giao diện). 3. Quay lại pha 1 vì lỗi thuộc yêu cầu thì hỏi lại.

Ngoài ra agent tự quyết và ghi `Quyết: … — vì … — nếu sai thì tốn …` vào `.team/decisions.md`. Không hỏi điều tự tra được. Subagent không hỏi người dùng.

**Ngoại lệ an toàn, vẫn dừng hỏi** (trước khi push/deploy hỏi cuối dự án): push/deploy, tạo tài nguyên cloud tốn tiền, đụng dữ liệu thật hay production, xoá thứ không do agent tạo.

Trạng thái coder: `XONG | XONG_CÓ_LO_NGẠI | VƯỚNG | THIẾU_THÔNG_TIN`. "Xong" chỉ khi gate chấm PASS, agent không tự khai xong.

## Phân tuyến

Trưởng nhóm tự tìm repo đích (theo tên trong `roots` và `search` của `workshop.local.json`, chỉ hỏi khi trùng tên), rồi chọn tuyến:

| Yêu cầu | Tuyến | Gate |
|---|---|---|
| Hỏi / giải thích code | `explorer` | Không |
| Dự án / tính năng mới | Pha 1→7 | Có |
| Sửa lỗi | `coder` (gitnexus impact, tìm nguyên nhân gốc, test hồi quy) → `reviewer` → `qa`. Chỉ hỏi người dùng khi cách sửa phải đổi hành vi sản phẩm | Có |
| Đổi giao diện lớn | `ui-designer` → mockup → `coder` → `qa` | Có |
| Tinh chỉnh giao diện nhỏ | `coder` sửa thẳng → `ui-audit` | Có |
| Refactor | `architect` → `coder` → `reviewer` | Có |
| Review / audit | `reviewer` + `security`, chỉ báo cáo | Không |
| Tài liệu / báo cáo | `writer` | Chỉ kiểm docs |

Dự án mới/tính năng mới chỉ hỏi mockup khi có giao diện. Tin nhắn nhiều ý thì tách, mỗi ý một tuyến. Mơ hồ mà đổi lớn thì đẩy lên tuyến tính năng mới để hỏi kỹ.

## Pha 0 và tiếp tục dự án

- Repo đang có: index bằng gitnexus nếu chưa có, rồi chạy gate một lần với `--baseline` (skill `quality-gate`).
- "Tiếp dự án X": đọc `.team/` và `CLAUDE.md` của dự án đó rồi làm tiếp.

## Cấu trúc dự án

- Dự án mới: `<roots.personal>\<ten>`. Việc công ty: `<roots.company>\<ten>` (`workshop.local.json`, mặc định `~/projects`).
- Mỗi dự án: `CLAUDE.md`, `.team/`, `design/mockup/` (HTML dữ liệu giả + ảnh chụp), `docs/`, `src/`, `tests/`.
- Thư mục tự giải thích: tên rõ nghĩa, README tiếng Việt (làm gì, bảng thư mục, cách chạy).
- `CLAUDE.md` của dự án có **STATUS ở đầu file**, cập nhật cuối mỗi pha. Repo cũ đã có CLAUDE.md thì chỉ thêm/cập nhật khối STATUS, không viết lại phần khác.
- Hồ sơ chung ở `.team/`. Repo đang có: `.team/` nằm trong `.git/info/exclude`.
- Stack mặc định, thư mục và đặt tên theo loại dự án: xem skill `code-standards`.

## Git

- Danh tính git do cấu hình git của máy quyết định (kể cả `includeIf` theo thư mục). **Không hỏi danh tính, không đặt `user.email` riêng từng repo.**
- Chỉ commit hoặc push khi người dùng bảo.
- Commit theo `code-standards`.

## An toàn dữ liệu và chi phí

- File tạm, script thử, đầu ra trung gian để ở **scratchpad** của phiên, không để trong repo.
- Thử nghiệm trên **bản sao dữ liệu**, không chạm bản thật.
- **Hỏi trước** khi tạo bất cứ thứ gì tốn tiền (VM, API trả phí, dịch vụ cloud). Xong việc thì hỏi có dọn không.
- Không tự deploy.
