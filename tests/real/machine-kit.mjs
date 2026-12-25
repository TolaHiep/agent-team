// A profile of agy as Windows leaves it, for machine.test.mjs and the dry run: with the old junction Content.IE5, whose
// contents nobody may list.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const icacls = (...args) => { const { status, stderr } = spawnSync('icacls', args, { encoding: 'utf8', windowsHide: true }); if (status !== 0) throw new Error('icacls: ' + stderr); };
const everyone = '*S-1-1-0';
// Nobody can list the folder until the answer is called.
export function closeFolder(dir) {
  if (process.platform !== 'win32') { chmodSync(dir, 0); return () => chmodSync(dir, 0o700); }
  icacls(dir, '/deny', everyone + ':(RD)');
  return () => icacls(dir, '/remove:d', everyone);
}
export function profile(home) {
  const auth = join(home, '.agent-studio', 'control', 'auth'), cache = join(auth, 'agy/AppData/Local/Microsoft/Windows/INetCache'), old = join(cache, 'Content.IE5');
  mkdirSync(join(cache, 'IE'), { recursive: true }); mkdirSync(join(auth, 'agy/.gemini'), { recursive: true });
  writeFileSync(join(auth, 'agy/.gemini/antigravity-unified-session'), 'giả');
  symlinkSync(join(cache, 'IE'), old, 'junction');
  if (process.platform === 'win32') icacls(old, '/deny', everyone + ':(RD)', '/L');
  return auth;
}
