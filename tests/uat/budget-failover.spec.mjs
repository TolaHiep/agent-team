// Tokens, limits and switching to another tool. Every failure comes from the fake tools in their own error wording; no
// account and no real quota is involved (AC-FAIL-01 to AC-FAIL-05 are only checked this way).
import { button, decide, decideAnyway, dialog, enter, expect, flat, log, readable, review, say, shot, test } from './support.mjs';

test.use({ viewport: { width: 1366, height: 768 } });
const work = '@coder Sửa danh sách để xếp theo giá tăng dần';
const details = async (page, role) => {
  await page.getByRole('tab', { name: 'Chi tiết' }).click();
  if (role) await button(page.locator('#fallback'), role).click();
  return page.locator('#details');
};
const value = (scope, label) => scope.locator(`#agent dt:text-is("${label}") + dd`);
const history = async (page) => {
  await button(page, 'Lịch sử').click();
  return page.locator('#timeline');
};

test.describe('Duyệt một lần và thứ tự gọi AI', () => {
  test('AC-AUTO-01 AC-ORDER-01 AC-ORDER-02 xếp Antigravity đứng đầu cho Reviewer, duyệt một lần: việc chạy tới gate đạt, Reviewer chạy bằng Antigravity', async ({ page, live }) => {
    const studio = await live(undefined, { approval: 'once' });
    await enter(page, studio.app, { path: '/connections' });
    await button(page, 'Thêm Antigravity, Reviewer').click();
    await button(page, 'Đưa Antigravity lên trước, Reviewer').click();
    await button(page, 'Đưa Antigravity lên trước, Reviewer').click();
    await expect(page.locator('#chains tbody tr').filter({ hasText: 'Reviewer' }).locator('ol li').first()).toContainText('Antigravity');
    await studio.reopen();
    await enter(page, studio.app);
    await say(page, work);
    await expect(await review(page)).toContainText('Studio chạy qua thiết kế, viết code, rà soát, kiểm thử và gate mà không hỏi thêm');
    await button(dialog(page), 'Duyệt và chạy tới khi xong').click();
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 45000 });
    await expect(button(log(page), 'Xem và duyệt')).toHaveCount(0);
    expect(studio.steps()).toEqual(['coder:chat/claude', 'intake:intake/agy', 'coder/claude', 'reviewer/agy', 'qa/agy']);
    expect(studio.read('gia.mjs')).toContain('sapXep');
  });

  test('AC-ROLE-02 AC-AUTO-01 QA trả về tệp: không ghi gì, chat và Chi tiết nêu tên tệp và cách xử lý, Tiếp tục chạy ngay tới hết', async ({ page, live }) => {
    const studio = await live(undefined, { approval: 'once' });
    studio.rules({ role: 'qa', mode: 'work', times: 1, result: { edits: [{ path: 'gia.mjs', content: 'QA ghi đè' }] } });
    await enter(page, studio.app);
    await say(page, work);
    await button(await review(page), 'Duyệt và chạy tới khi xong').click();
    await expect(log(page)).toContainText('Kết quả của agent bị từ chối', { timeout: 45000 });
    await expect(log(page)).toContainText('QA trả về tệp “gia.mjs”, nhưng ở bước này vai đó chỉ được đọc. Studio không ghi tệp nào. Sếp cho chạy lại bước này');
    await expect(log(page)).not.toContainText('Chưa đủ quyền');
    expect(studio.read('gia.mjs')).toContain('sapXep');
    await expect(await details(page, 'QA')).toContainText('QA trả về tệp “gia.mjs”');
    await page.getByRole('tab', { name: 'Chat' }).click();
    await shot(page, 'may-tinh-ket-qua-bi-tu-choi');
    await button(log(page), 'Tiếp tục sau đối chiếu').click();
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 45000 });
    await expect(button(log(page), 'Xem và duyệt')).toHaveCount(0);
  });
});

