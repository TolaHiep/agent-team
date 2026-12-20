---
name: spec-clarify
description: Dùng khi viết hoặc duyệt .team/spec.md: quét chỗ mơ hồ để hỏi (clarify), kiểm chất lượng yêu cầu (checklist), đối chiếu spec/plan/task tìm lệch (analyze)
---

# Làm rõ, kiểm và đối chiếu spec

Chuyển thể từ spec-kit `clarify`, `checklist`, `analyze` (MIT, GitHub). Giữ cấu trúc nguồn, bỏ phần script/hook của spec-kit.
Tệp làm việc: `.team/spec.md`, `.team/plan.md`, danh sách task của dự án và `.team/decisions.md`.

Ai được hỏi người dùng: chỉ `ba`, trong buổi phỏng vấn duyệt yêu cầu. Mọi agent khác không hỏi người dùng: tự quyết, ghi Quyết vào `.team/decisions.md` rồi làm tiếp. Ngoại lệ an toàn (push/deploy, tài nguyên cloud tốn tiền, dữ liệu thật hay production, xoá thứ không do agent tạo) vẫn dừng hỏi.

## Định dạng AC (cổng đọc đúng định dạng này)

Mỗi tiêu chí chấp nhận trong `.team/spec.md` là một dòng đúng mẫu `- AC-01 [P0]: KHI … THÌ hệ thống …` hoặc `- AC-SEO-01 [P0]: KHI … THÌ hệ thống …` (mã duy nhất, phạm vi tuỳ chọn bắt đầu bằng chữ in hoa rồi dùng chữ in hoa hoặc số, đuôi ít nhất 2 chữ số, mức ưu tiên `[P0]` đến `[P3]`, dấu hai chấm, rồi nội dung). Dòng sai mẫu thì cổng không đếm; tuyến `feature` không có AC nào bị FAIL. Mọi AC mới từ clarify phải theo mẫu này.

## 1. Clarify: làm rõ chỗ mơ hồ (chạy trước khi lập plan)

Mục tiêu: giảm mơ hồ và điểm quyết định còn thiếu trong spec, ghi câu trả lời thẳng vào `.team/spec.md`.

1. Đọc `.team/spec.md`. Quét theo bảng phân loại dưới đây, mỗi nhóm đánh dấu Rõ / Một phần / Thiếu. Bản đồ này để xếp ưu tiên, không in ra.
   - Phạm vi và hành vi: mục tiêu chính của người dùng, tiêu chí thành công, cái gì ngoài phạm vi, các vai người dùng.
   - Miền và dữ liệu: thực thể, thuộc tính, quan hệ, quy tắc định danh và duy nhất, vòng đời và chuyển trạng thái, khối lượng dữ liệu.
   - Luồng tương tác: hành trình chính, trạng thái lỗi/rỗng/đang tải, tiếp cận, ngôn ngữ.
   - Phi chức năng: hiệu năng (độ trễ, thông lượng), mở rộng, độ tin cậy, quan sát (log/metric), bảo mật và riêng tư, tuân thủ.
   - Tích hợp ngoài: dịch vụ ngoài và cách chúng hỏng, định dạng nhập/xuất, phiên bản giao thức.
   - Ca biên và lỗi: kịch bản âm, giới hạn tốc độ, xung đột (sửa đồng thời).
   - Ràng buộc và đánh đổi: ràng buộc kỹ thuật, phương án đã loại.
   - Thuật ngữ: từ chuẩn, từ cấm dùng thay thế.
   - Dấu hiệu hoàn thành: tiêu chí chấp nhận (AC) kiểm chứng được, số đo cụ thể.
   - Linh tinh: TODO, quyết định treo, tính từ mơ hồ ("nhanh", "trực quan", "mạnh") chưa định lượng.
