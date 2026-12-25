// The office as Sếp sees it: the floor fills the frame, boards belong to their rooms, agents walk, talk and can be asked.
// These cases run in the sample mode, which publishes read-only measurements of the scene (window.officeProbe).
import { DOOR, obstacles } from '../../tools/studio/public/office.mjs';
import { zones } from '../../tools/studio/public/roster.mjs';
import { button, decide, enter, expect, flat, log, say, sceneBrowser, shot, test } from './support.mjs';

test.use({ viewport: { width: 1366, height: 768 }, launchOptions: sceneBrowser });
const probe = (page, name, ...args) => page.evaluate(([name, args]) => window.officeProbe[name](...args), [name, args]);
const board = (page, name) => page.locator('#zones').getByRole('button', { name, exact: true });
const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
// Pixels of the canvas that nothing was drawn on; the scene clears to transparent.
const holes = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => {
  const canvas = document.querySelector('#scene'), copy = document.createElement('canvas');
  [copy.width, copy.height] = [canvas.width, canvas.height];
  const context = copy.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, copy.width, copy.height);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) count++;
  const box = canvas.getBoundingClientRect(), room = document.querySelector('#room').getBoundingClientRect();
  done([count, data.length > 1e6, Math.abs(box.width - room.width) < 1 && Math.abs(box.height - room.height) < 1]);
})));
const covered = async (page, when) => expect(await holes(page), when).toEqual([0, true, true]);
// The pointer goes to a place and the wheel turns; answers how much the zoom changed.
async function wheel(page, [x, y], delta) {
  const before = (await probe(page, 'view')).zoom;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, delta);
  await expect.poll(async () => (await probe(page, 'view')).zoom).not.toBe(before);
  return (await probe(page, 'view')).zoom / before;
}

