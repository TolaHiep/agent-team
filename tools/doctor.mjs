import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOLS = [
  ['node', null, null],
  ['git', ['git', '--version'], 'winget install --id Git.Git -e'],
  ['playwright', ['npx', 'playwright', '--version'], 'npm install && npx playwright install chromium'],
  ['gitleaks', ['gitleaks', 'version'], 'winget install --id Gitleaks.Gitleaks -e'],
  ['osv-scanner', ['osv-scanner', '--version'], 'winget install --id Google.OSVScanner -e'],
  ['semgrep', ['semgrep', '--version'], 'pip install semgrep'],
];

const run = (cmd, env) => new Promise(resolve =>
  // exec (qua shell) để chạy được shim .cmd (npx) trên Windows; lệnh cố định, không có đầu vào ngoài.
  exec(cmd, { env, timeout: 15000, windowsHide: true },
    (err, out) => resolve(err ? null : String(out).trim().split(/\r?\n/)[0])));

export async function checkTools({ path } = {}) {
  const env = { ...process.env };
  const p = path ?? process.env.PATH ?? process.env.Path ?? '';
  env.PATH = env.Path = p;
  return Promise.all(TOOLS.map(async ([name, cmd, how]) => {
    if (!cmd) return { name, ok: true, version: process.version };
    const version = await run(cmd.join(' '), env);
    return version ? { name, ok: true, version } : { name, ok: false, hint: `Chưa có ${name}. Cài: ${how}` };
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await checkTools();
  for (const x of r) console.log(`${x.ok ? 'ok     ' : 'THIẾU  '}${x.name.padEnd(12)} ${x.version ?? x.hint}`);
  process.exit(r.every(x => x.ok) ? 0 : 1);
}
