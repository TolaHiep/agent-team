import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { copyFile, open, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { breathe } from './pace.mjs';
import { boss } from './public/roster.mjs';
import { keyFile, maskSecrets, privateFile, shortText, templateFile } from './redact.mjs';

const refuse = (help) => { throw Object.assign(new Error('gate_dependencies'), { help }); };
const some = (names) => names.slice(0, 5).map((name) => shortText(name, 80)).join(', ') + (names.length > 5 ? ` và ${names.length - 5} mục khác` : '');
// Packages that hold a program for one system, such as @esbuild/win32-x64 or turbo-windows-64.
const windowsPackage = /(^|-)(?:win32|windows)-(?:x64|x86|arm64|ia32|amd64|64|32)(?=-|$)/i;
const packageOf = (path) => [...path.matchAll(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/g)].at(-1)?.[1] ?? path;

function declared(root) {
  try {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(nearby(join(root, 'package.json')), 'utf8'));
    return Object.keys({ ...dependencies, ...devDependencies });
  } catch { return []; } // No package.json, or one npm cannot read either.
}
async function magic(file) {
  const handle = await open(file, 'r');
  try { const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4); return buffer.toString('latin1', 0, bytesRead); } finally { await handle.close(); }
}
async function scan(folder) {
  const links = [], windows = new Set(), linux = new Set();
  const real = (path) => { try { return realpathSync.native(nearby(path)); } catch { return ''; } };
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true }), names = entries.map(({ name }) => name);
    for (const entry of entries) {
      await breathe();
      const { name } = entry, path = join(dir, name), rel = 'node_modules/' + relative(folder, path).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) {
        // Links made on Windows hold a Windows path, which the container cannot follow. Elsewhere npm links inside the folder.
        const inside = relative(folder, real(path));
        if (process.platform === 'win32' || !inside || inside.startsWith('..')) links.push(rel.slice('node_modules/'.length));
      } else if (entry.isDirectory()) {
        const other = name.match(windowsPackage);
        if (!other || !/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/.test(rel)) await walk(path);
        else if (!names.some((item) => item.startsWith(name.slice(0, other.index) + other[1] + 'linux'))) windows.add(packageOf(rel));
      } else if (/\.node$/i.test(name)) {
        const start = await magic(path);
        if (start.startsWith('MZ')) windows.add(packageOf(rel)); else if (start === '\x7fELF') linux.add(packageOf(rel));
      } else if (/\/\.bin\/[^/]+\.exe$/i.test(rel) && !names.includes(name.slice(0, -4))) windows.add('.bin/' + name);
    }
  }
  await walk(folder);
  return { links, windows: [...windows].filter((name) => !linux.has(name)) };
}

// The gate installs nothing, so the packages of a project are the ones already in its node_modules. Returns that folder, null
// for a project without packages, and refuses what is known not to work in the Linux container. `host`: the gate runs on this
// computer, where the packages work as they are.
// ponytail: only the node_modules next to the package.json of the project; a nested one needs a mount of its own.
export async function gateDependencies(root, { host = false } = {}) {
  const names = declared(root), folder = join(root, 'node_modules');
  let stat;
  try { stat = lstatSync(folder); } catch { /* Not there. */ }
  if (!stat) return names.length ? refuse(`Dự án khai báo ${names.length} thư viện npm nhưng chưa có node_modules nên gate không chạy được. ${boss} chạy npm install trong thư mục dự án rồi thử lại.`) : null;
  const own = join(realpathSync.native(root), 'node_modules');
  const same = () => !lstatSync(folder).isSymbolicLink() && realpathSync.native(folder) === own;
  const linked = () => refuse(`node_modules là liên kết nên không đưa vào gate được. ${boss} cài thư viện thẳng trong thư mục dự án (npm install) rồi thử lại.`);
  if (!stat.isDirectory() || !same()) linked();
  const missing = names.filter((name) => { try { return !existsSync(nearby(join(folder, name))); } catch { return false; } }); // A link that leads away is named below.
  if (missing.length) refuse(`node_modules còn thiếu thư viện đã khai báo: ${some(missing)}. ${boss} chạy npm install trong thư mục dự án rồi thử lại.`);
  if (host) return own;
  const { links, windows } = await scan(folder);
  if (links.length) refuse(`node_modules có liên kết mà container kiểm định không mở được: ${some(links)}. ${boss} cài lại bằng npm install (với pnpm: pnpm install --node-linker=hoisted) rồi thử lại.`);
  if (windows.length) refuse(`Gate chạy trong container Linux, không chạy được thư viện chỉ có bản Windows: ${some(windows)}. ${boss} cài thêm bản Linux của các gói này vào node_modules hoặc thay thư viện rồi thử lại.`);
  if (!same()) linked(); // Looking through a large folder takes time.
  return own;
}

