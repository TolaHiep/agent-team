import { runCmd } from './lib/run.mjs';
import { pathEnv } from './lib/command.mjs';
import { fileURLToPath } from 'node:url';

const TOOLS = [
  ['node', null, null],
  ['git', ['git', '--version'], 'winget install --id Git.Git -e'],
  ['playwright', ['npx', 'playwright', '--version'], 'npm install && npx playwright install chromium'],
  ['gitleaks', ['gitleaks', 'version'], 'winget install --id Gitleaks.Gitleaks -e'],
  ['osv-scanner', ['osv-scanner', '--version'], 'winget install --id Google.OSVScanner -e'],
  ['semgrep', ['semgrep', '--version'], 'pip install semgrep'],
];

export async function checkTools({ path, run = runCmd } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = path === undefined ? pathEnv() : pathEnv({ PATH: path });
  return Promise.all(TOOLS.map(async ([name, cmd, how]) => {
    if (!cmd) return { name, ok: true, version: process.version };
    const result = await run(cmd, { env, timeoutSec: 15 });
    if (result.timedOut) return { name, ok: false, reason: 'timeout', hint: 'Hết giờ kiểm phiên bản.' };
    if (result.errorCode === 'ENOENT') return { name, ok: false, reason: 'missing', hint: `Chưa có ${name}. Cài: ${how}` };
    const version = result.out.trim().split(/\r?\n/)[0];
    if (result.code === 0 && version) return { name, ok: true, version };
    const cause = result.code === 0 ? 'không có phiên bản' : result.errorCode ?? result.code ?? 'không khởi chạy được';
    return { name, ok: false, reason: 'error', hint: `Lỗi chạy ${cmd[0]} (${cause}).` };
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await checkTools();
  const labels = { missing:'THIẾU', timeout:'HẾT GIỜ', error:'LỖI' };
  for (const x of r) console.log(`${(labels[x.reason] ?? 'ok').padEnd(9)}${x.name.padEnd(12)} ${x.version ?? x.hint}`);
  process.exit(r.every(x => x.ok) ? 0 : 1);
}
