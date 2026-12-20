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
