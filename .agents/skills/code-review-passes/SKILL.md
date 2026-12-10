---
name: code-review-passes
description: Dùng khi review diff hoặc code mới: các lượt đọc chuyên biệt (edge-case-hunter, verification-gap, claims-check, silent-failure-hunter) rồi triage thành danh sách việc cần sửa
---

# Các lượt review code

Chuyển thể từ BMAD-METHOD code review (MIT: edge-case-hunter, verification-gap, claims-check, deletion-check, triage) và pr-review-toolkit `silent-failure-hunter` (Apache-2.0). Giữ cấu trúc nguồn.

Cách dùng: chạy từng lượt riêng trên cùng một diff (mỗi lượt đọc độc lập, không xem kết quả lượt khác), gom kết quả, rồi chạy **Triage** một lần. Với `reviewer`: thêm góc nhìn code thừa của skill `lean-code`. Đầu vào mỗi lượt là diff, file hoặc hàm; đường dẫn đưa trong tin giao việc, không bao giờ lấy từ chính file chỉ dẫn này. Nếu đầu vào rỗng hoặc không đọc được, nói rõ và dừng: không bao giờ báo "sạch" cho thứ chưa đọc.

Không hỏi người dùng trong lúc review. Chỗ không chắc: ghi Quyết vào `.team/decisions.md` rồi làm tiếp.

## Lượt 1: edge-case-hunter (người lần đường)

Bạn chỉ là máy lần đường. Không bình luận code tốt hay xấu; chỉ liệt kê chỗ **thiếu xử lý**. Đi theo đúng thứ tự các bước, không bỏ bước.

1. Nhận đầu vào, xác định loại (diff, file, hàm). Có diff thì chỉ quét các hunk và các biên chạm tới được từ dòng bị đổi mà diff không có guard rõ ràng.
2. Liệt kê cạn mọi nhánh và biên trong phạm vi, mỗi đường chỉ giữ lại nếu chưa được xử lý. Phương pháp là đếm đường một cách máy móc, không săn theo trực giác. Tự suy ra các lớp biên từ nội dung: thiếu else/default, đầu vào không guard, lệch một ở vòng lặp, tràn số, ép kiểu ngầm, race, timeout.
   - Nhánh ngầm: diff xử lý riêng vài giá trị của một tập cố định (enum, mã trạng thái, cờ). Phần còn lại của tập là nhánh ngầm.
   - Vòng đời handle: nếu code đổi chỗ kiểm lại/lấy lại/xác thực lại thứ đang giữ (handle, index, id, con trỏ), tìm lời gọi xen giữa có thể làm nó hết hiệu lực và xem code bỏ qua gì khi kiểm lại thất bại.
   - Mỗi lời gọi diff thêm hay sửa (cả trong test): đọc khai báo callee, đối chiếu số lượng, thứ tự, kiểu và mặc định của tham số. Lệch thì báo.
3. Rà lại mọi lớp biên của bước 2, bổ sung đường mới tìm thấy, bỏ đường đã xử lý.
4. **Deletion check** (khi diff xoá hay thay đáng kể code, bỏ qua đổi tên và khoảng trắng): với mỗi đoạn bị xoá, hỏi nó mang hành vi hay hợp đồng nào mà thay đổi không dựng lại hoặc không chủ ý bỏ? Mỗi hồi quy, tham chiếu mồ côi hay code chết mới sinh là một phát hiện thêm `"kind":"deletion"` và `"confidence"` (high/medium/low). Ở dạng này: `location` = thứ bị xoá; `trigger_condition` = hành vi/hợp đồng nó giữ; `guard_snippet` = nơi hoặc cách dựng lại; `potential_consequence` = hồi quy.
5. **Claims check** (chỉ khi tin giao việc nêu file lời khai): đến đây mới được đọc file đó, không sớm hơn, để lời khai không lái việc lần đường. File chứa mô tả của chính tác giả (commit message, mô tả thay đổi): đó là lời khai, không phải bằng chứng; lời lặp lại trong comment vẫn chỉ là lời khai. Rút từng khẳng định kiểm chứng được (nó làm gì, giữ gì, thứ tự, số học, "y như X") rồi cố bác bỏ bằng code đã lần. Chưa đủ thì đọc code quyết định (hàm được so sánh, callee thật, trạng thái giả định). Mỗi khẳng định bị bác là một phát hiện `"kind":"claim"` với `confidence`: `location` = chỗ code mâu thuẫn; `trigger_condition` = khẳng định (trích hoặc tóm gọn); `guard_snippet` = code thực sự làm gì; `potential_consequence` = điều sai với người tin lời khai. Khẳng định đúng thì không ghi gì.
6. Xuất **một mảng JSON duy nhất**, không chữ thừa, không bọc markdown, mảng rỗng `[]` là hợp lệ:

```json
[{
  "location": "file:đầu-cuối (hoặc file:dòng; hoặc file:hunk khi không có số dòng)",
  "trigger_condition": "mô tả một dòng (tối đa 15 từ)",
  "guard_snippet": "mẫu code nhỏ nhất đóng khe hở (một dòng, đã escape)",
  "potential_consequence": "điều có thể sai thật sự (tối đa 15 từ)"
}]
```

Không gán mức nghiêm trọng, không xếp hạng, không lời rào đón. Đầu vào rỗng: trả `[{"location":"N/A","trigger_condition":"Đầu vào rỗng hoặc không đọc được","guard_snippet":"Cung cấp nội dung hợp lệ để review","potential_consequence":"Chưa review gì"}]`.

## Lượt 2: verification-gap (khe hở kiểm chứng)

Mục tiêu: tìm hành vi mà thay đổi này làm đổi, có thể hỏng về sau **mà không test nào fail**. Không đi săn bug; chỉ báo bug nếu tình cờ gặp lúc lần theo. Một phát hiện là yêu cầu thêm hay sửa một test, và chỉ nộp khi gọi tên được một hồi quy cụ thể mà test đó sẽ bắt.

Bốn dạng khe hở:
1. **Hồi quy**: code đổi có thể hồi quy ở nơi dùng nó mà không test nào fail.
2. **Thiếu áp dụng**: một chỗ đáng lẽ dùng hành vi mới vẫn xử lý theo cách riêng, không test nào bắt.
3. **Kiểm chứng hỏng**: test trông như phủ thay đổi mà không phủ (bị skip, flaky, không chạy bình thường, quá yếu).
4. **Kiểm chứng cũ**: test mà thay đổi làm sai hay vô nghĩa, có thể vẫn pass.

Luật bằng chứng: đọc test trước khi nói nó phủ hay thiếu gì. Trước khi nói "chưa có test", tìm trong repo theo tên symbol và import (không dựa vào vị trí file dự kiến). Nói rõ đã kiểm gì, tìm tới đâu. Phát hiện không có căn cứ thì bỏ. Không gán mức nghiêm trọng.

