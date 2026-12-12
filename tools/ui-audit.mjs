// Kiểm giao diện tự động C1–C12 trên ma trận màn hình × theme. Dùng cho mockup (pha 3) và app thật (pha 5).
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as K from './lib/ui-checks.js';

export const VIEWPORTS = ['320x640', '360x740', '740x360', '390x844', '768x1024', '1024x700', '1280x720', '1440x900', '1920x1080', '2560x1080'];
export const THEMES = ['light', 'dark'];
// --quick: vòng lặp sửa chỉ cần một cỡ điện thoại và một cỡ máy tính, theme sáng; nghiệm thu mới chạy đủ ma trận.
export const QUICK = { viewports: ['360x740', '1440x900'], themes: ['light'] };
export const DEFAULT_JOBS = Math.max(2, Math.min(6, (os.availableParallelism?.() ?? os.cpus().length) - 1));
const MARK = '.ui-audit-out';
const CHECKS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12'];
const BLOCKING = new Set(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C9', 'C10', 'C11']);
const SPACING_CSS = '* { transition:none !important; animation:none !important; line-height:1.5 !important; letter-spacing:0.12em !important; word-spacing:0.16em !important } p { margin-bottom: 2em !important }';
const GENERIC_ERR = (e) => ({ pass: false, detail: `lỗi khi đo: ${String(e?.message ?? e).split('\n')[0]}` });

export function pageUrl(baseUrl, page) {
  if (baseUrl.startsWith('file:')) return pathToFileURL(path.join(fileURLToPath(baseUrl), page.replace(/^[/\\]+/, ''))).href;
  return new URL(page, baseUrl).href;
}
const norm = (p) => p.replace(/^[/\\]+|[/\\]+$/g, '');
// slug duy nhất: '/a', 'a', '/a/' cùng một slug; query hoặc chữ hoa (FS không phân biệt hoa thường) thêm băm.
const slug = (p) => {
  const n = norm(p);
  const base = n.split(/[?#]/)[0].replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'root';
  return /[?#A-Z]/.test(n) ? `${base}-${createHash('sha1').update(n).digest('hex').slice(0, 6)}` : base;
};

async function safe(fn) {
  try { return await fn(); } catch (e) { return GENERIC_ERR(e); }
}

async function c7(page) {
  const { vn, count, webfonts } = await page.evaluate(K.c7Probe);
  if (!vn) return { pass: true, detail: 'không có chữ tiếng Việt' };
  if (!count) return { pass: true, detail: 'font hệ thống, không có webfont' };
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    await cdp.send('CSS.enable');
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-ui-vn]' });
    const fallback = new Set();
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      for (const f of fonts) if (!f.isCustomFont) fallback.add(f.familyName);
    }
    return fallback.size
      ? { pass: false, detail: `chữ Việt rơi về font dự phòng: ${[...fallback].join(', ')} (webfont: ${webfonts.join(', ')})` }
      : { pass: true, detail: `webfont đủ dấu: ${webfonts.join(', ')}` };
  } finally {
    await cdp.detach().catch(() => {});
    await page.evaluate(() => document.querySelectorAll('[data-ui-vn]').forEach((e) => e.removeAttribute('data-ui-vn'))).catch(() => {});
  }
}

async function c6(page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  return {
    pass: !violations.length,
    detail: violations.length ? `${violations.length} vi phạm axe: ${violations.slice(0, 5).map((v) => `${v.id}(${v.nodes.length})`).join('; ')}` : 'không có',
  };
}

async function c9(page, url, anims, running, loadedAt) {
  // Chạy lại ở trang mới cùng context với reduced-motion.
  const p2 = await page.context().newPage();
  let reduced;
  try {
    await p2.emulateMedia({ reducedMotion: 'reduce' });
    await p2.goto(url, { waitUntil: 'load' });
    await p2.waitForTimeout(1000);
    reduced = await p2.evaluate(() => window.__ui.anims); // collector: tính cả animation đã kết thúc
  } finally { await p2.close(); }
  // Chuyển động JS: sau load+2s, hai ảnh cách 1s khác nhau (trừ khi có chỉ báo đang tải).
  await page.waitForTimeout(Math.max(0, loadedAt + 2000 - Date.now()));
  const busy = await page.evaluate(() => [...document.querySelectorAll('[aria-busy="true"],[role="progressbar"]')].some(window.__ui.visible));
  let idle = false;
  if (!busy) {
    const s1 = await page.screenshot();
    await page.waitForTimeout(1000);
    idle = !s1.equals(await page.screenshot());
  }
  // Cuộn từng viewport, đếm animation mới.
  const before = await page.evaluate(() => window.__ui.anims.length);
  const { h, vh } = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, vh: innerHeight }));
  for (let y = vh, i = 0; y < h + vh && i < 20; y += vh, i++) {
    await page.evaluate((yy) => scrollTo(0, yy), y);
    await page.waitForTimeout(200);
  }
  const newOnScroll = (await page.evaluate(() => window.__ui.anims.length)) - before;
  await page.evaluate(() => scrollTo(0, 0));
  return K.c9Verdict({ anims, running, reduced, newOnScroll, idle });
}

