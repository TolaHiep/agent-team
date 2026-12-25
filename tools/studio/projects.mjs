import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, statSync, renameSync } from 'node:fs';
import { join, basename, isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess } from './adapters.mjs';

export async function nativePicker({ nonce }) {
  // A test without a picker of its own would open a window on the screen of whoever runs it. Only node --test sets this.
  if (process.env.NODE_TEST_CONTEXT) throw new Error('picker_in_test');
  if (process.platform !== 'win32') throw new Error('picker_unavailable');
  const result = await runProcess({
    executable: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoProfile', '-STA', '-File', fileURLToPath(new URL('./desktop.ps1', import.meta.url)), '-Action', 'pick', '-Nonce', nonce],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH }, timeoutMs: 300000,
  });
  if (result.error) throw new Error('picker_unavailable');
  return JSON.parse(result.output.replace(/^\uFEFF/, ''));
}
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
  let pending = false;
  const save = () => { writeFileSync(file + '.tmp', JSON.stringify(entries)); renameSync(file + '.tmp', file); };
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
    async select(body, sessionId) {
      if (pending || !sessionId || Object.keys(body).some((key) => !['mode', 'name'].includes(key)) || !['open', 'create'].includes(body.mode))
        return { error: 'permission_denied' };
      if (body.mode === 'create' && (typeof body.name !== 'string' || !/^[\p{L}\p{N}_ -]{1,80}$/u.test(body.name) || /[ .]$/.test(body.name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(body.name)))
        return { error: 'permission_denied' };
      pending = true;
      try {
        const nonce = randomUUID();
        const selection = await picker({ nonce, sessionId, mode: body.mode });
        if (selection?.nonce !== nonce) return { error: 'permission_denied' };
        if (selection.path === null) return { status: 'cancelled' };
        if (typeof selection.path !== 'string' || !isAbsolute(selection.path)) return { error: 'permission_denied' };
        let selectedPath = selection.path;
        if (body.mode === 'create') {
          const parent = realpathSync(selectedPath), parentId = identity(parent);
          if (protectedPath(join(parent, body.name))) throw new Error('project_moved');
          selectedPath = join(selectedPath, body.name);
          if (realpathSync(selection.path) !== parent || identity(parent) !== parentId) throw new Error('project_moved');
          mkdirSync(selectedPath);
        }
        const path = realpathSync(selectedPath);
        if (protectedPath(path)) throw new Error('project_moved');
        const existing = entries.find((p) => p.path === path && p.selectedPath === selectedPath);
        const project = { id: existing?.id ?? randomUUID(), name: basename(path), path, selectedPath, identity: identity(path) };
        entries = entries.filter((p) => p.id !== project.id); entries.push(project); save();
        return { status: 'selected', project };
      } catch (error) { return { error: error.code === 'EEXIST' ? 'project_exists' : 'project_moved' }; }
      finally { pending = false; }
    },
  };
}