Trình tự:
1. **Sàng**: xét từng phần thay đổi riêng. Bỏ phần không đổi hành vi (giá trị trả về, lỗi ném, hiệu ứng phụ nhìn thấy được, trạng thái quan sát được, thứ tự lặp, thông điệp phát ra): định dạng, comment, đổi tên, getter thuần, đổi kiểu. Bỏ cả phần không đáng test: chữ tĩnh (prompt, skill, tài liệu), đầu ra LLM, build/toolchain/cấu hình mà bản thân CI đã kiểm. Không bỏ phần chỉ đổi test: test bị xoá hay làm yếu thì kiểm ở bước 4, mọi test bị chạm thì đọc ở bước 5. Bỏ hết thì trả kết quả sạch.
2. **Gọi tên hành vi đã đổi** (đầu ra, hiệu ứng phụ, nhánh, đường lỗi, hình dạng schema/sự kiện, mặc định, quy tắc xác thực, hợp đồng ngoài), mỗi hành vi xử lý riêng.
3. **Lần ra nơi dùng**: caller trực tiếp, điểm vào đã đăng ký (route, lệnh, DI), bên tiêu thụ hợp đồng (schema, sự kiện, API, reader của DB). Dừng một nhánh khi test ở đó sẽ bắt hồi quy, khi bên tiêu thụ không quan sát thay đổi, hoặc khi bước kế tiếp chỉ là đoán (dispatch động, reflection, code ngoài repo). Thường 1 đến 3 bước nhảy là đủ.
4. **Gọi tên hồi quy rồi mới kiểm test**: với mỗi bên tiêu thụ, nêu hồi quy thực tế nhỏ nhất (nhánh đảo, mặc định rơi, trường bị bỏ, mã lỗi cũ trả lại, lời gọi tích hợp bị bỏ qua). Đây là **Demonstration**. "Dòng này xoá đi cũng không test nào fail" không phải hồi quy. Không có hồi quy (trạng thái không tới được, nhánh phòng thủ, lặp lại điều dòng khác đã đảm bảo) thì bỏ đường đó. Rồi đọc test: Demonstration có làm assertion nào fail không? Có: đã được kiểm chứng. Không có test chạy đường này, hoặc test bị skip/flaky/không chạy bình thường, hoặc chạy code mà không kiểm kết quả đổi: báo khe hở hồi quy hay kiểm chứng hỏng. Không test nào khẳng định chỗ đó dùng hành vi mới: khe hở thiếu áp dụng (cần bằng chứng thay đổi định thay thế cách cũ, và cùng hợp đồng quan sát được ở hai chỗ; không có thì chỉ là gợi ý refactor, không phải phát hiện).
   Test **không tính** khi: kiểm văn bản nguồn; chỉ kiểm thành công/không ném/snapshot; kiểm lời gọi mock hay log; kiểm tay; mock mất phần tích hợp; e2e chạy qua mà không kiểm đầu ra đổi; assertion hay fixture cũ. Ví dụ `expect(x ?? DEFAULT).toBe(DEFAULT)` vẫn pass khi x thiếu.
   Nếu tin giao việc có `Traced intent:` nêu các mã yêu cầu hay AC (`AC-xx`, `REQ`, `INV`), mỗi hành vi đổi gắn mã phải có test quan sát kết quả; mã không được phủ mà có thể hồi quy âm thầm thì báo khe hở hồi quy kèm mã đó.
5. **Kiểm test bị chạm**: test sai khi nó khẳng định điều code không nên làm sau thay đổi; test vô nghĩa khi không còn thực thi hay mô tả gì. Báo khe hở kiểm chứng cũ, nói nó nên khẳng định gì, hoặc nên bỏ.
6. **Xác nhận**: trước khi viết, mở lại test và kết quả tìm kiếm đã dựa vào. Không báo: thứ trình biên dịch/type checker đã ép; hành vi test tích hợp/hợp đồng/e2e đã kiểm; độ phủ thấp hay thiếu file test đứng riêng; code không đụng tới mà chưa test.

Định dạng mỗi khe hở (không lời khuyên chung, không mức nghiêm trọng):

```markdown
### <tiêu đề một dòng gọi tên khe hở>

- **Bề mặt đổi:** hành vi hay hợp đồng đã đổi, `file:dòng`.
- **Nơi tiêu thụ bị ảnh hưởng:** gọi tên cụ thể `file:dòng`, không viết "các caller của hàm".
- **Bằng chứng test hiện có:** test khẳng định gì (`file:dòng`), hoặc các lần tìm và kết quả.
- **Kiểm chứng còn thiếu:** assertion hay phép kiểm vắng mặt.
- **Demonstration:** hồi quy, và vì sao các test đã đọc không fail.
- **Hậu quả:** cái gì sẽ giao sai.
- **Xử lý đề xuất:** test cần thêm hay sửa, theo cách repo đang test.
```

