// Phone access through the real Tailscale (AC-REM-01 to AC-REM-04), run by hand and never by a gate:
//   node tests/real/tailscale-run.mjs --confirm
// Only after Sếp has said yes, with his phone at hand. It opens https://<this machine>:10443 inside the tailnet for a sample
// project with fake tools, asks for a few steps on the phone, and closes it again. Studio only runs `tailscale status`,
// `tailscale serve status` and `tailscale serve --https=10443 <own port>`; never `reset`, never `funnel`.
// Without --confirm nothing at all is started. The result goes to .team/real-verification.md without the name of the
// machine or the account.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { sessionOf } from '../studio/session.mjs';

if (!process.argv.includes('--confirm')) {
  console.error('Chưa chạy gì. Script này mở cổng 10443 bằng Tailscale thật trên máy này.\nChỉ chạy khi Sếp đã đồng ý: node tests/real/tailscale-run.mjs --confirm');
  process.exit(2);
}
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const executable = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), port = 10443;
const at = process.argv.indexOf('--studio');
if (at > 0) await studio(process.argv[at + 1]);
else await main();

// ---- The child: one Studio of its own, so the test can also end it the hard way. ------------------------------------
async function studio(root) {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const auth = (runtime) => { const dir = join(root, 'state', 'control', 'auth', runtime); mkdirSync(dir, { recursive: true }); return dir; };
  const runtimes = Object.fromEntries(['agy', 'claude', 'codex'].map((runtime) => [runtime, { executable: process.execPath, cliScript: here('../uat/fake-cli.mjs'), verified: true, managedByCli: true,
    allowedModels: ['sample'], catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }], authDir: auth(runtime) }]));
  const project = join(root, 'thu-tailscale'), workshopRoot = join(root, 'xuong');
  for (const dir of [project, workshopRoot]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(project, 'gia.mjs'), 'export const sapXep = (ds) => ds;\n');
  const app = createStudioServer({ desktop: true, stateDir: join(root, 'state'), workshopRoot, runtimes, picker: async ({ nonce }) => ({ nonce, path: project }), tailscale: { executable } });
  await app.listen(0);
  await app.reconcileRemote(); // As the desktop app does: clears away what a Studio that died left behind.
  process.on('message', async (word) => {
    if (word === 'ticket') process.send({ ticket: app.issueBootstrap() });
    if (word === 'close') { await app.close(); process.exit(0); }
  });
  process.send({ origin: app.origin });
}

