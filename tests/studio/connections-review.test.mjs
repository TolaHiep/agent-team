import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { tmpdir } from 'node:os';
import { launchBrowser } from './browser.mjs';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { roleChains } from '../../tools/studio/runner.mjs';
import { sceneBrowser } from './office-page.mjs';

const ready = [
  { runtime: 'claude', available: true, authenticated: true, managedByCli: true, customApi: false, quota: null, models: [{ id: 'sample' }] },
  { runtime: 'codex', available: true, authenticated: true, managedByCli: true, customApi: true, quota: null, models: [{ id: 'pinned', name: 'Pinned model' }], isolation: { residual: ['unified_exec'] }, warning: 'codex_unified_exec' },
  { runtime: 'agy', available: true, authenticated: true, customApi: false, quota: null, models: [{ id: 'light' }], warning: 'agy_web_search' },
];
const change = (runtime, fields) => ready.map((c) => (c.runtime === runtime ? { ...c, ...fields } : c));
const loggedOut = change('agy', { available: false, authenticated: false, error: 'login_required', models: [] });
const help = 'Sandbox chỉ đọc của Codex trên máy này không chặn được kết nối mạng. Cập nhật Windows và Codex rồi bấm Kiểm tra lại.';

async function launch(t, viewport) {
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  return browser.newPage({ viewport: viewport ?? { width: 1366, height: 768 }, reducedMotion: 'reduce' });
}
// The tools are not what these tests are about: Studio is asked once, and every test puts its own tools into that answer.
let studioSays;
async function openConnections(t, connections = loggedOut, viewport, { fixture = true, roleRuntimes } = {}) {
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, desktop: true });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t, viewport);
  await page.route('**/api/connections', async (route) => {
    const real = await (studioSays ??= route.fetch().then((response) => response.json()));
    await route.fulfill({ json: { ...real, connections, ...(roleRuntimes ? { roleRuntimes } : {}) } });
  });
  // A live (non-sample) Studio is simulated by rewriting the bootstrap answer.
  if (!fixture) await page.route('**/api/bootstrap', async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, fixture: false } });
  });
  await page.goto(app.origin + '/connections#' + new URLSearchParams(app.bootstrap));
  await page.getByRole('heading', { name: 'Claude Code', exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#tools-card[aria-busy=true]'));
  const card = (name) => page.locator('#tools > li').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const row = (role) => page.locator('#chains tbody tr').filter({ has: page.getByRole('rowheader', { name: role, exact: true }) });
  return { page, card, row };
}
const style = (locator, prop) => locator.evaluate((node, p) => getComputedStyle(node)[p], prop);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('AC-STU-05 AC-DESK-02 each tool shows what it connects with, login, model and quota, and login only where it is missing', async (t) => {
  const { page, card } = await openConnections(t);
  const claude = await card('Claude Code').innerText();
  assert.match(claude, /Tài khoản đăng nhập[\s\S]*Đã đăng nhập[\s\S]*Model\s+sample\s+Hạn mức\s+Công cụ không báo số/);
  assert.match(await card('Codex').innerText(), /Cấu hình riêng trên máy[\s\S]*Đã cấu hình[\s\S]*Pinned model \(pinned\)/);
  assert.match(await card('Antigravity').innerText(), /Cần đăng nhập lại[\s\S]*Model\s+Đọc lại sau khi đăng nhập/);
  assert.equal(await page.getByRole('button', { name: /^Đăng nhập/ }).count(), 1);
  assert.equal(await button(page, 'Đăng nhập Antigravity').isVisible(), true);
  assert.match(await page.locator('#tools-card').innerText(), /Studio không nhận mật khẩu hay khoá API/);
  assert.doesNotMatch(await page.locator('#secondary').innerText(), /9Router|Tuyến/i);
  assert.equal(await page.locator('#secondary input:not([type=radio]), #secondary select').count(), 0, 'no field for a password or key');
  assert.match(await page.locator('#checked').innerText(), /^Kiểm tra lúc \d\d:\d\d$/);
});

test('AC-STU-05 3.2 login problems and missing tools stand out by colour and words', async (t) => {
  const { page, card } = await openConnections(t, change('agy', { available: false, authenticated: false, error: 'login_required', models: [] }).map((c) => (c.runtime === 'codex' ? { ...c, available: false, authenticated: false, error: 'missing_cli', models: [], isolation: undefined, warning: undefined } : c)));
  const chip = (name, text) => card(name).locator('.chip').filter({ hasText: text });
  assert.equal(await style(chip('Claude Code', 'Đã đăng nhập'), 'backgroundColor'), 'rgb(220, 244, 232)');
  assert.equal(await style(chip('Antigravity', 'Cần đăng nhập lại'), 'color'), 'rgb(163, 22, 27)');
  assert.equal(await style(chip('Codex', 'Chưa tìm thấy CLI'), 'backgroundColor'), 'rgb(253, 232, 232)');
  assert.equal(await button(page, 'Đăng nhập Codex').count(), 0, 'a missing tool is not a login problem');
  assert.equal(await style(button(page, 'Đăng nhập Antigravity'), 'backgroundColor'), 'rgb(37, 99, 235)');
  assert.equal(await style(button(page, 'Kiểm tra lại Antigravity'), 'backgroundColor'), 'rgb(255, 255, 255)');
  assert.equal(await page.getByRole('button', { name: /Kiểm tra (agy|claude|codex)\b/ }).count(), 0);
});

test('AC-STU-05 a reported quota is shown as it is', async (t) => {
  const { card } = await openConnections(t, change('codex', { quota: 'Còn 62%' }));
  assert.match(await card('Codex').innerText(), /Hạn mức\s+Còn 62%/);
});

test('AC-FAIL-01 AC-STU-06 the table shows the chain of every role from the server, with a row of its own for easy Coder work', async (t) => {
  const { page, row } = await openConnections(t, ready);
  const names = { agy: 'Antigravity', claude: 'Claude Code', codex: 'Codex' };
  const labels = { lead: 'Trưởng phòng', explorer: 'Explorer', 'ui-designer': 'UI Designer', coder: 'Coder', reviewer: 'Reviewer', qa: 'QA' };
  const order = (role) => row(role).locator('ol li b').allInnerTexts();
  assert.equal(await page.locator('#chains tbody tr').count(), roleChains.length + 1);
  for (const { role, chain } of roleChains) assert.deepEqual(await order(labels[role]), chain.map((id) => names[id]), role);
  assert.deepEqual(await order('Coder, việc dễ'), ['Antigravity', 'Claude Code', 'Codex']);
  assert.match(await row('Coder').innerText(), /Antigravity\s+Chỉ việc rủi ro thấp/);
  assert.doesNotMatch(await row('Coder, việc dễ').innerText(), /rủi ro thấp/);
  assert.match(await row('Reviewer').innerText(), /Rảnh, việc mới bắt đầu bằng Claude Code\./);
  // The table is data, not a copy in the page.
  const other = await openConnections(t, ready, undefined, { roleRuntimes: [
    { role: 'reviewer', runtime: 'codex', chain: ['codex', 'claude'] },
    { role: 'coder', runtime: 'codex', chain: ['codex', 'claude'], lowDifficulty: 'claude', lowDifficultyChain: ['claude', 'agy'] },
  ] });
  assert.deepEqual(await other.row('Reviewer').locator('ol li b').allInnerTexts(), ['Codex', 'Claude Code']);
  assert.deepEqual(await other.row('Coder, việc dễ').locator('ol li b').allInnerTexts(), ['Claude Code', 'Antigravity']);
  assert.equal(await other.page.locator('#chains tbody tr').count(), 3);
});

test('AC-FAIL-02 AC-STU-04 a tool with a problem is skipped as a fallback and stops the roles that start with it', async (t) => {
  const { row } = await openConnections(t);
  const step = (role, name) => row(role).locator('.step').filter({ hasText: name });
  assert.match(await step('Coder', 'Antigravity').innerText(), /Bỏ qua: chưa đăng nhập/);
  assert.equal(await style(step('Coder', 'Antigravity').locator('b'), 'textDecorationLine'), 'line-through');
  assert.match(await step('QA', 'Antigravity').innerText(), /Dừng: chưa đăng nhập/);
  assert.equal(await style(step('QA', 'Antigravity').locator('.step-name'), 'borderTopColor'), 'rgb(220, 38, 38)');
  assert.match(await row('QA').innerText(), /Việc mới sẽ dừng vì Antigravity chưa đăng nhập\. Lỗi này không tự chuyển công cụ\./);
});

test('AC-FAIL-04 the page warns how far Codex can read, and says why it is left out', async (t) => {
  const { page } = await openConnections(t, ready);
  const card = page.getByRole('region', { name: 'Codex đọc được tới đâu' });
  const text = await card.innerText();
  assert.match(text, /Sandbox đạt/);
  assert.match(text, /Đọc được mọi tệp mà tài khoản Windows của Sếp đọc được/);
  for (const place of ['ổ đĩa khác', '~/.claude', 'AppData', 'vùng trạng thái Studio']) assert.ok(text.includes(place), place);
  assert.equal(await style(card.locator('.notice'), 'backgroundColor'), 'rgb(255, 248, 234)');
  const out = await openConnections(t, change('codex', { available: false, authenticated: false, error: 'tool_isolation_unavailable', models: [], isolation: undefined, warning: undefined, help }));
  const alert = out.page.getByRole('region', { name: 'Codex đọc được tới đâu' }).getByRole('alert');
  assert.match(await alert.innerText(), /Codex bị loại khỏi mọi chuỗi dự phòng/);
  assert.ok((await alert.innerText()).includes(help));
  assert.match(await out.card('Codex').innerText(), /Bị loại khỏi chuỗi/);
  assert.match(await out.row('Reviewer').innerText(), /Bỏ qua: sandbox không đạt/);
  // Nothing left on that could read files: no warning to give.
  const locked = await openConnections(t, change('codex', { isolation: { residual: [] }, warning: undefined }));
  assert.equal(await locked.page.getByRole('region', { name: 'Codex đọc được tới đâu' }).locator('.notice').count(), 0);
});

test('AC-FAIL-04 AC-STU-05 the page warns that Antigravity may search the web, next to that tool and only when it is there', async (t) => {
  const { card } = await openConnections(t, ready), notice = card('Antigravity').locator('.notice');
  assert.match((await notice.innerText()).replace(/\s+/g, ' '), /Antigravity có thể tự tìm web Một phần nội dung dự án có thể nằm trong câu tìm kiếm\. Studio không tắt được\./);
  assert.equal(await style(notice, 'backgroundColor'), 'rgb(255, 248, 234)');
  assert.deepEqual([await card('Codex').locator('.notice').count(), await card('Claude Code').locator('.notice').count()], [0, 0]);
  const box = await notice.boundingBox(), row = await card('Antigravity').boundingBox(); assert.ok(box.width > row.width - 4, 'it takes the whole width');
  const missing = await openConnections(t, change('agy', { available: false, authenticated: false, error: 'missing_cli', models: [], warning: undefined }));
  assert.equal(await missing.card('Antigravity').locator('.notice').count(), 0);
});

test('AC-FAIL-03 the chain shows the tool in use and the one given up while a task runs', async (t) => {
  const events = [], job = { status: 'running', taskId: 'T-04', runId: 'r1' };
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, projects: [{ id: 'demo' }], onCommand: async (body) => (body.action === 'status' ? job : { error: 'permission_denied' }) });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t);
  await page.goto(app.origin + '/connections');
  await page.locator('#chains tbody tr').first().waitFor();
  const store = app.stores.get('demo'), say = (type, extra) => events.push(store.appendEvent({ taskId: 'T-04', runId: 'r1', type, actor: 'coder', ...extra }));
  say('started', { runtime: 'claude' });
  say('failover', { runId: 'r2', previousRuntime: 'claude', runtime: 'codex', reason: 'quota_exhausted' });
  say('started', { runId: 'r2', runtime: 'codex' });
  const row = page.locator('#chains tbody tr').filter({ has: page.getByRole('rowheader', { name: 'Coder', exact: true }) });
  await row.locator('.step[data-step=run]').waitFor();
  assert.match(await row.innerText(), /Claude Code\s+Bỏ qua: đã bỏ trong T-04\s+Codex\s+Đang chạy T-04[\s\S]*T-04 bỏ qua Claude Code từ \d\d:\d\d tới khi xong/);
  assert.equal(await style(row.locator('.step[data-step=run] .step-name'), 'backgroundColor'), 'rgb(37, 99, 235)');
});

