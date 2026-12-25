// Approvals from the first word in the chat to the gate, in a live Studio with fake tools (see support.mjs).
import { button, decide, decideAnyway, dialog, enter, expect, flat, log, review, say, shot, test } from './support.mjs';

test.use({ viewport: { width: 1366, height: 768 } });
const note = (page) => page.locator('#review-note');
const wish = 'Sửa danh sách để xếp theo giá tăng dần';

test.describe('Duyệt, Cần sửa, Từ chối', () => {
  test('AC-CHAT-09 AC-BUD-01 AC-STU-03 AC-DESK-04 AC-UX-07 giao việc bằng chat, duyệt, "Cần sửa", bản mới, code, review trả sửa, QA rồi gate chạy test thật', async ({ page, live }) => {
    const studio = await live();
    // Reviewer sends the first version back once, so the round between Coder and Reviewer is part of the way.
    studio.rules({ role: 'reviewer', times: 1, result: { verdict: 'changes', say: 'Thiếu sao chép mảng.', summary: 'Cần chép mảng trước khi xếp.', feedback: 'Chép mảng trước khi xếp.' } });
    await enter(page, studio.app);
    // 1. Giao việc bằng tin không tag; không có ô nào bắt nhập giới hạn token.
    await expect(button(page, 'Giao việc')).toHaveCount(0);
    await say(page, wish);
    await expect(log(page).locator('.msg.user')).toContainText(wish);
    await expect(log(page)).toContainText('@coder ' + wish);
    // 2. Bản đầu: đủ nguồn gốc, tệp, ba nút; chưa có gì được ghi vào dự án.
    const first = await review(page);
    await expect(first).toContainText('Duyệt yêu cầu');
    for (const words of ['Trưởng phòng đề xuất', wish, 'gia.mjs', 'AC-01', 'Không đặt']) await expect(first).toContainText(words);
    await expect(first.locator('#review-actions button:visible')).toHaveText(['Từ chối', 'Cần sửa', 'Duyệt yêu cầu']);
    expect(studio.read('.team/spec.md')).toBeNull();
    // While the request waits, nothing on the page may still say that it is being written.
    await expect(log(page).getByText('Đang lập đề xuất…')).toHaveCount(0, { timeout: 3000 });
    await shot(page, 'may-tinh-duyet-yeu-cau');
    // 3. "Cần sửa": ô mở ngay trong màn, con trỏ nằm sẵn, ô trống không gửi được.
    await button(first, 'Cần sửa').click();
    await expect(note(page)).toBeFocused();
    await button(first, 'Gửi yêu cầu sửa').click();
    await expect(page.locator('#review-error')).toContainText('Sếp chưa ghi cần sửa gì');
    const change = 'Xếp theo giá tăng dần, giữ nguyên danh sách gốc';
    await note(page).fill(change);
    await shot(page, 'may-tinh-can-sua');
    await button(first, 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    // 4. Nội dung sửa là tin của Sếp gắn đúng việc và bản 1; bản 1 mất nút, bản 2 chờ duyệt.
    const sent = log(page).locator('.msg.user').filter({ hasText: change });
    await expect(sent).toContainText('bản 1');
    await expect(sent).toContainText('Đã trả lại để sửa');
    await expect(log(page)).toContainText('Bản 1 hết hiệu lực duyệt');
    await expect(button(log(page), 'Xem và duyệt')).toHaveCount(1);
    const second = await review(page);
    for (const words of ['Bản 2', 'Duyệt yêu cầu', 'bản 2']) await expect(second).toContainText(new RegExp(words, 'i'));
    await expect(second).toContainText(change);
    await button(second, 'Duyệt yêu cầu').click();
    await expect(dialog(page)).toBeHidden();
    // 5. Duyệt chạy rồi các vai làm việc; gate chờ duyệt riêng.
    await expect(log(page)).toContainText('Việc này sửa tệp nên cần Sếp duyệt trước khi bắt đầu');
    expect(studio.read('gia.mjs')).not.toContain('sort');
    await decide(page, 'Duyệt và giao Coder');
    await expect(log(page)).toContainText('Code đã qua Reviewer và QA', { timeout: 45000 });
    expect(studio.read('gia.mjs')).toContain('sort');
    const work = studio.steps().filter((step) => !step.includes(':'));
    expect(work.map((step) => step.split('/')[0])).toEqual(['coder', 'reviewer', 'coder', 'reviewer', 'qa']);
    // 6. Gate chạy test của bản sao; PASS mới xong việc.
    await decide(page, 'Duyệt chạy gate');
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 30000 });
    await shot(page, 'may-tinh-gate-dat');
    expect(JSON.parse(studio.read('.team/gate-report.json'))).toMatchObject({ decision: 'PASS', issues: [] });
    expect(studio.events().at(-1)).toMatchObject({ type: 'gate', gate: 'PASS' });
    // The turn in the chat runs under the id of its message; everything after it belongs to one task.
    expect(new Set(studio.events().filter((e) => e.source !== 'chat' && e.type !== 'talk').map((e) => e.taskId)).size).toBe(1);
    // No budget was ever asked for or stored.
    expect(await flat(log(page))).not.toMatch(/giới hạn token/i);
  });

  test('AC-UX-07 AC-STU-07 đóng màn duyệt hay tải lại vẫn giữ chữ đang ghi; "Từ chối" có hoặc không có lý do, tệp dự án giữ nguyên', async ({ page, live }) => {
    const studio = await live(), before = studio.read('gia.mjs');
    await enter(page, studio.app);
    await say(page, wish);
    // 1. Ghi dở, đóng màn, mở lại; rồi tải lại trang, mở lại: chữ còn nguyên cả hai lần.
    await button(await review(page), 'Cần sửa').click();
    await note(page).fill('Chỉ xếp tăng dần thôi');
    await button(dialog(page), 'Đóng').click();
    await button(await review(page), 'Cần sửa').click();
    await expect(note(page)).toHaveValue('Chỉ xếp tăng dần thôi');
    await page.reload();
    await expect(page.locator('#notice')).toHaveText('Đã kết nối');
    const again = await review(page);
    await expect(again).toContainText('Nội dung sửa đang ghi dở vẫn còn');
    await button(again, 'Cần sửa').click();
    await expect(note(page)).toHaveValue('Chỉ xếp tăng dần thôi');
    await expect(note(page)).toBeFocused();
    await button(again, 'Quay lại').click();
    // 2. "Từ chối" không cần lý do.
    await button(again, 'Từ chối').click();
    await expect(again).toContainText('Lý do từ chối (không bắt buộc)');
    await button(again, /^Từ chối [0-9a-f]{8}$/).click();
    await expect(dialog(page)).toBeHidden();
    await expect(log(page).locator('.msg.user').last()).toContainText('Đã từ chối');
    await expect(button(log(page), 'Xem và duyệt')).toHaveCount(0);
    // 3. Việc kế tiếp nhận được ngay; lý do từ chối hiện thành lời của Sếp.
    await say(page, 'Thêm bộ lọc giá');
    const next = await review(page);
    await button(next, 'Từ chối').click();
    await note(page).fill('Để tuần sau làm');
    await button(next, /^Từ chối [0-9a-f]{8}$/).click();
    await expect(log(page).locator('.msg.user').last()).toContainText('Để tuần sau làm');
    expect([studio.read('gia.mjs'), studio.read('.team/spec.md')]).toEqual([before, null]);
    expect(studio.steps()).toEqual(['lead:chat/agy', 'intake:intake/agy', 'lead:chat/agy', 'intake:intake/agy']);
  });

  test('AC-UX-07 AC-DESK-04 "Cần sửa" ở màn thiết kế và màn duyệt chạy: bản mới thay bản cũ, tài liệu trong dự án theo bản mới', async ({ page, live }) => {
    const studio = await live(), web = { start_cmd: 'node server.mjs', url: 'http://127.0.0.1:4175', pages: ['/'], themes: ['light'] };
    const version = (summary, mockup) => ({ intake: { title: 'Bảng giá', summary, ac: ['AC-01: Danh sách xếp theo giá tăng dần'], files: ['gia.mjs'], hasUI: true, risk: 'low', mockup, web, testCommand: 'node --test' } });
    studio.rules({ mode: 'intake', times: 1, result: version('Hiện bảng giá', 'Bảng hai cột, nút lọc ở trên') }, { mode: 'intake', times: 1, result: version('Hiện bảng giá', 'Bảng hai cột, nút lọc ở dưới') }, { mode: 'intake', times: 1, result: version('Hiện bảng giá có tổng tiền', 'Bảng ba cột') });
    await enter(page, studio.app);
    await say(page, 'Thêm bảng giá');
    await decide(page, 'Duyệt yêu cầu');
    // 1. Màn thiết kế: sửa bản vẽ thì trình lại đúng màn thiết kế.
    const drawing = await review(page);
    await expect(drawing).toContainText('Bảng hai cột, nút lọc ở trên');
    await button(drawing, 'Cần sửa').click();
    await expect(note(page)).toBeFocused();
    await note(page).fill('Đưa nút lọc xuống dưới');
    await button(drawing, 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    await expect(log(page).locator('.msg.user').last()).toContainText('Đưa nút lọc xuống dưới');
    const redrawn = await review(page);
    await expect(redrawn).toContainText('nút lọc ở dưới');
    await expect(redrawn).not.toContainText('nút lọc ở trên');
    await button(redrawn, 'Duyệt thiết kế').click();
    await expect(dialog(page)).toBeHidden();
    // 2. Màn duyệt chạy: tài liệu đã nằm trong dự án; sửa ở đây quay về duyệt yêu cầu và thay chính tài liệu đó.
    const start = await review(page);
    await expect(start.locator('#review-actions button:visible')).toHaveText(['Từ chối', 'Cần sửa', 'Duyệt và giao Coder']);
    expect(studio.read('.team/spec.md')).toContain('Hiện bảng giá');
    await button(start, 'Cần sửa').click();
    await note(page).fill('Thêm dòng tổng tiền');
    await button(start, 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    const back = await review(page);
    await expect(back).toContainText('Duyệt yêu cầu');
    await expect(back).toContainText('có tổng tiền');
    await button(back, 'Duyệt yêu cầu').click();
    await expect(dialog(page)).toBeHidden();
    await decide(page, 'Duyệt thiết kế');
    await expect(await review(page)).toContainText('Duyệt chạy');
    expect(studio.read('.team/spec.md')).toContain('có tổng tiền');
    expect(studio.read('design/mockup/intake.md')).toBe('Bảng ba cột');
    // Nothing but Trưởng phòng has worked so far.
    expect(new Set(studio.runs().map(({ role }) => role))).toEqual(new Set(['lead', 'intake']));
  });

  test('AC-UX-07 AC-CHAT-10 AC-STU-04 ở gate: "Cần sửa" trong phạm vi chạy lại code, review, QA; vượt phạm vi thì quay về duyệt yêu cầu', async ({ page, live }) => {
    const studio = await live(), wrong = 'export const sapXep = (ds) => [...ds].sort((a, b) => b - a);\n';
    studio.rules({ role: 'coder', mode: 'work', times: 1, result: { edits: [{ path: 'gia.mjs', content: wrong }] } }, { mode: 'revise', text: 'cả README', result: { files: ['gia.mjs', 'README.md'] } });
    await enter(page, studio.app);
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    // 1. Coder làm ngược; Sếp trả lại ngay ở màn duyệt gate.
    const gate = await review(page);
    await expect(gate).toContainText('Gate chạy mã của dự án');
    await button(gate, 'Cần sửa').click();
    await note(page).fill('Đang giảm dần, đổi thành tăng dần');
    await button(gate, 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    await expect(log(page).locator('.msg.user').last()).toContainText('Đang giảm dần, đổi thành tăng dần');
    // 2. Bản mới tới gate lần nữa, hiện lời Sếp cạnh mục tiêu mới; đủ ba vai chạy lại.
    const second = await review(page);
    await expect(second).toContainText('Sếp đã yêu cầu sửa');
    await expect(second).toContainText('Đang giảm dần, đổi thành tăng dần');
    await shot(page, 'may-tinh-gate-ban-moi');
    const after = studio.steps().slice(studio.steps().indexOf('lead:revise/agy') + 1);
    expect(after).toEqual(['coder/claude', 'reviewer/claude', 'qa/agy']);
    expect(studio.read('gia.mjs')).not.toBe(wrong);
    // 3. Yêu cầu chạm tệp chưa duyệt thì phải duyệt lại yêu cầu, chưa vai nào ghi gì.
    const count = studio.runs().filter(({ role }) => role === 'coder').length;
    await button(second, 'Cần sửa').click();
    await note(page).fill('Sửa cả README');
    await button(second, 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    await expect(await review(page)).toContainText('Duyệt yêu cầu');
    expect(studio.runs().filter(({ role }) => role === 'coder')).toHaveLength(count);
    expect(studio.read('README.md')).toBe('# Cửa hàng\n');
  });

  test('AC-DESK-04 AC-STU-04 AC-UX-07 test của dự án trượt thì gate báo chưa đạt và nêu tên test, không có PASS; "Cần sửa" ngay ở đó thì sửa tiếp tới khi đạt, hủy thì giữ nguyên tệp', async ({ page, live }) => {
    const studio = await live();
    const broken = { role: 'coder', mode: 'work', result: { edits: [{ path: 'gia.mjs', content: 'export const sapXep = (ds) => ds;\n// chưa xếp\n' }] } };
    studio.rules(broken);
    await enter(page, studio.app);
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    // A gate that ends at once is told in the dialog that is still open; a longer one only in the chat.
    expect(await decideAnyway(page, 'Duyệt chạy gate')).toMatch(/^$|Gate đã chạy và chưa đạt/);
    await expect(log(page)).toContainText('Kiểm định chưa đạt', { timeout: 30000 });
    const names = log(page).locator('.tests li');
    await expect(names).toHaveText([/AC-01 giá tăng dần/]);
    await expect(button(log(page), 'Hủy task')).toBeVisible();
    await expect(log(page).locator('.primary')).toHaveText(['Cần sửa']);
    await shot(page, 'may-tinh-gate-truot');
    expect(JSON.parse(studio.read('.team/gate-report.json')).issues.map(({ key }) => key)).toEqual(['test-fail:test AC-01 giá tăng dần']);
    expect(studio.events().some((e) => e.gate === 'PASS')).toBe(false);
    // 2. Tải lại vẫn còn. "Cần sửa" mở thẳng ô ghi; màn duyệt cũng nêu tên test và không cho duyệt bản trượt.
    await page.reload();
    await expect(names).toHaveText([/AC-01 giá tăng dần/]);
    await button(log(page), 'Cần sửa').click();
    await expect(note(page)).toBeFocused();
    await expect(dialog(page).locator('.tests li')).toHaveText([/AC-01 giá tăng dần/]);
    await button(dialog(page), 'Quay lại').click();
    await expect(dialog(page).locator('#review-actions button:visible')).toHaveText(['Từ chối', 'Cần sửa']);
    await expect(dialog(page).locator('#review-actions .primary:visible')).toHaveText(['Cần sửa']);
    await shot(page, 'may-tinh-gate-truot-can-sua');
    studio.rules();
    await button(dialog(page), 'Cần sửa').click();
    await note(page).fill('Xếp thật sự theo giá tăng dần');
    await button(dialog(page), 'Gửi yêu cầu sửa').click();
    await expect(dialog(page)).toBeHidden();
    await expect(names).toHaveCount(0);
    await decide(page, 'Duyệt chạy gate');
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 30000 });
    expect(studio.read('gia.mjs')).toContain('sort');
    // 3. Việc sau lại trượt: hủy thì tệp giữ nguyên.
    studio.rules(broken);
    await say(page, '@coder Sửa danh sách lần nữa');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    await decideAnyway(page, 'Duyệt chạy gate');
    await expect(names).toHaveText([/AC-01 giá tăng dần/], { timeout: 30000 });
    await button(log(page), 'Hủy task').click();
    await expect(button(log(page), 'Hủy task')).toHaveCount(0);
    expect(studio.read('gia.mjs')).toContain('chưa xếp');
  });

  test('AC-CHAT-10 Reviewer trả sửa quá 3 vòng thì việc dừng chờ Sếp, có lý do và nút tiếp tục', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'reviewer', mode: 'work', result: { verdict: 'changes', feedback: 'Chưa đạt.' } });
    await enter(page, studio.app);
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await decideAnyway(page, 'Duyệt và giao Coder');
    await expect(log(page)).toContainText('Reviewer đã trả sửa hết số vòng cho phép', { timeout: 40000 });
    await expect(button(log(page), 'Tiếp tục sau đối chiếu')).toBeVisible();
    expect(studio.steps().filter((step) => step.startsWith('coder/'))).toHaveLength(4);
    expect(studio.events().at(-1)).toMatchObject({ type: 'blocked', reason: 'revision_limit' });
  });

  test('AC-STU-02 AC-CHAT-05 bản vừa duyệt không còn hiện "Chờ duyệt" quá 2 giây, kể cả khi sự kiện đến liên tục', async ({ page, live }) => {
    const studio = await live(), store = studio.app.stores.get(studio.id);
    studio.rules({ role: 'coder', mode: 'work', hold: 'code' });
    await enter(page, studio.app);
    // How long the page offers a version that was decided already, from the first to the last frame of it.
    await page.evaluate(() => {
      window.stale = { from: 0, to: 0 };
      requestAnimationFrame(function look(now) {
        const text = document.querySelector('#log').innerText;
        if (text.includes('Viết code') && text.includes('Xem và duyệt')) { window.stale.from ||= now; window.stale.to = now; }
        requestAnimationFrame(look);
      });
    });
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await button(await review(page), 'Duyệt và giao Coder').click();
    // Other agents answer in the chat meanwhile: their events arrive less than a second apart, as with three answers at once.
    const { taskId } = studio.events().find(({ source }) => source === 'chat');
    for (let i = 0; i < 16; i++) {
      store.appendEvent({ type: 'started', source: 'chat', actor: ['explorer', 'qa', 'reviewer'][i % 3], taskId, runId: 'luot-' + i, runtime: 'agy', step: 'Trả lời Sếp' });
      await new Promise((done) => setTimeout(done, 300));
      if (i === 9) await shot(page, 'loi-ban-da-duyet-van-cho-duyet');
    }
    const { from, to } = await page.evaluate(() => window.stale);
    studio.go('code');
    expect(Math.round(to - from), 'số ms bản đã duyệt còn hiện nút "Xem và duyệt" trong khi Coder đang làm').toBeLessThanOrEqual(2000);
  });

  test('AC-DESK-04 AC-STU-07 AC-CHAT-07 gate trượt vì .env không vào bản sao: Sếp đọc được tệp nào thiếu và vì sao, tải lại vẫn còn; .env trong dự án còn nguyên và giá trị không lộ', async ({ page, live }) => {
    const env = 'THUE=uat-gia-tri-rieng\n';
    const studio = await live(['cua-hang'], { files: { 'README.md': '# Cửa hàng\n', '.env': env, 'gia.mjs': 'export const sapXep = (ds) => ds;\n',
      'gia.test.mjs': "import test from 'node:test';\nimport { readFileSync } from 'node:fs';\ntest('AC-01 đọc cấu hình', () => { readFileSync('.env'); });\n" } });
    await enter(page, studio.app);
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    // 1. Gate trượt: ngoài tên test còn có tên tệp bị bỏ, lý do và cách làm tiếp.
    await decideAnyway(page, 'Duyệt chạy gate');
    await expect(log(page).locator('.tests li')).toHaveText([/AC-01 đọc cấu hình/], { timeout: 30000 });
    const why = /không có các tệp có thể chứa khoá: \.env\b.*(?:giá trị giả)/;
    await expect(log(page)).toContainText(why);
    await shot(page, 'may-tinh-gate-thieu-env');
    await page.reload();
    await expect(log(page)).toContainText(why);
    // 2. Chỉ bản sao thiếu tệp. Báo cáo cũng nêu tên tệp; giá trị không ra khỏi tệp.
    expect(studio.read('.env')).toBe(env);
    expect(studio.read('.team/gate-report.json')).toContain('.env');
    expect(studio.read('.team/gate-report.json') + JSON.stringify([studio.events(), studio.runs()])).not.toContain('uat-gia-tri-rieng');
  });

  test('AC-STU-02 AC-STU-04 nút "Ngắt công việc" hiện trong 2 giây khi việc bắt đầu chạy, ở bước lập đề xuất và bước viết code; bấm là việc dừng', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ mode: 'intake', hold: 'de-xuat' }, { role: 'coder', mode: 'work', hold: 'code' });
    await enter(page, studio.app);
    // Every moment the button comes into view, on the clock the events use as well.
    await page.evaluate(() => {
      window.shown = [];
      let before = false;
      requestAnimationFrame(function look() {
        const now = [...document.querySelectorAll('#log button')].some((button) => button.textContent.trim() === 'Ngắt công việc' && button.checkVisibility());
        if (now && !before) window.shown.push(Date.now());
        before = now;
        requestAnimationFrame(look);
      });
    });
    const stop = button(log(page), 'Ngắt công việc');
    const late = async (step) => {
      await expect(stop).toBeVisible({ timeout: 25000 });
      // The button may even be there before the tool itself has started.
      const begun = () => studio.events().findLast((event) => event.type === 'started' && event.step === step);
      await expect.poll(begun).toBeTruthy();
      return await page.evaluate(() => window.shown.at(-1)) - begun().time;
    };
    // 1. Trưởng phòng đang lập đề xuất.
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    expect(await late('Lập đề xuất'), 'ms từ lúc lập đề xuất tới khi có nút').toBeLessThanOrEqual(2000);
    studio.go('de-xuat');
    await decide(page, 'Duyệt yêu cầu');
    await expect(stop).toHaveCount(0);
    // 2. Vừa duyệt xong thì Coder chạy.
    await decide(page, 'Duyệt và giao Coder');
    expect(await late('Viết code'), 'ms từ lúc Coder bắt đầu tới khi có nút').toBeLessThanOrEqual(2000);
    // 3. Bấm thì việc dừng, chưa tệp nào đổi.
    await stop.click();
    await expect(button(log(page), 'Tiếp tục sau đối chiếu')).toBeVisible({ timeout: 25000 });
    await expect(stop).toHaveCount(0);
    expect(studio.read('gia.mjs')).not.toContain('sort');
  });
});