async function cell(ctx, { url, page: pg, slug: pageSlug, viewport, theme, outDir, touch }) {
  let loadedAt = 0;
  const mk = (check, r) => ({ check, page: pg, viewport, theme, ...r });
  const page = await ctx.newPage();
  try {
    let err;
    try {
      const r = await page.goto(url, { waitUntil: 'load' });
      if (r && r.status() >= 400) err = `HTTP ${r.status()}`;
    } catch (e) { err = e.message; }
    if (err) return CHECKS.map((c) => mk(c, { pass: false, detail: `không tải được trang: ${err}` }));

    await safe(() => page.evaluate(() => document.fonts.ready));
    await page.waitForTimeout(1000);
    loadedAt = Date.now() - 1000;
    const out = {};
    const run = async (c, fn) => { out[c] = await safe(fn); };

    let anims = [], running = [];
    await run('C9', async () => { anims = await page.evaluate(() => window.__ui.anims.slice()); running = await page.evaluate(K.c9Running); return { pass: true, detail: '' }; });
    const c9Pre = out.C9;
    await run('C1', () => page.evaluate(K.c1));
    await run('C2', () => page.evaluate(K.c2));
    await run('C3', () => page.evaluate(K.c3));
    await run('C4', () => page.evaluate(K.c4));
    await run('C5', () => page.evaluate(K.c5, touch));
    await run('C6', () => c6(page));
    await run('C7', () => c7(page));
    await run('C8', () => page.evaluate(K.c8));
    await run('C10', () => page.evaluate(K.c10));
    await run('C11', () => page.evaluate(K.c11));
    if (c9Pre.detail === '') await run('C9', () => c9(page, url, anims, running, loadedAt)); // lần đo đầu lỗi thì giữ lỗi

    // WCAG 1.4.12: đo lại C1–C5 với giãn chữ, gộp vào cùng mã check.
    const style = await page.addStyleTag({ content: SPACING_CSS });
    for (const [c, fn, arg] of [['C1', K.c1], ['C2', K.c2], ['C3', K.c3], ['C4', K.c4], ['C5', K.c5, touch]]) {
      const s = await safe(() => page.evaluate(fn, arg));
      const n = out[c];
      out[c] = { pass: n.pass && s.pass, detail: s.pass ? n.detail : n.pass ? `[giãn chữ] ${s.detail}` : `${n.detail} | [giãn chữ] ${s.detail}` };
    }
    await style.evaluate((e) => e.remove());

    await run('C12', async () => {
      const dir = path.join(outDir, pageSlug);
      fs.mkdirSync(dir, { recursive: true });
      const base = path.join(dir, `${viewport}-${theme}`);
      await page.screenshot({ path: `${base}.png` });
      await page.screenshot({ path: `${base}-full.png`, fullPage: true });
      return { pass: true, detail: `${base}.png; ${base}-full.png` };
    });
    return CHECKS.map((c) => mk(c, out[c]));
  } catch (e) {
    return CHECKS.map((c) => mk(c, GENERIC_ERR(e)));
  } finally {
    await page.close().catch(() => {});
  }
}

