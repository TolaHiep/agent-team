---
name: ui-audit
description: Dùng khi mockup hoặc app web có giao diện cần kiểm tự động: chạy tools/ui-audit.mjs, đọc JSON C1–C12, sửa từng lỗi
---

# Chạy và đọc ui-audit

Công cụ đo, không phải LLM chấm. Dùng cho mockup (pha 3) và app thật (pha 5). Luật giao diện để làm đúng từ đầu: skill `ui-standard`.

## Chạy

```
node tools/ui-audit.mjs --url <base> --pages /,/x --out <thư-mục-ảnh> [--quick | --viewports 320x640,... --themes light,dark] [--jobs N] [--all]
```

- Mặc định chạy đủ ma trận 10 cỡ x 2 theme, song song `--jobs` ô (mặc định theo số nhân CPU, tối đa 6). **Khi sửa lặp dùng `--quick`** (360x740 + 1440x900, theme sáng) và chỉ đưa vào `--pages` các màn vừa sửa; đủ ma trận một lần trước khi nghiệm thu. Dự án không có theme tối thì `--themes light`.
- Công cụ tự dọn `--out` trước mỗi lần chạy (chỉ thư mục rỗng hoặc do nó tạo). **Không tự `rm -rf` thư mục ảnh**: lệnh đó luôn bị hỏi quyền, kể cả chế độ auto.
- Mockup tĩnh: `--url file:///C:/.../design/mockup` và `--pages /index.html`.
- Stdout là JSON **chỉ các ô lỗi** (`--all` để in cả ô đạt), stderr một dòng tóm tắt; ảnh chụp từng ô ma trận vào `--out` (ui-designer chấm C12 cho mockup, QA chấm ảnh app thật và ghi vào trace).
- Mã thoát: `0` sạch, `1` có lỗi chặn (C1–C7, C9–C11), `2` sai đối số.
- Chạy từ gốc xưởng (thư mục chứa `AGENTS.md`, nơi có Playwright đã cài). `--out` tính theo thư mục hiện tại, nên truyền đường dẫn tuyệt đối. Gate tự ghi ảnh vào `<dự-án>/.team/ui-audit/gate`, tách khỏi `app` và `mockup`. Gate chỉ quét `web.themes` / `web.viewports` trong `gate.config.json` nếu có.

## Đọc kết quả

Mỗi phần tử: `{check, page, viewport, theme, pass, detail}`. Lọc `pass !== true`, gom theo `check`, rồi theo `page`. `detail` nêu phần tử hoặc lý do.

C8 (mật độ) và C12 (ảnh) **chỉ ghi chú, không chặn**. C12 vẫn phải có người chấm theo rubric ở `ui-standard`.

## Sửa theo từng check

| Check | Lỗi | Cách sửa |
|---|---|---|
| C1 | Tràn ngang | Bỏ chiều rộng cố định; lưới `auto-fit minmax(min(100%,16rem),1fr)`; `min-width:0` cho flex/grid con |
| C2 | Chữ bị cắt | Cho xuống dòng hoặc nới chỗ. Cắt có chủ ý (tên dài, mã) thì thêm `data-truncate-ok` **và** `title` chứa chữ đầy đủ. Không dùng để che lỗi bố cục |
| C3 | Chồng nhau | Sửa bố cục. Chồng có chủ ý (badge trên avatar) thì `data-overlap-ok` |
| C4 | Điều khiển ra ngoài màn / hero bị cắt | `min-height:100svh` thay `100vh`; cho cuộn hợp lý |
| C5 | Vùng chạm nhỏ | ≥ 44px trên cảm ứng, ≥ 24px desktop |
| C6 | axe WCAG 2.2 AA | Tương phản 4,5:1 cả hai theme, nhãn/ARIA, target-size |
| C7 | Chữ Việt rơi về font dự phòng | Tải subset tiếng Việt (vietnamese) của font. Có thể báo sai khi `src: local()` đứng đầu `@font-face`: đưa `url()` lên trước |
| C9 | Animation | Bỏ vòng lặp vô hạn, ≤ 500ms, ≤ 2 cái cùng chạy khi đứng yên, bọc `@media (prefers-reduced-motion: reduce)`. **Header dính co lại khi cuộn có thể dính C9** (chuyển động khi đứng yên/mỗi lần cuộn): đơn giản hoá hoặc bỏ hiệu ứng co |
| C10 | Icon | Icon trơn thêm `aria-label`; một bộ Lucide, một độ dày nét, ≤ 3 cỡ |
| C11 | Cùng hàng lệch cao > 2px | Cho cùng chiều cao (`align-items:stretch`, hàng grid). Nhóm cố ý khác cao thì thôi; nhóm cần ngang nhau thì đánh `data-equal` (chỉ C11 xét nhóm này) |

C1–C5 còn chạy lần hai sau khi bơm CSS giãn chữ WCAG 1.4.12: lỗi chỉ hiện ở lần hai nghĩa là bố cục dựa vào kích thước chữ cố định.

## Vòng làm việc

Chạy → sửa theo bảng → chạy lại tới khi exit 0 → mở ảnh chụp tự soi theo rubric → báo. Cổng `quality-gate` sẽ chạy lại ở pha 5; mọi lỗi C1–C7, C9–C11 còn sót đều FAIL.
