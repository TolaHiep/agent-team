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

const run = async (cmd, env) => {
  const result = await runCmd(cmd, { env, timeoutSec: 15 });
  return result.code === 0 ? result.out.trim().split(/\r?\n/)[0] : null;
};

export async function checkTools({ path } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = path ?? pathEnv();
  return Promise.all(TOOLS.map(async ([name, cmd, how]) => {
    if (!cmd) return { name, ok: true, version: process.version };
    const version = await run(cmd, env);
    return version ? { name, ok: true, version } : { name, ok: false, hint: `Chưa có ${name}. Cài: ${how}` };
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await checkTools();
  for (const x of r) console.log(`${x.ok ? 'ok     ' : 'THIẾU  '}${x.name.padEnd(12)} ${x.version ?? x.hint}`);
  process.exit(r.every(x => x.ok) ? 0 : 1);
}
