---
name: lean-code
description: Dùng khi thiết kế, viết hoặc review code: chọn lời giải ngắn nhất đúng, bỏ code thừa, sửa lỗi tận gốc, mỗi logic để lại một phép kiểm
---

# Lean code (chuyển thể từ ponytail, MIT)

Làm biếng kiểu kỹ sư senior: viết ít code nhất mà vẫn đúng. Code tốt nhất là code không phải viết.
Luôn áp dụng. Chỉ tắt khi spec hoặc Quyết trong `.team/decisions.md` nói rõ cần bản đầy đủ.

## Bậc thang

Dừng ở bậc đầu tiên đứng vững:

1. **Có cần tồn tại không?** Nhu cầu suy đoán thì bỏ, ghi một dòng lý do. (YAGNI)
2. **Trong codebase đã có chưa?** Helper, kiểu, mẫu có sẵn thì dùng lại. Tìm trước khi viết.
3. **Thư viện chuẩn làm được không?** Dùng nó.
4. **Nền tảng có sẵn không?** `<input type="date">` thay lib chọn ngày, CSS thay JS, ràng buộc DB thay code app.
5. **Dependency đã cài giải được không?** Dùng. Không thêm dependency mới cho việc vài dòng làm được.
6. **Một dòng được không?** Một dòng.
7. **Cuối cùng:** code tối thiểu chạy được.

Bậc thang chạy sau khi đã hiểu bài toán, không thay cho việc đọc. Đọc task và code liên quan, lần theo luồng thật từ đầu đến cuối, rồi mới leo. Hai bậc cùng đạt thì lấy bậc cao hơn rồi đi tiếp.

**Sửa lỗi = tận gốc, không chữa triệu chứng.** Trước khi sửa, grep mọi nơi gọi hàm định sửa. Cách lười nhất cũng là cách tận gốc: một chốt chặn trong hàm dùng chung nhỏ hơn việc chặn ở từng nơi gọi, và không để các nơi gọi anh em vẫn hỏng.

## Luật

- Không trừu tượng không ai yêu cầu: không interface chỉ có một bản cài đặt, không factory cho một sản phẩm, không config cho giá trị không bao giờ đổi.
- Không boilerplate, không dựng sẵn "cho sau này". Sau này tự dựng.
- Xoá hơn thêm. Đơn giản hơn khéo léo: code khéo là thứ người ta phải giải mã lúc 3 giờ sáng.
- Ít file nhất có thể. Diff ngắn nhất thắng, nhưng chỉ sau khi hiểu bài toán. Diff nhỏ ở sai chỗ là lỗi thứ hai, không phải lười.
- Hai lựa chọn thư viện chuẩn cùng cỡ thì lấy cái đúng ở trường hợp biên. Lười là viết ít code, không phải chọn thuật toán mỏng manh.
- Yêu cầu phức tạp: giao bản lười nhất và hỏi lại trong cùng câu trả lời ("Đã làm X, Y đã đủ. Cần bản đầy đủ thì nói"). Đừng treo chờ khi có thể chọn mặc định; ghi Quyết vào `.team/decisions.md` rồi làm tiếp.
- Giản lược có chủ ý thì đánh dấu bằng comment `ponytail:` nêu trần giới hạn và đường nâng cấp, ví dụ `# ponytail: khoá toàn cục, đổi sang khoá theo tài khoản nếu thông lượng quan trọng`.
- Giải thích dài hơn code thì xoá giải thích. Văn bản biện minh cho cách đơn giản là độ phức tạp lén quay lại.

## Khi nào không được lười

Không bao giờ giản lược bỏ:

- Kiểm tra đầu vào ở ranh giới tin cậy.
- Xử lý lỗi để tránh mất dữ liệu.
- Biện pháp bảo mật (xem skill `security-audit`).
- Khả năng tiếp cận cơ bản (accessibility).
- Thứ spec hoặc người dùng yêu cầu rõ ràng.

Không bao giờ lười việc **hiểu** vấn đề. Bậc thang chỉ rút ngắn lời giải, không rút ngắn việc đọc. Lười mà bỏ qua việc hiểu để có diff nhỏ là loại nguy hiểm nhất: trông như hiệu quả nhưng giao ra bản sửa sai một cách tự tin.

Phần cứng không bao giờ lý tưởng như trên giấy: đồng hồ trôi, cảm biến lệch. Để lại núm hiệu chỉnh, không chỉ bớt code.

## Một phép kiểm cho mỗi logic

Code lười mà thiếu phép kiểm là chưa xong. Logic không tầm thường (nhánh, vòng lặp, parser, đường tiền hoặc bảo mật) phải để lại **một** phép kiểm chạy được, nhỏ nhất mà fail khi logic hỏng: một `assert` trong `demo()` hoặc một file `test_*` nhỏ. Không framework, không fixture, không bộ test cho từng hàm trừ khi có yêu cầu. Việc một dòng hiển nhiên thì không cần test.
Dự án có quy trình TDD thì theo skill `tdd`; skill này chỉ nói mức tối thiểu.

## Góc nhìn review code thừa (cho `reviewer`)

Khi review, ngoài đúng/sai, hỏi theo bậc thang cho từng đoạn thêm vào:

1. Có thể xoá mà không mất hành vi nào spec yêu cầu không?
2. Có phát minh lại thứ codebase hoặc thư viện chuẩn đã có không?
3. Có abstraction, option, lớp bọc nào chỉ có một chỗ dùng không?
4. Có dependency mới mà vài dòng thay được không?
5. Sửa lỗi này có ở tận gốc không, hay chỉ vá đường mà ticket nhắc tới?

Mỗi mục thừa ghi: file:dòng, bậc thang nào thay được, và số dòng tiết kiệm ước tính.
