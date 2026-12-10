// ponytail: {{WORKSHOP_URL}} được tests/e2e.test.mjs thay khi chép fixture ra thư mục tạm (không có node_modules).
import { test, expect } from '{{WORKSHOP_URL}}/node_modules/playwright/test.mjs';

test('AC-01 trang có tiêu đề Bảng điều khiển', async ({ page }) => {
  await page.goto('/good.html');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bảng điều khiển');
});

test('AC-02 mỗi thẻ có nút xem', async ({ page }) => {
  await page.goto('/good.html');
  await expect(page.getByRole('button', { name: /^Xem/ })).toHaveCount(3);
});
