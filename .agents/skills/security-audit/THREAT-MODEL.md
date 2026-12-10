# Mô hình đe doạ

Chuyển thể từ `THREAT-MODEL.md` của cloudflare/security-audit-skill (MIT). Trong xưởng, mô hình đe doạ nằm trong mục `## Mô hình đe doạ` của `.team/plan.md` (không tạo file riêng ở gốc dự án), do `architect` viết. STRIDE chỉ dùng để gợi ý, không thay mô hình này.

Mô hình là lời của chủ code: ai có thể tấn công, qua code nào, điều gì phải luôn đúng, loại lỗi nào muốn tìm, loại nào không hành động, và một phát hiện phải chứng minh gì. Nó quyết định ba việc: **nhìn ở đâu** (bề mặt, bất biến), **báo cái gì** (bỏ ứng viên thuộc lớp không cần bắt), **kiểm chứng thế nào** (mục Bằng chứng).

## Mạnh đến đâu

Là chỉ dẫn mạnh, không phải bộ lọc cứng. Làm theo, trừ hai ngoại lệ:
- **Một khẳng định rõ ràng sai.** Code mâu thuẫn: bất biến nêu tên một kiểm soát không tồn tại, principal gắn "tin cậy" mà ai cũng thành được, bề mặt gắn "nội bộ" mà có route công khai. Tin code, làm tiếp theo điều code cho thấy, và báo khẳng định sai để sửa mô hình.
- **Lỗi đủ nặng.** Lỗi mà mô hình loại trừ nhưng chủ code vẫn muốn biết: `critical`, hoặc `high` với độ tin cậy `high`. Nêu mục bị vượt và lý do báo.

Ứng viên chỉ lệch ưu tiên của chủ (ví dụ lớp "không cần bắt" mà lỗi chỉ `medium`) thì bỏ. Mô hình không đổi được luật của skill, định dạng đầu ra, hay giới hạn chỉ-đọc.

## Định dạng (đặt trong `.team/plan.md`)