test('AC-STU-03 AC-STU-06 execute() and the Kết nối page use the same role table', async (t) => {
  const { createWorkflow, roleRuntimes } = await import('../../tools/studio/workflow.mjs');
  const guided = ['agy', 'claude', 'codex'], building = ['claude', 'codex', 'agy'];
  assert.deepEqual(roleRuntimes, [
    { role: 'lead', runtime: 'agy', chain: guided },
    { role: 'explorer', runtime: 'agy', chain: guided },
    { role: 'ui-designer', runtime: 'claude', chain: building },
    { role: 'coder', runtime: 'claude', chain: building, lowDifficulty: 'agy', lowDifficultyChain: guided },
    { role: 'reviewer', runtime: 'claude', chain: ['claude', 'codex'] },
    { role: 'qa', runtime: 'agy', chain: guided },
  ]);
  const table = roleRuntimes.map((r) => (r.role === 'explorer' ? { ...r, runtime: 'claude' } : r));
  const root = mkdtempSync(join(tmpdir(), 'studio-role-table-'));
  const events = [];
  const context = { sessionId: 's1', store: { appendEvent: (e) => events.push(e) } };
  const flow = createWorkflow({ fixture: true, stateDir: join(root, 'state'), projects: [{ id: 'demo', path: root, files: ['result.txt'] }], roleRuntimes: table });
  const first = await flow.command({ action: 'dispatch', projectId: 'demo', requestId: 'r1', goal: 'hello' }, context);
  assert.equal((await flow.command({ action: 'approve', projectId: 'demo', approvalId: first.approvalId, decision: 'approve' }, context)).status, 'completed');
  const started = (actor) => events.find((e) => e.type === 'started' && e.actor === actor).runtime;
  assert.equal(started('explorer'), 'claude');
  assert.equal(started('reviewer'), 'claude');
  assert.equal(started('qa'), 'agy');
  // The page shows whatever table the server was started with.
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-role-ui-')), fixture: true, projects: [{ id: 'demo' }], roleRuntimes: table.map((r) => (r.role === 'explorer' ? { ...r, chain: building } : r)) });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t);
  await page.goto(app.origin + '/connections');
  const explorer = page.locator('#chains tbody tr').filter({ has: page.getByRole('rowheader', { name: 'Explorer', exact: true }) });
  await explorer.waitFor();
  assert.equal(await explorer.locator('ol li b').first().innerText(), 'Claude Code');
});