// The packages of a project for a copy of it on this computer: a folder of its own that leads to each package. A test that
// empties node_modules or keeps a cache there does so in the copy. ponytail: a package itself is the real one, so a test that
// writes into it changes the project; copying hundreds of megabytes for every gate would prevent that.
export function linkPackages({ root, packages, copy }) {
  const link = (target, path) => symlinkSync(target, path, 'junction');
  function fill(from, to) {
    mkdirSync(to);
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const { name } = entry, source = join(from, name), target = join(to, name);
      if (/^\.(?:cache|vite.*)$/.test(name)) continue;
      if (entry.isSymbolicLink()) {
        // A package of the project itself (workspaces, or the project as file:.) is tested as it is in the copy.
        let real;
        try { real = realpathSync.native(nearby(source)); } catch { refuse(`node_modules có liên kết không mở được: ${some([name])}. ${boss} cài lại thư viện rồi thử lại.`); }
        const own = relative(dirname(packages), real), inside = !own.startsWith('..') && !isAbsolute(own) && !/^node_modules(?:[\\/]|$)/i.test(own);
        link(inside ? join(copy, own) : real, target);
      } else if (!entry.isDirectory()) copyFileSync(source, target);
      else if (name === '.bin') cpSync(source, target, { recursive: true });
      else if (name.startsWith('@')) fill(source, target);
      else link(source, target);
    }
  }
  fill(packages, join(copy, 'node_modules'));
}
// Removes a folder of the gate. Every link in it is taken away first, so nothing behind one is ever looked at; one that cannot
// be taken away leaves the rest of the folder where it is.
export function removeCopy(folder) {
  const unlink = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isSymbolicLink()) unlinkSync(join(dir, entry.name)); else if (entry.isDirectory()) unlink(join(dir, entry.name));
  };
  if (lstatSync(folder).isSymbolicLink()) return;
  unlink(folder);
  rmSync(folder, { recursive: true, maxRetries: 10, retryDelay: 100 }); // Windows holds files of a program that just ended.
}

