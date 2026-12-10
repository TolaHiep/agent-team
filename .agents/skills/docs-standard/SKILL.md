---
name: docs-standard
description: Dùng khi viết tài liệu cho người dùng: tài liệu gửi khách (.docx) hoặc bộ bàn giao nội bộ (BÁO CÁO SẢN PHẨM, HƯỚNG DẪN SỬ DỤNG, TÀI LIỆU BÀN GIAO, TÀI LIỆU KỸ THUẬT)
---

# Văn phong tài liệu của người dùng

Nội dung lấy từ hồ sơ `.team/` (spec, plan, trace, decisions, report). Không bịa. Soát văn bằng skill `humanizer`, xuất `.docx` bằng skill `docx`.

## Tài liệu gửi khách

- Định dạng `.docx`, Times New Roman cỡ 13, **không màu**.
- Giọng em / anh chị. **Không nhắc AI** hay công cụ sinh.
- Khoảng 3 trang, nhiều bảng và sơ đồ, ít chữ.
- Có ô xác nhận từng phần để khách tick.
- Câu hỏi cho khách **tách ra bản nháp tin nhắn** riêng, không nằm trong tài liệu.
- Điều khách báo thì ghi "theo anh/chị báo".

## Bộ bàn giao nội bộ

Bốn tài liệu (cột nội dung chỉ là gợi ý), đặt trong `docs/` (danh sách đúng nằm ở `docs` của `.team/gate.config.json`; thiếu file là gate FAIL ở pha 6):

| Tài liệu | Nội dung |
|---|---|
| BÁO CÁO SẢN PHẨM | Làm được gì, kết quả so với AC, nợ còn lại |
| HƯỚNG DẪN SỬ DỤNG | Từng bước cho người dùng cuối |
| TÀI LIỆU BÀN GIAO | Cách chạy, cấu hình `.env`, tài khoản, việc tiếp theo |
| TÀI LIỆU KỸ THUẬT | Kiến trúc, dữ liệu, API, quyết định đã chốt |

Tài liệu đổi cùng commit với code. Chữ hiện cho người dùng bằng tiếng Việt có dấu.
