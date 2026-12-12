import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { audit } from '../tools/ui-audit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures', 'ui');
const baseUrl = pathToFileURL(fixtures + path.sep).href;
const MAND = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C9', 'C10', 'C11'];
const BAD = {
  overflow: 'C1', clipped: 'C2', overlap: 'C3', 'small-target': 'C5', 'infinite-anim': 'C9', 'icon-noLabel': 'C10', unequal: 'C11',
  'c4-off': 'C4', 'reveal-reduced': 'C9', 'scroll-reveal': 'C9', 'js-motion': 'C9', 'text-spacing': 'C2', 'many-leaves': 'C3', 'c3-appshell': 'C3', 'c3-bodyh': 'C3', 'c3-abspop': 'C3', 'c3-abspop2': 'C3', 'webfont-no-vi': 'C7',
};
const GOOD = ['good', 'edge-good', 'reveal-ok'];
const files = [...GOOD, ...Object.keys(BAD), 'crash', 'c3-abspop3'].map((n) => `${n}.html`);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-audit-'));
let items;
const getItems = () => (items ??= audit({ baseUrl, pages: files, viewports: ['360x740', '1440x900'], themes: ['light', 'dark'], outDir }));
const failing = (list) => list.filter((i) => MAND.includes(i.check) && i.pass !== true).map((i) => `${i.check} ${i.viewport} ${i.theme}: ${i.detail}`);

for (const g of GOOD) {
  test(`${g}.html: mọi check bắt buộc đạt, đủ 12 check mỗi ô`, { timeout: 120000 }, async () => {
    const all = (await getItems()).filter((i) => i.page === `${g}.html`);
    assert.equal(all.length, 12 * 4);
    assert.deepEqual(failing(all), []);
  });
}

for (const [name, check] of Object.entries(BAD)) {
  test(`${name}.html: ${check} fail, check bắt buộc khác đạt`, { timeout: 120000 }, async () => {
    const all = (await getItems()).filter((i) => i.page === `${name}.html`);
    assert.ok(all.some((i) => i.check === check && i.pass === false), `${check} phải fail ở ít nhất một ô`);
    assert.deepEqual(failing(all).filter((s) => !s.startsWith(check + ' ')), []);
  });
}

const detail = async (name, check) => (await getItems()).filter((i) => i.page === `${name}.html` && i.check === check && !i.pass).map((i) => i.detail).join(' || ');
for (const [name, check, re] of [
  ['reveal-reduced', 'C9', /reduced-motion/], ['scroll-reveal', 'C9', /hiệu ứng khi cuộn/], ['js-motion', 'C9', /JS/],
  ['text-spacing', 'C2', /^\[giãn chữ\]/], ['crash', 'C4', /^lỗi khi đo/],
]) {
  test(`${name}.html: lý do ${check} đúng`, { timeout: 120000 }, async () => {
    assert.match(await detail(name, check), re);
  });
}

test('webfont đủ dấu (font thật, không phải local()): C7 đạt', { timeout: 120000 }, async (t) => {
  const font = 'C:/Windows/Fonts/segoeui.ttf';
  if (!fs.existsSync(font)) return t.skip('máy không có Segoe UI (chỉ chạy được trên Windows)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-wf-'));
  fs.copyFileSync(font, path.join(dir, 'vi.ttf'));
  fs.writeFileSync(path.join(dir, 'w.html'), '<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>w</title><style>@font-face{font-family:"Vi Full";src:url(vi.ttf)}body{font-family:"Vi Full",sans-serif;background:#fff;color:#1f2328}</style></head><body><h1>Bảng điều khiển</h1><p>ạ ế ơ ư đ</p></body></html>');
  const r = await audit({ baseUrl: pathToFileURL(dir + path.sep).href, pages: ['w.html'], viewports: ['1440x900'], themes: ['light'], outDir });
  const c7 = r.find((i) => i.check === 'C7');
  assert.ok(c7.pass, c7.detail);
  assert.match(c7.detail, /webfont đủ dấu/);
});

