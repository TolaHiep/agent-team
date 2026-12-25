// Nothing a test starts may appear on the screen of whoever runs it: once the UAT opened the real folder dialog of Windows,
// because a case had no picker of its own. Every program started from this process passes here. One that may show a window
// throws instead and is written down in `refused`, which fails the case (support.mjs) or the run (live-run.mjs) even when the
// product has caught the error.
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
import { promisify } from 'node:util';

// Playwright loads its configuration and a test file apart, so this module can be there twice: they share one state.
const state = globalThis[Symbol.for('studio-no-windows')] ??= { refused: [], strict: null };
export const { refused } = state;

const quiet = ['node', 'git', 'python', 'py', 'taskkill', 'chrome-headless-shell', 'headless_shell'];
const opens = /^(?:explorer|rundll32|start|mshta|chrome|msedge|firefox|brave|iexplore|notepad|code)$/;
function mayOpen(file, args) {
  const line = [file, ...args].join(' ');
  // With `shell`, and behind cmd.exe, the whole command line is one text.
  const [, quoted, bare] = /^"([^"]+)"|^(\S+)/.exec(String(file)) ?? [], path = args.length || /^\w:[^"]*\.exe$/i.test(file) ? String(file) : quoted ?? bare ?? '';
  const name = basename(path).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
  if (/desktop\.(?:ps1|mjs)\b/i.test(line)) return true; // The folder dialog and the start of the browser.
  if (name === 'cmd') return !/\/c$/i.test(args.at(-2) ?? '') || mayOpen(args.at(-1).trim().replace(/^"(.*)"$/s, '$1').trim(), []);
  if (/^(?:powershell|pwsh)$/.test(name)) return !args.includes('-Command') || /Start-Process|ShowDialog|Invoke-Item|\bstart\b/i.test(line);
  // A real tool opens the browser to sign in. Asking whether it is signed in does not.
  if (!state.strict && args.includes('login') && !args.some((arg) => /^(?:--)?(?:status|help)$/.test(arg))) return true;
  return state.strict ? !quiet.includes(name) : opens.test(name);
}
function check(file, args) {
  if (!mayOpen(file, args)) return;
  refused.push([file, ...args].join(' ').slice(0, 300));
  throw new Error('window_refused: ' + refused.at(-1));
}
// strict: only the programs named in `quiet`. The real run starts the real tools and Docker, and one program too many in a list
// would cost an attempt, so there only what is known to open a window is refused.
export function noWindows({ strict = true } = {}) {
  if (state.strict !== null) return;
  state.strict = strict;
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
    const start = child[name], guarded = (run) => (file, ...rest) => { check(file, Array.isArray(rest[0]) ? rest[0] : []); return run(file, ...rest); };
    child[name] = guarded(start);
    if (start[promisify.custom]) child[name][promisify.custom] = guarded(start[promisify.custom]);
  }
  syncBuiltinESMExports();
}
