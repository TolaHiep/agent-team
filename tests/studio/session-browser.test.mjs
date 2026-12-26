// The page on the computer when its session or Studio itself is gone: a real server that stops and starts again on its port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';
import './windows.mjs';
import { sessionOf } from './session.mjs';

const { createStudioServer } = await import('../../tools/studio/server.mjs');
async function studio(t, path = '/') {
  const root = mkdtempSync(join(tmpdir(), 'studio-session-')), names = ['Kho 1', 'Kho 2', 'Kho 3'];
  for (const name of names) mkdirSync(join(root, name));
  const s = { origin: '', names };
  const start = async (port = 0) => { s.app = createStudioServer({ stateDir: join(root, 'state'), fixture: true, desktop: true, askBrowser: (question) => new Promise((done) => { s.code = question.code; s.address = question.address; s.answer = (allow) => done({ nonce: question.nonce, allow }); }), picker: async ({ nonce }) => ({ nonce, path: join(root, names.shift()) }) }); s.origin = await s.app.listen(port); };
  await start(); t.after(() => s.app.close());
  const headers = { origin: s.origin, 'content-type': 'application/json' };
  Object.assign(headers, await sessionOf(await fetch(s.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(s.app.bootstrap) })));
  for (let i = 0; i < 3; i++) await fetch(s.origin + '/api/projects/select', { method: 'POST', headers, body: '{"mode":"open"}' });
  const browser = await launchBrowser(); t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  s.page = await context.newPage();
  s.visit = () => s.page.goto(s.origin + path + '#' + new URLSearchParams(s.app.issueBootstrap()));
  s.stop = () => s.app.close();
  s.restart = async () => { await s.app.close(); await start(Number(new URL(s.origin).port)); };
  s.head = () => s.page.locator('#project span').innerText();
  s.opened = () => s.page.waitForFunction(() => document.querySelector('#notice').textContent === 'Đã kết nối');
  return s;
}
const until = async (done, ms = 5000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await new Promise((r) => setTimeout(r, 20)); return done(); };
const ended = (page) => page.getByRole('dialog', { name: /^(?:Phiên hết hạn|Trình duyệt này chưa vào Studio)$/ });
// Nothing behind it can be reached: what is at the middle of these is not theirs any more, and the page gives them no focus.
async function covers(page) {
  await ended(page).waitFor({ timeout: 6000 });
  assert.match(await page.locator('#' + await ended(page).getAttribute('aria-describedby')).innerText(), /lối tắt Agent Studio/);
  assert.equal(await ended(page).getByRole('button', { name: 'Dùng trình duyệt này' }).isEnabled(), true);
  assert.match(await ended(page).innerText(), /Nhấp đúp lối tắt Agent Studio trên Desktop rồi dùng tab vừa mở/);
  // On top of every other dialog. Looked at before Esc, which would close one that lies over it.
  await page.waitForTimeout(200);
  const button = ended(page).getByRole('button', { name: 'Thử lại' });
  assert.equal(await button.evaluate((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }), true);
  for (const selector of ['#project', '#connect', '#history', '#access']) assert.equal(await page.locator(selector).evaluate((node) => {
    const { left, top, width, height } = node.getBoundingClientRect(); node.focus();
    return node.contains(document.elementFromPoint(left + width / 2, top + height / 2)) || document.activeElement === node;
  }), false, selector);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  assert.equal(await ended(page).isVisible(), true, 'Esc does not bring a dead page back');
}

