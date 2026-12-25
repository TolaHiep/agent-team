// Paths a repository, an agent, a message or the code under test decides: a link in them that leads to the network, a device or
// a pipe is refused without looking behind it, because looking alone would connect there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { namedFiles } from '../../tools/studio/chat.mjs';
import { gateDependencies } from '../../tools/studio/gate-deps.mjs';
import { assertShareable, clearTemporary, createWorkflow, safeFile } from '../../tools/studio/workflow.mjs';
import { host, fs, syncBuiltinESMExports } from './approvals-kit.mjs';
import { context, liveSetup, toGate, withTestCommand } from './jobs-kit.mjs';

const away = '\\\\127.0.0.1\\studio-none\\', folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'studio-away-')));
const slashes = (path) => String(path).replaceAll('/', '\\').toLowerCase();
// Reports every call that would follow one of the links. Links to the network need special rights on Windows, so apart from
// the real ones a junction to an empty folder stands there and only its target is reported differently.
function watch(t) {
  const real = {}, promises = {}, seen = [], links = new Set();
  // What a program in the gate made: Studio learns its path only when it looks.
  const isLink = (path) => links.has(slashes(path)) || /\\studio-gate-[^\\]+\\project\\\.team\\junit\.xml$/.test(slashes(path));
  const behind = (path) => { const parts = slashes(path).split('\\'); return parts.some((_, i) => i > 0 && i < parts.length && isLink(parts.slice(0, i).join('\\'))); };
  const note = (name, path) => { if (typeof path === 'string' && (/^[\\/]{2}/.test(path) || behind(path) || (isLink(path) && !/^l/.test(name)))) seen.push(name + ' ' + path); };
  const watched = (name, from) => Object.assign((path, ...rest) => { note(name, path); return from(path, ...rest); }, from);
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'writeFileSync', 'existsSync', 'realpathSync', 'readdirSync', 'openSync', 'mkdirSync']) {
    real[name] = fs[name]; fs[name] = watched(name, real[name]); if (real[name].native) fs[name].native = watched(name, real[name].native);
  }
  for (const name of ['lstat', 'open', 'readdir']) { promises[name] = fs.promises[name]; fs.promises[name] = watched(name, promises[name]); }
  real.readlinkSync = fs.readlinkSync; fs.readlinkSync = (path, ...rest) => (isLink(path) ? away : real.readlinkSync(path, ...rest));
  syncBuiltinESMExports(); t.after(() => { Object.assign(fs, real); Object.assign(fs.promises, promises); syncBuiltinESMExports(); });
  return { seen, link(path) { symlinkSync(folder(), path, 'junction'); links.add(slashes(path)); seen.length = 0; } };
}

test('AC-CHAT-07 AC-STU-07 security a path through a link that leads away is refused in the chat, in a proposal and as package.json', async (t) => {
  const s = watch(t), root = folder(); writeFileSync(join(root, 'a.txt'), 'x'); s.link(join(root, 'docs')); s.link(join(root, 'package.json'));
  for (const path of ['docs', 'docs/a.txt', 'docs/deep/new.txt', 'package.json']) {
    assert.throws(() => safeFile(root, path), /permission_denied/, path); assert.throws(() => assertShareable(root, ['a.txt', path]), /permission_denied/, path);
    assert.deepEqual(namedFiles(root, 'xem ' + path + ' và a.txt').files, [{ path: 'a.txt', content: 'x' }], path);
  }
  assert.equal(await gateDependencies(root), null); assert.deepEqual(s.seen, []);
  clearTemporary({ root, temporary: [join(root, 'docs', '.studio-' + randomUUID())] }); assert.deepEqual(s.seen, []);
});

test('AC-CHAT-07 security real links to the network and to a pipe are refused at once', (t) => {
  const root = folder(), targets = { net: ['\\\\127.0.0.1\\studio-none', 'dir'], pipe: ['\\\\.\\pipe\\studio-none', 'file'], chain: ['net', 'dir'] };
  try { for (const [name, [target, type]] of Object.entries(targets)) symlinkSync(target, join(root, name), type); } catch (error) {
    // The test above covers the same without the right to make such links.
    if (error.code === 'EPERM') return t.diagnostic('Tài khoản này không tạo được liên kết thật.'); throw error;
  }
  for (const path of ['net/a.txt', 'net', 'pipe', 'chain/a.txt']) {
    const from = performance.now(); assert.throws(() => safeFile(root, path), /permission_denied/, path); assert.deepEqual(namedFiles(root, path).files, []);
    assert.ok(performance.now() - from < 200, path);
  }
  mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src', 'b.txt'), 'x'); symlinkSync(join(root, 'src'), join(root, 'inner'), 'junction');
  assert.equal(safeFile(root, 'inner/b.txt'), join(root, 'inner', 'b.txt'), 'a link inside the project is followed as before');
});

test('AC-STU-07 AC-DESK-04 security documents behind a link that leads away are never read, not even after reopening', async (t) => {
  const w = watch(t), swap = (s) => { const root = realpathSync(s.path); renameSync(join(root, '.team'), join(s.directory, 'team-' + randomUUID())); w.link(join(root, '.team')); };
  const waiting = host(); await waiting.to('start'); waiting.reopen(() => swap(waiting));
  const now = await waiting.status(); assert.ok((await waiting.approve(now)).error); assert.deepEqual(w.seen, []);
  const back = host(), first = await back.to('start'), again = await back.revise(first); assert.equal(again.stage, 'spec', JSON.stringify(again));
  swap(back); assert.ok((await back.revise(again, 'Đổi nữa')).error); assert.deepEqual(w.seen, []);
});

test('AC-STU-07 security a result file the code under test replaced by a link that leads away is not read', async (t) => {
  const options = liveSetup(), ctx = context();
  writeFileSync(join(options.root, 'link.mjs'), "import { symlinkSync } from 'node:fs'; import { tmpdir } from 'node:os'; symlinkSync(tmpdir(), '.team/junit.xml', 'junction');");
  withTestCommand(options, 'node link.mjs');
  const flow = createWorkflow(options), gate = await toGate(flow, ctx), w = watch(t);
  const failed = await flow.command({ action: 'approve', projectId: 'p', approvalId: gate.approvalId, decision: 'approve' }, ctx);
  assert.equal(failed.error, 'gate_config_invalid', JSON.stringify(failed));
  // Before the run Studio looks for an old result under the same name; that one is its own copy.
  assert.deepEqual(w.seen.filter((call) => !call.startsWith('existsSync')), []); assert.ok(w.seen.length <= 1, w.seen.join());
});