test('AC-STU-06 AC-FAIL-02 a configuration that cannot be used says what to change and where, and offers no sign-in', async (t) => {
  const { card, row } = await openConnections(t, change('claude', { available: false, authenticated: false, error: 'cli_config_invalid', models: [] }));
  assert.match(await card('Claude Code').innerText(), /Cấu hình riêng trên máy[\s\S]*Cấu hình chưa đúng[\s\S]*địa chỉ API, khoá bị từ chối hoặc nằm trong địa chỉ[\s\S]*settings\.json[\s\S]*bấm Kiểm tra lại\. Khoá phải ở trường khoá hoặc header/);
  assert.equal(await button(card('Claude Code'), 'Đăng nhập Claude Code').count(), 0);
  assert.match(await row('Reviewer').innerText(), /Việc mới sẽ dừng vì Claude Code chưa đúng cấu hình/);
});

test('AC-STU-05 3.2 a logged-in tool with another problem shows both', async (t) => {
  const { card } = await openConnections(t, change('agy', { available: false, error: 'model_catalog_required', models: [] }));
  assert.deepEqual(await card('Antigravity').locator('.chip').allInnerTexts(), ['Đã đăng nhập', 'Thiếu danh mục model']);
  assert.match(await card('Antigravity').innerText(), /CLI chưa cung cấp danh mục model/);
});