test('AC-STU-04 AC-DESK-03 Studio was restarted behind an open list: the whole page says the session is over, the name stays and the draft is kept', async (t) => {
  const s = await studio(t), { page } = s;
  await s.visit(); await s.opened();
  const before = await s.head(), other = before === 'Kho 1' ? 'Kho 2' : 'Kho 1';
  await page.getByLabel('Tin nhắn cho nhóm').fill('Thêm nút in hoá đơn');
  await page.locator('#project').click();
  const item = page.getByRole('dialog').getByRole('button', { name: other });
  await item.waitFor(); await s.restart();
  await item.click({ timeout: 3000 }).catch(() => {}); // The page may have found out by itself first.
  await covers(page);
  assert.notEqual(await s.head(), other); // Not read, so not shown as open.
  await ended(page).getByRole('button', { name: 'Thử lại' }).click();
  await s.opened();
  assert.equal(await s.head(), before);
  assert.equal(await page.getByLabel('Tin nhắn cho nhóm').inputValue(), 'Thêm nút in hoá đơn');
  assert.equal(await ended(page).count(), 0);
});

for (const [name, path, act] of [
  ['nothing is pressed', '/', () => {}],
  ['a message is sent', '/', async (page) => { await page.getByLabel('Tin nhắn cho nhóm').fill('Chào'); await page.getByRole('button', { name: 'Gửi', exact: true }).click(); }],
  ['the tools are checked', '/connections', (page) => page.getByRole('button', { name: 'Kiểm tra tất cả' }).click()],
  ['phone access is opened', '/', (page) => page.locator('#access').click()],
]) test('AC-STU-04 any refused request ends the whole page, here when ' + name, async (t) => {
  const s = await studio(t, path), { page } = s;
  await s.visit(); await page.waitForFunction(() => document.querySelector('.example').textContent !== 'Đang tải');
  await page.waitForTimeout(500);
  if (path === '/connections') await page.getByRole('heading', { name: 'Claude Code', exact: true }).waitFor();
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'session_required' } }));
  if (name === 'nothing is pressed') await s.restart(); // The live connection notices.
  await Promise.resolve(act(page)).catch(() => {});
  await covers(page);
});

test('AC-STU-04 while Studio is off the page says what to do in Vietnamese, and goes on by itself when it answers again', async (t) => {
  const s = await studio(t), { page } = s, notice = page.locator('#notice');
  await s.visit(); await s.opened();
  const before = await s.head(), other = before === 'Kho 1' ? 'Kho 2' : 'Kho 1';
  await page.route('**/*', (route) => route.abort('connectionrefused'));
  await page.locator('#project').click();
  await page.getByRole('dialog').getByRole('button', { name: other }).click();
  await notice.filter({ hasText: /Studio có thể đã tắt.*lối tắt Agent Studio trên Desktop/ }).waitFor({ timeout: 6000 });
  assert.notEqual(await s.head(), other); // Not read, so not shown as open.
  assert.doesNotMatch(await page.locator('body').innerText(), /Failed to fetch|TypeError/);
  await page.unroute('**/*');
  await s.opened();
  assert.equal(await s.head(), other);
  assert.equal(await ended(page).count(), 0);
});

test('AC-STU-04 a message that could not be sent keeps its words and a reason that is still true once Studio is back', async (t) => {
  const s = await studio(t), { page } = s;
  await s.visit(); await s.opened();
  await page.route('**/api/chat', (route) => route.abort('connectionrefused'));
  await page.getByLabel('Tin nhắn cho nhóm').fill('Thêm nút in'); await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.getByText('Tin này chưa gửi được vì mất kết nối với Studio. Khi Studio chạy lại thì bấm Gửi.').waitFor();
  assert.equal(await page.getByLabel('Tin nhắn cho nhóm').inputValue(), 'Thêm nút in');
});

test('AC-DESK-03 a Studio that does not answer for ten seconds gives a reason and a way to try again', async (t) => {
  const s = await studio(t), { page } = s;
  await page.addInitScript(() => { const { setTimeout } = window; window.setTimeout = (run, ms, ...rest) => setTimeout(run, ms === 10000 ? 1500 : ms, ...rest); });
  let go; const held = new Promise((done) => { go = done; });
  await page.route('**/api/bootstrap', async (route) => { await held; await route.continue(); });
  await page.goto(s.origin + '/#' + new URLSearchParams(s.app.issueBootstrap()), { waitUntil: 'commit' });
  await page.waitForFunction(() => document.querySelector('#project')?.onclick); // On screen a moment before the script of the page is.
  await page.locator('#project').click();
  const dialog = page.getByRole('dialog', { name: 'Chọn dự án' });
  await dialog.getByText('Đang tải danh sách dự án').waitFor();
  await dialog.getByText(/Studio chưa trả lời sau 10 giây/).waitFor({ timeout: 4000 });
  assert.equal(await dialog.getByRole('button', { name: 'Thử lại' }).isVisible(), true);
  go(); // Late is still good.
  await dialog.getByRole('button', { name: 'Kho 1' }).waitFor({ timeout: 6000 });
});