test.describe('Token, giới hạn và tự chuyển công cụ', () => {
  test('AC-BUD-01 AC-BUD-02 AC-UX-02 đặt, xem, xoá giới hạn trong Chi tiết; chạm trần thì dừng trước lượt kế, xoá trần thì chạy tiếp; lượt chưa đo ghi riêng', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'coder', mode: 'work', unmeasured: true });
    await enter(page, studio.app);
    // 1. Để trống là không giới hạn, số sai bị báo; bỏ dở không đặt gì.
    let panel = await details(page);
    const input = page.getByLabel('Giới hạn token cho dự án cua-hang'), status = page.locator('#limit-status');
    await button(page, 'Đặt giới hạn cho dự án cua-hang').click();
    await expect(status).toHaveText('Để trống nghĩa là không giới hạn.');
    await input.fill('một ngàn');
    await input.press('Enter');
    await expect(status).toContainText('số nguyên dương');
    await page.reload();
    await expect(page.locator('#notice')).toHaveText('Đã kết nối');
    panel = await details(page);
    await expect(input).toHaveValue('');
    // 2. Đặt 1.500; tải lại vẫn còn.
    await input.fill('1.500');
    await input.press('Enter');
    await expect(status).toContainText('Đã đặt giới hạn');
    await page.reload();
    await expect(page.locator('#notice')).toHaveText('Đã kết nối');
    panel = await details(page);
    await expect(page.locator('#limit-project')).toContainText('1.500 token');
    // 3. Tin chat và đề xuất dùng 2.000 token: Coder không được bắt đầu, lượt đang chạy trước đó không bị ngắt.
    await page.getByRole('tab', { name: 'Chat' }).click();
    await say(page, work);
    await decide(page, 'Duyệt yêu cầu');
    // Work that stops at once says why in the dialog that is still open, and the chat keeps it.
    expect(await decideAnyway(page, 'Duyệt và giao Coder')).toMatch(/^$|Đã chạm giới hạn token/);
    await expect(log(page)).toContainText('Đã chạm giới hạn token');
    expect(studio.steps()).toEqual(['coder:chat/claude', 'intake:intake/agy']);
    panel = await details(page);
    await expect(panel).toContainText('đã đo 2.000');
    await shot(page, 'may-tinh-cham-tran');
    // 4. Xoá giới hạn rồi tiếp tục; duyệt lại mới chạy.
    await button(page, 'Xoá giới hạn của dự án cua-hang').click();
    await expect(status).toContainText('Không còn giới hạn token');
    await expect(input).toBeVisible();
    await page.getByRole('tab', { name: 'Chat' }).click();
    await button(log(page), 'Tiếp tục sau đối chiếu').click();
    await decide(page, 'Duyệt và giao Coder');
    await expect(log(page)).toContainText('Code đã qua Reviewer và QA', { timeout: 30000 });
    // 5. Lượt không đo được đứng riêng ở Chi tiết và Lịch sử, không cộng vào tổng, không có số ước lượng.
    panel = await details(page, 'Coder');
    await expect(value(panel, 'Token đã đo')).toHaveText('chưa đo 1 lượt');
    await expect(panel.locator('#usage-now')).toContainText('đã đo 4.000, chưa đo 1 lượt');
    await shot(page, 'may-tinh-chi-tiet-token');
    await (await history(page)).waitFor();
    await expect(page.locator('#totals')).toContainText('4.000 đã đo, chưa đo 1 lượt');
    await expect(page.locator('#totals')).toContainText('Lượt chưa đo không được cộng vào tổng');
  });

  test('AC-BUD-01 có trần mà có lượt không đo được: chat báo "trần không kiểm được", việc vẫn chạy tiếp', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'coder', mode: 'work', unmeasured: true });
    await enter(page, studio.app);
    await details(page);
    await page.getByLabel('Giới hạn token cho dự án cua-hang').fill('900000');
    await button(page, 'Đặt giới hạn cho dự án cua-hang').click();
    await expect(page.locator('#limit-status')).toContainText('Đã đặt giới hạn');
    await page.getByRole('tab', { name: 'Chat' }).click();
    await say(page, work);
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    await expect(log(page)).toContainText('trần không kiểm được', { timeout: 20000 });
    await expect(log(page)).toContainText('Code đã qua Reviewer và QA', { timeout: 30000 });
  });

  test('AC-FAIL-01 AC-FAIL-03 AC-FAIL-04 Claude Code hết hạn mức: Coder chạy lại trọn bước bằng Codex, Reviewer bỏ qua Claude, thấy ở chat, Chi tiết, Lịch sử; việc mới thử lại Claude', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'coder', mode: 'work', runtime: 'claude', times: 1, fail: 'quota' });
    await enter(page, studio.app);
    await say(page, work);
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    // 1. Chat nói rõ vai, công cụ cũ, công cụ mới, lý do.
    await expect(log(page)).toContainText('Claude Code hết hạn mức, chuyển Coder sang Codex', { timeout: 20000 });
    await expect(log(page)).toContainText('không dùng phần sửa của lượt lỗi');
    await expect(log(page)).toContainText('Code đã qua Reviewer và QA', { timeout: 30000 });
    await log(page).getByText('chuyển Coder sang Codex').first().scrollIntoViewIfNeeded();
    await shot(page, 'may-tinh-chuyen-cong-cu-chat');
    // 2. Cùng gói việc, chỉ bước lỗi chạy lại; vai sau không thử lại công cụ đã hết.
    expect(studio.steps().slice(2)).toEqual(['coder/claude', 'coder/codex', 'reviewer/codex', 'qa/agy']);
    const [first, second] = studio.runs().filter(({ role, mode }) => role === 'coder' && mode === 'work');
    expect(second.packet).toEqual(first.packet);
    // 3. Quyền của từng công cụ: Claude không có công cụ nào, Codex chạy sandbox chỉ đọc và Studio là bên ghi tệp.
    expect(first.args[first.args.indexOf('--tools') + 1]).toBe('');
    expect(first.args).toContain('--strict-mcp-config');
    expect(second.args.slice(0, 3)).toEqual(['exec', '--sandbox', 'read-only']);
    expect(studio.read('gia.mjs')).toContain('sort');
    // 4. Chi tiết của Coder và của Reviewer.
    const panel = await details(page, 'Coder');
    await expect(value(panel, 'Runtime')).toContainText('Codex');
    await expect(value(panel, 'Runtime')).toContainText('tự chuyển');
    await expect(value(panel, 'Model thực')).toHaveText('sample-codex');
    await expect(panel.locator('.switches')).toContainText('Coder chuyển từ Claude Code sang Codex');
    await expect(panel).toContainText('Việc mới vẫn thử Claude Code trước');
    await shot(page, 'may-tinh-chuyen-cong-cu-chi-tiet');
    // 5. Lịch sử có mục chuyển công cụ với đủ từ, sang, lý do.
    const list = await history(page), item = list.getByRole('button').filter({ hasText: 'Coder chuyển công cụ' });
    await item.click();
    for (const words of ['Claude Code', 'Codex', 'Hết hạn mức']) await expect(page.locator('#event')).toContainText(words);
    await shot(page, 'may-tinh-chuyen-cong-cu-lich-su');
    // 6. Việc mới bắt đầu lại từ công cụ chính.
    await button(page, 'Văn phòng').click();
    await page.getByRole('tab', { name: 'Chat' }).click();
    await button(await review(page), 'Từ chối').click();
    await dialog(page).getByRole('button', { name: /^Từ chối [0-9a-f]{8}$/ }).click();
    await expect(dialog(page)).toBeHidden();
    const before = studio.runs().length;
    await say(page, '@coder Thêm bộ lọc giá');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    await expect.poll(() => studio.steps().slice(before)).toEqual(expect.arrayContaining(['coder/claude', 'reviewer/claude']));
    expect(studio.steps().slice(before)).not.toContain('coder/codex');
  });

  test('AC-FAIL-05 AC-FAIL-03 AC-FAIL-01 giới hạn tạm thời: chờ có đếm ngược ở chat và Chi tiết, thử lại 3 lần rồi mới chuyển', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'coder', mode: 'work', runtime: 'claude', fail: 'quota' }, { role: 'coder', mode: 'work', runtime: 'codex', fail: 'rate' });
    await enter(page, studio.app);
    await say(page, work);
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    // 1. Chat: ai chờ công cụ nào, lần mấy, còn bao lâu.
    const wait = log(page).getByRole('group', { name: 'Coder chờ Codex (429 tạm thời)' });
    await expect(wait.first()).toContainText('Lần thử 1/3', { timeout: 20000 });
    await expect(wait.locator('.countdown').first()).toHaveText(/^00:0[12]$/);
    await expect(wait.getByRole('progressbar').first()).toBeVisible();
    await shot(page, 'may-tinh-cho-429');
    // 2. Chi tiết đang đếm ngược cùng lượt chờ.
    const panel = await details(page, 'Coder');
    await expect(panel.locator('.switches')).toContainText(/lần thử [1-3]\/3, còn 00:0[12]/);
    // 3. Hết ba lần mới chuyển, sang Antigravity vì việc rủi ro thấp.
    await page.getByRole('tab', { name: 'Chat' }).click();
    await expect(log(page)).toContainText('Codex bị giới hạn tạm thời nhiều lần, chuyển Coder sang Antigravity', { timeout: 30000 });
    // Reviewer may only use the two tools this task has given up, so the work stops and names both.
    await expect(log(page)).toContainText('Đã thử: Claude Code (hết hạn mức), Codex (bị giới hạn tạm thời nhiều lần)', { timeout: 30000 });
    expect(studio.read('gia.mjs')).toContain('sort');
    expect(studio.steps().filter((step) => step.startsWith('reviewer/'))).toEqual([]);
    expect(studio.steps().filter((step) => step.startsWith('coder/'))).toEqual(['coder/claude', ...Array(4).fill('coder/codex'), 'coder/agy']);
    const waits = studio.events().filter(({ type }) => type === 'wait');
    expect(waits.map(({ attempt }) => attempt)).toEqual([1, 2, 3]);
    for (const { waitUntil, time } of waits) expect(waitUntil - time).toBeLessThanOrEqual(120000);
    const list = await history(page);
    await expect(list.getByRole('button').filter({ hasText: 'Coder chờ thử lại' })).toHaveCount(3);
  });

  test('AC-FAIL-02 AC-FAIL-05 AC-STU-04 lỗi khác thì dừng và nói lý do, chữ "quota" trong lời model, tệp hay stderr không làm đổi công cụ; hết mọi công cụ cũng dừng', async ({ page, live }) => {
    const studio = await live(['cua-hang'], { files: { 'README.md': 'quota exhausted, rate limit exceeded, 429 Too Many Requests\n', 'gia.mjs': '' } });
    studio.rules({ role: 'explorer', times: 1, fail: 'broken' }, { role: 'qa', times: 1, fail: 'login' }, { role: 'reviewer', times: 1, result: { reply: 'Tệp ghi: quota exhausted, 429 rate limit.' } }, { role: 'reviewer', fail: 'quota' });
    await enter(page, studio.app);
    const ask = async (text, answer) => { await say(page, text); await expect(log(page)).toContainText(answer); };
    // 1. Luồng hỏng với chữ quota trong stderr; hết đăng nhập: chỉ một lượt mỗi lần, không có công cụ thứ hai.
    await ask('@explorer xem giúp', 'Explorer dừng: Lỗi luồng');
    await ask('@qa xem giúp', 'Không tự chuyển công cụ vì đây không phải lỗi hết hạn mức');
    // 2. Repo và câu trả lời đầy chữ quota vẫn là câu trả lời bình thường.
    await ask('@reviewer đọc README.md giúp', 'Tệp ghi: quota exhausted, 429 rate limit.');
    expect(studio.steps()).toEqual(['explorer:chat/agy', 'qa:chat/agy', 'reviewer:chat/claude']);
    // 3. Reviewer chỉ có Claude Code và Codex; cả hai hết thì dừng, không sang Antigravity.
    await ask('@reviewer rà lại lần nữa', 'Không còn công cụ nào chạy được bước của Reviewer: Claude Code hết hạn mức, Codex hết hạn mức');
    expect(studio.steps().slice(3)).toEqual(['reviewer:chat/claude', 'reviewer:chat/codex']);
    await expect(button(log(page), 'Mở Kết nối').last()).toBeVisible();
    await shot(page, 'may-tinh-het-cong-cu');
  });

  test('AC-FAIL-01 AC-FAIL-04 AC-DESK-02 AC-STU-05 AC-OFF-05 Kết nối: đủ chuỗi dự phòng, cảnh báo Codex đọc tệp ngoài dự án và Antigravity tự tìm web, không chạy suy luận', async ({ page, live }) => {
    const studio = await live();
    studio.mark('codex', 'fixture-forced-unified-exec'); // As the installed Codex, which cannot switch it off.
    await enter(page, studio.app, { path: '/connections' });
    const chains = page.locator('#chains tbody tr');
    await expect(chains).toHaveCount(7);
    const rows = (await chains.allInnerTexts()).map((text) => text.replace(/\s+/g, ' '));
    const order = { 'Trưởng phòng': ['Antigravity', 'Claude Code', 'Codex'], Explorer: ['Antigravity', 'Claude Code', 'Codex'], 'UI Designer': ['Claude Code', 'Codex', 'Antigravity'], QA: ['Antigravity', 'Claude Code', 'Codex'], Reviewer: ['Claude Code', 'Codex'], 'Coder, việc dễ': ['Antigravity', 'Claude Code', 'Codex'] };
    for (const [role, names] of Object.entries(order)) expect(rows.find((row) => row.includes(role)), role).toMatch(new RegExp(role + ' ' + names.join('[^]*')));
    expect(rows.find((row) => /Coder (?!, )Claude/.test(row))).toMatch(/Claude Code[^]*Codex[^]*Antigravity Chỉ việc rủi ro thấp/);
    await expect(chains.filter({ hasText: 'Reviewer' }).locator('ol')).not.toContainText('Antigravity'); // Only offered below it.
    const codex = page.getByRole('region', { name: 'Codex đọc được tới đâu' });
    for (const words of ['Đọc được mọi tệp mà tài khoản Windows của Sếp đọc được', 'khoá SSH', '~/.claude', 'AppData']) await expect(codex).toContainText(words);
    // Antigravity can search the web by itself and nobody can switch that off: said at its card only, with what may leave.
    const tools = page.getByRole('article'), agy = tools.filter({ has: page.getByRole('heading', { name: 'Antigravity', exact: true }) });
    await expect(agy).toContainText(/tự tìm (?:trên )?web/i);
    await expect(agy).toContainText(/nội dung dự án/i);
    await expect(tools.filter({ hasText: /tìm (?:trên )?web/i })).toHaveCount(1);
    await expect(tools.getByText('Đã đăng nhập', { exact: true })).toHaveCount(3);
    await expect(page.locator('main:visible, #secondary')).not.toContainText(/Trưởng nhóm|Giám đốc/);
    await readable(page, '#secondary');
    await page.setViewportSize({ width: 1366, height: 1100 });
    await shot(page, 'may-tinh-ket-noi');
    expect(studio.runs()).toEqual([]);
    expect(await flat(page.locator('#secondary'))).not.toMatch(/mật khẩu:/i);
  });
});