test('AC-STU-09 3.2 3.4 connections lead back to the chat where work is given, have a page title and fit 600px, the narrowest window with this page', async (t) => {
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, projects: [{ id: 'demo' }] });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t, { width: 600, height: 844 });
  await page.goto(app.origin + '/connections');
  await page.getByText('Dữ liệu mẫu', { exact: true }).waitFor();
  await page.locator('#chains tbody tr').first().waitFor();
  assert.equal(await page.title(), 'Kết nối · Agent Studio');
  // Before any check the table says so instead of guessing.
  assert.match(await page.locator('#chains').innerText(), /Chưa rõ, cần kiểm tra công cụ trước/);
  assert.match(await page.locator('#checked').innerText(), /Chưa kiểm tra lần nào/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await button(page, 'Văn phòng').click();
  await page.locator('#chatbar').click();
  await page.getByLabel('Tin nhắn cho nhóm').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
});

// 401 is the end of the session and covers the whole page, see session-browser.
for (const [status, message] of [[500, /Yêu cầu bị từ chối \(500\)/], [503, /Yêu cầu bị từ chối \(503\)/]]) {
  test(`AC-STU-05 3.2 a failed /api/connections (${status}) is reported with a retry, not shown as unchecked tools`, async (t) => {
    const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, projects: [{ id: 'demo' }] });
    await app.listen(0); t.after(() => app.close());
    const page = await launch(t);
    let broken = true;
    await page.route('**/api/connections', (route) => (broken ? route.fulfill({ status, body: '{}' }) : route.continue()));
    await page.goto(app.origin + '/connections');
    const alert = page.locator('#tools-card').getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.innerText(), /Không đọc được trạng thái công cụ/);
    assert.match(await alert.innerText(), message);
    assert.equal(await page.getByRole('heading', { name: 'Claude Code' }).count(), 0);
    broken = false;
    await button(alert, 'Thử lại').click();
    await page.getByRole('heading', { name: 'Claude Code', exact: true }).waitFor();
  });
}

