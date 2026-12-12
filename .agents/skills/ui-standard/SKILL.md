---
name: ui-standard
description: Dùng khi thiết kế, code, review hay nghiệm thu giao diện: gu của người dùng, quy tắc đo được, rubric chấm ảnh chụp (C12)
---

# Chuẩn giao diện của người dùng

Nguyên tắc: mở ở màn hình nào cũng xem trọn nội dung, không bị cắt. Chữ và hoạt hoạ cân đối, không thứ gì nhiều quá. Tỷ lệ chia màn đều và thuận mắt, không chỗ dày đặc chỗ trống trơn. Animation và icon có ở chỗ nên có, không nhét vào chỗ không cần.

Đây là bản mặc định. Gu riêng (màu, font, mẫu nên tránh) nằm ở `personal/skills/ui-standard` nếu đã cá nhân hoá.

Kiểm tự động bằng skill `ui-audit` (C1–C11). Skill này là luật để làm đúng ngay từ đầu và rubric để chấm ảnh.

## Gu

- Màu: trắng + một màu xanh dương `#2563eb`. Dark mode xám xanh kiểu GitHub Dimmed `#22272e`, không đen tuyền. Không tím, không xám xỉn. Màu chỉ dùng khi mang nghĩa.
- Font: Inter (app), Be Vietnam Pro (landing), JetBrains Mono (số). Tải subset tiếng Việt.
- Ít chữ. Nhãn dùng ngôn ngữ nghiệp vụ. Bấm xong có phản hồi ngay.
- Điện thoại làm PWA, vùng chạm 44–48px.

## Quy tắc đo được

**Bố cục**
- Không cuộn ngang từ 320 đến 2560px.
- Lưới co giãn `repeat(auto-fit, minmax(min(100%,16rem),1fr))` và container queries.
- `min-height:100svh`, cấm `height:100vh` khi có nội dung bên trong.
- Khoảng cách theo thang 4px.
- Đoạn văn tối đa ~65ch. Khung app tối đa ~1280–1440px. Màn 2560px thì căn giữa hoặc thêm pane.

**Cân đối**
- Tỷ lệ chia đơn giản: 1:1, 1:2, 2:3.
- Phần tử cùng hàng chênh chiều cao ≤ 2px.
- Khoảng cách giữa nhóm ≥ 1,5 lần khoảng cách trong nhóm.
- Một vùng có tối đa một nút chính.

**Chữ**
- Thang chữ co giãn bằng `clamp()`.
- Tối đa 2 họ font + mono, 3 độ đậm, ≤ 6 cỡ chữ trên một màn.
- line-height thân bài ≥ 1,5 (đủ chỗ cho dấu tiếng Việt).

**Chuyển động**
- 100–400ms, lối ra ngắn hơn lối vào. Chỉ animate `transform` và `opacity`.
- Chỉ dùng cho: phản hồi thao tác, đổi trạng thái, chuyển trang/pane, nội dung chính xuất hiện lần đầu, đang tải.
- Cấm: vòng lặp trang trí vô hạn, parallax, carousel tự chạy, hiệu ứng hiện ra mỗi lần cuộn.
- Khi đứng yên tối đa 2 animation cùng chạy. Tôn trọng `prefers-reduced-motion`.

**Icon**
- Một bộ duy nhất: Lucide, một độ dày nét, cỡ 16/20/24px.
- Mặc định có chữ đi kèm. Icon trơn chỉ cho ký hiệu phổ quát (tìm kiếm, đóng, menu, cài đặt, chuông) và phải có `aria-label` + tooltip.
- Mỗi thẻ tối đa một icon trang trí. Không emoji ở nút hay tiêu đề.

**Tiếp cận**: tương phản 4,5:1 ở mọi theme dự án có (theme tối chỉ làm khi được yêu cầu), focus luôn nhìn thấy.

## Rubric chấm ảnh (C12)

Reviewer xem ảnh chụp mọi ô ma trận (cỡ x theme) cùng JSON C1–C11. Chấm **4 mục**, mỗi mục ghi `đạt` hoặc `không đạt` **kèm lý do cụ thể** (nêu cỡ màn, theme, vùng nào). "Không đạt" không lý do là chấm chưa xong.

| Mục | Hỏi |
|---|---|
| Cân đối | Chia vùng đều và thuận mắt ở mọi cỡ? Nhóm có tách rõ hơn khoảng trong nhóm? Có chỗ lệch hay chênh bất thường? |
| Mật độ | Có chỗ dày đặc cạnh chỗ trống trơn? Màn 320 và 2560 đều dùng chỗ hợp lý? (C8 chỉ cảnh báo, mục này là chốt) |
| Chuyển động | Animation có ở chỗ nên có và không thừa? Số lượng, thời lượng vừa phải? |
| Icon | Một bộ, một nét; có chữ đi kèm; không thừa, không thiếu nhãn? |

Kết luận "đạt" khi cả 4 mục đạt. Ngược lại, liệt kê mục lỗi để `ui-designer` hoặc `coder` sửa rồi chụp lại.
