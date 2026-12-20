// Chạy lệnh con có timeout, giết cả cây process. Không bao giờ throw.
import { spawn, spawnSync } from 'node:child_process';
import { commandSpec, validateTimeout } from './command.mjs';

// cmd: argv trực tiếp hoặc chương trình shell cấu hình tin cậy.
export function runCmd(cmd, { cwd, timeoutSec = 300, env } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      validateTimeout(timeoutSec);
      const { file, args, windowsVerbatimArguments } = commandSpec(cmd, env);
      child = spawn(file, args, { cwd, env, shell: false, windowsVerbatimArguments, detached: process.platform !== 'win32', windowsHide: true });
    } catch (e) {
      return resolve({ code: null, timedOut: false, out: '', err: String(e.message ?? e), errorCode: e.code });
    }
    let out = '', err = '', timedOut = false, done = false;
    const finish = (code, errorCode) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, timedOut, out, err, errorCode });
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { err += String(e.message ?? e); finish(null, e.code); });
    child.on('close', (code) => finish(timedOut ? null : code));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(() => finish(null), 2000).unref(); // ponytail: không đợi 'close' nếu pipe bị giữ bởi cháu
    }, timeoutSec * 1000);
  });
}

function killTree(child) {
  if (!Number.isInteger(child.pid) || child.pid <= 0) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* đã chết */ }
}

const responds = async (url) => {
  try { return (await fetch(url, { signal: AbortSignal.timeout(2000) })).status < 500; } catch { return false; }
};

// Bật server nền, đợi tới khi url đáp status < 500. Lỗi thì giết cả cây rồi ném.
export async function startServer(cmd, url, { cwd, timeoutSec = 60, env } = {}) {
  validateTimeout(timeoutSec);
  const { file, args, windowsVerbatimArguments } = commandSpec(cmd, env);
  if (await responds(url)) throw new Error(`cổng đã bị chiếm: ${url}`);
  const child = spawn(file, args, { cwd, env, shell: false, windowsVerbatimArguments, detached: process.platform !== 'win32', windowsHide: true, stdio: 'ignore' });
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
