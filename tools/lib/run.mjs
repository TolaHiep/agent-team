// Chạy lệnh con có timeout, giết cả cây process. Không bao giờ throw.
import { spawn, spawnSync } from 'node:child_process';

// cmd: mảng argv (không qua shell) hoặc chuỗi (shell: true).
export function runCmd(cmd, { cwd, timeoutSec = 300, env } = {}) {
  return new Promise((resolve) => {
    const isArr = Array.isArray(cmd);
    let child;
    try {
      child = isArr
        ? spawn(cmd[0], cmd.slice(1), { cwd, env, detached: process.platform !== 'win32', windowsHide: true })
        : spawn(cmd, { cwd, env, shell: true, detached: process.platform !== 'win32', windowsHide: true });
    } catch (e) {
      return resolve({ code: null, timedOut: false, out: '', err: String(e.message ?? e) });
    }
    let out = '', err = '', timedOut = false, done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, timedOut, out, err });
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { err += String(e.message ?? e); finish(null); }); // ENOENT...
    child.on('close', (code) => finish(timedOut ? null : code));
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else process.kill(-child.pid, 'SIGKILL');
      } catch { /* đã chết */ }
      setTimeout(() => finish(null), 2000).unref(); // ponytail: không đợi 'close' nếu pipe bị giữ bởi cháu
    }, timeoutSec * 1000);
  });
}

function killTree(child) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* đã chết */ }
}

const responds = async (url) => {
  try { return (await fetch(url, { signal: AbortSignal.timeout(2000) })).status < 500; } catch { return false; }
};

// Bật server nền, đợi tới khi url đáp status < 500. Lỗi thì giết cả cây rồi ném.
export async function startServer(cmd, url, { cwd, timeoutSec = 60 } = {}) {
  if (await responds(url)) throw new Error(`cổng đã bị chiếm: ${url}`);
  const child = spawn(cmd, { cwd, shell: true, detached: process.platform !== 'win32', windowsHide: true, stdio: 'ignore' });
  let exited = false;
  const exit = new Promise((r) => { child.on('close', () => { exited = true; r(); }); child.on('error', () => { exited = true; r(); }); });
  const stop = async () => {
    if (!exited) killTree(child);
    await Promise.race([exit, new Promise((r) => setTimeout(r, 5000).unref())]);
  };
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    if (exited) break;
    if (await responds(url)) return { stop };
    await new Promise((r) => setTimeout(r, 500));
  }
  await stop();
  throw new Error(exited ? `server thoát sớm, không lên được: ${url}` : `server không lên sau ${timeoutSec}s: ${url}`);
}
