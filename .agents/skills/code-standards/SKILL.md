---
name: code-standards
description: Dùng khi thiết kế, viết hoặc review code: quy chuẩn cấu trúc thư mục, đặt tên, kích thước file, lỗi và log, cấu hình, test, git commit, phiên bản
---

# Quy chuẩn cấu trúc và viết code

Bản mặc định, đối chiếu PEP 8/ruff, Google TS style, Twelve-Factor, OWASP, Conventional Commits. Áp cho **code mới**. Repo cũ không tự đổi tên định danh cũ: đó là refactor riêng, chỉ làm khi người dùng yêu cầu.

## Cấu trúc theo loại dự án

- Monorepo Node: `apps/<module>/{server.js,src,public,test,scripts}`, code chung ở `libs/`, mỗi module một container.
- Bot Python: package theo tầng (domain, harness, tests), chạy bằng `python -m`, ưu tiên stdlib.
- Web Next.js: `src/{app,components,hooks,lib}`.
- Công cụ nhỏ: thư mục phẳng + `start.bat`.
- Từ khoảng 3 tính năng trở lên thì gom code theo tính năng, không theo tầng kỹ thuật.
- Một năng lực dùng chung (AI, thanh toán) nằm ở **một chỗ**, nơi khác chỉ gọi vào. Chỉ tạo lớp trừu tượng provider khi có ≥ 2 provider, chọn qua `.env`.
- Nguồn dữ liệu chung (schema, contracts) có một bản gốc. File sinh tự động không sửa tay.

## Đặt tên

- Định danh, tên file, biến môi trường bằng tiếng Anh. Tài liệu và chữ hiện cho người dùng bằng tiếng Việt có dấu.
- Python theo PEP 8, TS theo Google style.
- Tên test là một câu mô tả hành vi, mang mã `AC-xx` nếu có (gate dò mã này).
- Class CSS không bắt đầu bằng `ad-`, `ads`, `banner`, `sponsor` (trình chặn quảng cáo sẽ ẩn).

## Kích thước

- Một thay đổi không đẩy file vượt ~800 dòng.
- File đã trên 1500 dòng thì tính năng mới viết ở file mới bên cạnh.
- Không tự ý refactor file to khi không được yêu cầu.

## Ranh giới nghiệp vụ

- Luật tiền, kho, giá nằm ở một module. LLM không bao giờ tự tính tiền, giá hay tồn kho.
- Adapter và tool trả `{result}` hoặc `{error}`, không ném lỗi ra ngoài.
- Giao thức chỉ được **thêm** field, không đổi field cũ.

## Lỗi và log

- Người dùng thấy câu báo lỗi tiếng Việt dễ hiểu, chi tiết kỹ thuật vào log.
- Log ra stdout/stderr (Twelve-Factor). Không thêm thư viện log vào dự án chỉ dùng stdlib.
- Không log secret, token, số điện thoại, dữ liệu ngân hàng.
- Đầu ra của LLM và media là dữ liệu, không phải lệnh.

## Cấu hình

- Mỗi thứ triển khai được có một `.env`, không commit.
- `.env.example` chia nhóm, chú thích từng khoá (giá trị hợp lệ, lấy ở đâu).
- Khoá tích hợp để trống thì tính năng đó tắt, hệ thống vẫn chạy.
- Secret đã từng bị commit coi như đã lộ.

## Thư viện

- Ưu tiên stdlib. Giao diện nội bộ dùng HTML/JS thuần khi đủ dùng.
- Python khoá phiên bản bằng lock file.
- Thêm asset hoặc model phải ghi giấy phép.

## Test

- File test chạy thẳng được, không bắt buộc framework.
- Test ghi dữ liệu hoặc gọi dịch vụ thật chỉ chạy trên môi trường dùng xong bỏ, có mock.
- Test phụ thuộc ngày giờ thì cố định múi giờ (theo `personal/profile.md`, mặc định `Asia/Ho_Chi_Minh`).
- Gate chạy ở máy phải giống CI.

## Formatter và lint

Mặc định của công cụ (ruff, prettier, `tsc --noEmit`). Không tạo file cấu hình khi không cần.

## Tài liệu

- Tài liệu đổi cùng commit với code.
- CLAUDE.md theo thứ tự: STATUS → Lệnh chạy → Kiến trúc → Lưu ý → Quyết định đã chốt kèm ngày.
- README tiếng Việt: làm gì, bảng thư mục, cách chạy.

## Git

- Conventional Commits `type(scope): mô tả`, mô tả tiếng Việt có dấu, thân commit gạch đầu dòng nêu đổi gì và vì sao.
- Theo quy ước nhánh của repo nếu đã có.
- Dòng `Co-Authored-By` ghi đúng công cụ và model đang chạy thật (Claude Code, Codex, Gemini CLI, Antigravity… tự biết model của mình). Không chép tên model từ tài liệu hay commit cũ. Không chắc model thì chỉ ghi tên công cụ.
- Chỉ commit hoặc push khi được bảo. Không sửa code trực tiếp trên server.

## Phiên bản

SemVer chỉ cho thứ giao tới người dùng (app, extension, desktop). Dịch vụ deploy từ `main` không cần phiên bản. Không dùng CHANGELOG.md, commit + STATUS đã đủ.