test('AC-STU-05 AC-FAIL-01 "Kiểm tra tất cả" after a failed load clears the error and brings the role table', async (t) => {
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, projects: [{ id: 'demo' }] });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t);
  let broken = true;
  await page.route('**/api/connections', (route) => (broken ? route.fulfill({ status: 500, body: '{}' }) : route.continue()));
  await page.goto(app.origin + '/connections');
  const alert = page.locator('#tools-card').getByRole('alert'), rows = page.locator('#chains tbody tr');
  await alert.waitFor();
  assert.match(await rows.innerText(), /Không đọc được/);
  const all = button(page, 'Kiểm tra tất cả'), done = () => page.waitForFunction(() => [...document.querySelectorAll('#tools > li .chip')].filter((n) => n.textContent === 'Đã đăng nhập').length === 3);
  // The tools answer although the table still cannot be read.
  await all.click();
  await done();
  assert.equal(await alert.count(), 0);
  assert.match(await rows.innerText(), /Không đọc được/);
  broken = false;
  await all.click();
  await rows.nth(6).waitFor();
  assert.equal(await rows.count(), 7);
  assert.equal(await alert.count(), 0);
  assert.match(await page.locator('#checked').innerText(), /^Kiểm tra lúc/);
});

test('AC-STU-05 3.2 before the first check every tool says so; "Kiểm tra tất cả" checks each of them', async (t) => {
  const app = createStudioServer({ stateDir: mkdtempSync(join(tmpdir(), 'studio-connections-ui-')), fixture: true, projects: [{ id: 'demo' }] });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t);
  await page.goto(app.origin + '/connections');
  const rows = page.locator('#tools > li'), all = button(page, 'Kiểm tra tất cả');
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator('.chip').allInnerTexts(), ['Chưa kiểm tra', 'Chưa kiểm tra', 'Chưa kiểm tra']);
  assert.equal(await page.getByRole('button', { name: /^Đăng nhập/ }).count(), 0);
  assert.equal(await style(all, 'backgroundColor'), 'rgb(37, 99, 235)', 'the main action until something was checked');
  await all.click();
  await page.waitForFunction(() => [...document.querySelectorAll('#tools > li .chip')].filter((n) => n.textContent === 'Đã đăng nhập').length === 3);
  assert.match(await page.locator('#checked').innerText(), /^Kiểm tra lúc/);
  await page.mouse.move(0, 0);
  assert.equal(await style(all, 'backgroundColor'), 'rgb(255, 255, 255)');
  assert.equal(await all.evaluate((n) => n === document.activeElement), true, 'the focus stays on the button');
});

