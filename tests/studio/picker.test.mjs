// Choosing a folder in Windows: what the script asks for and answers, and what the page shows meanwhile. No real dialog opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import child, { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.mjs';
import './windows.mjs';

const windows = { skip: process.platform !== 'win32' };
const quote = (text) => "'" + text.replaceAll("'", "''") + "'";
// The script finds these stand-ins in place of the .NET classes, so there is nothing it could show on the screen.
function pick({ mode, startIn, answer, modern = true }) {
  const script = fileURLToPath(new URL('../../tools/studio/desktop.ps1', import.meta.url));
  const chosen = answer === null ? '$null' : quote(answer);
  const command = `$ProgressPreference = 'SilentlyContinue'
    ${modern ? `Microsoft.PowerShell.Utility\\Add-Type -TypeDefinition 'public static class StudioFolderPicker {
      public static bool Sharp; public static void UseRealPixels() { Sharp = true; }
      public static string Answer, Title, Start; public static long Owner;
      public static string Choose(System.IntPtr owner, string title, string start) { Owner = Sharp ? owner.ToInt64() : 0; Title = title; Start = start; return Answer; } }'` : ''}
    ${answer === null || !modern ? '' : `[StudioFolderPicker]::Answer = ${chosen}`} # Assigning $null would make it an empty text.
    function Add-Type { param($AssemblyName, $Path) if ($Path -and !$${modern}) { throw 'no compiler' } }
    function New-Object { param($TypeName)
      $made = [pscustomobject]@{ TypeName = $TypeName; Handle = [IntPtr]7; ShowInTaskbar = $null; StartPosition = $null; TopMost = $null; Opacity = $null; Description = $null; SelectedPath = $null; ShowNewFolderButton = $null }
      foreach ($name in 'Show','Close','Dispose','Activate') { $made | Add-Member ScriptMethod $name { } }
      $made | Add-Member ScriptMethod ShowDialog { $global:old = @{ title = $this.Description; start = $this.SelectedPath }; if ($null -eq ${chosen}) { 'Cancel' } else { $this.SelectedPath = ${chosen}; 'OK' } }
      $made }
    & ${quote(script)} -Action pick -Fixture -Nonce 'n-1' -PickFor ${mode} -StartIn ${quote(startIn)}
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    if ($global:old) { $global:old | ConvertTo-Json -Compress } else { @{ title = [StudioFolderPicker]::Title; start = [StudioFolderPicker]::Start; owner = [StudioFolderPicker]::Owner } | ConvertTo-Json -Compress }`;
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result = spawnSync(powershell, ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  const [selection, asked] = result.stdout.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  return { selection, asked };
}

test('AC-DESK-03 the folder dialog gets a Vietnamese title for its purpose and the start folder, and answers with the exact path', windows, () => {
  const startIn = 'D:\\Dự án của tôi', answer = 'D:\\Dự án của tôi\\Cửa hàng số 1';
  const open = pick({ mode: 'open', startIn, answer });
  assert.deepEqual(open.selection, { nonce: 'n-1', path: answer });
  assert.deepEqual(open.asked, { title: 'Chọn thư mục dự án có sẵn', start: startIn, owner: 7 });
  const create = pick({ mode: 'create', startIn, answer: null });
  assert.deepEqual(create.selection, { nonce: 'n-1', path: null });
  assert.equal(create.asked.title, 'Chọn thư mục cha để tạo dự án mới');
});

test('AC-DESK-03 a Windows that cannot make the new dialog still gets the old one with the same title and start folder', windows, () => {
  const startIn = 'D:\\Dự án của tôi', answer = 'D:\\Dự án của tôi\\Cửa hàng số 1';
  const open = pick({ mode: 'open', startIn, answer, modern: false });
  assert.deepEqual(open, { selection: { nonce: 'n-1', path: answer }, asked: { title: 'Chọn thư mục dự án có sẵn', start: startIn } });
  assert.equal(pick({ mode: 'create', startIn, answer: null, modern: false }).selection.path, null);
});

test('AC-DESK-03 the input that lets the dialog come before the browser has the size Windows asks for, or Windows ignores it', windows, () => {
  const source = fileURLToPath(new URL('../../tools/studio/folder-picker.cs', import.meta.url));
  const command = `$ErrorActionPreference = 'Stop'; Add-Type -Path ${quote(source)}
    [Runtime.InteropServices.Marshal]::SizeOf([type][StudioFolderPicker].GetNestedType('Input', 'NonPublic'))`;
  for (const [folder, size] of [['System32', 40], ['SysWOW64', 28]]) {
    const result = spawnSync(join(process.env.SystemRoot, folder, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(Number(result.stdout.trim()), size, folder + ' ' + result.stderr);
  }
});

// The real picker with another program in place of PowerShell: one that waits, with a child of its own, until it is ended.
function waitingDialog(t) {
  const { spawn } = child, { NODE_TEST_CONTEXT, USERPROFILE } = process.env, dialog = { pids: [] };
  const wait = 'setInterval(() => {}, 1000)';
  const tree = `const { pid } = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(wait)}], { stdio: 'ignore' }); console.log(pid); ${wait}`;
  child.spawn = (file, args, options) => {
    if (!args?.includes('pick')) return spawn(file, args, options);
    const started = spawn(process.execPath, ['-e', tree], options);
    dialog.env = options.env; dialog.pids.push(started.pid);
    started.stdout.once('data', (pid) => dialog.pids.push(Number(pid)));
    return started;
  };
  syncBuiltinESMExports();
  delete process.env.NODE_TEST_CONTEXT; // Only now: everything that would open the dialog gets the program above.
  t.after(() => {
    Object.assign(process.env, { NODE_TEST_CONTEXT, USERPROFILE });
    child.spawn = spawn; syncBuiltinESMExports();
    for (const pid of dialog.pids) try { process.kill(pid); } catch { /* Ended, as it should be. */ }
  });
  return dialog;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (done, ms = 8000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await new Promise((r) => setTimeout(r, 20)); return done(); };

for (const way of ['close()', 'the Stop shortcut']) test('AC-DESK-01 AC-DESK-03 stopping Studio with ' + way + ' also ends the open folder dialog and everything it started', windows, async (t) => {
  const { startDesktopHost, desktopControl } = await import('../../tools/studio/desktop.mjs');
  const dialog = waitingDialog(t), stateDir = mkdtempSync(join(tmpdir(), 'studio-stop-'));
  delete process.env.USERPROFILE;
  const host = await startDesktopHost({ stateDir, port: 0, fixture: true }); t.after(() => host.close());
  const { origin } = host.app, headers = { origin, 'content-type': 'application/json' };
  const signedIn = await fetch(origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(host.app.bootstrap) });
  headers.cookie = signedIn.headers.get('set-cookie').split(';')[0];
  fetch(origin + '/api/projects/select', { method: 'POST', headers, body: '{"mode":"open"}' }).catch(() => {}); // Cut off by the stop.
  assert.ok(await until(() => dialog.pids.length === 2));
  // An empty USERPROFILE makes PowerShell crash; one that is not there does not.
  assert.equal(Object.hasOwn(dialog.env, 'USERPROFILE'), false); assert.ok(dialog.env.TEMP);
  if (way === 'close()') { await host.close(); assert.deepEqual(dialog.pids.map(alive), [false, false]); }
  else { await desktopControl(stateDir, 'stop'); assert.ok(await until(() => !existsSync(join(stateDir, 'desktop.lock')))); }
  assert.deepEqual(dialog.pids.map(alive), [false, false]);
});

// A real server; the test holds the dialog of Windows open and decides how it ends.
async function office(t) {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-picking-')), picks = [];
  const app = createStudioServer({ stateDir: join(root, 'state'), fixture: true, desktop: true, picker: ({ nonce }) => new Promise((done, fail) => picks.push({ end: (path) => done({ nonce, path }), fail })) });
  await app.listen(0); t.after(() => app.close());
  const browser = await launchBrowser(); t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(app.origin + '/#' + new URLSearchParams(app.issueBootstrap()));
    await page.locator('#notice').filter({ hasText: 'Chọn thư mục Windows' }).waitFor();
    await page.locator('#project').click();
    return page;
  };
  return { root, picks, open };
}
const choices = (page) => page.locator('dialog .body').evaluate((body) => [...body.querySelectorAll('button, input')].map((node) => node.disabled));
// Shown for real: the text is on top at its own place, not behind the dialog or outside its visible part.
async function reads(page, text) {
  const line = page.locator('dialog').getByText(text); await line.waitFor({ timeout: 5000 });
  assert.equal(await line.evaluate((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }), true, String(text));
}

test('AC-DESK-03 while Windows asks for the folder the page says so and locks every choice, and cancelling gives them back', async (t) => {
  const { picks, open } = await office(t), page = await open(), pick = page.getByRole('button', { name: 'Chọn thư mục Windows' });
  await pick.click();
  await reads(page, /Đang chờ Sếp chọn thư mục trong cửa sổ Windows/);
  assert.deepEqual(await choices(page), [true, true, true]);
  // Closing this screen does not close the dialog of Windows, so it is still locked when it comes back.
  await page.keyboard.press('Escape'); await page.locator('#project').click();
  await reads(page, /Đang chờ Sếp chọn thư mục trong cửa sổ Windows/);
  assert.deepEqual(await choices(page), [true, true, true]);
  // Another tab does not know; the answer tells it.
  const other = await open(); await other.getByRole('button', { name: 'Chọn thư mục Windows' }).click();
  await reads(other, /Hộp chọn thư mục của Windows đang mở/);
  assert.deepEqual(await choices(other), [false, false, false]);
  picks[0].end(null);
  await page.getByText(/Đang chờ Sếp chọn/).waitFor({ state: 'detached' });
  assert.deepEqual(await choices(page), [false, false, false]);
  assert.equal(picks.length, 1);
});

test('AC-DESK-03 a folder that is refused or a dialog that fails is explained in the open screen, and a good one is taken', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const { root, picks, open } = await office(t), page = await open(), pick = page.getByRole('button', { name: 'Chọn thư mục Windows' });
  const ask = async (button = pick) => { const before = picks.length; await button.click(); while (picks.length === before) await new Promise((r) => setTimeout(r, 10)); return picks.at(-1); };
  (await ask()).end(root);
  await reads(page, /Không dùng được thư mục này.*Hãy chọn thẳng thư mục dự án/);
  assert.equal(await pick.evaluate((node) => node === document.activeElement), true);
  (await ask()).fail(new Error('picker_unavailable'));
  await reads(page, /Không mở được hộp chọn thư mục của Windows/);
  await page.getByRole('button', { name: 'Tạo dự án mới' }).click();
  await reads(page, /Tên dự án chưa dùng được/);
  const path = join(root, 'Cửa hàng số 1'); mkdirSync(path);
  (await ask()).end(path);
  await page.locator('#project').filter({ hasText: 'Cửa hàng số 1' }).waitFor();
  assert.equal(await page.locator('dialog').first().evaluate((node) => node.open), false);
});