// True when a path written inside a repository leads to the network or a device from a folder on this computer.
export const leadsAway = (dir, target) => (/^[\\/]{2}/.test(resolve(dir, target)) || /^[\\/]\?\?[\\/]/.test(target)) && !/^[\\/]{2}/.test(dir);
// The place a path leads to, following every link on the way by hand: one that leads to the network or a device is refused
// before anything looks behind it, because looking alone would connect there.
export function nearby(path) {
  let { root: at } = parse(resolve(path)), rest = resolve(path).slice(at.length).split(sep).filter(Boolean);
  for (let links = 0; rest.length;) {
    const next = join(at, rest.shift());
    if (!lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()) { at = next; continue; }
    const target = readlinkSync(next);
    if (leadsAway(at, target) || ++links > 40) throw Object.assign(new Error('permission_denied'), { away: target });
    const full = resolve(at, target);
    at = parse(full).root; rest = [...full.slice(at.length).split(sep).filter(Boolean), ...rest];
  }
  return at;
}
const typeOf = (path) => lstatSync(path, { throwIfNoEntry: false });
// The nearest repository at or above a folder: { top, dir }, where dir holds its index and is null when it cannot be trusted.
// A .git file may only lead into the repository around it (submodule) or to a worktree entry that names this very file.
function repositoryAt(folder) {
  const entry = join(folder, '.git'), stat = typeOf(entry), parent = dirname(folder);
  if (!stat) return parent === folder ? null : repositoryAt(parent);
  if (stat.isDirectory()) return { top: folder, dir: typeOf(join(entry, 'HEAD')) ? entry : null };
  const target = stat.isFile() && stat.size < 4096 && /^gitdir: (.+?)\s*$/.exec(readFileSync(entry, 'utf8'))?.[1];
  if (!target || leadsAway(folder, target)) return { top: folder, dir: null };
  const dir = resolve(folder, target), around = parent === folder ? null : repositoryAt(parent)?.dir, inside = around && relative(around, dir);
  try { nearby(dir); } catch { return { top: folder, dir: null }; }
  let known = Boolean(inside) && !inside.startsWith('..') && !isAbsolute(inside);
  if (!known) try {
    const back = readFileSync(nearby(join(dir, 'gitdir')), 'utf8').trim();
    known = !leadsAway(dir, back) && relative(realpathSync.native(entry), realpathSync.native(nearby(resolve(dir, back)))) === '';
  } catch { /* No entry of a worktree. */ }
  return { top: folder, dir: known && typeOf(dir)?.isDirectory() ? dir : null };
}
// Path and blob ids of everything a repository tracks. Git only gets a copy of the index in an empty repository made here: the
// configuration, hooks, filters, objects and remotes of the project are never read, so they cannot make Git run or fetch anything.
const maxIndex = 64 * 1024 * 1024; // The files of the index and what Git lists from them; 400,000 files need about 45 MB.
async function readIndex(dir, temp) {
  const own = mkdtempSync(join(temp, 'index-')), parts = readdirSync(dir).filter((name) => /^(?:index|sharedindex\.[0-9a-f]+)$/.test(name));
  if (!parts.includes('index')) return new Map(); // Nothing was ever added.
  const stats = parts.map((name) => typeOf(join(dir, name)));
  if (stats.some((stat) => !stat?.isFile()) || stats.reduce((sum, { size }) => sum + size, 0) > maxIndex) throw new Error('operation_failed');
  for (const name of parts) await copyFile(join(dir, name), join(own, name));
  for (const name of ['objects', 'refs', 'none']) mkdirSync(join(own, name));
  writeFileSync(join(own, 'HEAD'), 'ref: refs/heads/none\n');
  const env = { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '', HOME: own, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(own, 'none', 'config'),
    GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  const list = async (format) => {
    writeFileSync(join(own, 'config'), `[core]\n\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = ${format}\n`);
    // `cwd` is a folder of Studio, because Windows looks for the program there first.
    const { stdout } = await promisify(execFile)('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + join(own, 'none'), '--git-dir=' + own, '--work-tree=' + join(own, 'none'), 'ls-files', '--sparse', '-s', '-z'],
      { cwd: own, env, encoding: 'utf8', timeout: 10000, maxBuffer: maxIndex, windowsHide: true });
    return stdout;
  };
  const entries = new Map(), text = await list('sha1').catch(() => list('sha256'));
  for (let from = 0, end, count = 0; (end = text.indexOf('\0', from)) >= 0; from = end + 1) {
    if (++count % 256 === 0) await breathe();
    const [, id, path] = /^100\d{3} ([0-9a-f]{40,64}) \d\t(.+)$/s.exec(text.slice(from, end)) ?? [];
    if (!id) continue;
    const known = entries.get(same(path));
    if (known) known.push(id); else entries.set(same(path), [id]);
  }
  return entries;
}
const same = (path) => (process.platform === 'win32' ? path.toLowerCase() : path);
// Compared here and not by Git, which would run the filters of the repository. Line ends may be those of a Windows checkout.
function committed(file, ids) {
  const content = readFileSync(file);
  return [content, Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')].some((bytes) =>
    ids.includes(createHash(ids[0].length === 40 ? 'sha1' : 'sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')));
}
// The code under test can read the whole copy and carry what it reads out in the names of its tests. So of the private files
// only those stay that are part of the source: unchanged ones Git tracks, and changed ones that are code. The values in
// templates are hidden. Returns the names of the files left out, of those among them whose repository could not be read, and of
// the templates changed.
export async function removeKeys(root, copy) {
  const files = [];
  for (const name of await readdir(copy, { recursive: true })) {
    await breathe();
    const path = name.replaceAll('\\', '/');
    if ((privateFile(path) || templateFile(path)) && typeOf(join(copy, path)).isFile()) files.push(path);
  }
  const top = resolve(root), indexes = new Map(), left = [], unread = [], masked = [];
  const slashed = (from, to) => same(relative(from, to).replaceAll('\\', '/'));
  // The index of a repository and whether it tracks anything in the project; null when Git gave no answer.
  async function read({ top: owner, dir }) {
    const index = await readIndex(dir, dirname(copy)), project = slashed(owner, top), prefix = !project || project.startsWith('..') ? '' : project + '/';
    let count = 0;
    for (const name of index.keys()) {
      if (name.startsWith(prefix)) return { index, tracks: true };
      if (++count % 256 === 0) await breathe();
    }
    return { index, tracks: false };
  }
  async function stays(path) {
    const file = join(top, path), repository = repositoryAt(dirname(file));
    if (!repository) return !keyFile(path);
    if (!repository.dir) { unread.push(path); return false; }
    if (!indexes.has(repository.top)) indexes.set(repository.top, await read(repository).catch(() => null));
    const known = indexes.get(repository.top);
    if (!known) { unread.push(path); return false; }
    const ids = known.index.get(slashed(repository.top, file));
    if (ids) return committed(join(copy, path), ids) || !keyFile(path);
    // A folder the repository knows nothing about is like one without Git.
    return !known.tracks && !keyFile(path);
  }
  for (const path of files) {
    await breathe();
    const target = join(copy, path);
    if (privateFile(path) && !await stays(path)) { unlinkSync(target); left.push(path); continue; }
    if (!templateFile(path)) continue;
    const text = readFileSync(target, 'utf8'), shown = maskSecrets(text);
    if (shown !== text) { writeFileSync(target, shown); masked.push(path); }
  }
  return { left, unread, masked };
}
export function keysHelp({ left, unread, masked }) {
  const others = left.filter((path) => !unread.includes(path));
  return [
    unread.length && `Studio không đọc được git của dự án nên đã bỏ khỏi bản sao để kiểm định mọi tệp có tên giống tệp chứa khoá, kể cả tệp đang được git theo dõi: ${some(unread)}. Test cần tệp này sẽ trượt. ${boss} kiểm tra git status chạy được trong dự án; Studio chưa đọc được dự án tạo bằng --separate-git-dir.`,
    others.length && `Bản sao để kiểm định không có các tệp có thể chứa khoá: ${some(others)}. Test cần tệp này sẽ trượt; hãy cho test dùng giá trị giả.`,
    masked.length && `Giá trị giống khoá trong ${some(masked)} đã được che ở bản sao, nên test so nội dung tệp này có thể trượt.`].filter(Boolean).join(' ');
}
