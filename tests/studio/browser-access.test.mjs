// A browser without a session asks to be let in; Windows asks the user. No real dialog opens here.
import test from 'node:test';
import assert from 'node:assert/strict';
import child, { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionOf } from './session.mjs';
import './windows.mjs';

const { createStudioServer } = await import('../../tools/studio/server.mjs');
const windows = { skip: process.platform !== 'win32' }, path = '/api/browser-access';
const until = async (done, ms = 8000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); return done(); };
const agents = {
  brave: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36', 'sec-ch-ua': '"Brave";v="159", "Not/A)Brand";v="8", "Chromium";v="159"' },
  secret: { 'user-agent': 'Chrome/1.0 <b>bi-mat</b> "; rm' },
};
async function studio(t, options = {}) {
  const s = { asked: [], time: 1000000, root: mkdtempSync(join(tmpdir(), 'studio-access-')) };
  // The test decides how each question ends.
  s.app = createStudioServer({ stateDir: join(s.root, 'state'), desktop: true, now: () => s.time, picker: ({ nonce }) => new Promise((done) => { s.pick = () => done({ nonce, path: null }); }),
    askBrowser: (question) => new Promise((done, fail) => s.asked.push({ ...question, answer: (allow, nonce = question.nonce) => done({ nonce, allow }), fail })), ...options });
  const origin = await s.app.listen(0); t.after(() => s.app.close());
  s.call = (url, body, headers = {}, more = {}) => fetch(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body), ...more });
  s.ask = (headers = agents.brave, more) => s.call(path, { code: 'K7QP' }, headers, more);
  s.next = async (n = 1) => { assert.ok(await until(() => s.asked.length === n), 'asked ' + s.asked.length); return s.asked[n - 1]; };
  s.works = async (session) => (await s.call('/api/projects', undefined, session)).status === 200;
  return Object.assign(s, { origin });
}
const cookieOf = (response) => response.headers.get('set-cookie')?.split(';')[0];

test('AC-DESK-06 a browser gets a session of its own only after Cho phép, and the one that was in stays in', async (t) => {
  const s = await studio(t), first = await sessionOf(await s.call('/api/bootstrap', s.app.bootstrap));
  let answered = false;
  const waiting = s.ask().then((response) => { answered = true; return response; });
  const question = await s.next();
  assert.deepEqual([question.browser, question.code, question.address], ['Brave', 'K7QP', new URL(s.origin).host]); // The page shows the same code.
  await new Promise((r) => setTimeout(r, 100)); assert.equal(answered, false); // Nothing, not even a code, before the answer.
  question.answer(true);
  const response = await waiting, session = await sessionOf(response);
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\//);
  const { status, key } = await response.json();
  assert.equal(status, 'allowed'); assert.match(key, /^[\w-]{43}$/);
  assert.notEqual(session.Cookie, first.Cookie);
  assert.deepEqual([await s.works(session), await s.works(first), await s.works({ Cookie: session.Cookie })], [true, true, false]);
});

test('AC-DESK-06 Không, a closed dialog, a wrong nonce, no answer in time and a dialog that fails give nothing', async (t) => {
  const logged = []; t.mock.method(process.stderr, 'write', (text) => { logged.push(text); return true; });
  const s = await studio(t);
  const ends = [[(q) => q.answer(false), 'browser_denied'], [(q) => q.answer('true'), 'browser_denied'], [(q) => q.answer(true, 'other'), 'browser_denied'],
    [(q) => q.fail(new Error('browser_timeout')), 'browser_timeout'], [(q) => q.fail(new Error('browser_unavailable')), 'browser_unavailable'], [(q) => q.fail(new Error('EIO bi-mat')), 'operation_failed']];
  for (const [i, [end, error]] of ends.entries()) {
    const waiting = s.ask(agents.secret); end(await s.next(i + 1));
    const response = await waiting;
    assert.equal(cookieOf(response), undefined); assert.deepEqual(await response.json(), { error });
    s.time += 3600000;
  }
  const written = logged.join('') + readFileSync(join(s.root, 'state', 'logs', 'studio.log'), 'utf8');
  assert.match(written, /browser_unavailable/); assert.doesNotMatch(written, /bi-mat|Chrome\/1|studio_session/);
});