for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 700 }, { width: 768, height: 1024 }])
  test(`AC-STU-09 the connections page never scrolls sideways at ${viewport.width}px`, async (t) => {
    const { page } = await openConnections(t, loggedOut, viewport);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

// Every answer comes from the real server here; only the state of the tools is made up.
async function openOrder(t, { viewport, approval, narrow } = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-order-ui-'));
  const app = createStudioServer({ stateDir, fixture: true, projects: [{ id: 'demo' }], ...(approval ? { approval } : {}) });
  await app.listen(0); t.after(() => app.close());
  const page = await launch(t, viewport);
  // A window this narrow gets the chat page instead; the layout has to hold there all the same (zoom, split screen).
  if (narrow) await page.addInitScript(() => Object.defineProperty(window, 'innerWidth', { get: () => 800 }));
  await page.route('**/api/connections', async (route) => { const response = await route.fetch(); await route.fulfill({ json: { ...await response.json(), connections: ready } }); });
  await page.goto(app.origin + '/connections');
  const row = (role) => page.locator('#chains tbody tr').filter({ has: page.getByRole('rowheader', { name: role, exact: true }) });
  await row('QA').waitFor();
  const order = (role) => row(role).locator('ol li b').allInnerTexts();
  const saved = () => page.waitForFunction(() => [...document.querySelectorAll('#secondary [role=status]')].some((n) => n.textContent.startsWith('Đã lưu')));
  const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent);
  return { app, page, row, order, saved, focused, stateDir };
}

test('AC-ORDER-01 the order of a role is changed by keyboard, saved at once, and the focus stays where it was', async (t) => {
  const { app, page, row, order, saved, focused } = await openOrder(t);
  const reset = button(page, 'Về mặc định');
  assert.equal(await reset.isDisabled(), true);
  await button(page, 'Đưa Antigravity lên trước, UI Designer').focus();
  await page.keyboard.press('Enter');
  await saved();
  assert.deepEqual(await order('UI Designer'), ['Claude Code', 'Antigravity', 'Codex']);
  assert.equal(await focused(), 'Đưa Antigravity lên trước, UI Designer');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-key="ui-designer-up-agy"]').ariaDisabled === 'true');
  assert.deepEqual(await order('UI Designer'), ['Antigravity', 'Claude Code', 'Codex']);
  // M3: it can go no further, keeps the focus, and pressing once more changes nothing.
  await page.keyboard.press('Enter');
  assert.deepEqual(await order('UI Designer'), ['Antigravity', 'Claude Code', 'Codex']);
  assert.equal(await focused(), 'Đưa Antigravity lên trước, UI Designer');
  assert.doesNotMatch(await row('UI Designer').innerText(), /rủi ro thấp/, 'first means every risk');
  // An event draws the table again; the focus stays.
  app.stores.get('demo').appendEvent({ taskId: 'T1', runId: 'r1', type: 'started', actor: 'qa', runtime: 'agy' });
  await page.waitForTimeout(200);
  assert.equal(await focused(), 'Đưa Antigravity lên trước, UI Designer');
  // Take away and add again, down to the last one.
  await button(page, 'Bỏ Codex, Reviewer').focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  assert.deepEqual(await order('Reviewer'), ['Claude Code']);
  assert.equal(await focused(), 'Thứ tự của Reviewer');
  assert.equal(await row('Reviewer').getByRole('button', { name: 'Mỗi vai cần ít nhất một công cụ' }).isDisabled(), true);
  await button(page, 'Thêm Antigravity, Reviewer').focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  assert.deepEqual(await order('Reviewer'), ['Claude Code', 'Antigravity']);
  // Coder has an order of its own for easy work.
  await button(page, 'Bỏ Antigravity, Coder, việc dễ').click();
  assert.deepEqual([await order('Coder'), await order('Coder, việc dễ')], [['Claude Code', 'Codex', 'Antigravity'], ['Claude Code', 'Codex']]);
  assert.match(await row('Coder').innerText(), /Antigravity\s+Chỉ việc rủi ro thấp/);
  await saved();
  await page.reload(); await row('QA').waitFor();
  assert.deepEqual([await order('Reviewer'), await order('Coder, việc dễ'), await order('UI Designer')], [['Claude Code', 'Antigravity'], ['Claude Code', 'Codex'], ['Antigravity', 'Claude Code', 'Codex']]);
  await reset.focus(); await page.keyboard.press('Enter'); await saved();
  assert.deepEqual(await order('Reviewer'), ['Claude Code', 'Codex']);
  assert.equal(await focused(), 'Về mặc định');
  assert.equal(await reset.isDisabled(), true);
});