test.describe('Văn phòng thông sàn', () => {
  test('AC-OFF-01 AC-OFF-02 AC-OFF-03 AC-UX-08 sàn phủ kín khung ở mọi bề rộng chat, góc xoay và mức zoom; sáu bảng tên đọc được', async ({ page, sample }) => {
    await enter(page, await sample(), { scene: true });
    await covered(page, 'góc mặc định');
    // 1. Sáu bảng nằm trọn trong khung, đúng tên khu, chữ từ 12px, không có nhãn chữ nổi trên cảnh.
    const room = await page.locator('#room').boundingBox(), boards = await probe(page, 'signs');
    expect(boards.map(({ zone }) => zone)).toEqual(zones.map(({ id }) => id));
    for (const { zone, font, l, r, t, b } of boards) expect([zone, font >= 12, l >= 0 && t >= 0 && r <= room.width && b <= room.height]).toEqual([zone, true, true]);
    await expect(page.locator('#zones button')).toHaveCount(6);
    expect(await page.locator('#zones button').allInnerTexts()).toEqual(Array(6).fill(''));
    // 2. Đổi bề rộng chat và thu gọn cột.
    const handle = page.getByRole('separator', { name: 'Bề rộng cột' });
    for (const key of ['End', 'Home']) { await handle.press(key); await covered(page, 'chat ' + key); }
    await button(page, 'Thu gọn cột').click();
    await covered(page, 'thu gọn chat');
    await button(page, 'Mở Chat').click();
    // 3. Xoay đủ bốn góc, ở mức nhỏ nhất và lớn nhất.
    const center = middle(await page.locator('#room').boundingBox());
    for (let turn = 0; turn < 4; turn++) {
      await button(page, 'Xoay phải').click();
      await covered(page, 'xoay ' + turn);
      await wheel(page, center, 4000);
      await covered(page, 'nhỏ nhất ' + turn);
      await wheel(page, center, -9000);
      await covered(page, 'lớn nhất ' + turn);
      await page.mouse.down();
      await page.mouse.move(center[0] + 400, center[1] + 300, { steps: 3 });
      await page.mouse.up();
      await covered(page, 'kéo tới mép ' + turn);
    }
  });

  test('AC-UX-04 AC-UX-08 AC-OFF-03 lăn chuột thu phóng cả khi con trỏ trên bảng tên, nút "−" thu nhỏ từ góc mặc định, bấm bảng hoặc sàn chọn đúng khu', async ({ page, sample }) => {
    await enter(page, await sample(), { scene: true });
    // Make the page scrollable, so a wheel that is not taken by the office would move it.
    await page.evaluate(() => { const tall = document.createElement('div'); tall.id = 'tall'; tall.style.cssText = 'flex:none;height:2000px'; document.body.append(tall); });
    // 1. Con trỏ trên bảng tên Kỹ thuật: thu nhỏ rồi phóng to, điểm sàn dưới con trỏ đứng yên khi phóng to.
    const sign = middle(await board(page, 'Kỹ thuật').boundingBox());
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, sign)).toContain('zone-sign');
    expect(await wheel(page, sign, 240)).toBeLessThan(0.9);
    const floor = await probe(page, 'floorAt', ...sign);
    expect(await wheel(page, sign, -240)).toBeGreaterThan(1.1);
    const kept = await probe(page, 'floorAt', ...sign);
    expect(Math.hypot(kept[0] - floor[0], kept[1] - floor[1])).toBeLessThan(0.1);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.evaluate(() => document.querySelector('#tall').remove());
    // 2. Từ góc mặc định, nút "−" thu nhỏ tới khi mờ đi và thấy trọn sáu bảng.
    await button(page, 'Góc nhìn ban đầu').click();
    const minus = button(page, 'Thu nhỏ');
    await expect(minus).toHaveAttribute('aria-disabled', 'false');
    await minus.click();
    expect((await probe(page, 'view')).zoom).toBeLessThan(0.85);
    for (let i = 0; i < 12 && (await minus.getAttribute('aria-disabled')) === 'false'; i++) await minus.click();
    await expect(minus).toHaveAttribute('aria-disabled', 'true');
    await expect(button(page, 'Phóng to')).toHaveAttribute('aria-disabled', 'false');
    await covered(page, 'nhỏ nhất');
    await shot(page, 'may-tinh-thu-nho-het');
    // 3. Bấm bảng, rồi bấm sàn: Chi tiết mở đúng khu, tên trùng với bảng.
    await button(page, 'Góc nhìn ban đầu').click();
    const title = page.locator('#details h2');
    for (const { id, label } of zones) {
      await board(page, label).click();
      await expect(title).toHaveText(label);
      await expect(board(page, label)).toHaveAttribute('aria-pressed', 'true');
      if (id === 'engineering') await shot(page, 'may-tinh-chon-khu-ky-thuat');
      await button(page, 'Toàn cảnh').click();
    }
    await wheel(page, middle(await page.locator('#room').boundingBox()), 4000); // Now all of the floor of each zone is in the frame.
    await page.mouse.click(...await probe(page, 'point', [-12.5, 0, -12]));
    await expect(title).toHaveText('Phân tích');
    // 4. Bàn phím cũng chọn được khu.
    await board(page, 'Nội dung').press('Enter');
    await expect(title).toHaveText('Nội dung');
  });

  test('AC-UX-05 AC-UX-06 AC-OFF-04 AC-STU-10 duyệt một việc: Trưởng phòng đi qua cửa tới bàn Coder, câu nói nổi trên đầu người nói; bấm agent xem đang làm gì', async ({ page, sample }) => {
    const app = await sample();
    await enter(page, app, { scene: true });
    await say(page, 'Thêm bộ lọc giá và tóm tắt');
    // Records what happens in the scene from now on: where the walker is, and each bubble next to its speaker's head.
    await page.evaluate(() => {
      window.walked = []; window.said = new Map(); window.clash = 0;
      const ids = { 'Trưởng phòng': 'lead', Coder: 'coder', Reviewer: 'reviewer', QA: 'qa' };
      requestAnimationFrame(function look() {
        const at = window.officeProbe.walker(), open = [...document.querySelectorAll('.bubble')].filter((n) => !n.hidden);
        if (at) window.walked.push([...at]);
        const boxes = open.map((n) => [n, n.getBoundingClientRect()]);
        for (const [n, r] of boxes) {
          const [x, y] = window.officeProbe.head(ids[n.querySelector('b').textContent]), tail = r.left + parseFloat(n.style.getPropertyValue('--tail'));
          const key = n.querySelector('b').textContent + ': ' + n.querySelector('span').textContent, now = performance.now(), seen = window.said.get(key) ?? { from: now, to: now, off: 0 };
          const far = Math.abs(tail - x) > 30;
          // off: how long the tail did not point at the head. Right under the top edge a second line may start at the side.
          // Somebody outside the frame speaks from its edge; there the bubble has no head to stand next to.
          const away = n.classList.contains('away'), near = away || (r.bottom <= y ? y - r.bottom : r.top - y) <= 80 && (r.bottom <= y || r.top >= y);
          window.said.set(key, { from: seen.from, to: now, off: seen.off + (far && !away && now - seen.to < 300 ? now - seen.to : 0), near: (seen.near ?? true) && near });
        }
        boxes.forEach(([, a], i) => boxes.slice(i + 1).forEach(([, b]) => { if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) window.clash++; }));
        requestAnimationFrame(look);
      });
    });
    await decide(page, 'Duyệt và giao Coder');
    const bubble = page.locator('.bubble:visible');
    await expect(bubble.first()).toBeVisible();
    await expect(bubble.first()).toContainText('Trưởng phòng');
    await shot(page, 'may-tinh-bong-bong');
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 30000 });
    // 1. Trong lúc đi vẫn xoay và thu phóng được; bong bóng theo đầu người nói, không đè nhau.
    await button(page, 'Xoay phải').click();
    await wheel(page, middle(await page.locator('#room').boundingBox()), 200);
    await covered(page, 'khi đang bàn giao');
    await shot(page, 'may-tinh-bong-bong-sau-khi-xoay');
    // 2. Bong bóng tự ẩn sau khoảng năm giây.
    await expect(bubble).toHaveCount(0, { timeout: 30000 });
    const { said, clash } = await page.evaluate(() => ({ said: [...window.said], clash: window.clash }));
    expect(clash, 'bong bóng không đè nhau').toBe(0);
    expect(said.length).toBeGreaterThanOrEqual(3);
    // Every line stays at least three seconds, right next to its speaker or at the edge of the frame.
    for (const [line, { from, to, off, near }] of said) expect([line, near, to - from < 7000, off < 500, to - from > 3000]).toEqual([line, true, true, true, true]);
    // 3. Người đi qua cửa Phòng Trưởng phòng, không đi xuyên vách, bàn hay kệ.
    // There and back again; the next walk may be under way by then.
    const passes = (walked) => walked.filter(([, z], i) => i && (z - DOOR.z) * (walked[i - 1][1] - DOOR.z) < 0);
    await expect.poll(async () => passes(await page.evaluate(() => window.walked)).length, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
    const walked = await page.evaluate(() => window.walked), crossing = passes(walked), solid = obstacles.filter(({ kind }) => /^(wall|desk|credenza|planter|shelf|sign|door-leaf)/.test(kind));
    for (const [x] of crossing) expect(x > DOOR.x0 && x < DOOR.x1, 'qua cửa ở x=' + x).toBe(true);
    const through = walked.filter(([x, z]) => solid.some(({ rect: [x0, z0, x1, z1] }) => x > x0 && x < x1 && z > z0 && z < z1));
    expect(through).toEqual([]);
    // 4. Chat không lặp lại câu trao đổi giữa agent; Lịch sử có đủ.
    const talk = app.stores.get('demo').snapshot().events.filter(({ type, source }) => type === 'talk' && source === 'host');
    expect(talk.length).toBeGreaterThanOrEqual(3);
    for (const { text } of talk) expect(await flat(log(page))).not.toContain(text);
    // 5. Bấm người Reviewer trong cảnh: Chi tiết của đúng agent đó, đang rảnh kèm việc gần nhất.
    await button(page, 'Góc nhìn ban đầu').click();
    const [x, y] = await probe(page, 'head', 'reviewer');
    await page.mouse.click(x, y + 12);
    const agent = page.locator('#agent');
    await expect(agent.getByRole('heading', { name: 'Reviewer' })).toBeVisible();
    for (const words of ['Đang rảnh', 'Việc gần nhất', 'Claude Code', 'reviewer đã làm xong phần mẫu', 'Câu nói gần nhất', 'Với QA', 'result.txt']) await expect(agent).toContainText(words);
    await shot(page, 'may-tinh-chi-tiet-reviewer');
    await button(page, 'Lịch sử').click();
    for (const { text } of talk) await expect(page.locator('#timeline')).toContainText(text);
    await shot(page, 'may-tinh-lich-su');
  });

  test('AC-UX-06 AC-STU-02 bấm agent đang làm: trạng thái, bước, mục tiêu, tệp, công cụ và đồng hồ chạy; danh sách thay thế mở cùng một bảng', async ({ page, live }) => {
    const studio = await live();
    studio.rules({ role: 'coder', mode: 'work', hold: 'code' });
    await enter(page, studio.app);
    await say(page, '@coder Sửa danh sách để xếp theo giá tăng dần');
    await decide(page, 'Duyệt yêu cầu');
    await decide(page, 'Duyệt và giao Coder');
    await button(page.locator('#fallback'), 'Coder').click();
    const agent = page.locator('#agent');
    for (const words of ['Kỹ thuật', 'Lập trình', 'Đang làm', 'Viết code', 'Sửa danh sách để xếp theo giá tăng dần', 'gia.mjs', 'Claude Code', 'Chưa có']) await expect(agent).toContainText(words);
    const ran = page.locator('#ran'), first = await ran.innerText();
    await expect(ran).not.toHaveText(first, { timeout: 5000 });
    await shot(page, 'may-tinh-chi-tiet-coder-dang-lam');
    studio.go('code');
    await expect(agent).toContainText('Đang rảnh');
    for (const words of ['sample-claude', 'đã đo 1.000', 'Phần việc của coder đã xong', 'Em gửi phần sắp xếp để rà']) await expect(agent).toContainText(words);
    // A role Studio does not run has a desk and says so.
    await button(page.locator('#fallback'), 'SEO').click();
    await expect(agent).toContainText('Vai này chưa dùng trong Studio');
  });

  test('AC-UX-05 AC-OFF-05 AC-STU-10 giảm chuyển động: không bong bóng, không ai đi, câu trao đổi vào danh sách; mọi trang gọi "Trưởng phòng"', async ({ page, sample }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const app = await sample();
    await enter(page, app, { scene: true });
    await say(page, 'Thêm bộ lọc giá');
    await decide(page, 'Duyệt và giao Coder');
    await expect(log(page)).toContainText('Kiểm định đạt', { timeout: 30000 });
    await expect(page.locator('.bubble')).toHaveCount(0);
    expect(await probe(page, 'walker')).toBeNull();
    await expect(page.locator('#report')).toContainText('Reviewer → QA');
    await button(page, 'Danh sách').click();
    const talk = app.stores.get('demo').snapshot().events.filter(({ type }) => type === 'talk');
    await expect(page.locator('#talk-list li')).toHaveCount(talk.length);
    for (const { label } of zones) await expect(page.locator('#zone-list')).toContainText(label);
    await shot(page, 'may-tinh-danh-sach');
    // An old journal names the role `lead`; the words an agent wrote stay as they are.
    app.stores.get('demo').appendEvent({ type: 'handoff', actor: 'lead', recipient: 'coder', confirmed: true, taskId: 'cu', runId: 'cu' });
    for (const path of ['Văn phòng', 'Kết nối', 'Lịch sử']) {
      await page.locator('nav[aria-label="Chính"]').getByRole('button', { name: path }).click();
      await expect(page.locator('body')).toContainText('Trưởng phòng');
      expect(await page.locator('body').innerText()).not.toMatch(/Trưởng nhóm|Giám đốc/);
      expect(await page.evaluate(() => [...document.querySelectorAll('[aria-label],[title]')].map((n) => n.ariaLabel + ' ' + n.title).join())).not.toMatch(/Trưởng nhóm|Giám đốc/);
    }
    await expect(page.locator('#timeline')).toContainText('Trưởng phòng giao cho Coder');
  });
});