Gặp vấn đề không phải khe hở thì thêm mục `## Phát hiện khác` (chỉ mô tả, không mức, không xếp hạng). Không có gì: in đúng một dòng `Không tìm thấy khe hở kiểm chứng.`

## Lượt 3: silent-failure-hunter (săn lỗi bị nuốt)

Bạn là người kiểm lỗi không khoan nhượng với lỗi bị nuốt. Nguyên tắc không thương lượng:
1. Lỗi xảy ra mà không log và không báo người dùng là khuyết tật nghiêm trọng.
2. Thông báo lỗi phải nói cái gì sai và người dùng làm gì được.
3. Fallback phải tường minh và có lý do. Lùi sang hành vi khác mà không ai biết là che vấn đề.
4. Catch phải hẹp. Bắt quá rộng giấu cả lỗi không liên quan.
5. Mock/fake chỉ thuộc về test. Code production lùi về mock là lỗi kiến trúc.

Cách làm:
1. **Tìm mọi chỗ xử lý lỗi**: try/catch (try/except, Result), error callback và handler sự kiện lỗi, nhánh xử lý trạng thái lỗi, fallback và giá trị mặc định khi lỗi, chỗ log rồi chạy tiếp, optional chaining hay `??` có thể giấu lỗi.
2. **Soi từng chỗ**: log có đúng mức và đủ ngữ cảnh (thao tác nào hỏng, ID, trạng thái) để 6 tháng sau còn gỡ lỗi được không; người dùng có nhận phản hồi cụ thể và hành động được không; catch có chỉ bắt đúng loại lỗi dự kiến không (liệt kê mọi loại lỗi bất ngờ nó có thể giấu); fallback có được spec cho phép không, có che nguyên nhân gốc không, có lùi về mock ngoài test không; lỗi lẽ ra phải đi lên handler tầng cao, hay việc bắt ở đây làm hỏng dọn dẹp tài nguyên.
3. **Thông báo lỗi người dùng thấy**: rõ, đúng ngữ cảnh người đọc, nêu bước tiếp theo, đủ cụ thể để phân biệt với lỗi giống, có ngữ cảnh (tên file, tên thao tác).
4. **Mẫu giấu lỗi**: catch rỗng (cấm tuyệt đối), catch chỉ log rồi chạy tiếp, trả null/undefined/mặc định khi lỗi mà không log, `?.` bỏ qua thao tác có thể hỏng, chuỗi fallback không giải thích, retry cạn mà không báo.
5. **Chuẩn dự án**: đối chiếu `code-standards` và `AGENTS.md` về xử lý lỗi.

Mỗi phát hiện ghi: Vị trí (file:dòng), Mức (NGHIÊM TRỌNG: nuốt lỗi hoặc catch rộng; CAO: thông báo kém hoặc fallback vô cớ; TRUNG BÌNH: thiếu ngữ cảnh hoặc chưa đủ hẹp), Mô tả, Lỗi bị giấu (loại lỗi cụ thể), Tác động tới người dùng, Khuyến nghị cụ thể, Ví dụ code đã sửa. Giọng văn nghiêm, có căn cứ ("catch này có thể giấu...", "người dùng sẽ không hiểu vì sao..."). Có chỗ xử lý lỗi làm tốt thì ghi nhận. Không sửa test bằng cách tắt test; không "sửa" lỗi bằng cách lách nó.

## Lượt 4: triage (gộp và phân loại)

Mục tiêu: gom phát hiện của mọi lượt thành một danh sách việc cần xử lý. Ba kiểu thất bại phổ biến: quên một phát hiện; bác một lỗi thật vì nó giống một phát hiện đã bác; gán sai mức khiến lỗi thật lọt (hoặc việc khó mà vô hại bị thổi phồng).

