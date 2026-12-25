// Which key files the copy for the gate keeps, and that a hostile repository gets nothing run, fetched or read for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gateDependencies, keysHelp, removeKeys } from '../../tools/studio/gate-deps.mjs';
import { host, fs, syncBuiltinESMExports } from './approvals-kit.mjs';

const put = (root, files) => { for (const [path, content] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); } };
const folder = (files = {}) => { const root = join(mkdtempSync(join(tmpdir(), 'studio-copy-')), 'dự án'); mkdirSync(root); put(root, files); return root; };
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'protocol.file.allow=always', '-c', 'core.autocrlf=false', '-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const repo = (files, ...init) => { const root = folder(files); git(root, 'init', '-q', ...init); git(root, 'add', '.'); git(root, 'commit', '-qm', 'x'); return root; };
// The files left in the copy, without .git, and what the gate says about them.
async function gate(root) {
  const copy = join(mkdtempSync(join(tmpdir(), 'studio-gate-')), 'project');
  cpSync(root, copy, { recursive: true, filter: (path) => basename(path) !== '.git' });
  const result = await removeKeys(root, copy);
  const files = readdirSync(copy, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name).slice(copy.length + 1).replaceAll('\\', '/')).sort();
  return { files, ...result, read: (path) => readFileSync(join(copy, path), 'utf8') };
}
const mixed = { '.env': 'A=\nB=\n', 'src/credentials.ts': 'a\nb\n', 'app.js': '1' };

test('AC-STU-07 AC-CHAT-07 a tracked key file stays only as it was committed, tracked source stays with its changes, the rest leaves', async () => {
  for (const format of ['sha1', 'sha256']) {
    const root = repo(mixed, '--object-format=' + format), all = ['.env', 'app.js', 'src/credentials.ts'];
    assert.deepEqual((await gate(root)).files, all, format);
    put(root, { '.env': 'A=\r\nB=\r\n' }); assert.deepEqual((await gate(root)).files, all, 'line ends of a checkout on Windows');
    put(root, { '.env': 'A=that\nB=\n', 'src/credentials.ts': 'đã sửa', 'src/secrets.ts': 'mới', 'local/secrets.json': '{}' });
    const { files, left } = await gate(root);
    assert.deepEqual(files, ['app.js', 'src/credentials.ts'], format); assert.deepEqual(left.sort(), ['.env', 'local/secrets.json', 'src/secrets.ts']);
  }
});

test('AC-STU-07 AC-CHAT-07 local settings of tools leave the copy, and a template arrives with its values hidden', async () => {
  const root = repo({ 'app.js': '1', '.gitignore': '.claude/\n', '.env.example': 'PORT=1\nAPI_KEY=that-gia-tri-1\n', '.env.sample': 'PORT=1\n' });
  put(root, { '.claude/settings.local.json': '{}', '.mcp.json': '{}', '.yarnrc.yml': 'x', 'local.settings.json': '{}', '.dev.vars': 'x' });
  const result = await gate(root);
  assert.deepEqual(result.files, ['.env.example', '.env.sample', '.gitignore', 'app.js']);
  assert.equal(result.read('.env.example'), 'PORT=1\nAPI_KEY=[đã ẩn]\n'); assert.deepEqual(result.masked, ['.env.example']);
  assert.match(readFileSync(join(root, '.env.example'), 'utf8'), /that-gia-tri/);
});

