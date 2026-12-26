import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, statSync, renameSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, basename, dirname, isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess } from './adapters.mjs';
import { logOperationError } from './events.mjs';
import { shortText } from './redact.mjs';

// Runs one dialog of desktop.ps1 and reads its answer. Fails with <kind>_timeout or <kind>_unavailable.
export async function windowsDialog(kind, args, { signal, timeoutMs }) {
  // A test without an answer of its own would open a window on the screen of whoever runs it. Only node --test sets this.
  if (process.env.NODE_TEST_CONTEXT) throw new Error('picker_in_test');
  if (process.platform !== 'win32') throw new Error(kind + '_unavailable');
  // The dialog is compiled in TEMP and reads the folders of the user; nothing else of this process is handed on. A name
  // without a value is left out: PowerShell does not start with an empty USERPROFILE.
  const env = Object.fromEntries(['SystemRoot', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'].filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  const result = await runProcess({
    executable: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoProfile', '-STA', '-File', fileURLToPath(new URL('./desktop.ps1', import.meta.url)), ...args],
    env, signal, timeoutMs,
  });
  if (result.error) throw new Error(kind + (result.error === 'timeout' ? '_timeout' : '_unavailable'));
  return JSON.parse(result.output.replace(/^\uFEFF/, ''));
}
export const nativePicker = ({ nonce, mode, startIn, signal }) => windowsDialog('picker', ['-Action', 'pick', '-Nonce', nonce, '-PickFor', mode, '-StartIn', startIn], { signal, timeoutMs: 300000 });
// Named by its last part only: the page shows which folder was refused, not where it is.
const refused = (path) => Object.assign(new Error('project_protected'), { folder: shortText(basename(path) || path, 80) });
const identity = (path) => {
  const stat = statSync(path, { bigint: true });
  if (!stat.isDirectory()) throw new Error('project_moved');
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
};
export function createProjectRegistry({ stateDir, picker = nativePicker, protectedRoot = stateDir, workshopRoot }) {
  mkdirSync(stateDir, { recursive: true });
  const controls = [protectedRoot, fileURLToPath(new URL('../../', import.meta.url)), workshopRoot].filter(Boolean).map((path) => realpathSync(path));
  const contains = (parent, child) => { const rel = relative(parent, child); return rel === '' || (rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !isAbsolute(rel)); };
  const protectedPath = (path) => controls.some((control) => contains(path, control) || contains(control, path));
  const file = join(stateDir, 'projects.json');
  let entries = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  let pending = false, asking = null;
  const stopping = new AbortController(), ended = () => stopping.signal.aborted;
  const save = () => { writeFileSync(file + '.tmp', JSON.stringify(entries)); renameSync(file + '.tmp', file); };
  // Counted instead of dated, so a clock that is set back does not mix up the order. An entry of before has no number.
  const nextOpened = () => 1 + Math.max(0, ...entries.map((p) => p.opened ?? 0));
  // Where the dialog opens is decided here, never by the request: next to the project chosen last.
  // A network folder is not looked at, and a drive that does not answer in a second is not waited for.
  async function startIn() {
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, 1000, 'late'); });
    try {
      for (const { selectedPath } of entries.toReversed()) {
        const parent = dirname(selectedPath);
        if (/^[\\/]{2}/.test(parent)) continue;
        const found = await Promise.race([stat(parent).catch(() => null), late]); // null: moved away; try the one before.
        if (found === 'late') break;
        if (found?.isDirectory()) return parent;
      }
    } finally { clearTimeout(timer); }
    return homedir();
  }
  // Registry or folder identity mismatch means the user must pick the folder again (project_moved).
  function resolve(id) {
    const project = entries.find((p) => p.id === id);
    let same = false;
    try { same = Boolean(project) && !protectedPath(project.path) && realpathSync(project.selectedPath) === project.path && identity(project.path) === project.identity; } catch { same = false; }
    if (!same) throw new Error('project_moved');
    return { ...project };
  }
  return {
    list: () => entries.filter((p) => !protectedPath(p.path)).map((p) => ({ ...p })), resolve,
    busy: () => pending,
    // The ids, the project opened last first.
    recent: () => entries.toReversed().sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0)).map((p) => p.id),
    opened(id) {
      const project = entries.find((p) => p.id === id);
      if (!project || ended()) return false;
      project.opened = nextOpened(); save();
      return true;
    },
    // Ends an open dialog. From here on nothing is written: another Studio may already be using this folder.
    async close() {
      stopping.abort();
      let timer;
      await Promise.race([asking?.catch(() => {}), new Promise((done) => { timer = setTimeout(done, 3000); })]);
      clearTimeout(timer);
    },
    async select(body, sessionId) {
      if (!sessionId || Object.keys(body).some((key) => !['mode', 'name'].includes(key)) || !['open', 'create'].includes(body.mode))
        return { error: 'permission_denied' };
      if (body.mode === 'create' && (typeof body.name !== 'string' || !/^[\p{L}\p{N}_ -]{1,80}$/u.test(body.name) || /[ .]$/.test(body.name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(body.name)))
        return { error: 'project_name_invalid' };
      if (ended()) return { error: 'interrupted' };
      if (pending) return { error: 'picker_open' };
      pending = true;
      try {
        const nonce = randomUUID();
        const start = await startIn();
        if (ended()) return { error: 'interrupted' };
        asking = picker({ nonce, sessionId, mode: body.mode, startIn: start, signal: stopping.signal });
        const selection = await asking;
        if (ended()) return { error: 'interrupted' };
        if (selection?.nonce !== nonce) return { error: 'permission_denied' };
        if (selection.path === null) return { status: 'cancelled' };
        if (typeof selection.path !== 'string' || !isAbsolute(selection.path)) return { error: 'permission_denied' };
        let selectedPath = selection.path;
        if (body.mode === 'create') {
          const parent = realpathSync(selectedPath), parentId = identity(parent);
          if (protectedPath(join(parent, body.name))) throw refused(controls.some((control) => contains(control, parent)) ? parent : join(parent, body.name));
          selectedPath = join(selectedPath, body.name);
          if (realpathSync(selection.path) !== parent || identity(parent) !== parentId) throw new Error('project_moved');
          mkdirSync(selectedPath);
        }
        const path = realpathSync(selectedPath);
        if (protectedPath(path)) throw refused(path);
        const existing = entries.find((p) => p.path === path && p.selectedPath === selectedPath);
        const project = { id: existing?.id ?? randomUUID(), name: basename(path), path, selectedPath, identity: identity(path), opened: nextOpened() };
        entries = entries.filter((p) => p.id !== project.id); entries.push(project); save();
        return { status: 'selected', project };
      } catch (error) {
        if (ended()) return { error: 'interrupted' };
        if (error.code === 'EEXIST') return { error: 'project_exists' };
        if (error.code === 'ENOENT') return { error: 'project_moved' };
        if (error.message === 'project_protected') return { error: error.message, folder: error.folder };
        if (['project_moved', 'picker_timeout'].includes(error.message)) return { error: error.message };
        return { error: logOperationError(error) };
      }
      finally { pending = false; }
    },
  };
}