test('AC-DESK-06 one question at a time, then a pause that grows only with Không and never beyond a minute', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const s = await studio(t), end = async (n, how) => { const waiting = s.ask(); how(await s.next(n)); await waiting; }, refuse = (q) => q.answer(false);
  const waiting = s.ask(), left = async () => (await (await s.ask()).json()).seconds; await s.next();
  assert.deepEqual(await (await s.ask()).json(), { error: 'browser_ask_open' });
  s.asked[0].answer(false); await waiting;
  assert.deepEqual(await (await s.ask()).json(), { error: 'browser_resting', seconds: 15 });
  for (const [n, seconds] of [[2, 30], [3, 60], [4, 60]]) { s.time += 60000; await end(n, refuse); assert.equal(await left(), seconds); }
  // Nobody has decided anything: a short pause, and the next Không does not count these.
  for (const n of [5, 6, 7]) { s.time += 60000; await end(n, (q) => q.fail(new Error('browser_timeout'))); assert.equal(await left(), 5); }
  // Let in once: the next one is asked about at once.
  s.time += 5000; await end(8, (q) => q.answer(true));
  await end(9, refuse); assert.equal(await left(), 15);
  assert.equal(s.asked.length, 9);
});

test('AC-DESK-06 security PoC asking and leaving again and again does not lock the button for Sếp', async (t) => {
  const s = await studio(t);
  for (let n = 1; n <= 7; n++) {
    const leave = new AbortController(), waiting = s.ask(agents.secret, { signal: leave.signal }).catch(() => {}), question = await s.next(n);
    leave.abort(); await waiting; await until(() => question.signal.aborted); question.fail(new Error('interrupted'));
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(await (await s.ask()).json(), { error: 'browser_resting', seconds: 5 });
    s.time += 5000;
  }
});

test('AC-DESK-06 security PoC the question shows the code of the page that asked, and only a code of the fixed form', async (t) => {
  const s = await studio(t);
  for (const body of [{}, { code: 'K7Q' }, { code: 'K7QPX' }, { code: 'k7qp' }, { code: 'K0QP' }, { code: 'KIQP' }, { code: 'K7QP\n' }, { code: ['K7QP'] }, { code: 7777 }, { code: 'K7QP', text: 'x' }])
    assert.equal((await s.call(path, body)).status, 400, JSON.stringify(body));
  assert.equal(s.asked.length, 0);
  const waiting = s.call(path, { code: 'ZZ22' }); const question = await s.next();
  assert.equal(question.code, 'ZZ22'); question.answer(false); await waiting;
});

test('AC-DESK-06 the answer belongs to the connection that asked: once that is gone the dialog closes and nobody gets in', async (t) => {
  const s = await studio(t), leave = new AbortController();
  const waiting = s.ask(agents.brave, { signal: leave.signal }).catch(() => 'gone'), question = await s.next();
  leave.abort(); assert.equal(await waiting, 'gone');
  assert.ok(await until(() => question.signal.aborted)); // The dialog is told to close.
  assert.deepEqual(await (await s.ask()).json(), { error: 'browser_ask_open' }); // It has not closed yet.
  question.answer(true); await new Promise((r) => setTimeout(r, 50));
  const next = await (await s.ask()).json();
  assert.equal(next.error, 'browser_resting'); // What it answered did not go to whoever came next.
});

