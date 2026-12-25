// Who a process is: Studio asks Windows with PowerShell, half a second of work, for every program it starts. With this file
// imported it is answered here. The real question is tested in jobs-locks, desktop-phase5, config-reload and remote.
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { told } from './ask-once.mjs';

const { spawn } = child, answers = new Map();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
child.spawn = (file, args, options) => {
  const pid = /Get-Process -Id (\d+)/.exec(String(args?.at(-1)))?.[1];
  if (!pid) return spawn(file, args, options);
  // Windows knows nothing of a process that has ended. One that lives keeps its answer: when it started and its program.
  if (!alive(Number(pid))) { answers.delete(pid); return told({ code: 1 }); }
  if (!answers.has(pid)) answers.set(pid, `${BigInt(Date.now()) * 10000n + BigInt(answers.size)}:${process.execPath}\r\n`);
  return told({ out: answers.get(pid) });
};
syncBuiltinESMExports();