test('AC-STU-07 AC-CHAT-07 submodules, nested repositories, worktrees and folders without tracked files each follow their own index', async () => {
  const inner = repo({ 'src/credentials.ts': 'x', 'site.key': 'x' }), root = repo(mixed);
  git(root, 'submodule', 'add', '-q', inner, 'libs/sub'); put(root, { 'libs/sub/.env': 'A=1' });
  const nested = repo({ 'secret.ts': 'x' }); cpSync(nested, join(root, 'nested'), { recursive: true }); put(root, { 'nested/credentials.ts': 'x' });
  const expected = ['.env', '.gitmodules', 'app.js', 'libs/sub/site.key', 'libs/sub/src/credentials.ts', 'nested/secret.ts', 'src/credentials.ts'];
  assert.deepEqual((await gate(root)).files, expected);
  assert.deepEqual((await gate(join(root, 'libs', 'sub'))).files, ['site.key', 'src/credentials.ts'], 'a submodule opened as the project');
  const tree = join(dirname(root), 'cây'); git(root, 'worktree', 'add', '-q', tree); put(tree, { 'new.key': 'x' });
  assert.deepEqual((await gate(tree)).files, ['.env', 'app.js', 'src/credentials.ts']);
  // Inside a repository that knows nothing of the folder it is the same as without Git.
  put(root, { '.gitignore': 'out/\n', 'out/app/src/credentials.ts': 'x', 'out/app/.env': 'A=1', 'src/deep/.env': 'A=1' });
  assert.deepEqual((await gate(join(root, 'out', 'app'))).files, ['src/credentials.ts']);
  assert.deepEqual((await gate(join(root, 'src'))).files, ['credentials.ts']);
  git(root, 'update-index', '--split-index'); assert.deepEqual((await gate(join(root, 'src'))).files, ['credentials.ts'], 'an index in two parts');
});

test('AC-STU-07 PoC a hostile repository runs no command, reaches no network and is not read elsewhere', async (t) => {
  const marker = join(mkdtempSync(join(tmpdir(), 'studio-mark-')), 'ran').replaceAll('\\', '/'), command = `echo x > '${marker}'; false #`;
  const other = repo({ '.env': 'A=1', 'src/credentials.ts': 'x' }), config = (root) => (...pairs) => { for (const [key, value] of pairs) git(root, 'config', key, value); };
  const hostile = {
    'partial clone'(root) {
      config(root)(['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', '.'], ['remote.origin.promisor', 'true'], ['remote.origin.uploadpack', command]);
      git(root, 'update-index', '--skip-worktree', '.gitignore'); const oid = git(root, 'rev-parse', ':.gitignore').trim();
      rmSync(join(root, '.gitignore')); rmSync(join(root, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    },
    'clean filter'(root) { config(root)(['filter.x.clean', command], ['filter.x.smudge', command], ['filter.x.process', command], ['filter.x.required', 'true']); put(root, { '.gitattributes': '* filter=x\n', '.git/info/attributes': '* filter=x\n' }); },
    'include.path'(root) { put(root, { '.git/more': `[core]\n\tfsmonitor = "${command}"\n\tsshCommand = "${command}"\n` }); config(root)(['include.path', 'more'], ['include.path', '//127.0.0.1/none/config']); },
    'core.worktree'(root) { config(root)(['core.worktree', other]); },
    'core.sshCommand and fsmonitor'(root) { config(root)(['remote.origin.url', 'ssh://127.0.0.1:1/x'], ['core.sshCommand', command], ['core.fsmonitor', command], ['core.hooksPath', dirname(marker)]); put(dirname(marker), { 'post-index-change': '#!/bin/sh\n' + command }); },
    commondir(root) { put(root, { '.git/commondir': '//127.0.0.1/none' }); },
  };
  for (const [name, change] of Object.entries(hostile)) {
    const root = repo({ ...mixed, '.gitignore': 'x\n' }); change(root); put(root, { 'new.key': 'x' });
    const { left } = await gate(root);
    assert.equal(existsSync(marker), false, name + ' ran a command'); assert.deepEqual(left, ['new.key'], name);
  }
  const pointers = { 'another repository': join(other, '.git'), relative: '../' + basename(dirname(other)), network: '//127.0.0.1/none/.git', 'network, backslashes': '\\\\127.0.0.1\\none\\.git', device: '\\\\?\\UNC\\127.0.0.1\\none\\.git', pipe: '\\\\.\\pipe\\x' };
  const seen = [], real = {};
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'existsSync', 'realpathSync', 'copyFileSync', 'readdirSync', 'openSync']) {
    real[name] = fs[name]; fs[name] = Object.assign((path, ...rest) => { seen.push(String(path)); return real[name](path, ...rest); }, real[name]);
  }
  syncBuiltinESMExports(); t.after(() => { Object.assign(fs, real); syncBuiltinESMExports(); });
  for (const [name, target] of Object.entries(pointers)) {
    seen.length = 0;
    const root = folder({ ...mixed, '.git': 'gitdir: ' + target + '\n' }), { files } = await gate(root);
    assert.deepEqual(files, ['app.js'], name);
    // The whole way from the request to the approval looks at .git as well.
    const s = host(undefined, { files: { 'app.js': '1' } }); writeFileSync(join(s.path, '.git'), 'gitdir: ' + target + '\n');
    assert.equal((await s.to('spec')).status, 'approval_required', name);
    assert.deepEqual(seen.filter((path) => /^[\\/]{2}/.test(path) || path.startsWith(join(other, '.git', 'index'))), [], name);
  }
  const s = host(undefined, { files: { 'app.js': '1', '.git/HEAD': 'ref: refs/heads/x\n', '.git/commondir': '//127.0.0.1/none\n' } }); seen.length = 0;
  assert.equal((await s.to('spec')).status, 'approval_required'); assert.deepEqual(seen.filter((path) => /^[\\/]{2}/.test(path)), [], 'commondir');
  // A folder that is only a link to the repository of another project.
  const root = folder(mixed); symlinkSync(join(other, '.git'), join(root, '.git'), 'junction');
  assert.deepEqual((await gate(root)).files, ['app.js']);
});