export async function audit({ baseUrl, pages: rawPages, viewports = VIEWPORTS, themes = THEMES, outDir, signal, jobs = DEFAULT_JOBS }) {
  const seen = new Set();
  const pages = rawPages.filter((p) => { const u = pageUrl(baseUrl, p); return !seen.has(u) && seen.add(u); }); // dedupe theo URL đã giải
  const slugs = new Map(); // slug -> trang; trùng slug khác URL thì thêm băm
  const slugOf = (p) => {
    let sl = slug(p);
    if (slugs.has(sl) && slugs.get(sl) !== p) sl += '-' + createHash('sha1').update(pageUrl(baseUrl, p)).digest('hex').slice(0, 6);
    slugs.set(sl, p);
    return sl;
  };
  const slugMap = new Map(pages.map((p) => [p, slugOf(p)]));
  const browser = await chromium.launch();
  // signal: người gọi bỏ dở (hết ngân sách) thì đóng trình duyệt ngay, các bước còn lại tự lỗi
  const kill = () => browser.close().catch(() => {});
  signal?.addEventListener('abort', kill, { once: true });
  if (signal?.aborted) await kill();
  // Mọi ô (cỡ × theme × trang) vào một hàng đợi, chạy tối đa `jobs` ô cùng lúc. Trước đây các cỡ chạy tuần tự
  // còn mọi trang của một cỡ mở cùng lúc: nhiều trang thì quá tải mà tổng thời gian vẫn dài.
  const combos = viewports.flatMap((vp) => themes.map((theme) => {
    const [w, h] = vp.match(/\d+/g).map(Number);
    return { w, h, viewport: `${w}x${h}`, theme, touch: w < 1024, left: pages.length, ctx: null };
  }));
  const queue = combos.flatMap((c) => pages.map((pg) => ({ c, pg })));
  const items = new Array(queue.length);
  // bypassCSP: app có CSP chặt (style-src 'self') vẫn đo được; không thì addStyleTag (lượt giãn chữ) bị chặn và mọi ô đánh trượt.
  const ctxOf = (c) => (c.ctx ??= browser.newContext({ viewport: { width: c.w, height: c.h }, hasTouch: c.touch, colorScheme: c.theme, bypassCSP: true })
    .then(async (ctx) => { await ctx.addInitScript(K.initScript); return ctx; }));
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const i = next++;
      const { c, pg } = queue[i];
      const ctx = await ctxOf(c);
      try { items[i] = await cell(ctx, { url: pageUrl(baseUrl, pg), page: pg, slug: slugMap.get(pg), viewport: c.viewport, theme: c.theme, outDir, touch: c.touch }); }
      finally { if (--c.left === 0) await ctx.close().catch(() => {}); }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, queue.length)) }, worker));
  } finally { signal?.removeEventListener('abort', kill); await browser.close(); }
  return items.flat();
}

// Dọn thư mục ảnh trước mỗi lần chạy để agent khỏi tự `rm -rf` (lệnh đó bị hỏi quyền kể cả ở chế độ auto).
// Chỉ xoá thư mục rỗng hoặc có dấu MARK do chính công cụ để lại; thư mục lạ thì giữ nguyên, ảnh mới ghi đè lên.
export function prepareOut(dir) {
  if (fs.existsSync(dir)) {
    const files = fs.readdirSync(dir);
    if (files.length && !files.includes(MARK)) {
      console.error(`Cảnh báo: ${dir} có file không do ui-audit tạo nên không dọn; ảnh mới ghi đè lên.`);
      return false;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARK), '');
  return true;
}

const USAGE = 'Cách dùng: node tools/ui-audit.mjs --url <baseUrl|file:///…> --pages /,/a [--out <thư mục>] [--quick | --viewports 360x740,1440x900 --themes light,dark] [--jobs N] [--all]';

async function main(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--quick' || k === '--all') { a[k.slice(2)] = true; continue; }
    if (!['--url', '--pages', '--out', '--viewports', '--themes', '--jobs'].includes(k) || argv[i + 1] === undefined) {
      console.error(`Đối số không hợp lệ: ${k}. ${USAGE}`);
      return 2;
    }
    a[k.slice(2)] = argv[++i];
  }
  const pages = (a.pages ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const jobs = a.jobs === undefined ? DEFAULT_JOBS : Number(a.jobs);
  if (!a.url || !pages.length || !(Number.isInteger(jobs) && jobs > 0)) {
    console.error(`Thiếu --url/--pages hoặc --jobs không phải số nguyên dương. ${USAGE}`);
    return 2;
  }
  const outDir = path.resolve(a.out ?? 'ui-audit-out');
  prepareOut(outDir);
  const viewports = a.viewports?.split(',') ?? (a.quick ? QUICK.viewports : VIEWPORTS);
  const themes = a.themes?.split(',') ?? (a.quick ? QUICK.themes : THEMES);
  const t0 = Date.now();
  const items = await audit({ baseUrl: a.url, pages, outDir, viewports, themes, jobs });
  const bad = items.filter((i) => i.pass !== true);
  const blocking = bad.filter((i) => BLOCKING.has(i.check));
  // Mặc định chỉ in ô lỗi: in đủ (hàng nghìn dòng) làm agent đọc chậm và tràn ngữ cảnh.
  console.log(JSON.stringify(a.all ? items : bad, null, 2));
  console.error(`ui-audit: ${pages.length} trang × ${viewports.length} cỡ × ${themes.length} theme, ${blocking.length} lỗi chặn, ${bad.length - blocking.length} ghi chú, ${Math.round((Date.now() - t0) / 1000)}s. Ảnh: ${outDir}${a.all ? '' : ' (thêm --all để in cả ô đạt)'}`);
  return blocking.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`Lỗi: ${e.message}`); process.exit(2); });
}