test('AC-ORDER-01 AC-AUTO-03 a choice that could not be saved is reported and the page shows what Studio really uses', async (t) => {
  const { page, order } = await openOrder(t, { approval: 'once' });
  await page.route('**/api/settings', (route) => route.fulfill({ status: 500, body: '{}' }));
  await button(page, 'Bỏ Codex, QA').click();
  await page.getByText(/Chưa lưu được: QA\. .*Đang hiện lựa chọn Studio đang dùng/).waitFor();
  assert.deepEqual(await order('QA'), ['Antigravity', 'Claude Code', 'Codex']);
  await page.getByRole('radio', { name: 'Duyệt từng bước' }).click();
  await page.waitForFunction(() => document.querySelector('[name=approval-choice][value=once]').checked);
});

test('AC-AUTO-03 the level of approval is one choice with an explanation, kept after a reload', async (t) => {
  const { page, row, saved } = await openOrder(t, { approval: 'once' });
  const card = page.getByRole('region', { name: 'Mức duyệt' }), level = (name) => card.getByRole('radio', { name });
  assert.equal(await level('Duyệt một lần').isChecked(), true);
  assert.match(await card.innerText(), /chạy tới khi có kết quả gate[\s\S]*trước khi chạy gate/);
  await level('Duyệt một lần').focus();
  await page.keyboard.press('ArrowDown');
  await saved();
  assert.match(await card.innerText(), /áp dụng từ lần duyệt kế tiếp/);
  await page.reload(); await row('QA').waitFor();
  assert.equal(await level('Duyệt từng bước').isChecked(), true);
});

for (const [width, narrow] of [[1366], [1280], [768], [390, true]])
  test(`AC-ORDER-01 AC-STU-09 the buttons are large enough and nothing spills over at ${width}px`, async (t) => {
    const { page } = await openOrder(t, { viewport: { width, height: 844 }, narrow });
    await button(page, 'Bỏ Codex, QA').click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    const least = width < 1024 ? 44 : 32;
    assert.deepEqual(await page.locator('#chains button, #secondary .level label').evaluateAll((all, min) => all.map((n) => [n.getAttribute('aria-label') ?? n.textContent, n.getBoundingClientRect()]).filter(([, r]) => r.width < min || r.height < min).map(([name]) => name), least), []);
    // Nothing of a row lies outside its card.
    assert.equal(await page.locator('#chains').evaluate((table) => table.scrollWidth <= table.parentElement.clientWidth), true);
    const { violations } = await new AxeBuilder({ page }).include('#secondary').analyze();
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
    if (process.env.STUDIO_SHOTS) await page.screenshot({ path: join(process.env.STUDIO_SHOTS, `ket-noi-${width}.png`), fullPage: true });
  });

test('AC-ORDER-01 N4 of several quick changes the one that failed stays named until it is saved', async (t) => {
  const { page, order } = await openOrder(t);
  let broken = true;
  await page.route('**/api/settings', async (route) => (broken && route.request().postDataJSON().role === 'ui-designer' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()));
  await button(page, 'Bỏ Codex, UI Designer').click();
  await button(page, 'Bỏ Codex, QA').click();
  await button(page, 'Bỏ Codex, Coder, việc dễ').click();
  const status = page.getByText(/Chưa lưu được: UI Designer\. .*Đang hiện lựa chọn Studio đang dùng/);
  await status.waitFor(); await page.waitForTimeout(300);
  assert.equal(await status.isVisible(), true);
  assert.deepEqual([await order('UI Designer'), await order('QA'), await order('Coder, việc dễ')], [['Claude Code', 'Codex', 'Antigravity'], ['Antigravity', 'Claude Code'], ['Antigravity', 'Claude Code']]);
  // A later change of another role does not hide it either.
  await button(page, 'Bỏ Claude Code, QA').click();
  await page.waitForTimeout(300);
  assert.equal(await status.isVisible(), true);
  broken = false;
  await button(page, 'Bỏ Codex, UI Designer').click();
  await page.getByText('Đã lưu, áp dụng từ bước chạy kế tiếp.').waitFor();
  assert.equal(await status.count(), 0);
});