test('AC-DESK-06 other sites, another host name, a missing Origin and extra fields never reach the question', async (t) => {
  const s = await studio(t), { port } = new URL(s.origin);
  const raw = (headers) => new Promise((done) => { const req = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 2, ...headers } }, (res) => { res.resume(); done(res.statusCode); }); req.end('{}'); });
  const host = `127.0.0.1:${port}`;
  assert.deepEqual([await raw({ host, origin: 'https://evil.test' }), await raw({ host: 'evil.test', origin: 'http://evil.test' }), await raw({ host: 'localhost:' + port, origin: 'http://localhost:' + port }),
    await raw({ host }), await raw({ host, origin: 'null' }), await raw({ host, origin: s.origin, 'sec-fetch-site': 'same-site' }), await raw({ host, origin: s.origin, 'tailscale-user-login': 'a@b' })], Array(7).fill(403));
  assert.equal((await s.call(path, { browser: 'Brave' })).status, 400);
  assert.equal((await s.call(path)).status, 401);
  assert.equal(s.asked.length, 0);
});

test('AC-DESK-06 AC-DESK-03 the question and the folder dialog are never open together', async (t) => {
  const s = await studio(t), session = await sessionOf(await s.call('/api/bootstrap', s.app.bootstrap));
  const select = async () => (await s.call('/api/projects/select', { mode: 'open' }, session)).json();
  const picking = select(); await until(() => s.pick);
  assert.deepEqual(await (await s.ask()).json(), { error: 'picker_open' }); assert.equal(s.asked.length, 0);
  s.pick(); assert.deepEqual(await picking, { status: 'cancelled' });
  const waiting = s.ask(); const question = await s.next();
  assert.deepEqual(await select(), { error: 'browser_ask_open' });
  question.answer(true); await waiting;
});

test('AC-DESK-06 a Studio without the desktop app has no such question', async (t) => {
  const s = await studio(t, { desktop: false, projects: [{ id: 'demo' }] });
  assert.equal((await s.ask()).status, 401); assert.equal(s.asked.length, 0);
});

test('AC-DESK-06 the browser is named from a fixed list, never with words it sent', async () => {
  const { browserName } = await import('../../tools/studio/browser-access.mjs');
  const ua = (text, hint) => browserName({ 'user-agent': text, 'sec-ch-ua': hint }), chrome = 'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36';
  assert.equal(browserName(agents.brave), 'Brave');
  assert.equal(ua(chrome, '"Chromium";v="1", "Google Chrome";v="1"'), 'Google Chrome');
  assert.equal(ua(chrome + ' Edg/159.0'), 'Microsoft Edge');
  assert.equal(ua(chrome + ' OPR/99.0'), 'Opera');
  assert.equal(ua(chrome + ' Vivaldi/7.0'), 'Vivaldi');
  assert.equal(ua('Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0'), 'Firefox');
  // Brave without its hint looks like this too, so it is not called Chrome.
  assert.equal(ua(chrome), 'Một trình duyệt họ Chrome (Chrome, Brave…)');
  for (const odd of [undefined, '', 'curl/8', '<b>Ngân hàng</b>']) assert.equal(ua(odd), 'Một trình duyệt hoặc chương trình lạ');
});

test('AC-DESK-06 a test without an answer of its own gets an error and never a window on the screen', async () => {
  const { nativeAsk } = await import('../../tools/studio/browser-access.mjs');
  await assert.rejects(nativeAsk({ nonce: 'n', browser: 'Brave', code: 'K7QP', address: '127.0.0.1:1' }), /picker_in_test/);
});

// Runs desktop.ps1 or the class behind the question without showing anything.
const quote = (text) => "'" + text.replaceAll("'", "''") + "'", tool = (name) => fileURLToPath(new URL('../../tools/studio/' + name, import.meta.url));
function powershell(command) {
  const full = "$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" + command;
  const result = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim().split(/\r?\n/).at(-1));
}

