// Before every run Studio asks a tool half a dozen questions (--help, --version, signed in, which models). In tests that are
// about something else each of them started the sample CLI again, with the same answer. With this file imported the sample CLI
// is really asked the first time, and the same question about the same sign-in folder gets that answer again. Runs, sign-ins
// and the sandbox always start the program. How Studio asks is tested in adapters, failure-patterns, custom-api,
// config-reload and hardening, which do not use this.
import child from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';

const { spawn } = child, answers = new Map();
const cli = /[\\/]tests[\\/](?:fixtures[\\/]studio[\\/]cli|uat[\\/]fake-cli)\.mjs$/;
const question = (args) => args.includes('--help') || /^(?:--version|--list-models|models|login (?:--)?status|auth status(?: --json)?|features list(?: .*)?)$/.test(args.join(' '));
// The answers depend on the kind of tool, on the marker files in its folder and on nothing else.
function key(script, args, { env = {}, cwd = '' }) {
  const home = env.HOME ?? '';
  let marks = [];
  try { marks = readdirSync(home).filter((name) => name.startsWith('fixture-') && statSync(join(home, name)).isFile()).map((name) => [name, readFileSync(join(home, name), 'utf8')]); } catch { /* No folder yet. */ }
  return JSON.stringify([basename(script), args, basename(home), basename(cwd), Boolean(env.LOCALAPPDATA), marks]);
}
// A program that has printed this and ended, as far as whoever started it can see.
export function told(answer) {
  const stub = Object.assign(new EventEmitter(), { pid: undefined, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  stub.stdin.resume();
  Promise.resolve(answer).then(async ({ out = '', err = '', code = 0 }) => {
    const read = Promise.all([stub.stdout, stub.stderr].map((stream) => new Promise((done) => stream.once('end', done))));
    stub.stdout.end(out); stub.stderr.end(err);
    await read; stub.emit('close', code);
  });
  return stub;
}
child.spawn = (file, args = [], options = {}) => {
  if (file !== process.execPath || !cli.test(String(args[0])) || !question(args.slice(1))) return spawn(file, args, options);
  const known = key(args[0], args.slice(1), options);
  if (!answers.has(known)) answers.set(known, new Promise((done) => {
    const asked = spawn(file, args, options); let out = '', err = '';
    asked.stdout.on('data', (part) => { out += part; }); asked.stderr.on('data', (part) => { err += part; });
    asked.on('error', () => done({ code: 1 })).on('close', (code) => done({ out, err, code }));
    asked.stdin.end();
  }));
  return told(answers.get(known));
};
syncBuiltinESMExports();
