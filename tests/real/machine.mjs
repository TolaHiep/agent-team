// What the real run must leave alone on this computer, read before and after it and never changed. Links are written down and
// not followed (Windows keeps junctions nobody may open in every profile), and a path that cannot be read is named, so it
// neither ends the run nor goes missing in silence.
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sha256 } from './live-kit.mjs';

const unreadable = (error) => 'không đọc được: ' + (error.code ?? 'lỗi');
const attempt = (read) => { try { return read(); } catch (error) { return unreadable(error); } };
// Every entry that is not a plain folder, as [path, note]. The note tells of a link or an unreadable path; a file has none.
export function walk(root) {
  const rows = [];
  (function look(dir) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') rows.push([dir, unreadable(error)]); return; }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) rows.push([path, attempt(() => 'liên kết tới ' + readlinkSync(path))]);
      else if (entry.isDirectory()) look(path); else rows.push([path]);
    }
  })(root);
  return rows;
}
const slashed = (from, path) => relative(from, path).replaceAll('\\', '/');
const stats = (file) => { const { size, mtimeMs } = lstatSync(file); return [size, mtimeMs]; };
// Written by Windows, the graphics driver or a tool itself whenever a tool runs. Only what is named here may change unnamed.
const caches = /^agy\/AppData\/Local(?:Low)?\/(?:Microsoft\/Windows\/(?:INetCache|INetCookies|History|WebCache|Caches|Explorer|Temporary Internet Files)|NVIDIA|D3DSCache|Temp|CrashDumps)(?:\/|$)|^agy\/\.gemini\/antigravity-cli\/(?:(?:log|cache|updater|builtin)\/|cli\.log$|last_check\.timestamp$|conversation_summaries\.db)|^codex\/tmp\//;
const agyFiles = ['settings.json', 'trustedFolders.json', 'trusted_hooks.json', 'GEMINI.md', 'antigravity-cli/settings.json', 'config/config.json', 'config/mcp_config.json'];
// The Stop hook of the session that runs this script may count a round meanwhile; a leak of Studio would change other fields.
const session = (file) => { const text = readFileSync(file); try { const { rounds, pid, ...rest } = JSON.parse(text); return sha256(JSON.stringify(rest)); } catch { return sha256(text); } };

// areas: digests that have to be the same afterwards. files: size and time of what lies in the sign-in folders; those are not
// opened, because they may hold a sign-in. unread: what is missing in both.
export function machine(home, workshop) {
  const state = join(home, '.agent-studio'), auth = join(state, 'control', 'auth'), unread = new Set();
  const value = (root, [path, note], read) => {
    const found = note ?? attempt(() => read(path));
    if (typeof found === 'string' && found.startsWith('không đọc được')) unread.add(slashed(root, path) + ' ' + found);
    return found;
  };
  const digest = (root, rows, read = (file) => sha256(readFileSync(file))) => sha256(JSON.stringify(rows.map((row) => [slashed(root, row[0]), value(root, row, read)])));
  const present = (...files) => files.filter((file) => lstatSync(file, { throwIfNoEntry: false })).map((file) => [file]);
  const inAuth = (path) => !slashed(auth, path).startsWith('..');
  const signedIn = present(join(auth, 'agy/.gemini/antigravity-unified-session'), join(auth, 'agy/.gemini/oauth_creds.json'), join(home, '.codex/auth.json'), join(home, '.claude/.credentials.json'));
  const files = Object.fromEntries([...walk(auth), ...signedIn.filter(([path]) => !inAuth(path))].map((row) => [slashed(inAuth(row[0]) ? auth : home, row[0]), String(value(home, row, stats))]));
  return {
    areas: {
      studio: digest(home, walk(state).filter(([path]) => !inAuth(path))),
      codexConfig: digest(home, present(join(home, '.codex/config.toml'))),
      agyConfig: digest(home, [home, join(auth, 'agy')].flatMap((root) => present(...agyFiles.map((name) => join(root, '.gemini', name))))),
      claudeSettings: digest(home, present(join(home, '.claude/settings.json')), stats),
      workshopState: digest(workshop, walk(join(workshop, '.state')), session),
      signIn: digest(home, signedIn, () => 'có'), // A tool may renew its sign-in; losing it is a sign-out.
    },
    files, unread: [...unread].sort(),
  };
}
// For the evidence. A renewed sign-in is named and not judged; a cache is only counted.
export function machineChange(before, after) {
  const changed = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].filter((name) => before.files[name] !== after.files[name]).sort();
  return { before: before.areas, after: after.areas, signInFilesChanged: changed.filter((name) => !caches.test(name)), cacheFilesChanged: changed.filter((name) => caches.test(name)).length,
    unreadable: [...new Set([...before.unread, ...after.unread])] };
}