test('AC-STU-02 AC-CHAT-06 while a project is still loading the name at the top is the one a message goes to, also after two quick changes', async (t) => {
  const s = await studio(t), { page } = s, sent = [];
  await s.visit(); await s.opened();
  const before = await s.head(), [a, c] = ['Kho 1', 'Kho 2', 'Kho 3'].filter((name) => name !== before);
  const ids = Object.fromEntries((await page.evaluate(async () => (await (await fetch('/api/projects', { headers: { 'X-Studio-Session-Key': localStorage.getItem('studio-session-key') } })).json()).projects)).map(({ id, name }) => [name, id]));
  const held = {}, release = {};
  for (const name of [a, c]) held[ids[name]] = new Promise((done) => { release[name] = done; });
  await page.route('**/api/job?*', async (route) => { await held[new URL(route.request().url()).searchParams.get('projectId')]; await route.continue().catch(() => {}); });
  await page.route('**/api/chat', (route) => { sent.push(route.request().postDataJSON().projectId); return route.fulfill({ status: 500, json: {} }); });
  const pick = async (name) => { await page.locator('#project').click(); await page.getByRole('dialog').getByRole('button', { name }).click(); };
  const say = async () => { const count = sent.length; await page.getByLabel('Tin nhắn cho nhóm').fill('Chào'); await page.getByRole('button', { name: 'Gửi', exact: true }).click(); while (sent.length === count) await page.waitForTimeout(20); };
  const last = () => page.evaluate(() => localStorage.getItem('studio-project'));
  await pick(a);
  assert.equal(await s.head(), a + ' (đang tải)');
  await say(); assert.equal(sent.at(-1), ids[a]);
  await pick(c);
  assert.equal(await s.head(), c + ' (đang tải)');
  await say(); assert.equal(sent.at(-1), ids[c]);
  release[a](); await page.waitForTimeout(300); // The answer for the project that was left changes nothing.
  assert.equal(await s.head(), c + ' (đang tải)');
  assert.equal(await last(), ids[before]); // Only a project that has been read opens by itself next time.
  release[c]();
  await page.waitForFunction((name) => document.querySelector('#project span').textContent === name, c);
  assert.equal(await last(), ids[c]);
});

test('AC-STU-04 an open list that was still loading does not come back over the end of the session', async (t) => {
  const s = await studio(t), { page } = s;
  let go; const held = new Promise((done) => { go = done; });
  await page.route('**/api/**', async (route) => { await held; await route.fulfill({ status: 401, json: { error: 'session_required' } }); });
  await page.route('**/health', (route) => route.fulfill({ json: { application: 'agent-studio', fixture: false } }));
  await page.goto(s.origin + '/', { waitUntil: 'commit' });
  await page.waitForFunction(() => document.querySelector('#project')?.onclick);
  await page.locator('#project').click();
  await page.getByText('Đang tải danh sách dự án').waitFor();
  go(); await covers(page);
});