test('AC-STU-07 AC-STU-04 when Git of the project cannot be read, the words say that tracked files are gone too and why', async () => {
  const separate = folder(mixed); git(separate, 'init', '-q', '--separate-git-dir=' + join(dirname(separate), 'kho')); git(separate, 'add', '.'); git(separate, 'commit', '-qm', 'x');
  const broken = repo(mixed); put(broken, { '.git/index': 'hỏng' });
  for (const root of [separate, broken]) {
    const result = await gate(root); assert.deepEqual(result.files, ['app.js']);
    const help = keysHelp(result);
    assert.match(help, /không đọc được git của dự án[^.]*cả tệp đang được git theo dõi[^]*src\/credentials\.ts/); assert.doesNotMatch(help, /giá trị giả/);
  }
  // A project whose Git answers keeps the words it had.
  const plain = repo(mixed); put(plain, { 'new.key': 'x' });
  const help = keysHelp(await gate(plain)); assert.match(help, /new\.key[^]*giá trị giả/); assert.doesNotMatch(help, /không đọc được git/);
});

test('AC-STU-07 AC-CHAT-07 filled in key files of any format and changed or unknown settings of tools leave the copy, committed ones stay', async () => {
  const files = { 'app.js': '1', '.streamlit/secrets.toml': 'a = ""', 'conf/credentials.ini': 'a=', 'conf/secrets.properties': 'a=', '.claude/settings.json': '{}', '.codex/config.toml': 'model = "x"', 'src/credentials.ts': 'x' };
  const root = repo(files), all = Object.keys(files).sort();
  assert.deepEqual((await gate(root)).files, all);
  put(root, Object.fromEntries(all.map((path) => [path, 'đã điền'])));
  assert.deepEqual((await gate(root)).files, ['app.js', 'src/credentials.ts']);
  assert.deepEqual((await gate(folder(files))).files, ['app.js', 'src/credentials.ts'], 'without Git');
  const untracked = repo({ 'app.js': '1' }); put(untracked, files); assert.deepEqual((await gate(untracked)).files, ['app.js']);
});

test('AC-STU-07 AC-CHAT-07 an index above the limit is not even copied and counts as unreadable', async () => {
  const root = repo(mixed); truncateSync(join(root, '.git/index'), 64 * 1024 * 1024 + 1);
  const copied = watchCopies(), { files, unread } = await gate(root);
  assert.deepEqual(files, ['app.js']); assert.deepEqual(unread.sort(), ['.env', 'src/credentials.ts']); assert.deepEqual(copied(), []);
});
function watchCopies() {
  const real = { copyFileSync: fs.copyFileSync, copyFile: fs.promises.copyFile }, seen = [];
  fs.copyFileSync = (from, ...rest) => { seen.push(String(from)); return real.copyFileSync(from, ...rest); };
  fs.promises.copyFile = (from, ...rest) => { seen.push(String(from)); return real.copyFile(from, ...rest); };
  syncBuiltinESMExports();
  return () => { fs.copyFileSync = real.copyFileSync; fs.promises.copyFile = real.copyFile; syncBuiltinESMExports(); return seen.filter((path) => /[\\/]\.git[\\/]/.test(path)); };
}

