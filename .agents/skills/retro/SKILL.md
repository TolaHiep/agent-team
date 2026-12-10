---
name: retro
description: Dùng ở pha 7, cuối mỗi dự án: ghi bài học vào LESSONS.md và đề xuất sửa skill nào, không tự sửa skill
---

# Rút kinh nghiệm

Trưởng nhóm chạy sau khi gate pha 6 PASS. Đọc `.team/decisions.md`, `.team/report.md`, `gate-report.json` và các vòng gate đã FAIL.

## Việc làm

1. Thêm một mục vào **cuối** `personal/LESSONS.md` (tạo nếu chưa có; không commit), đúng mẫu:

```
## YYYY-MM-DD <tên dự án>
- Điều tốt: …
- Điều phải sửa: …
- Đề xuất sửa skill: <tên skill> — <sửa gì, vì sao>
```

2. Mỗi gạch đầu dòng nêu việc cụ thể kèm bằng chứng (vòng gate nào fail, quyết định nào sai), không chung chung.
3. "Điều phải sửa" lấy từ: lỗi gate lặp lại, quyết định phải đảo, chỗ phải quay lại pha trước, lần buộc hỏi người dùng ngoài 2 điểm dừng.
4. Cập nhật khối STATUS ở đầu `CLAUDE.md` của dự án.

## Không làm

- **Không tự sửa skill**, agent hay luật gate. Chỉ đề xuất trong LESSONS.md để người dùng quyết.
- Không ghi lại thứ đã có sẵn trong skill. Không có gì mới thì ghi một dòng "không có", không bịa bài học.
