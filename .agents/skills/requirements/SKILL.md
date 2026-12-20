---
name: requirements
description: Dùng ở pha 1 khi nhận dự án mới hoặc tính năng mới: phỏng vấn người dùng như một BA để ra .team/spec.md được duyệt, rồi trình duyệt yêu cầu
---

# Phỏng vấn yêu cầu theo cách của người dùng

Chạy ở **phiên chính** (subagent không hỏi được người dùng). Quy trình hỏi chi tiết nằm ở skill `spec-clarify`, đọc và làm theo nó. Mẫu hồ sơ: `templates/spec.md`. Subagent `ba` chỉ đọc lạnh spec đã viết để tìm lỗ hổng, không phỏng vấn.

## Nguyên tắc

- Đọc hết những gì có (repo, tài liệu, tin nhắn khách) trước khi hỏi. Không hỏi điều tự tra được.
- Rà spec theo danh mục: phạm vi và ngoài phạm vi, người dùng, dữ liệu và trạng thái, luồng UX (gồm lỗi / rỗng / đang tải), phi chức năng có con số, tích hợp và lỗi tích hợp, ca biên, thuật ngữ, tiêu chí nghiệm thu.
- **Mỗi lần hỏi một câu**, xếp theo mức tác động x độ không chắc. Đưa phương án A/B/C kèm `Đề xuất: X — vì …`. Người dùng trả "A" hoặc "ok" là đủ.
- Không giới hạn cứng số câu. Dừng khi người dùng nói "đủ" hoặc không còn mục Thiếu/Một phần nào có tác động cao.
- Sau mỗi câu trả lời: ghi `Q → A` vào mục Clarifications, sửa spec ngay, xoá câu mâu thuẫn.
- Tin nhắn gộp nhiều ý thì tách ra xử lý từng ý.
- Điều người dùng chưa xác nhận gắn `[GIẢ ĐỊNH]`. Điều khách báo ghi "theo anh/chị báo".
- Repo đang có: đọc code hiện có (gitnexus) trước khi hỏi.

## Tiêu chí nghiệm thu (EARS)

Cổng phân tích dòng `- AC-nn [Pn]: <nội dung>` hoặc `- AC-SCOPE-nn [Pn]: <nội dung>`, dòng sai mẫu thì không được đếm. Cách viết nội dung theo quy ước EARS (cổng không bắt buộc):

`- AC-01 [P0]: KHI <sự kiện> THÌ hệ thống <phản hồi>`

Mỗi mã phải duy nhất trong spec và trùng với mã trong tên test. Phạm vi tuỳ chọn bắt đầu bằng chữ in hoa, tiếp theo là chữ in hoa hoặc chữ số. Số thứ tự có ít nhất hai chữ số. Ví dụ `AC-SEO-01` và `AC-01` là hai mã khác nhau.

## Trình duyệt yêu cầu (điểm dừng 1)

Trình cho người dùng đúng 4 phần, không dán nguyên spec:

1. **Tóm tắt ≤ 300 chữ**: làm gì, cho ai, ngoài phạm vi.
2. **3 quyết định kém chắc chắn nhất**, mỗi cái có phương án và đề xuất.
3. **Bảng AC**: mã, mức P0..P3, nội dung.
4. **Mô hình đe doạ** trong plan, các dòng còn `(giả định)` để người dùng gỡ. Khi còn `(giả định)`, phát hiện do LLM chỉ ghi chú, chưa chặn gate; phát hiện của công cụ quét vẫn chặn.

Người dùng duyệt xong mới sang pha 2. Nếu sau này reviewer/QA báo lỗi thuộc yêu cầu thì quay lại pha 1 và hỏi lại.
