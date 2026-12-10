#!/usr/bin/env node
// Cài hoặc cập nhật xưởng: npx github:TolaHiep/agent-team install [thư-mục] | update [thư-mục]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO = process.env.AGENT_TEAM_REPO || 'https://github.com/TolaHiep/agent-team.git';
const [cmd, dirArg] = process.argv.slice(2);

function run(bin, args, cwd) {
  console.log(`> ${bin} ${args.join(' ')}`);
  // shell để chạy được npm.cmd trên Windows; đối số là hằng hoặc đường dẫn người dùng tự gõ.
  const line = [bin, ...args.map(a => (/\s/.test(a) ? `"${a}"` : a))].join(' ');
  const r = spawnSync(line, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (cmd === 'install') {
  const dir = resolve(dirArg ?? 'agent-team');
  if (existsSync(dir)) { console.error(`${dir} đã tồn tại. Cập nhật thì dùng: update "${dir}"`); process.exit(1); }
  run('git', ['clone', REPO, dir]);
  run('npm', ['run', 'setup'], dir);
  console.log(`\nXong. Mở xưởng: cd "${dir}" && claude`);
} else if (cmd === 'update') {
  const dir = resolve(dirArg ?? '.');
  if (!existsSync(join(dir, 'AGENTS.md')) || !existsSync(join(dir, 'tools', 'sync-adapters.mjs'))) {
    console.error(`${dir} không phải thư mục xưởng agent-team.`); process.exit(1);
  }
  run('git', ['pull', '--ff-only'], dir); // personal/ và workshop.local.json không commit nên không bị đụng
  run('npm', ['run', 'setup'], dir);
} else {
  console.log('Dùng:\n  npx github:TolaHiep/agent-team install [thư-mục]   cài mới (mặc định ./agent-team)\n  npx github:TolaHiep/agent-team update [thư-mục]    cập nhật (mặc định thư mục hiện tại)');
  process.exit(cmd ? 1 : 0);
}