for (const [name, width] of [['the office', 1366], ['a narrow window', 480]]) test('AC-DESK-06 a dead session asks for this browser: Không says so, Cho phép goes straight on with the draft, in ' + name, async (t) => {
  const s = await studio(t), { page } = s, draft = page.getByLabel('Tin nhắn cho nhóm'), use = ended(page).getByRole('button', { name: 'Dùng trình duyệt này' });
  await page.setViewportSize({ width, height: 800 });
  await s.visit(); await draft.and(page.locator(':enabled')).waitFor();
  await draft.fill('Thêm nút in hoá đơn');
  await page.route('**/health', (route) => route.fulfill({ json: { application: 'agent-studio', fixture: false } })); // Not the sample mode, which signs in by itself.
  await s.restart();
  await use.waitFor({ timeout: 15000 }); await use.click();
  await ended(page).getByText(/Hộp hỏi hiện đúng mã này thì chọn Cho phép, khác mã thì chọn Không/).waitFor();
  const code = await ended(page).locator('.code').innerText();
  assert.match(code, /^[A-HJKMNP-Z2-9]{4}$/); assert.ok(await until(() => s.code === code), 'the question shows the code of the page');
  assert.equal(await use.isDisabled(), true);
  s.answer(false);
  await ended(page).getByText(/Sếp đã chọn Không/).waitFor();
  await use.click(); await ended(page).getByText(/Thử lại sau \d+ giây/).waitFor();
  assert.equal(await use.isEnabled(), true);
  await s.restart(); // Another Studio has not refused anything yet.
  s.answer = null; await use.click(); while (!s.answer) await page.waitForTimeout(20);
  assert.notEqual(s.code, code); // Every question has a code of its own.
  s.answer(true);
  await ended(page).waitFor({ state: 'detached', timeout: 10000 });
  await draft.and(page.locator(':enabled')).waitFor();
  assert.equal(await draft.inputValue(), 'Thêm nút in hoá đơn');
});

test('AC-DESK-06 AC-STU-04 tabs of one browser share the session: a new tab, a reload and the live updates of both go on', async (t) => {
  const s = await studio(t), { page } = s;
  await s.visit(); await s.opened();
  const key = () => page.evaluate(() => localStorage.getItem('studio-session-key')), before = await key();
  assert.match(before, /^[\w-]{43}$/);
  const other = await page.context().newPage(); // The shortcut again, then an address typed by hand.
  for (const url of [s.origin + '/#' + new URLSearchParams(s.app.issueBootstrap()), s.origin + '/']) {
    await other.goto(url); await other.waitForFunction(() => document.querySelector('#notice').textContent === 'Đã kết nối');
  }
  assert.equal(await key(), before);
  await page.getByLabel('Tin nhắn cho nhóm').fill('Tin từ tab cũ'); await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await other.locator('#log .msg.user').filter({ hasText: 'Tin từ tab cũ' }).waitFor({ timeout: 10000 });
  await page.reload(); await s.opened();
  assert.equal(await ended(page).count(), 0);
  // A session without its key, as every one from before keys: over, and said so.
  await page.evaluate(() => localStorage.removeItem('studio-session-key'));
  await page.route('**/health', (route) => route.fulfill({ json: { application: 'agent-studio', fixture: false } }));
  await page.reload(); await covers(page);
});

for (const width of [1366, 480]) test('AC-DESK-06 a browser that keeps no data for the page is told why it cannot be used, ' + width + 'px', async (t) => {
  const s = await studio(t), { page } = s;
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }); });
  await s.visit();
  const said = page.getByRole('dialog', { name: 'Chưa vào được Studio' }); await said.waitFor();
  assert.match(await said.innerText(), /Trình duyệt đang chặn lưu dữ liệu.*Cho phép trang 127\.0\.0\.1 lưu dữ liệu/s);
  assert.equal(await said.getByRole('button', { name: 'Dùng trình duyệt này' }).count(), 0);
});

