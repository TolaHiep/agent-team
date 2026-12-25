// Asking Windows about processes starts PowerShell, half a second to several seconds each time. Tests that only need an
// answer, and are not about how Studio reads it, import this file: who a process is gets answered without a program (see
// pids.mjs), and the list of processes holds only this one, so a process that has ended has left nothing behind. The real
// questions are tested in jobs-locks, desktop-phase5 and remote.
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { told } from './ask-once.mjs';
import './pids.mjs';

const { spawn } = child;
child.spawn = (file, args, options) => (String(args?.at(-1)).includes('Win32_Process')
  ? told({ out: JSON.stringify([{ ProcessId: process.pid, ParentProcessId: process.ppid, Created: Math.floor(Date.now() - process.uptime() * 1000) }]) }) : spawn(file, args, options));
syncBuiltinESMExports();
