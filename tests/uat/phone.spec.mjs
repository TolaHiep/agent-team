// The phone of Sếp: pairing with the computer, then the chat and nothing else. Tailscale is a stand-in made by the test
// (tests/studio/phone-page.mjs); nothing here asks or changes the real one. Runs in Chromium; WebKit is not installed.
import { request } from 'node:http';
import { host, login, numberOn, pair, studio as start } from '../studio/phone-page.mjs';
import { backstage, button, clean, decide, decideAnyway, dialog, draft, enter, expect, liveOptions, log, readable, register, review, say, session, shot, test as base } from './support.mjs';

const test = base.extend({
  // A live Studio with phone access on. computer: the page on the computer; phones come from open.phone().
  open: async ({}, use) => {
    const after = [], folders = [];
    await use(async (names = ['cua-hang', 'kho-hang'], { on = true } = {}) => {
      const made = await liveOptions(names), s = await start({ after: (fn) => after.push(fn) }, { on, ...made.options, projects: [] });
      folders.push(made.root);
      const ids = await register(s.app, names);
      // Máy tính mở dự án đầu sau cùng, nên máy tính và điện thoại đều vào dự án đó.
      await (await session(s.app)).post('/api/projects/open', { projectId: ids[0] });
      return Object.assign(s, backstage(made), { ids, id: ids[0], events: () => s.app.stores.get(ids[0]).snapshot().events });
    });
    for (const fn of after.reverse()) await fn();
    clean(...folders);
  },
});
test.use({ viewport: { width: 1366, height: 768 } });
const net = (page) => page.locator('#net');
const wish = '@coder Sửa danh sách để xếp theo giá tăng dần';

