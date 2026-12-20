import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// PATH belongs to the supplied environment; never fall back to the host PATH.
export function pathEnv(env = process.env) {
  if (process.platform !== 'win32') return env.PATH ?? '';
  // Match Node's precedence when a Windows environment supplies multiple casings.
  const key = Object.keys(env).sort().find(key => key.toLowerCase() === 'path');
  return (env[key] ?? '').split(';').map(dir => dir.replace(/^"([^"]*)"$/, '$1')).join(';');
}

export function validateTimeout(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > 2147483647) {
    throw new TypeError('timeoutSec phải là số dương hữu hạn trong giới hạn timer.');
  }
}

// Arrays are literal arguments. Strings are trusted project shell programs.
export function commandSpec(cmd, env = process.env) {
  if (Array.isArray(cmd)) {
    if (!cmd.length || cmd.some(x => typeof x !== 'string' || x.includes('\0')) || !cmd[0].trim()) {
      throw new TypeError('argv của lệnh không hợp lệ.');
    }
    const [file, ...args] = cmd;
    const npm = process.platform === 'win32' && /^(npm|npx)(\.cmd)?$/i.exec(file);
    if (npm) {
      const name = npm[1].toLowerCase();
      for (const dir of pathEnv(env).split(delimiter).filter(isAbsolute)) {
        const exe = join(dir, `${name}.exe`);
        if (!npm[2] && existsSync(exe)) return { file: exe, args };
        const script = join(dir, 'node_modules', 'npm', 'bin', `${name}-cli.js`);
        if (existsSync(script)) return { file: process.execPath, args: [script, ...args] };
      }
      throw Object.assign(new Error(`Không tìm thấy ${name} trong PATH đã chọn.`), {code:'ENOENT'});
    }
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
      throw new TypeError('argv không hỗ trợ batch; dùng executable hoặc chuỗi shell tin cậy.');
    }
    return { file, args };
  }
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.includes('\0')) throw new TypeError('Lệnh phải là argv hoặc chuỗi shell không rỗng.');
  return process.platform === 'win32'
    ? { file: join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), args: ['/d', '/s', '/c', `"${cmd}"`], windowsVerbatimArguments: true }
    : { file: '/bin/sh', args: ['-c', cmd] };
}