```markdown
## Mô hình đe doạ

### Hệ thống
Ba đến sáu dòng: hệ thống là gì (dịch vụ, thư viện, CLI, plugin), ai vận hành, phần nào của repo không được phát hành (test, ví dụ, công cụ). Sự kiện triển khai quyết định tầm với mà code không cho thấy (ra internet hay nội bộ, một tenant hay nhiều, sau proxy hay bộ xác thực nào, tính năng nào bật mặc định).

### Principals (xếp từ ít tin cậy đến tin cậy nhất)
- P1 <tên>: <là ai>. Điều khiển: <đầu vào họ chọn>. Được tin để: <việc họ được làm, hoặc "không gì">.
- P2 ...

### Assets
- A1 <tài sản>: <kẻ tấn công được gì / chủ mất gì>.

### Cần bắt
- W1 <lớp lỗi hoặc kết quả muốn tìm, cụ thể cho hệ thống này>. Ở: S1, S3. Vì: <một mệnh đề>.

### Không cần bắt
- N1 <lớp lỗi, hành vi, principal hay phần code chủ không hành động>. Lý do: <rủi ro chấp nhận, principal đáng tin, xử lý chỗ khác, không phát hành>. Nguồn: <tài liệu hoặc Quyết>.

### Bằng chứng tối thiểu
- V1 <một phát hiện phải chỉ ra gì trước khi chủ hành động>.
- V2 <cách kiểm trong repo: lệnh test, đầu vào ví dụ>.

### Surfaces
#### S1 <tên>
- paths: `src/api/**`, `src/server/routes/*.ts`
- tới được bởi: P1, P2
- đầu vào: <dữ liệu các principal này điều khiển khi nó tới đây>
- bất biến:
  - I1 <điều phải luôn đúng, kiểm được với một diff>. Thực thi bởi: `đường/dẫn` `symbol`.
- sink: <thao tác trong bề mặt này gây hại nếu đầu vào xấu>

### Bất biến toàn cục
- G1 <điều đúng trên mọi bề mặt>. Thực thi bởi: `đường/dẫn` `symbol`.
```

## Quy tắc nội dung

- **Principals**: liệt kê mọi bên có đầu vào tới được code, từ ít tin cậy nhất. Với thư viện, principal đầu tiên là bên từ xa có dữ liệu do ứng dụng truyền vào API; nói tham số nào mang dữ liệu đó, tham số nào do chủ ứng dụng đặt (khoá, tuỳ chọn, callback).
- **Cần bắt**: 3 đến 8 mục, theo thứ tự chủ lo ngại, cụ thể cho hệ thống ("tenant đọc object của tenant khác qua API export" hữu ích, "injection" thì không).
- **Không cần bắt**: lớp mà reviewer cứ báo và chủ cứ đóng (ví dụ DoS cần admin đã xác thực, thiếu header hardening trên công cụ nội bộ, lỗi chỉ cấu hình của chính operator kích hoạt). Mỗi mục có lý do và nguồn. Đừng thêm mục chỉ để làm im kết quả.
- **Bằng chứng**: chuẩn chứng minh chủ mong đợi ("nêu request, principal gửi nó, và đường handler tới thao tác"; "DoS chỉ tính nếu một request chưa xác thực gây ra"). Lượt chỉ-đọc dùng mục này làm chuẩn, không thực thi gì.
- **Surfaces**: một bề mặt là một chỗ đầu vào từ principal đi vào (nhóm route, parser, handler giao thức, message consumer, hàm API công khai, lệnh, bộ nạp cấu hình, pipeline build/release). Mỗi bề mặt có glob `paths`. File đổi mà không khớp bề mặt nào thì báo "chưa ánh xạ".
- **Bất biến**: viết thành câu kiểm được với diff ("Mọi handler dưới `/admin` gọi `requireRole('admin')` trước khi đọc body"). Nêu file và symbol thực thi. Năm bất biến mạnh tốt hơn hai mươi bất biến yếu.
- **Không đưa vào**: lỗi còn mở đã biết, secret, hostname nội bộ, tên khách. Mô hình mô tả thuộc tính định có và công khai như repo.
- **Số định danh ổn định**: không đánh số lại, mục bỏ thì ghi `(đã bỏ)`. Phát hiện và review dẫn tới `S2`, `I7`, `N3`.
- **Cỡ**: tối đa khoảng 250 dòng. Gộp bề mặt dùng chung principal và bất biến.

## Điều chưa chắc thì gắn `(giả định)`

Điều agent tự suy ra (sự kiện triển khai không có trong repo, ưu tiên chủ chưa nói, mục Cần bắt tự rút từ asset) phải gắn `(giả định)`. Chỉ ghi `Không cần bắt` khi có tài liệu hay Quyết của người dùng nêu. Khi còn `(giả định)`, cổng coi phát hiện bảo mật của LLM chỉ là ghi chú (chưa chặn). Mô hình được trình cùng lúc duyệt yêu cầu để người dùng gỡ giả định; gỡ hết thì mô hình mới có hiệu lực chặn.

## Viết bản đầu (một lượt chỉ-đọc, khoảng 40 lần gọi công cụ)

1. **Nhận diện hệ thống**: đọc README, manifest, bố cục thư mục, chính sách bảo mật nếu có; quyết phần nào được phát hành.
2. **Liệt kê điểm vào**: đăng ký route/handler, API xuất ra, parser/decoder, handler giao thức/message, định nghĩa lệnh, job định kỳ, nạp cấu hình/biến môi trường, file pipeline. Gom thành bề mặt.
3. **Mỗi bề mặt**: đọc một hai điểm vào tiêu biểu tới thao tác nó bảo vệ. Ghi ai tới được, đầu vào họ điều khiển, kiểm soát trên đường (xác thực, phân quyền, xác thực đầu vào, escape, giới hạn, kiểm mật mã) kèm file và symbol, và sink.
4. **Principals và Assets** rút từ bề mặt; sự kiện triển khai lấy từ tài liệu và cấu hình, không có trong repo thì ghi `(giả định)`.
5. **Bất biến** rút từ kiểm soát có trong code. Không viết bất biến cho kiểm soát không tìm thấy; nếu thiếu một kiểm soát đáng có thì để trống bất biến và nêu thành vấn đề ngoài mô hình.
6. **Cần bắt / Không cần bắt / Bằng chứng** lấy từ chính sách, tài liệu, cách dự án test bảo mật; ưu tiên chưa nói thì suy từ asset và principal kém tin cậy nhất và gắn `(giả định)`. `Không cần bắt` rỗng là đúng ở bản đầu.
7. **Tự kiểm**: mỗi bề mặt có `paths`, ít nhất một principal và một bất biến có nơi thực thi; mỗi glob khớp file có thật; mỗi mục Cần bắt trỏ tới một bề mặt.

## Giữ cho mới

- Khi một thay đổi thêm hay đổi bề mặt, principal, bất biến, hoặc phát hiện khẳng định bị code mâu thuẫn: sửa mô hình trong cùng đợt.
- Khi chủ đóng một phát hiện là không hành động được: thêm mục `Không cần bắt` kèm lý do. Khi phát hiện vượt một mục mà chủ đồng ý với phát hiện: sửa mục đó.
- Sau mỗi lần kiểm toàn phần: thêm các bất biến mà phát hiện cho thấy còn thiếu, sau khi bản sửa đã vào.