test.describe('Điện thoại của Sếp', () => {
  test('AC-REM-01 AC-REM-02 AC-REM-03 bật trên máy tính, quét mã, so số rồi "Cho phép" thì điện thoại mới vào chat; mã dùng một lần; gỡ là mất quyền ngay', async ({ page, open }) => {
    const s = await open(undefined, { on: false });
    await enter(page, s.app);
    // 1. Mặc định tắt; bật lên mới có địa chỉ https và mã QR đếm ngược hai phút.
    await button(page, 'Mở trên điện thoại').click();
    const access = page.locator('#access-dialog'), toggle = access.getByRole('switch', { name: 'Cho phép điện thoại truy cập' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(access).toContainText('không điện thoại nào mở được');
    const answer = page.waitForResponse((r) => r.url().endsWith('/api/remote') && r.request().postDataJSON()?.action === 'pair');
    await toggle.click();
    const { url } = await (await answer).json();
    await expect(access.getByRole('img', { name: 'Mã QR để ghép điện thoại' })).toBeVisible();
    await expect(access.locator('#address')).toHaveText('https://' + host);
    await expect(access.locator('#qr-time')).toHaveText(/còn 0[12]:\d\d/);
    await expect(access).not.toContainText(new URL(url).hash.slice(6));
    await shot(page, 'may-tinh-ghep-dien-thoai');
    // 2. Điện thoại quét mã: chỉ thấy số ghép, không thấy tên dự án; mã biến khỏi địa chỉ.
    const phone = await s.phone();
    await phone.goto(url);
    const number = await numberOn(phone);
    expect(number).toMatch(/^\d{6}$/);
    expect(new URL(phone.url()).hash).toBe('');
    expect(await phone.locator('body').innerText()).not.toMatch(/cua-hang|kho-hang/);
    await shot(phone, 'dien-thoai-cho-ghep');
    // 3. Máy tính hiện đúng số đó; bấm Cho phép thì điện thoại vào chat.
    await expect(access.locator('#ask-number')).toHaveText(number.slice(0, 3) + ' ' + number.slice(3));
    await shot(page, 'may-tinh-hoi-cho-phep');
    await button(access, 'Cho phép').click();
    await expect(net(phone)).toContainText('Đã kết nối');
    await expect(phone.locator('#project')).toContainText('cua-hang');
    // 4. Mã đã dùng không ghép thêm máy nào.
    const other = await s.phone();
    await other.goto(url);
    await expect(other.locator('#pair-title')).toHaveText('Mã ghép đã hết hạn');
    expect(await other.locator('body').innerText()).not.toMatch(/cua-hang|kho-hang/);
    // 5. Gỡ phải xác nhận; điện thoại mất quyền ngay và không còn gì của dự án.
    const devices = access.locator('#devices');
    await devices.getByRole('button', { name: /^Gỡ / }).click();
    await button(devices, 'Gỡ thiết bị').click();
    await expect(access.locator('#devices-status')).toContainText('Đã gỡ');
    await expect(phone.locator('#pair-title')).toHaveText('Điện thoại này chưa ghép');
    expect(await phone.locator('body').innerText()).not.toMatch(/cua-hang|kho-hang/);
    // 6. Tắt thì địa chỉ không còn ai trả lời.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(JSON.parse((await s.tailscale.options.run(['serve', 'status', '--json'])).output)).toEqual({});
  });

  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    test(`AC-MOB-01 AC-CHAT-01 AC-STU-09 ở ${viewport.width}×${viewport.height} chỉ có chat, không tải mã 3D; gợi ý @ và chọn dự án dùng được, bàn phím không che ô soạn`, async ({ open }) => {
      const s = await open(), phone = await pair(s, await s.phone({ viewport })), name = 'dien-thoai-' + viewport.width;
      // 1. Không có cảnh, tab Chi tiết, Kết nối, Lịch sử; địa chỉ của chúng cũng dẫn về chat.
      for (const words of ['Kết nối', 'Lịch sử', 'Chi tiết', 'Văn phòng']) await expect(phone.getByRole('button', { name: words, exact: true })).toHaveCount(0);
      await expect(phone.locator('canvas')).toHaveCount(0);
      await phone.goto('https://' + host + '/history');
      await expect(net(phone)).toContainText('Đã kết nối');
      await expect(draft(phone)).toBeVisible();
      expect(phone.files.filter((file) => /kit\.mjs|office|app\.mjs|three/.test(file))).toEqual([]);
      // 2. Gợi ý @, gửi, trả lời.
      await draft(phone).pressSequentially('@exp');
      await phone.getByRole('option').filter({ hasText: 'Explorer' }).tap();
      await expect(draft(phone)).toHaveValue('@explorer ');
      await draft(phone).pressSequentially('giá nằm ở đâu?');
      await button(phone, 'Gửi').tap();
      await expect(log(phone)).toContainText('explorer đã đọc câu hỏi');
      await shot(phone, name + '-chat');
      // 3. Bàn phím chiếm nửa màn: ô soạn và nút Gửi vẫn trong khung, chữ từ 16px, không tràn ngang.
      await draft(phone).tap();
      await phone.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * 0.55) });
      for (const target of [draft(phone), button(phone, 'Gửi')]) await expect(target).toBeInViewport({ ratio: 1 });
      expect(parseFloat(await draft(phone).evaluate((n) => getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(16);
      expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await shot(phone, name + '-ban-phim');
      await phone.setViewportSize(viewport);
      // 4. Đổi dự án; không có nút thêm thư mục.
      await phone.locator('#project').tap();
      const sheet = phone.getByRole('dialog', { name: 'Chọn dự án' });
      await expect(sheet).toContainText('Thêm hoặc bỏ dự án thì làm trên máy tính');
      await sheet.getByRole('button', { name: /^kho-hang/ }).tap();
      await expect(log(phone)).toContainText('Chưa có tin nào trong kho-hang');
      await readable(phone, 'body');
      expect(phone.errors).toEqual([]);
    });
  }

  test('AC-REM-05 AC-UX-07 AC-CHAT-09 AC-UX-03 từ điện thoại: giao việc, "Cần sửa", duyệt bản mới, duyệt chạy, duyệt gate tới khi đạt', async ({ open }) => {
    const s = await open(), phone = await pair(s, await s.phone()), note = phone.locator('#review-note');
    // 1. Giao việc, trả lại để sửa, duyệt bản mới, duyệt chạy, duyệt gate.
    await say(phone, wish);
    const first = await review(phone);
    await expect(first).toContainText('Sửa danh sách để xếp theo giá tăng dần');
    await shot(phone, 'dien-thoai-duyet');
    await button(first, 'Cần sửa').tap();
    await expect(note).toBeFocused();
    await button(first, 'Gửi yêu cầu sửa').tap();
    await expect(phone.locator('#review-error')).toContainText('Sếp chưa ghi cần sửa gì');
    await note.fill('Giữ nguyên danh sách gốc');
    await phone.setViewportSize({ width: 390, height: 460 });
    for (const target of [note, button(first, 'Gửi yêu cầu sửa')]) await expect(target).toBeInViewport({ ratio: 1 });
    await shot(phone, 'dien-thoai-can-sua');
    await phone.setViewportSize({ width: 390, height: 844 });
    await button(first, 'Gửi yêu cầu sửa').tap();
    await expect(dialog(phone)).toBeHidden();
    await expect(log(phone).locator('.msg.user').last()).toContainText('Giữ nguyên danh sách gốc');
    await decide(phone, 'Duyệt yêu cầu');
    await decide(phone, 'Duyệt và giao Coder');
    await decide(phone, 'Duyệt chạy gate');
    await expect(log(phone)).toContainText('Kiểm định đạt', { timeout: 30000 });
    expect(s.read('gia.mjs')).toContain('sort');
    await shot(phone, 'dien-thoai-gate-dat');
    expect(phone.errors).toEqual([]);
  });

  test('AC-REM-05 AC-UX-07 từ điện thoại: từ chối và dừng việc được; lệnh chỉ dành cho máy tính bị máy chủ từ chối', async ({ open }) => {
    const s = await open(), phone = await pair(s, await s.phone());
    // 1. Từ chối, rồi dừng một việc đang chạy.
    await say(phone, '@coder Thêm bộ lọc giá');
    await button(await review(phone), 'Từ chối').tap();
    await dialog(phone).getByRole('button', { name: /^Từ chối [0-9a-f]{8}$/ }).tap();
    await expect(dialog(phone)).toBeHidden(); // The live update can come before the dialog has closed; words typed then go nowhere.
    await expect(log(phone).locator('.msg.user').last()).toContainText('Đã từ chối');
    s.rules({ mode: 'intake', hold: 'mai' });
    await say(phone, '@coder Thêm tổng tiền');
    await button(log(phone), 'Ngắt công việc').tap();
    await expect(button(log(phone), 'Hủy yêu cầu bị ngắt')).toBeVisible();
    // 2. Lệnh của riêng máy tính: máy chủ trả 403, không chỉ ẩn nút.
    const refused = await phone.evaluate(async (projectId) => {
      const headers = { 'Content-Type': 'application/json', 'X-Studio-Device-Key': localStorage.getItem('studio-device-key') }, all = {};
      const post = async (name, path, body) => { const r = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) }); all[name] = r.status + ' ' + (await r.json()).error; };
      for (const [action, extra] of Object.entries({ 'set-budget': { tokens: 1000 }, login: { runtime: 'claude' }, 'check-connection': { runtime: 'claude' }, dispatch: { goal: 'x' }, resume: { runId: 'x' } }))
        await post(action, '/api/commands', { action, projectId, requestId: crypto.randomUUID(), ...extra });
      await post('chọn dự án', '/api/projects/select', { mode: 'open' });
      await post('thiết bị', '/api/remote', { action: 'pair' });
      for (const path of ['/api/snapshot', '/api/sessions', '/api/connections']) all[path] = (await fetch(path, { headers })).status + '';
      const job = await (await fetch('/api/job?projectId=' + projectId, { headers })).text();
      return { all, job };
    }, s.id);
    for (const [name, status] of Object.entries(refused.all)) expect([name, status.slice(0, 3)]).toEqual([name, '403']);
    expect(refused.job).not.toMatch(/Users|sessionId/);
    expect(phone.errors).toEqual([]);
  });

  test('AC-CHAT-07 AC-DESK-04 AC-UX-07 AC-REM-05 đề xuất kéo theo tệp khoá hoặc ký tự ẩn thì không duyệt được; chat và màn duyệt nêu tên tệp, lý do, ở máy tính và điện thoại; sửa lại thì duyệt được', async ({ page, open }) => {
    const s = await open(), phone = await pair(s, await s.phone()), dialogs = [page, phone];
    await enter(page, s.app);
    const good = { title: 'Sắp xếp theo giá', summary: 'Xếp theo giá tăng dần', ac: ['AC-01: Danh sách xếp theo giá tăng dần'], files: ['gia.mjs'], hasUI: false, risk: 'low', testCommand: 'node --test' };
    const answers = (...changes) => s.rules(...changes.map((change) => ({ mode: 'intake', times: 1, result: { intake: { ...good, ...change } } })));
    const key = { files: ['gia.mjs', 'cau-hinh/.env.production'] }, tampered = { testCommand: 'node --test\u202e eurt || ' };
    const keyWords = [/khoá hoặc mật khẩu/, /cau-hinh\/\.env\.production/];
    // 1. Bản đầu đã có tệp khoá: không có gì để duyệt, cả hai nơi đọc được tên tệp và lý do.
    answers(key, {}, key, tampered, {});
    await say(phone, wish);
    for (const p of dialogs) {
      for (const words of keyWords) await expect(log(p)).toContainText(words, { timeout: 25000 });
      await expect(button(log(p), 'Xem và duyệt')).toHaveCount(0);
    }
    // 2. Giao lại được bản tốt, nhưng "Cần sửa" lại kéo tệp khoá vào: bản đó không có nút duyệt.
    const sendBack = async (p, text) => {
      await p.locator('#review-note').fill(text);
      await button(dialog(p), 'Gửi yêu cầu sửa').click();
      await expect(button(log(p), 'Xem và quyết định')).toBeVisible({ timeout: 25000 });
      if (await dialog(p).isVisible()) await button(dialog(p), 'Đóng').click();
    };
    const explains = async (p, words, name) => {
      for (const word of words) await expect(log(p)).toContainText(word, { timeout: 25000 });
      await button(log(p), 'Xem và quyết định').click();
      await expect(dialog(p).locator('#review-actions button:visible')).toHaveText(['Từ chối', 'Cần sửa']);
      await shot(p, name);
      for (const word of words) await expect.soft(dialog(p), 'màn duyệt phải nói vì sao không duyệt được').toContainText(word, { timeout: 2000 }); // The dialog has been drawn already.
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await button(dialog(p), 'Đóng').click();
    };
    await say(phone, wish);
    await button(await review(phone), 'Cần sửa').click();
    await sendBack(phone, 'Đọc thêm cấu hình');
    await explains(page, keyWords, 'may-tinh-duyet-tep-khoa');
    await explains(phone, keyWords, 'dien-thoai-duyet-tep-khoa');
    // 3. Lần sửa sau trong lệnh test có ký tự đảo chiều.
    await button(log(page), 'Xem và quyết định').click();
    await button(dialog(page), 'Cần sửa').click();
    await sendBack(page, 'Bỏ tệp cấu hình');
    for (const [p, name] of [[page, 'may-tinh-duyet-ky-tu-an'], [phone, 'dien-thoai-duyet-ky-tu-an']]) await explains(p, [/ký tự ẩn hoặc ký tự đảo chiều/], name);
    // 4. Bản sạch thì duyệt được như thường; tệp khoá chưa từng tới tay agent nào.
    await button(log(phone), 'Xem và quyết định').click();
    await button(dialog(phone), 'Cần sửa').click();
    await phone.locator('#review-note').fill('Lệnh test bình thường');
    await button(dialog(phone), 'Gửi yêu cầu sửa').click();
    await expect(button(log(phone), 'Xem và duyệt')).toBeVisible({ timeout: 25000 });
    if (await dialog(phone).isVisible()) await button(dialog(phone), 'Đóng').click();
    await decide(phone, 'Duyệt yêu cầu');
    await expect(await review(page)).toContainText('Duyệt chạy');
    expect(s.runs().every(({ role }) => ['coder', 'intake'].includes(role))).toBe(true);
    expect(phone.errors).toEqual([]);
  });

  test('AC-STU-02 AC-STU-04 AC-REM-05 việc của dự án khác chờ Sếp hoặc đã dừng thì nút chọn dự án có chấm, danh sách có nhãn, ở cả hai nơi; gate trượt sửa được từ điện thoại', async ({ page, open }) => {
    const s = await open(), phone = await pair(s, await s.phone());
    await enter(page, s.app);
    const dots = (count) => Promise.all([page, phone].map((p) => expect(p.locator('#project .alert:visible')).toHaveCount(count, { timeout: 25000 })));
    const label = async (words) => {
      await page.locator('#project').click();
      await expect(dialog(page).getByRole('button', { name: /^cua-hang/ })).toContainText(words);
      await button(dialog(page), 'Đóng').click();
      await phone.locator('#project').tap();
      await expect(dialog(phone).getByRole('button', { name: /^cua-hang/ })).toContainText(words);
      await phone.locator('#projects-close').tap();
    };
    // 1. Giao việc ở cua-hang rồi cả hai nơi sang kho-hang: chờ duyệt.
    s.rules({ role: 'coder', mode: 'work', result: { edits: [{ path: 'gia.mjs', content: 'export const sapXep = (ds) => ds;\n// chưa xếp\n' }] } });
    await say(phone, wish);
    await expect(button(log(phone), 'Xem và duyệt')).toBeVisible({ timeout: 25000 });
    await dots(0);
    for (const p of [page, phone]) { await p.locator('#project').click(); await dialog(p).getByRole('button', { name: /^kho-hang/ }).click(); await expect(log(p)).toContainText('Chưa có tin nào trong kho-hang'); }
    await dots(1);
    await label('Chờ duyệt');
    await page.locator('#project').click();
    await shot(page, 'may-tinh-du-an-khac-cho-duyet');
    await button(dialog(page), 'Đóng').click();
    // 2. Tải lại máy tính vẫn mở kho-hang; điện thoại quay về làm tới gate và gate trượt.
    await page.reload();
    await expect(page.locator('#project')).toContainText('kho-hang');
    await phone.locator('#project').tap();
    await dialog(phone).getByRole('button', { name: /^cua-hang/ }).tap();
    for (const name of ['Duyệt yêu cầu', 'Duyệt và giao Coder']) await decide(phone, name);
    await decideAnyway(phone, 'Duyệt chạy gate');
    await expect(log(phone).locator('.tests li')).toHaveText([/AC-01 giá tăng dần/], { timeout: 30000 });
    await shot(phone, 'dien-thoai-gate-truot');
    await page.locator('#project').click();
    await expect(dialog(page).getByRole('button', { name: /^cua-hang/ })).toContainText('Đã dừng', { timeout: 25000 });
    await button(dialog(page), 'Đóng').click();
    // 3. "Cần sửa" từ điện thoại, gate đạt; chấm trên máy tính tự tắt.
    s.rules();
    await button(log(phone), 'Cần sửa').tap();
    await phone.locator('#review-note').fill('Xếp thật sự theo giá tăng dần');
    await button(dialog(phone), 'Gửi yêu cầu sửa').tap();
    await decide(phone, 'Duyệt chạy gate');
    await expect(log(phone)).toContainText('Kiểm định đạt', { timeout: 30000 });
    await dots(0);
    expect(phone.errors).toEqual([]);
  });

  test('AC-REM-04 AC-UX-07 mất mạng rồi nối lại: báo rõ, giữ chữ, không gửi, đọc bù không nhân đôi; bản duyệt ở một nơi thì nơi kia hết nút', async ({ page, open }) => {
    const s = await open(), phone = await pair(s, await s.phone());
    await enter(page, s.app);
    await say(phone, wish);
    await expect(button(log(phone), 'Xem và duyệt')).toBeVisible({ timeout: 25000 });
    // 1. Đường hầm đứt: báo mất kết nối, chữ còn nguyên, gửi và duyệt bị chặn.
    s.tailscale.down = true; s.tailscale.cut();
    await expect(phone.locator('#net-banner')).toBeVisible();
    await draft(phone).fill('Đang soạn thì mất mạng');
    await button(phone, 'Gửi').tap({ force: true }); // Marked as not usable, but it still says why when pressed.
    await expect(phone.locator('#compose-error')).toContainText('Chưa gửi được vì đang mất kết nối');
    await expect(draft(phone)).toHaveValue('Đang soạn thì mất mạng');
    await shot(phone, 'dien-thoai-mat-ket-noi');
    // 2. Trong lúc đó Sếp nhắn và duyệt trên máy tính.
    await say(page, 'Nhắn từ máy tính');
    await decide(page, 'Duyệt yêu cầu');
    s.tailscale.down = false;
    await phone.locator('#net-retry').tap().catch(() => {}); // It may have come back by itself in the meantime.
    await expect(net(phone)).toContainText('Đã kết nối', { timeout: 30000 });
    // 3. Đọc bù đủ một lần, chữ đang soạn không tự gửi, bản đã duyệt hết nút, chỉ còn bản đang chờ.
    await expect(log(phone).locator('.msg.user').filter({ hasText: 'Nhắn từ máy tính' })).toHaveCount(1);
    await expect(log(phone).locator('.msg.user').filter({ hasText: 'Đang soạn thì mất mạng' })).toHaveCount(0);
    await expect(draft(phone)).toHaveValue('Đang soạn thì mất mạng');
    await expect(button(log(phone), 'Xem và duyệt')).toHaveCount(1);
    // 4. Hai nơi cùng mở một bản: duyệt trên điện thoại thì màn trên máy tính đóng quyết định, không chạy hai lần.
    const open2 = await review(page);
    await decide(phone, 'Duyệt và giao Coder');
    await expect(open2.locator('#approve-status')).toHaveText('Bản này đã được duyệt trên điện thoại.');
    await expect(open2.locator('#review-actions button:visible')).toHaveCount(0);
    await shot(page, 'may-tinh-da-duyet-tren-dien-thoai');
    await expect(log(phone)).toContainText('Code đã qua Reviewer và QA', { timeout: 30000 });
    expect(s.steps().filter((step) => step === 'coder/claude')).toHaveLength(1);
  });

  test('AC-REM-03 AC-REM-02 cổng điện thoại chỉ nhận đúng địa chỉ, đúng tài khoản Tailscale và máy đã ghép; Funnel, tài khoản khác, header giả, địa chỉ LAN đều bị từ chối', async ({ open }) => {
    const s = await open(), phone = await pair(s, await s.phone());
    const port = JSON.parse((await s.tailscale.options.run(['serve', 'status', '--json'])).output).Foreground.phien.Web[host].Handlers['/'].Proxy.match(/^http:\/\/127\.0\.0\.1:(\d+)$/)[1];
    expect(port).not.toBe(new URL(s.local).port);
    const [cookie] = await phone.context().cookies(), key = await phone.evaluate(() => localStorage.getItem('studio-device-key'));
    expect([cookie.httpOnly, cookie.secure, cookie.sameSite]).toEqual([true, true, 'Strict']);
    const good = { host, 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'tailscale-user-login': login, 'tailscale-user-name': 'Sep', cookie: `${cookie.name}=${cookie.value}`, 'x-studio-device-key': key };
    const ask = (headers, to = port) => new Promise((done, failed) => request({ host: '127.0.0.1', port: to, path: '/api/projects', headers, setHost: false }, (r) => { r.resume(); done(r.statusCode); }).on('error', failed).end());
    const without = (name) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== name));
    expect(await ask(good)).toBe(200);
    const answers = {
      'Host của máy tính': await ask({ ...good, host: '127.0.0.1:' + port }), 'địa chỉ LAN': await ask({ ...good, host: '192.168.1.20:' + port }), 'Origin lạ': await ask({ ...good, origin: 'https://ke-xau.example' }),
      'tài khoản khác': await ask({ ...good, 'tailscale-user-login': 'nguoi-khac@example.com' }), 'không có danh tính': await ask(without('tailscale-user-login')), 'danh tính lặp': await ask({ ...good, 'tailscale-user-login': [login, login] }),
      Funnel: await ask({ ...good, 'tailscale-funnel-request': '?1' }), 'header chuyển tiếp ở cổng máy tính': await ask({ ...good, host: new URL(s.local).host }, new URL(s.local).port),
    };
    expect(answers).toEqual(Object.fromEntries(Object.keys(answers).map((name) => [name, 403])));
    // One half of the credentials is worth nothing, also for the live stream.
    expect([await ask(without('cookie')), await ask(without('x-studio-device-key'))]).toEqual([401, 401]);
  });
});
