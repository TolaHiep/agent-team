import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '../../tools/studio/adapters.mjs';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { refused } from './no-windows.mjs';
import { clean, expect, session, test } from './support.mjs';

test('AC-DESK-05 ca quên hộp chọn thư mục giả thì không cửa sổ thật nào mở và bị ghi lại để trượt', async () => {
  // 1. Chốt chặn phải nằm ở chính chỗ Studio mở chương trình; chương trình này không tồn tại nên thử không hại gì.
  await runProcess({ executable: 'khong-co-chuong-trinh-nay.exe' });
  expect(refused).toEqual(['khong-co-chuong-trinh-nay.exe']);
  refused.length = 0;
  // 2. Studio Desktop không có picker giả: yêu cầu chọn thư mục bị chặn ngay trước khi PowerShell chạy.
  const root = mkdtempSync(join(tmpdir(), 'studio-uat-')), app = createStudioServer({ desktop: true, stateDir: root });
  await app.listen(0);
  try {
    expect(await (await session(app)).post('/api/projects/select', { mode: 'open' })).toHaveProperty('error');
    expect(refused).toEqual([expect.stringMatching(/desktop\.ps1 -Action pick/)]);
    refused.length = 0; // Left in the list it fails the case, see `quiet` in support.mjs.
  } finally { await app.close(); clean(root); }
});
