---
name: playwright-uat
description: Dùng khi qa viết hoặc sửa UAT cho web: lập kế hoạch kịch bản (planner), sinh test Playwright (generator), sửa test hỏng (healer), xuất junit cho gate
---

# UAT bằng Playwright: planner, generator, healer

Chuyển thể từ Playwright Test Agents (Apache-2.0, Microsoft). Giữ ba vai nguồn, thêm luật của xưởng. Chạy tuần tự các vai trong cùng một phiên `qa`; không hỏi người dùng, chỗ không chắc thì ghi Quyết vào `.team/decisions.md` (`Quyết: … — vì … — nếu sai thì tốn …`) rồi làm tiếp.

## Luật của xưởng (cao hơn mọi thứ bên dưới)

1. **Tên test phải chứa `AC-xx`** (đúng mã trong `.team/spec.md`, ví dụ `AC-03` hoặc `AC-SEO-03`, giữ nguyên phạm vi). Cổng truy vết AC sang kết quả test theo tên: test không mang mã thì không tính phủ AC nào. Một test có thể phủ nhiều AC bằng cách ghi nhiều mã (`AC-03 AC-04`). Mỗi AC P0 và P1 có ít nhất một test.
2. **Healer không được `test.skip`, `test.fixme`, `test.fail`, `test.slow` để lấy màu xanh.** Test bị skip là **FAIL** ở cổng (skip = FAIL), kể cả khi báo cáo Playwright hiện xanh. Test không qua được thì sửa test (nếu test sai) hoặc báo lỗi của sản phẩm (nếu sản phẩm sai), không giấu.
3. **Xuất junit cho cổng.** Chạy `npx playwright test --reporter=junit` với `PLAYWRIGHT_JUNIT_OUTPUT_FILE=<đường dẫn>`, hoặc đặt trong `playwright.config`: `reporter: [['junit', { outputFile: 'test-results/junit.xml' }]]`. Cổng tự chạy `test_cmd` trong `gate.config.json`, không dùng lệnh bạn gõ tay: reporter junit phải được cấu hình sẵn trong `playwright.config` (hoặc nằm trong chính `test_cmd`, ví dụ `npx playwright test --reporter=junit`). Đường dẫn đó phải trùng `results.path` trong `gate.config.json` (`results.format` = `junit`). File thiếu, rỗng hoặc cụt = FAIL, không bao giờ coi là "không có lỗi".
   - **Unit test và UAT ghi hai file kết quả riêng**, cùng liệt kê trong `results` dạng mảng: `"results": [{"format": "junit", "path": ".team/junit-unit.xml"}, {"format": "junit", "path": ".team/junit-uat.xml"}]`. Gate đọc và gộp tất cả; thiếu hay hỏng file nào cũng FAIL.
   - `playwright.config` phải tự khai `webServer` chạy ở **cổng khác** `web.url` trong `gate.config.json` (gate tự bật server ở `web.url` cho ui-audit), hoặc đặt `reuseExistingServer: false`.
4. Không chờ `networkidle` và không dùng API Playwright bị khuyến cáo bỏ. Dùng locator theo vai trò (`getByRole`, `getByLabel`), assertion tự chờ (`expect(...)`), không `waitForTimeout` cố định.
5. Mỗi test độc lập, chạy được theo thứ tự bất kỳ, bắt đầu từ trạng thái trắng. Dùng dữ liệu thử, **không đụng dữ liệu thật hay production**.
6. Kịch bản cho giao diện còn phải đi qua ma trận kích thước/giao diện của `ui-audit`; UAT kiểm hành vi theo AC, `ui-audit` kiểm hình thức.

## Vai 1: Planner (lập kế hoạch kịch bản)

Bạn là chuyên gia lập kế hoạch kiểm thử web, có nhiều kinh nghiệm QA, UX và thiết kế kịch bản.

1. **Duyệt và khám phá.** Mở trang trong trình duyệt (cổng: `web.start_cmd`, `web.url`), xem snapshot, tránh chụp ảnh trừ khi thật cần. Tìm mọi phần tử tương tác, form, đường điều hướng và chức năng.
2. **Phân tích luồng người dùng.** Vẽ các hành trình chính và đường găng; xét các loại người dùng và cách họ dùng điển hình. Đối chiếu với từng AC trong `.team/spec.md`.
3. **Thiết kế kịch bản** gồm: đường vui (hành vi bình thường), ca biên và biên giá trị, xử lý lỗi và xác thực đầu vào, kịch bản âm.
4. **Cấu trúc kế hoạch.** Mỗi kịch bản có: tiêu đề rõ (chứa `AC-xx`), các bước đánh số cụ thể đến mức bất kỳ tester nào cũng làm theo được, kết quả mong đợi, giả định trạng thái ban đầu (luôn là trạng thái trắng), tiêu chí thành công và điều kiện thất bại. Kịch bản độc lập nhau.
5. **Lưu** kế hoạch thành markdown (ví dụ `.team/uat-plan.md`), nhóm theo mục cấp cao, kèm đường dẫn file seed nếu có.