// ---- The parent: compares the serve entries of the machine before, during and after. --------------------------------
async function main() {
  if (!existsSync(executable)) throw Error('Không thấy ' + executable);
  const root = mkdtempSync(join(tmpdir(), 'studio-tailscale-')), notes = [], answers = createInterface({ input: process.stdin, output: process.stdout });
  const note = (ok, text) => { notes.push(`- ${ok ? 'Đạt' : 'KHÔNG ĐẠT'}: ${text}`); console.log(notes.at(-1)); };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  // Reading only. An answer that cannot be read ends the run before anything is changed.
  const entries = () => new Promise((done, failed) => {
    const child = spawn(executable, ['serve', 'status', '--json'], { windowsHide: true });
    let text = '';
    child.stdout.on('data', (part) => { text += part; });
    child.on('error', failed).on('close', () => { try { done(JSON.parse(text || '{}') ?? {}); } catch { failed(Error('Không đọc được serve status')); } });
  });
  const has = (config) => JSON.stringify(config).includes(':' + port);
  // Everything except the one entry of Studio, to see that the others are untouched.
  const others = (config) => { const { Foreground, ...rest } = structuredClone(config); const kept = Object.fromEntries(Object.entries(Foreground ?? {}).filter(([, session]) => !has(session))); return { ...rest, ...(Object.keys(kept).length ? { Foreground: kept } : {}) }; };
  let child;
  async function open() {
    child = spawn(process.execPath, [here('./tailscale-run.mjs'), '--confirm', '--studio', root], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
    const heard = (name) => new Promise((done, failed) => { child.on('message', function listen(message) { if (message[name]) { child.off('message', listen); done(message[name]); } }); child.once('exit', () => failed(Error('Studio thử đã dừng'))); });
    const origin = await heard('origin'), headers = { Origin: origin, 'Content-Type': 'application/json' };
    const ticket = async () => { const answer = heard('ticket'); child.send('ticket'); return answer; };
    const post = async (path, body) => { const r = await fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) }); if (!headers.Cookie) Object.assign(headers, await sessionOf(r)); return r.json(); };
    await post('/api/bootstrap', await ticket());
    return { remote: (action, fields) => post('/api/remote', { action, ...fields }), post, status: async () => (await fetch(origin + '/api/remote', { headers })).json(),
      page: async () => origin + '/#' + new URLSearchParams(await ticket()) };
  }
  const ended = () => new Promise((done) => child.once('exit', done));
  const ask = async (text) => /^c/i.test(await answers.question(text + ' [c/k] '));

  const before = await entries();
  if (has(before)) throw Error('Cổng 10443 đang có mục serve của việc khác. Dừng, không đổi gì.');
  try {
    let s = await open();
    await s.post('/api/projects/select', { mode: 'open' });
    // 1. On, with every other entry left as it was.
    const on = await s.remote('enable');
    note(on.active === true, 'AC-REM-01 bật được địa chỉ https ở cổng 10443' + (on.error ? ' (' + on.error + ')' : ''));
    if (!on.active) return;
    const during = await entries();
    note(has(during) && isDeepStrictEqual(others(during), before), 'AC-REM-01 mục serve khác giữ nguyên khi đang bật');
    note(!/"AllowFunnel":\{[^}]*:10443"/.test(JSON.stringify(during)), 'AC-REM-01 không bật Funnel cho cổng 10443');
    // 2. By hand, with the phone.
    console.log('\nMở trên máy tính: ' + await s.page() + '\nBấm "Mở trên điện thoại", quét mã bằng điện thoại (cùng tài khoản Tailscale).\n');
    note(await ask('Hai bên hiện cùng một số, bấm "Cho phép" xong điện thoại vào chat?'), 'AC-REM-02 ghép bằng mã QR và số');
    note(await ask('Nhắn một câu từ điện thoại, có câu trả lời; bàn phím không che ô soạn?'), 'AC-MOB-01 chat trên điện thoại thật');
    note(await ask('Khoá màn hình một phút rồi mở lại: chat tự nối, không nhân đôi tin?'), 'AC-REM-04 nối lại sau khi khoá màn hình');
    note(await ask('Bấm "Gỡ" trên máy tính: điện thoại về màn ghép ngay?'), 'AC-REM-02 gỡ là mất quyền');
    // 3. Off, by the switch.
    await s.remote('disable');
    note(isDeepStrictEqual(await entries(), before), 'AC-REM-01 tắt xong serve status giống hệt ban đầu');
    // 4. Studio dies while phones may come in: does the serve entry go with it?
    await s.remote('enable');
    const gone = ended();
    child.kill('SIGKILL');
    await gone;
    await wait(5000);
    note(isDeepStrictEqual(await entries(), before), 'Studio chết đột ngột thì mục serve tự mất sau 5 giây (không đạt thì cần nhánh --bg, xem W17)');
    // 5. The next Studio opens access again with a new port, and closing it in the usual way leaves nothing.
    s = await open();
    note((await s.status()).active === true, 'mở lại Studio thì truy cập điện thoại tự bật lại');
    const closed = ended();
    child.send('close');
    await closed;
    note(isDeepStrictEqual(await entries(), before), 'đóng Studio bình thường thì serve status giống hệt ban đầu');
  } finally {
    // Whatever happened: the last Studio is closed the usual way, which takes its own entry with it.
    if (child?.exitCode === null && child.signalCode === null) { const closed = ended(); child.send('close'); await Promise.race([closed, wait(20000)]); }
    if (has(await entries())) console.error('CÒN mục serve ở cổng 10443. Mở lại Agent Studio rồi tắt truy cập điện thoại để gỡ.');
    answers.close();
    const file = here('../../.team/real-verification.md');
    appendFileSync(file, `${existsSync(file) ? '\n' : ''}## Tailscale thật · ${new Date().toLocaleString('vi-VN')}\n\n${notes.join('\n') || '- Chưa kiểm được mục nào.'}\n`);
    console.log('Đã ghi ' + file);
  }
}