const notSample = (page) => page.route('**/health', (route) => route.fulfill({ json: { application: 'agent-studio', fixture: false } })); // The sample mode signs in by itself.
for (const width of [1366, 480]) test('AC-DESK-06 a browser that comes for the first time is offered the button, and after a restart the old one is told its session is over, ' + width + 'px', async (t) => {
  const s = await studio(t), { page } = s, title = (name) => page.getByRole('dialog', { name, exact: true }).waitFor({ timeout: 8000 });
  await page.setViewportSize({ width, height: 800 }); await notSample(page);
  await page.goto(s.origin + '/');
  await title('Trình duyệt này chưa vào Studio');
  await ended(page).getByRole('button', { name: 'Dùng trình duyệt này' }).click();
  while (!s.answer) await page.waitForTimeout(20);
  assert.equal(s.address, new URL(s.origin).host); // Tells this Studio from a page on another port that shows the same code.
  s.answer(true);
  await page.getByLabel('Tin nhắn cho nhóm').and(page.locator(':enabled')).waitFor();
  await s.restart(); await page.reload();
  await title('Phiên hết hạn');
  assert.equal(await ended(page).getByRole('button', { name: 'Dùng trình duyệt này' }).isEnabled(), true);
});

test('AC-DESK-06 Cho phép in one tab lets the other tabs of that browser in by themselves', async (t) => {
  const s = await studio(t), { page } = s, other = await page.context().newPage();
  for (const tab of [page, other]) { await notSample(tab); await tab.goto(s.origin + '/'); await ended(tab).waitFor(); }
  await ended(page).getByRole('button', { name: 'Dùng trình duyệt này' }).click(); while (!s.answer) await page.waitForTimeout(20);
  s.answer(true);
  for (const tab of [page, other]) await tab.waitForFunction(() => document.querySelector('#notice')?.textContent === 'Đã kết nối', null, { timeout: 8000 });
});

test('AC-DESK-06 a browser that is let in but keeps no cookie is told so instead of asking again', async (t) => {
  const s = await studio(t), { page } = s; await notSample(page);
  await page.route('**/api/browser-access', async (route) => {
    const response = await route.fetch(), { 'set-cookie': _, ...headers } = response.headers();
    await page.context().clearCookies(); await route.fulfill({ response, headers });
  });
  await page.goto(s.origin + '/');
  const use = ended(page).getByRole('button', { name: 'Dùng trình duyệt này' }); await use.click();
  while (!s.answer) await page.waitForTimeout(20);
  s.answer(true);
  await ended(page).getByText(/không giữ cookie của trang 127\.0\.0\.1/).waitFor({ timeout: 8000 });
  assert.equal(await use.isEnabled(), true);
});

test('AC-STU-04 AC-CHAT-06 a fifth tab says why it gets no news, and gets all of it once after another one is closed', { timeout: 90000 }, async (t) => {
  const s = await studio(t), { page } = s, tabs = [page];
  await s.visit(); await s.opened();
  const open = async (width = 1366) => { const tab = await page.context().newPage(); await tab.setViewportSize({ width, height: 800 }); await tab.goto(s.origin + '/'); tabs.push(tab); return tab; };
  const connected = (tab, ms = 8000) => tab.waitForFunction(() => document.querySelector('#notice').textContent === 'Đã kết nối', null, { timeout: ms });
  for (let i = 0; i < 3; i++) await connected(await open());
  const fifth = await open(), narrow = await open(480), full = /Đang mở quá 4 tab Studio.*Đóng bớt tab/;
  await fifth.locator('#notice').filter({ hasText: full }).waitFor({ timeout: 8000 });
  await narrow.locator('#net-title').filter({ hasText: full }).waitFor({ timeout: 8000 });
  await narrow.close();
  await page.getByLabel('Tin nhắn cho nhóm').fill('Tin lúc tab thứ năm chờ'); await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await tabs[1].locator('#log .msg.user').filter({ hasText: 'Tin lúc tab thứ năm chờ' }).waitFor();
  await fifth.waitForTimeout(4000); // Refused more than once by now, and still trying.
  assert.match(await fifth.locator('#notice').innerText(), full);
  await tabs[1].close();
  await connected(fifth, 20000);
  await fifth.locator('#log .msg.user').filter({ hasText: 'Tin lúc tab thứ năm chờ' }).waitFor();
  await fifth.waitForTimeout(500);
  assert.equal(await fifth.locator('#log .msg.user').filter({ hasText: 'Tin lúc tab thứ năm chờ' }).count(), 1);
});
