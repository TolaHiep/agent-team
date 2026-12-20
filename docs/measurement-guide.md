# Hướng dẫn đo lượt giao Codex

Chạy từ gốc xưởng. Trước mỗi lượt, kiểm ngân sách và ghi mốc `start`; sau khi agent kết thúc, ghi nhật ký chọn model rồi gọi `finish` với mã `run`, `childId` do chính agent trả từ `CODEX_THREAD_ID`, và `success`. Khi tiếp tục cùng agent, tạo mốc mới với cùng task và childId. Chỉ dùng số đo từ `finish`, không cộng lại usage trong nhật ký chọn model. Lượt thiếu số đo phải giữ riêng.

Các lệnh nhận JSON qua stdin:

```powershell
'{"project":"agent-team"}' | node tools/routing-usage.mjs report
'{"project":"agent-team"}' | node tools/routing-usage.mjs benchmark
node tools/routing-usage.mjs fixture code full
```

Trường và trình tự đầy đủ của `start`, `finish`, gói việc và chọn model nằm trong [AGENTS.md](../AGENTS.md). Báo cáo chỉ tính chi phí khi có đơn giá đúng model và kỳ. Không suy chi phí từ số token khi thiếu giá.

Sổ đo xác minh cấu trúc và liên kết, nhưng một tiến trình ghi cùng tài khoản Windows có thể làm sai số đếm. Không coi sổ là bằng chứng chống giả mạo giữa các tiến trình cùng tài khoản.

## Số đo hiện có

Ba cặp cùng điều kiện đạt tiêu chí đáp án, theo [truy vết](../.team/trace.md):

| Bài | Model | Tổng token đầy đủ → rút gọn | Cache đầu vào đầy đủ → rút gọn |
|---|---|---:|---:|
| Code | gpt-6.2-sol | 109.898 → 60.187 | 68.122 → 59.400 |
| Data | gpt-6.2-sol | 113.135 → 60.406 | 99.402 → 59.400 |
| Data | gpt-6.1-terra | 60.692 → 58.448 | 57.538 → 28.769 |

Tổng sáu lượt con là 283.725 → 179.041 token. Riêng Terra, đầu vào chưa cache tăng từ 3.039 lên 29.488. Chưa có giá theo model và kỳ; thiếu cặp Code của Terra nên chưa đủ bằng chứng xếp hạng. Ba lượt chưa đo không được gán số token. Hai bài mẫu và chênh lệch cache giới hạn khả năng suy rộng.

## Tái hiện đợt sau b82f0f6

Bộ đề có 10 vai trò, mỗi vai trò ít nhất ba đề. Chạy `node tools/routing-usage.mjs fixture list`, rồi lấy gói cụ thể, ví dụ `node tools/routing-usage.mjs fixture reviewer q1 full` và `node tools/routing-usage.mjs fixture reviewer q1 compact`. Giữ nguyên packet CLI trả về khi giao, gồm mục tiêu, AC, tệp, quyền và lệnh kiểm. Dùng `caseId`, `benchmark` và `pairId` riêng theo quy trình trong AGENTS.md; giữ model, effort, quyền, đề và điều kiện giống nhau trong mỗi cặp.

Trước mỗi lượt gửi đầu vào chọn model cho `select-model.mjs`, rồi gửi cấu hình, quyền, ngân sách và `selection` cho `routing-usage.mjs start`. Lưu `run`; sau khi agent trả `CODEX_THREAD_ID`, ghi lựa chọn qua `select-model.mjs --log` và gọi `finish` với `run`, `childId`, `success` và đáp án khi đo benchmark. Gọi `benchmark` và `report` với cùng project. Các trường và ví dụ đầy đủ ở [AGENTS.md](../AGENTS.md). Thiếu danh mục, quyền hoặc bằng chứng so sánh thì CLI kế thừa hoặc dùng thứ tự ổn định và trả lý do; không tự tạo lượt thăm dò.

Hai cặp giao thật bằng packet fixture, 4/4 đáp án đạt. Số token con theo thứ tự full → compact:

| Vai trò | Cache đầu vào | Đầu vào chưa cache | Đầu ra | Tổng |
|---|---:|---:|---:|---:|
| reviewer | 59.792 → 98.201 | 10.245 → 8.984 | 255 → 279 | 70.292 → 107.464 |
| QA | 58.962 → 112.664 | 6.460 → 22.928 | 213 → 235 | 65.635 → 135.827 |

Compact tăng lần lượt 37.172 và 70.192 token con, tổng tăng 107.364. Số cha đứng riêng vì khoảng đo có thể chồng nhau:

| Vai trò | Cache đầu vào full → compact | Chưa cache full → compact | Đầu ra full → compact | Tổng full → compact |
|---|---:|---:|---:|---:|
| reviewer | 328.551 → 331.882 | 796 → 717 | 150 → 150 | 329.497 → 332.749 |
| QA | 357.799 → 474.340 | 811 → 804 | 187 → 164 | 358.797 → 475.308 |

Một lượt khác chưa đo do `identity`. Mỗi vai trò chỉ có một đề trong hai cặp hợp lệ, chưa đủ mẫu xếp hạng; không có đơn giá hợp lệ. Bảng “Số đo hiện có” phía trên thuộc đợt cũ và không gộp vào phép so sánh này. Nguồn chi tiết: [truy vết](../.team/trace.md).