test('AC-DESK-06 the question is Không unless Cho phép is pressed on purpose', windows, () => {
  const seen = powershell(`Add-Type -Path ${quote(tool('folder-picker.cs'))}, ${quote(tool('browser-prompt.cs'))} -ReferencedAssemblies System.Windows.Forms, System.Drawing
    $form = [StudioBrowserPrompt]::Build('Tiêu đề', 'Lời hỏi', 'K7QP', 'Lời dặn', 'Cho phép', 'Không')
    @{ enter = $form.AcceptButton.Text; escape = $form.CancelButton.Text; no = [string]$form.CancelButton.DialogResult; first = $form.ActiveControl.Text; top = $form.TopMost; yes = $form.Controls.Find('allow', $true)[0].Enabled; code = $form.Controls.Find('code', $true)[0].Text } | ConvertTo-Json -Compress`);
  // Cho phép is off at first, so a click meant for the page cannot land on it.
  assert.deepEqual(seen, { enter: 'Không', escape: 'Không', no: 'No', first: 'Không', top: true, yes: false, code: 'K7QP' });
});

test('AC-DESK-06 the question names the browser, warns whoever has not pressed the button, and answers with its nonce', windows, () => {
  const seen = powershell(`Microsoft.PowerShell.Utility\\Add-Type -TypeDefinition 'public static class StudioFolderPicker { public static void Prepare() { } }
      public static class StudioBrowserPrompt { public static string Text; public static bool Ask(string title, string text, string code, string advice, string allow, string deny) { Text = title + "|" + text + "|" + code + "|" + advice + "|" + allow + "|" + deny; return true; } }'
    function Add-Type { }
    $answer = & ${quote(tool('desktop.ps1'))} -Action ask -Fixture -Nonce n-1 -Browser Brave -PageCode K7QP -StudioAddress 127.0.0.1:4173 | ConvertFrom-Json
    @{ nonce = $answer.nonce; allow = $answer.allow; text = [StudioBrowserPrompt]::Text } | ConvertTo-Json -Compress`);
  assert.equal(seen.nonce, 'n-1'); assert.equal(seen.allow, true);
  assert.match(seen.text, /Brave.*tại 127\.0\.0\.1:4173.*đang hiện mã.*\|K7QP\|.*Khác mã hoặc không thấy mã thì chọn Không.*\|Cho phép\|Không$/s);
});

test('AC-DESK-06 stopping Studio ends the open question and everything it started', windows, async (t) => {
  const { spawn } = child, { NODE_TEST_CONTEXT } = process.env, pids = [], given = {};
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  child.spawn = (file, args, options) => {
    if (!args?.includes('ask')) return spawn(file, args, options);
    const started = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options); pids.push(started.pid); given.args = args; return started;
  };
  syncBuiltinESMExports(); delete process.env.NODE_TEST_CONTEXT; // Only now: what would open the question gets the program above.
  t.after(() => { process.env.NODE_TEST_CONTEXT = NODE_TEST_CONTEXT; child.spawn = spawn; syncBuiltinESMExports(); for (const pid of pids) if (alive(pid)) process.kill(pid); });
  const { startDesktopHost, desktopControl } = await import('../../tools/studio/desktop.mjs'), stateDir = mkdtempSync(join(tmpdir(), 'studio-ask-stop-'));
  const host = await startDesktopHost({ stateDir, port: 0, fixture: true }), { origin } = host.app; t.after(() => host.close());
  const waiting = fetch(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...agents.secret }, body: '{"code":"K7QP"}' }).catch(() => 'cut');
  assert.ok(await until(() => pids.length));
  assert.match(given.args.join(' '), / -PageCode K7QP -StudioAddress 127\.0\.0\.1:\d+$/); assert.equal(given.args.join(' ').includes('bi-mat'), false);
  await desktopControl(stateDir, 'stop');
  assert.ok(await until(() => !existsSync(join(stateDir, 'desktop.lock')))); await waiting;
  assert.equal(alive(pids[0]), false);
});