2. Với nhóm Một phần hoặc Thiếu, tạo ứng viên câu hỏi, trừ khi: câu trả lời không đổi thiết kế hay cách kiểm; hoặc đó là chuyện cách cài đặt, chọn stack, chia task.
3. Xếp hàng ưu tiên, tối đa **5 câu** cho cả phiên. Chọn theo (tác động x độ bất định). Chỉ giữ câu mà đáp án đổi kiến trúc, mô hình dữ liệu, cách chia task, thiết kế test, hành vi UX, vận hành hay tuân thủ. Bỏ câu đã có đáp án và sở thích văn phong vụn vặt.
4. Hỏi **đúng một câu mỗi lượt**. Mỗi câu phải trả lời được bằng một trong hai kiểu: chọn trong 2 đến 5 phương án loại trừ nhau, hoặc đáp ngắn (tối đa 5 từ).
   - Mở đầu bằng **Câu hỏi:** là một câu hỏi đầy đủ kết thúc bằng `?`, đọc riêng vẫn hiểu. Không dùng nhãn chủ đề hay mã yêu cầu làm câu hỏi.
   - Ngay sau đó một câu "Vì sao quan trọng" bằng lời thường (rủi ro cho việc nghiệm thu hay giao hàng).
   - Với câu chọn phương án: phân tích rồi nêu **phương án khuyến nghị** kèm lý do một hai câu, sau đó bảng các phương án. Cho phép đáp "ok" hoặc "theo khuyến nghị".
5. Sau **mỗi** câu trả lời, ghi ngay vào `.team/spec.md`: thêm mục `## Làm rõ` (nếu chưa có) với dòng `- Q: <câu hỏi> -> A: <đáp án>`, rồi sửa đúng phần liên quan (yêu cầu chức năng, dữ liệu, AC, ca biên) cho khớp. Thay câu mơ hồ cũ, không để hai bản mâu thuẫn. Lưu file sau mỗi lần sửa.
6. Dừng khi: hết mơ hồ trọng yếu, hoặc người dùng nói "xong", hoặc đủ 5 câu. Cuối cùng báo: số câu đã hỏi, phần đã sửa, bảng nhóm còn Một phần/Thiếu (Đã giải quyết / Hoãn / Còn rõ), và gợi ý bước tiếp theo.
7. Nếu không còn gì đáng hỏi, nói thẳng "không có điểm mơ hồ trọng yếu" và đi tiếp. Nếu bỏ qua clarify (ví dụ spike thăm dò), phải ghi cảnh báo rằng rủi ro làm lại tăng.

Agent không phải `ba`: thay bước hỏi bằng việc tự chọn phương án khuyến nghị, ghi Quyết vào `.team/decisions.md` (câu hỏi, lựa chọn, lý do), rồi làm tiếp.

## 2. Checklist: "unit test cho tiếng Việt" (kiểm chất lượng yêu cầu)

Checklist kiểm **bản thân yêu cầu viết có tốt không**, KHÔNG kiểm code chạy đúng không. Nếu spec là code viết bằng chữ, checklist là bộ unit test của nó.

Sai (đó là kiểm cài đặt): "Bấm nút thì chạy đúng", "API trả 200", "Xử lý lỗi hoạt động".
Đúng (kiểm yêu cầu):
- Đầy đủ: "Đã có yêu cầu thứ bậc hiển thị cho mọi loại thẻ chưa?"
- Rõ ràng: "'Hiển thị nổi bật' đã được định lượng (kích thước, vị trí) chưa?"
- Nhất quán: "Yêu cầu trạng thái hover có thống nhất giữa mọi phần tử tương tác không?"
- Phủ: "Đã có yêu cầu điều hướng bằng bàn phím chưa?"
- Ca biên: "Spec nói gì khi ảnh logo tải lỗi?"
- Đo được: "Mỗi AC có cách kiểm khách quan không?"