test('AC-STU-07 security a link that leads to the network, a device or a pipe is recognised without looking behind it', async (t) => {
  // Links to the network need special rights on Windows, so a junction stands there and only its target is reported differently.
  const real = {}, seen = [], links = new Map(), below = (path) => [...links.keys()].some((link) => String(path).toLowerCase().startsWith(link.toLowerCase() + '\\'));
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'existsSync', 'realpathSync', 'copyFileSync', 'readdirSync', 'openSync']) {
    real[name] = fs[name]; const watched = (from) => (path, ...rest) => { seen.push(String(path)); return from(path, ...rest); };
    fs[name] = Object.assign(watched(real[name]), real[name]); if (real[name].native) fs[name].native = watched(real[name].native);
  }
  real.readlinkSync = fs.readlinkSync; fs.readlinkSync = (path, ...rest) => links.get(String(path)) ?? real.readlinkSync(path, ...rest);
  syncBuiltinESMExports(); t.after(() => { Object.assign(fs, real); syncBuiltinESMExports(); });
  const touched = () => seen.filter((path) => below(path) || /^[\\/]{2}/.test(path));
  const link = (path, target) => { const place = join(tmpdir(), 'studio-behind-' + links.size + '-' + process.pid); mkdirSync(join(place, 'x'), { recursive: true }); mkdirSync(dirname(path), { recursive: true }); symlinkSync(place, path, 'junction'); links.set(path, target); };
  for (const target of ['\\\\127.0.0.1\\none\\', '//127.0.0.1/none', '\\\\?\\UNC\\127.0.0.1\\none', '\\??\\pipe\\x', '\\\\.\\pipe\\x']) for (const place of ['.git', '.git/hooks', '.git/worktrees']) {
    const s = host(undefined, { files: { 'app.js': '1', ...(place === '.git' ? {} : { '.git/HEAD': 'ref: refs/heads/x\n' }), ...(place === '.git/worktrees' ? { '.git/commondir': 'worktrees/x\n' } : {}) } });
    link(join(realpathSync(s.path), place), target); seen.length = 0;
    const now = await s.to('spec'); assert.deepEqual([now.status, touched()], ['approval_required', []], place + ' ' + target);
    // Another target is a change of the controls.
    links.set([...links.keys()].at(-1), target + 'other');
    if (place !== '.git/worktrees') assert.match((await s.revise(now)).help ?? '', /\.git/, place);
  }
  // A .git file may point at such a link inside a folder the snapshot leaves out.
  const root = folder({ ...mixed, '.git': 'gitdir: .state/away/x\n' }); link(join(root, '.state', 'away'), '\\\\127.0.0.1\\none\\'); seen.length = 0;
  const copy = join(dirname(root), 'copy'); mkdirSync(copy); put(copy, mixed);
  assert.deepEqual((await removeKeys(root, copy)).left.sort(), ['.env', 'src/credentials.ts']); assert.deepEqual(touched(), []);
  const packages = folder({ 'package.json': JSON.stringify({ dependencies: { mot: '1' } }), 'node_modules/hai/index.js': '' }); link(join(packages, 'node_modules', 'mot'), '\\\\127.0.0.1\\none\\'); seen.length = 0;
  await assert.rejects(gateDependencies(packages), (error) => /liên kết.*mot/.test(error.help)); assert.deepEqual(touched(), []);
  // Links on this computer are still followed.
  const s = host(undefined, { files: { 'app.js': '1' } }), other = repo(mixed); symlinkSync(join(other, '.git'), join(s.path, '.git'), 'junction');
  const now = await s.to('spec'); put(other, { '.git/hooks/pre-commit': 'x' }); assert.match((await s.revise(now)).help ?? '', /\.git\/hooks/);
});
