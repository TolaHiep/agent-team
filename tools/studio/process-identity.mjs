import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runProcess } from './adapters.mjs';

// The start time and path of this process never change, so they are asked for once.
let own = null;
export async function processIdentity(pid) {
  if (pid !== process.pid) return readIdentity(pid);
  own ??= readIdentity(pid);
  const identity = await own;
  if (!identity) own = null;
  return identity;
}
async function readIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  if (process.platform === 'win32') {
    const result = await runProcess({ executable: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      args: ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; $p=Get-Process -Id ${pid}; $p.StartTime.ToUniversalTime().Ticks.ToString() + ':' + $p.Path`],
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH }, timeoutMs: 5000 });
    return !result.error && /^\d+:.+/.test(result.output.trim()) ? result.output.trim() : null;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() + ':' + stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  } catch { return null; }
}