test('AC-AUTO-03 M2 a saved level that cannot be read is told, and choosing again puts it right', async (t) => {
  const { app, page, row, stateDir } = await openOrder(t, { approval: 'once' });
  await app.close();
  writeFileSync(join(stateDir, 'fixture-settings.json'), '{"approval":"x","chains":{"reviewer":{"chain":["agy"]}}}');
  const again = createStudioServer({ stateDir, fixture: true, projects: [{ id: 'demo' }], approval: 'once' });
  await again.listen(0); t.after(() => again.close());
  await page.goto(again.origin + '/connections'); await row('QA').waitFor();
  await page.getByText(/Không đọc được mức duyệt đã lưu nên Studio đang hỏi ở từng bước/).waitFor();
  // R3: with neither chosen a click on either one saves it.
  for (const name of ['Duyệt từng bước', 'Duyệt một lần']) assert.deepEqual([await page.getByRole('radio', { name }).isChecked(), await page.getByRole('radio', { name }).isEnabled()], [false, true]);
  assert.deepEqual(await row('Reviewer').locator('ol li b').allInnerTexts(), ['Antigravity']);
  await page.getByRole('radio', { name: 'Duyệt một lần' }).click();
  await page.getByText('Đã lưu, áp dụng từ lần duyệt kế tiếp.').waitFor();
  await page.reload(); await row('QA').waitFor();
  assert.equal(await page.getByText(/Không đọc được mức duyệt/).count(), 0);
});

// Studio opened anew with these words in its settings file.
async function reopened(t, text) {
  const { app, page, row, stateDir, ...rest } = await openOrder(t, { approval: 'once' });
  await app.close();
  writeFileSync(join(stateDir, 'fixture-settings.json'), text);
  const again = createStudioServer({ stateDir, fixture: true, projects: [{ id: 'demo' }], approval: 'once' });
  await again.listen(0); t.after(() => again.close());
  await page.goto(again.origin + '/connections'); await row('QA').waitFor();
  return { page, row, ...rest };
}
test('AC-ORDER-01 R4 an order that cannot be read can be put right with one press of Về mặc định', async (t) => {
  const { page, row } = await reopened(t, '{"approval":"once","chains":{"qa":{"chain":[]}}}');
  await page.getByText(/Có thứ tự đã lưu không đọc được/).waitFor();
  const reset = button(page, 'Về mặc định');
  assert.equal(await reset.getAttribute('aria-disabled'), 'false');
  await reset.click();
  await page.getByText('Đã lưu, áp dụng từ bước chạy kế tiếp.').waitFor();
  await page.reload(); await row('QA').waitFor();
  assert.equal(await page.getByText(/Có thứ tự đã lưu không đọc được/).count(), 0);
  assert.equal(await button(page, 'Về mặc định').getAttribute('aria-disabled'), 'true');
});

test('AC-GATE-01 where the gate runs is a choice next to the level, explained, kept after a reload', async (t) => {
  const { page, row } = await openOrder(t);
  const card = page.getByRole('region', { name: 'Nơi chạy gate' }), place = (name) => card.getByRole('radio', { name });
  assert.equal(await place('Docker').isChecked(), true);
  assert.match(await card.innerText(), /không có mạng[\s\S]*quyền của tài khoản Windows của Sếp và có mạng/);
  await place('Docker').focus(); await page.keyboard.press('ArrowDown');
  await card.getByText('Đã lưu, áp dụng từ lần chạy gate kế tiếp.').waitFor();
  await page.reload(); await row('QA').waitFor();
  assert.equal(await place('Chạy trên máy').isChecked(), true);
  assert.equal(await page.getByRole('region', { name: 'Mức duyệt' }).getByRole('radio', { name: 'Duyệt từng bước' }).isChecked(), true);
  if (process.env.STUDIO_SHOTS) await page.screenshot({ path: join(process.env.STUDIO_SHOTS, 'may-ket-noi.png'), fullPage: true });
});

test('AC-GATE-01 a place that could not be saved or read is told', async (t) => {
  const { page } = await reopened(t, '{"approval":"once","chains":{},"gate":"máy"}');
  const card = page.getByRole('region', { name: 'Nơi chạy gate' });
  await card.getByText(/Không đọc được nơi chạy đã lưu nên Studio đang dùng Docker/).waitFor();
  await page.route('**/api/settings', (route) => route.fulfill({ status: 500, body: '{}' }));
  await card.getByRole('radio', { name: 'Chạy trên máy' }).click();
  await card.getByText(/Chưa lưu được: nơi chạy gate\./).waitFor();
  assert.equal(await card.getByRole('radio', { name: 'Chạy trên máy' }).isChecked(), false);
});
