// By hand: node tests/real/folder-dialog.mjs [--visible]   Real Chrome and the real folder dialog of Windows, from the button on
// the page until the name of the project is at the top. No tool runs, no token is used, and the state is a temporary folder.
// Everything opens on a hidden desktop, so nothing shows on the screen and the mouse and keyboard stay with whoever works here.
// No window is in front there, so the dialog cannot know the screen of Chrome and takes the one with the mouse. --visible
// opens the windows on the screen for about two minutes and also checks that screen and which window has the keyboard.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url), helper = fileURLToPath(new URL('./folder-dialog.ps1', import.meta.url));
const windows = ['-NoProfile', '-STA', '-File', helper, '-Do'];
const [given] = process.argv.slice(2), visible = given === '--visible' || process.argv[3] === '--visible';
if (!given || given === '--visible') {
  const out = mkdtempSync(join(tmpdir(), 'studio-folder-')), log = join(out, 'log.txt');
  const { status, stderr } = visible ? spawnSync(process.execPath, [here, out, '--visible'], { encoding: 'utf8', windowsHide: true })
    : spawnSync('powershell.exe', [...windows, 'hide', '-Command', `"${process.execPath}" "${here}" "${out}"`], { encoding: 'utf8', windowsHide: true });
  try { process.stdout.write(readFileSync(log, 'utf8')); } catch { console.error(stderr); }
  console.log('Ảnh: ' + out);
  process.exit(status ?? 1);
}
const out = given, log = (line) => appendFileSync(join(out, 'log.txt'), line + '\n');
let failed = 0, host, browser, count = 0;
const check = (good, line) => { if (!good) failed++; log((good ? 'đạt   ' : 'TRƯỢT ') + line); };
const drive = (how, path, press, ...more) => new Promise((done) => {
  const child = spawn('powershell.exe', [...windows, how, '-Parent', String(process.pid), '-Path', path, '-Press', press, ...more], { windowsHide: true });
  let text = '', errors = ''; child.stdout.on('data', (part) => { text += part; }); child.stderr.on('data', (part) => { errors += part; });
  child.on('close', () => { try { done(JSON.parse(text)); } catch { done({ error: (text + errors).slice(0, 300) }); } });
});
try {
  const { chromium } = await import('playwright'), { serveDesktop } = await import('../../tools/studio/desktop.mjs');
  const work = join(out, 'Dự án'), names = Array.from({ length: 7 }, (_, i) => 'Kho ' + (i + 1)); // The last one is chosen first. All are in view without scrolling.
  for (const name of names) mkdirSync(join(work, name), { recursive: true });
  host = await serveDesktop({ stateDir: join(out, 'state'), port: 4391, load: async () => ({ runtimes: Object.fromEntries(['agy', 'claude', 'codex'].map((name) => [name, { configError: 'config_unavailable' }])) }), findGate: async () => ({}) });
  for (const [screen, left] of [['màn chính', 100], ['màn phụ bên trái', -1400]]) {
    browser = await chromium.launch({ channel: 'chrome', headless: false, args: [`--window-position=${left},60`, '--window-size=1100,700'] });
    const page = await browser.newPage({ viewport: null });
    let answer; page.on('response', async (response) => { if (response.url().endsWith('/projects/select')) answer = await response.json().catch(() => null); });
    await page.goto(host.app.origin + '/#' + new URLSearchParams(host.app.issueBootstrap()));
    await page.waitForFunction(() => document.querySelector('.example')?.textContent === 'Phiên local');
    const head = page.locator('#project'), at = await page.evaluate(() => screenX + ',' + screenY);
    async function choose(how, name, press, path = join(work, name), ...more) {
      answer = undefined;
      if (!await page.locator('dialog[open]').count()) await head.click();
      await page.getByRole('button', { name: 'Chọn thư mục Windows' }).click();
      const seen = await drive(how, path, press, ...more);
      await page.waitForFunction(() => !document.querySelector('dialog .hourglass, dialog .lucide-hourglass'), null, { timeout: 10000 }).catch(() => {});
      // The name changes once the project has been read.
      const from = Date.now(), wanted = answer?.project?.name;
      if (wanted) await page.waitForFunction((name) => document.querySelector('#project span').textContent === name, wanted, { timeout: 10000 }).catch(() => {});
      return { seen, shown: (await head.innerText()).trim(), line: `${screen} (Chrome ${at}) ${how}/${press} ${name}: hộp ${seen.at} màn ${seen.screen}${visible ? ', ở trước ' + seen.front : ''}, đóng ${seen.closed}${seen.error ? ', lỗi ' + seen.error : ''}, trả về ${JSON.stringify(wanted ?? answer)}, đọc dự án ${Date.now() - from} ms` };
    }
    const wholeOn = (seen) => seen.screen !== 'across' && (!visible || ((left < 0 ? seen.screen < 0 : seen.screen === 0) && seen.front));
    if (left > 0) { const first = await choose('type', names[6], 'enter'); check(first.shown === names[6] && wholeOn(first.seen), first.line + ', đầu trang ' + first.shown); }
    for (const [how, press] of [['type', 'enter'], ['type', 'button'], ['click', 'button'], ['open', 'button']]) for (let i = 0; i < 3; i++) {
      const name = names[count++ % 6], { seen, shown, line } = await choose(how, name, press, undefined, ...(i ? [] : ['-Shot', join(out, `${left > 0 ? 'chinh' : 'phu'}-${how}-${press}.png`)]));
      check(shown === name && seen.closed && wholeOn(seen), line + ', đầu trang ' + shown);
    }
    const before = (await head.innerText()).trim(), missing = await choose('type', 'Không có', 'enter');
    check(missing.seen.closed === false && missing.shown === before, missing.line + ' (phải còn mở)');
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
    for (const name of [names[2], names[5]]) { await head.click(); await page.locator('dialog').getByRole('button', { name, exact: true }).click(); await head.filter({ hasText: name }).waitFor({ timeout: 8000 }).catch(() => {}); const shown = (await head.innerText()).trim(); check(shown === name, `${screen} bấm dự án có sẵn ${name}: đầu trang ${shown}`); }
    await page.screenshot({ path: join(out, `trang-${left > 0 ? 'chinh' : 'phu'}.png`) });
    await browser.close(); browser = null;
  }
} catch (error) { failed++; log('HỎNG ' + error.stack); } finally { await browser?.close(); await host?.close(); try { rmSync(join(out, 'state'), { recursive: true, force: true }); } catch { /* Only a temporary folder. */ } }
log(failed ? failed + ' lượt trượt' : 'Mọi lượt đạt');
process.exit(failed ? 1 : 0);