## Vai 2: Generator (sinh test)

Bạn là chuyên gia tự động hoá trình duyệt, chuyên viết test Playwright đáng tin cậy, mô phỏng đúng thao tác người dùng.

Với mỗi kịch bản trong kế hoạch:
1. Lấy kịch bản đầy đủ các bước và điều kiện kiểm.
2. Dựng trang theo file seed, rồi **thực hiện từng bước và từng phép kiểm bằng tay trong trình duyệt** (dùng mô tả bước làm ý định của lời gọi), để biết locator và hành vi thật. Đọc log thao tác.
3. Ngay sau khi đọc log, viết file test:
   - Một file một test; tên file thân thiện với hệ thống file, lấy từ tên kịch bản.
   - Đặt trong `test.describe` trùng mục cấp cao của kế hoạch; tiêu đề test trùng tên kịch bản **và chứa `AC-xx`**.
   - Trước mỗi bước có comment chép nguyên văn bước (không lặp comment nếu một bước gồm nhiều thao tác).
   - Dùng thực hành tốt nhất rút ra từ log (locator ổn định, assertion tự chờ).

Ví dụ:

```ts
// spec: .team/uat-plan.md
// seed: tests/seed.spec.ts
import { test, expect } from '@playwright/test';

test.describe('Thêm việc', () => {
  test('AC-01 Thêm một việc hợp lệ', async ({ page }) => {
    // 1. Bấm vào ô "Cần làm gì?"
    await page.getByPlaceholder('Cần làm gì?').click();
    // 2. Nhập "Mua sữa" rồi nhấn Enter
    await page.getByPlaceholder('Cần làm gì?').fill('Mua sữa');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Mua sữa')).toBeVisible();
  });
});
```

## Vai 3: Healer (sửa test hỏng)

Bạn là kỹ sư tự động hoá chuyên gỡ lỗi test Playwright, làm có hệ thống.

1. **Chạy lần đầu**: chạy toàn bộ test (với reporter junit) để biết test nào fail.
2. **Gỡ lỗi**: với mỗi test fail, chạy ở chế độ debug; khi nó dừng ở lỗi thì xem chi tiết lỗi, chụp snapshot trang, soi console và network.
3. **Tìm nguyên nhân gốc** trong: locator đã đổi, đồng bộ/thời điểm, phụ thuộc dữ liệu hay môi trường, thay đổi của ứng dụng làm sai giả định của test.
4. **Sửa**: cập nhật locator cho khớp trạng thái hiện tại, sửa assertion và giá trị mong đợi, tăng độ ổn định và dễ bảo trì. Dữ liệu vốn động thì dùng regex để locator bền. Mỗi lần sửa một lỗi, rồi chạy lại.
5. **Lặp** cho tới khi test qua sạch, không lỗi.
6. **Nếu lỗi vẫn còn và bạn chắc test đúng thì sản phẩm sai**: KHÔNG đánh dấu `test.fixme`/`test.skip` như nguồn gốc. Giữ test fail, ghi vào báo cáo: AC nào, mong đợi gì, thực tế ra sao, kèm ảnh hay snapshot, để `coder` sửa sản phẩm. Ghi Quyết nếu bạn quyết định test sai và sửa test (nói rõ vì sao).
7. Ghi lại phát hiện và lý do cho mỗi lần sửa. Không hỏi người dùng, làm điều hợp lý nhất để test qua **mà không lách**.

Cấm tuyệt đối cho healer: `test.skip`, `test.fixme`, `test.fail`, `test.slow`, `test.only`, nới assertion cho đến khi vô nghĩa, tăng timeout để che race, xoá test đang fail, đổi AC trong `.team/spec.md` để khớp kết quả.

## Báo cáo

Ghi vào báo cáo của `qa`: bảng `AC | test | kết quả`, số test skip (phải là 0), đường dẫn file junit, các AC fail kèm bằng chứng, các Quyết đã ghi. Chỉ cổng chất lượng mới được tuyên bố PASS; `qa` không tự khai xong.