Cách làm:
1. Xác định trọng tâm (lĩnh vực: UX, API, bảo mật, hiệu năng) và đối tượng dùng (tác giả, reviewer, QA). Chỉ hỏi tối đa 3 câu nếu thiếu thông tin đổi nội dung checklist.
2. Sinh `checklist` thành các mục `- [ ] CHK001 <câu hỏi về chất lượng yêu cầu> [Đầy đủ | Rõ ràng | Nhất quán | Đo được | Ca biên | Phủ, kèm tham chiếu mục spec hoặc "Thiếu"]`. Gom nhóm theo khía cạnh, mỗi mục tham chiếu mục của spec để truy vết (ít nhất 80% mục có tham chiếu).
3. Tối đa khoảng 40 mục; gộp ca biên gần nhau, bỏ mục không đổi quyết định nào.
4. Quy tắc `[x]`: người sinh checklist KHÔNG được tự đánh `[x]`. `ba` chỉ đánh `[x]` khi đã sửa spec để đạt tiêu chí, và ghi vào spec dòng đã sửa. `[x]` nghĩa là yêu cầu đạt chất lượng, không có nghĩa là code xong.
5. Cấm: mục bắt đầu bằng "Verify/Test/Confirm" về hành vi chạy; mục nhắc tới cách cài đặt (framework, API cụ thể); mục không truy vết được về spec.

## 3. Analyze: đối chiếu spec, plan, task (chỉ đọc)

Chạy sau khi có task, trước khi cài đặt. **Chỉ đọc**: không sửa file nào, chỉ xuất báo cáo. Đề xuất sửa để agent phụ trách sửa sau.
Nạp từng phần dần (spec: mục tiêu, yêu cầu, AC, ca biên; plan: kiến trúc, dữ liệu, ràng buộc; task: ID, mô tả, file, thứ tự). Dựng bản đồ nội bộ: mỗi yêu cầu/AC ánh xạ tới các task phủ nó.

Các lượt phát hiện, tập trung tín hiệu cao, tối đa 50 phát hiện (phần dư gộp thành tóm tắt):
- A. Trùng lặp: yêu cầu gần giống nhau, chọn bản diễn đạt tốt hơn để gộp.
- B. Mơ hồ: tính từ chưa định lượng ("nhanh", "an toàn", "dễ dùng"), placeholder (TODO, ???, `<chỗ trống>`).
- C. Thiếu đặc tả: yêu cầu có động từ mà thiếu đối tượng hay kết quả đo được; user story thiếu AC; task nhắc file hay thành phần plan không định nghĩa.
- D. Vi phạm nguyên tắc dự án (`conventions`, `code-standards`, `AGENTS.md`): yêu cầu hay plan mâu thuẫn với điều bắt buộc.
- E. Lỗ hổng phủ: yêu cầu/AC không có task; task không ánh xạ yêu cầu nào; tiêu chí phi chức năng (hiệu năng, bảo mật) không có task.
- F. Mâu thuẫn: lệch thuật ngữ (cùng khái niệm khác tên), thực thể có ở plan mà thiếu ở spec (hoặc ngược lại), thứ tự task mâu thuẫn, yêu cầu xung đột (một bên Next.js, một bên Vue).

Mức độ:
- **NGHIÊM TRỌNG**: vi phạm điều bắt buộc, thiếu tài liệu lõi, hoặc yêu cầu không task nào phủ mà chặn chức năng nền.
- **CAO**: yêu cầu trùng hoặc xung đột, thuộc tính bảo mật/hiệu năng mơ hồ, AC không kiểm được.
- **TRUNG BÌNH**: lệch thuật ngữ, thiếu task phi chức năng, ca biên chưa đặc tả.
- **THẤP**: văn phong, dư thừa nhỏ không ảnh hưởng thứ tự thực hiện.

Báo cáo gọn, bảng `ID | Nhóm | Mức | Vị trí | Tóm tắt | Đề xuất`, ID ổn định theo nhóm (D1, E1...). Sau bảng: bảng phủ yêu cầu (có task / không), task mồ côi, và số liệu (số yêu cầu, số task, % phủ, số phát hiện theo mức). Không bịa phát hiện: không có vấn đề thì báo "không có vấn đề" cùng số liệu phủ. Phát hiện NGHIÊM TRỌNG phải được xử lý trước khi cài đặt (hoặc ghi Quyết nêu rõ chấp nhận rủi ro).