test('slug ảnh: /a, a, /a/ gộp một thư mục', { timeout: 120000 }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-slug-'));
  const r = await audit({ baseUrl, pages: ['/good.html', 'good.html'], viewports: ['1440x900'], themes: ['light'], outDir: out });
  assert.equal(r.length, 12);
  assert.deepEqual(fs.readdirSync(out), ['good-html']);
  // slug trùng giữa hai trang khác URL: hai file khác tên nhưng cùng slug ('a-b.html' và 'a_b.html')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-slug-src-'));
  for (const n of ['a-b.html', 'a_b.html']) fs.writeFileSync(path.join(dir, n), '<!doctype html><title>x</title><p>x</p>');
  const out2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-slug-'));
  await audit({ baseUrl: pathToFileURL(dir + path.sep).href, pages: ['a-b.html', 'a_b.html'], viewports: ['1440x900'], themes: ['light'], outDir: out2 });
  assert.equal(fs.readdirSync(out2).length, 2);
});

test('c3-abspop3.html: popup bị cắt thật (cha có position) → C3 đạt (C2 mới là chỗ báo)', { timeout: 120000 }, async () => {
  const all = (await getItems()).filter((i) => i.page === 'c3-abspop3.html');
  assert.ok(all.filter((i) => i.check === 'C3').every((i) => i.pass));
});

test('ảnh chụp: 4 ô × 2 ảnh mỗi trang', { timeout: 120000 }, async () => {
  await getItems();
  assert.equal(fs.readdirSync(path.join(outDir, 'good-html')).length, 8);
});

test('trang không tải được: fail mọi check', { timeout: 120000 }, async () => {
  const r = await audit({ baseUrl, pages: ['nope.html'], viewports: ['1440x900'], themes: ['light'], outDir });
  assert.equal(r.length, 12);
  assert.ok(r.every((i) => i.pass === false && /không tải được/.test(i.detail)));
});

test('CLI: check bắt buộc fail → mã 1, in JSON', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [path.join(here, '..', 'tools', 'ui-audit.mjs'), '--url', baseUrl, '--pages', 'overflow.html', '--viewports', '360x740', '--themes', 'light', '--out', outDir], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stdout).some((i) => i.check === 'C1' && !i.pass));
});

test('CLI: thiếu đối số → mã 2, thông báo tiếng Việt', () => {
  const r = spawnSync(process.execPath, [path.join(here, '..', 'tools', 'ui-audit.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Thiếu --url/);
});

test('final I2: signal đã huỷ thì đóng trình duyệt, audit dừng ngay', { timeout: 60000 }, async () => {
  const t = Date.now();
  await assert.rejects(audit({ baseUrl, pages: ['good.html'], viewports: ['1440x900'], themes: ['light'], outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'abort-')), signal: AbortSignal.abort() }));
  assert.ok(Date.now() - t < 30000);
});

test('prepareOut: dọn thư mục rỗng hoặc có dấu của ui-audit, không đụng thư mục lạ', async () => {
  const { prepareOut } = await import('../tools/ui-audit.mjs');
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'po-')), 'out');
  assert.equal(prepareOut(d), true);
  fs.writeFileSync(path.join(d, 'cu.png'), 'x');
  assert.equal(prepareOut(d), true);
  assert.deepEqual(fs.readdirSync(d), ['.ui-audit-out']);
  const foreign = fs.mkdtempSync(path.join(os.tmpdir(), 'po-'));
  fs.writeFileSync(path.join(foreign, 'quan-trong.txt'), 'x');
  assert.equal(prepareOut(foreign), false);
  assert.ok(fs.existsSync(path.join(foreign, 'quan-trong.txt')));
});

test('CLI --quick: 2 cỡ × 1 theme, chỉ in ô lỗi, tóm tắt ra stderr; --jobs sai -> exit 2', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'q-')), 'o');
  const cli = path.join(here, '..', 'tools', 'ui-audit.mjs');
  const r = spawnSync(process.execPath, [cli, '--url', baseUrl, '--pages', 'good.html', '--quick', '--jobs', '2', '--out', out], { encoding: 'utf8' });
  const items = JSON.parse(r.stdout);
  assert.ok(items.every((i) => i.pass !== true), 'chỉ ô lỗi');
  assert.match(r.stderr, /1 trang × 2 cỡ × 1 theme/);
  assert.deepEqual(fs.readdirSync(path.join(out, 'good-html')).sort(), ['1440x900-light-full.png', '1440x900-light.png', '360x740-light-full.png', '360x740-light.png']);
  assert.equal(spawnSync(process.execPath, [cli, '--url', baseUrl, '--pages', 'good.html', '--jobs', '0'], { encoding: 'utf8' }).status, 2);
});