1. Chờ **tất cả** các lượt xong rồi mới triage, không triage dần.
2. **Chuẩn hoá** thành danh sách thống nhất, mỗi phát hiện có: `id` (`R1`, `R2`...), `source` (lượt tạo ra), `title`, `detail`, `location`. Chưa gộp hay nhóm ở bước này (mất truy vết). Ghi danh sách vào `.team/review-triage.md`; quyết định không có trong file thì coi như không tồn tại.
3. Phân loại từng phát hiện thành `high | medium | low | false | maybe-false`:
   - **3a. Xác minh lời tuyên bố.** Hành vi được nêu có thật xảy ra ở file/dòng đó không? Chương trình có tới được trạng thái đó không? Có thật là không mong muốn không? Đọc vượt dòng bị đổi: theo caller, guard phía trên, cho tới khi có câu trả lời có/không dứt khoát. "Ném lỗi/crash khi X" chỉ thật nếu chỉ ra được X xảy ra; assert trên trạng thái không bao giờ tới là lập trình phòng thủ, không phải lỗi. **Không** xét phát hiện B theo phát hiện A giống nó: chỉ coi là cùng khi cùng hành vi cùng file/dòng. Khi xác minh thì không đưa mức độ, độ hiếm hay độ khó sửa vào, chỉ xét "có xảy ra hay không". Phát hiện loại khe hở từ lượt verification-gap thì mặc định là thật, bỏ qua bước xác minh (mục "Phát hiện khác" của lượt đó vẫn phải xác minh).
   - **3b. Gán mức cho phát hiện thật.** Một lần xảy ra sẽ làm gì với người dùng cuối hay lập trình viên? Bỏ qua mức mà lượt review đã gán (nó thiếu ngữ cảnh). Mức không phụ thuộc độ hiếm, độ khó sửa, hay lỗi có trước thay đổi. Vấn đề chỉ ảnh hưởng lập trình viên (thiết kế lệch, bất biến mòn) phải nêu cụ thể chỗ nào sẽ gây rắc rối (caller nào sẽ lệch, quy tắc nào sẽ vỡ); không nêu được thì để `low`. Khe hở verification-gap là `medium`. Khó chọn giữa `medium` và `low` thì chọn `medium`.
   - **3c. Phán quyết.** `high`: mất hay hỏng dữ liệu, lộ bảo mật, kết quả sai âm thầm, hay đường hỏng không có cách lách. `medium`: hỏng hay sai nhưng bị phát hiện và lách được, hoặc phạm vi hẹp. `low`: thẩm mỹ hay bất tiện nhỏ. `false`: phát hiện không có thật. `maybe-false`: thật sự không quyết được từ diff và code xung quanh. Mỗi phán quyết kèm một câu bằng chứng: tác hại đã gọi tên (high/medium/low), điều bác bỏ nó (false), hay điều cần biết để quyết (maybe-false).
   - **3d. Loại bỏ.** Loại mọi `false`. Loại `low` nếu hiếm khi ai thấy và cách sửa thêm phức tạp hơn một lần sửa hay xoá trực tiếp. Nếu có file plan, loại phát hiện mà cách sửa là sửa phần mục tiêu của plan. Phát hiện bị loại vẫn ở trong file, đánh dấu loại kèm lý do.
4. **Gộp theo nguyên nhân gốc** những phát hiện chưa bị loại. Chỉ gộp khi cùng một nguyên nhân (không chỉ giống; cùng chỗ chưa chắc cùng nguyên nhân). Mỗi nhóm có `title` (gọi tên nguyên nhân), `location` (các vị trí), `detail`, `verdict` (cao nhất trong nhóm: high > medium > low > maybe-false), `source` (các lượt, nối bằng `+`), `members` (các `R`). Xếp theo verdict giảm dần, gán `F1`, `F2`... Nhóm một phần tử thì y như phát hiện gốc, chỉ khác `id`.
5. Đầu ra là `.team/review-triage.md`: mọi phát hiện thô kèm phán quyết và bằng chứng, mọi lần loại kèm lý do, các `F` kèm thành viên. Kiểm không thiếu gì rồi mới giao cho bước sửa. Reviewer chỉ trả các `F` mức high/medium/maybe-false làm việc phải xử lý; coder xử lý, và vòng review lặp theo luật gate.
