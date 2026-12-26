import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, symlinkSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

test('AC-DESK-03 native selection persists; cancellation, replay and arbitrary API paths cannot grant scope', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-picker-'));
  const repo = join(root, 'repo'); mkdirSync(repo);
  const stateDir = join(root, 'state');
  let answer = repo, oldNonce;
  const picker = async ({ nonce }) => ({ nonce: oldNonce || nonce, path: answer });
  const registry = createProjectRegistry({ stateDir, picker });
  assert.equal((await registry.select({ path: repo }, 's')).error, 'permission_denied');
  const selected = await registry.select({ mode: 'open' }, 's');
  assert.equal(selected.project.path, repo);
  assert.equal(createProjectRegistry({ stateDir, picker }).list().length, 1);
  answer = null;
  assert.equal((await registry.select({ mode: 'open' }, 's')).status, 'cancelled');
  assert.equal(registry.list().length, 1);
  oldNonce = 'stale'; answer = repo;
  assert.equal((await registry.select({ mode: 'open' }, 's')).error, 'permission_denied');
  renameSync(repo, repo + '-old'); mkdirSync(repo);
  assert.throws(() => registry.resolve(selected.project.id), /project_moved/);
});

test('AC-DESK-03 creating an existing name never overwrites and junction retarget requires reselection', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-create-'));
  const existing = join(root, 'existing'); mkdirSync(existing); writeFileSync(join(existing, 'keep'), 'original');
  let path = root;
  const registry = createProjectRegistry({ stateDir: join(root, 'state'), picker: async ({ nonce }) => ({ nonce, path }) });
  assert.equal((await registry.select({ mode: 'create', name: 'existing' }, 's')).error, 'project_exists');
  assert.equal(readFileSync(join(existing, 'keep'), 'utf8'), 'original');
  for (const name of ['../escape', 'CON', 'x.', 'x/y', ''])
    assert.equal((await registry.select({ mode: 'create', name }, 's')).error, 'project_name_invalid');
  const fresh = await registry.select({ mode: 'create', name: 'fresh' }, 's');
  assert.equal(registry.resolve(fresh.project.id).path, join(root, 'fresh'));
  const link = join(root, 'linked'); symlinkSync(existing, link, 'junction'); path = link;
  const linked = await registry.select({ mode: 'open' }, 's');
  renameSync(link, link + '-old'); symlinkSync(join(root, 'fresh'), link, 'junction');
  assert.throws(() => registry.resolve(linked.project.id), /project_moved/);
});

test('AC-DESK-03 native picker cannot grant the host state directory or its parent to a model', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-control-scope-'));
  const stateDir = join(root, 'private', 'registry');
  const registry = createProjectRegistry({ stateDir, picker: async ({ nonce }) => ({ nonce, path: root }) });
  // Only the last name goes to the page, never the whole path.
  assert.deepEqual(await registry.select({ mode: 'open' }, 's'), { error: 'project_protected', folder: basename(root) });
  assert.equal(registry.list().length, 0);
});

test('AC-DESK-03 AC-STU-07 picker rejects workshop overlap before creating folders', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-workshop-scope-'));
  const workshopRoot = join(root, 'workshop');
  mkdirSync(join(workshopRoot, 'tools'), { recursive: true });
  const alias = join(root, 'alias');
  symlinkSync(workshopRoot, alias, 'junction');
  let path;
  const registry = createProjectRegistry({ stateDir: join(root, 'state'), workshopRoot, picker: async ({ nonce }) => ({ nonce, path }) });
  for (path of [workshopRoot, root, join(workshopRoot, 'tools'), alias]) {
    assert.equal((await registry.select({ mode: 'open' }, 's')).error, 'project_protected');
  }
  path = alias;
  // Named is what stands in the way: the folder it would be made in, not the new name.
  assert.deepEqual(await registry.select({ mode: 'create', name: 'new-project' }, 's'), { error: 'project_protected', folder: 'workshop' });
  path = root;
  assert.deepEqual(await registry.select({ mode: 'create', name: 'workshop' }, 's'), { error: 'project_protected', folder: 'workshop' });
  assert.equal(existsSync(join(workshopRoot, 'new-project')), false);
  assert.equal(registry.list().length, 0);
  path = join(root, 'outside'); mkdirSync(path);
  const allowed = await registry.select({ mode: 'create', name: 'neighbor' }, 's');
  assert.equal(allowed.status, 'selected');
});

test('AC-DESK-03 a test that forgets its own picker gets an error and never a window on the screen', async (t) => {
  const { nativePicker } = await import('../../tools/studio/projects.mjs'), { SystemRoot } = process.env;
  t.after(() => { process.env.SystemRoot = SystemRoot; });
  // Without the guard there is no PowerShell here either, so this test cannot open a window itself.
  process.env.SystemRoot = mkdtempSync(join(tmpdir(), 'studio-no-windows-'));
  await assert.rejects(nativePicker({ nonce: 'n' }), /picker_in_test/);
});

test('AC-DESK-03 the host decides where the folder dialog opens: next to the project chosen last, else the folder of the user', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-start-'));
  const first = join(root, 'việc cũ', 'a'), last = join(root, 'việc mới', 'b');
  for (const path of [first, last]) mkdirSync(path, { recursive: true });
  const asked = []; let answer = first;
  const options = { stateDir: join(root, 'state'), picker: async ({ nonce, ...request }) => { asked.push(request); return { nonce, path: answer }; } };
  const registry = createProjectRegistry(options);
  await registry.select({ mode: 'open' }, 's');
  answer = last; await registry.select({ mode: 'open' }, 's');
  answer = null; await createProjectRegistry(options).select({ mode: 'create', name: 'c' }, 's');
  assert.deepEqual(asked.map(({ mode, startIn }) => [mode, startIn]), [['open', homedir()], ['open', join(root, 'việc cũ')], ['create', join(root, 'việc mới')]]);
  renameSync(join(root, 'việc mới'), join(root, 'đã dời'));
  await registry.select({ mode: 'open' }, 's');
  assert.equal(asked.at(-1).startIn, join(root, 'việc cũ'));
  assert.equal((await registry.select({ mode: 'open', startIn: root }, 's')).error, 'permission_denied');
  assert.equal(asked.length, 4);
});

test('AC-DESK-03 a second request while the dialog is open says so, and the next one after it closes works', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-open-dialog-'));
  let close;
  const registry = createProjectRegistry({ stateDir: root, picker: ({ nonce }) => new Promise((done) => { close = () => done({ nonce, path: null }); }) });
  const opened = async () => { while (!close) await new Promise((r) => setTimeout(r, 5)); };
  const waiting = registry.select({ mode: 'open' }, 's');
  assert.deepEqual(await registry.select({ mode: 'open' }, 's'), { error: 'picker_open' });
  await opened(); close(); assert.deepEqual(await waiting, { status: 'cancelled' });
  close = null;
  const again = registry.select({ mode: 'open' }, 's'); await opened(); close();
  assert.deepEqual(await again, { status: 'cancelled' });
});

test('AC-DESK-03 each failure of choosing a folder keeps its own reason, and the log never names a folder', async (t) => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-fail-')), logged = [];
  t.mock.method(process.stderr, 'write', (text) => { logged.push(text); return true; });
  let picker;
  const registry = createProjectRegistry({ stateDir: join(root, 'state'), picker: (request) => picker(request) });
  const failing = (error) => { picker = async () => { throw error; }; return registry.select({ mode: 'open' }, 's'); };
  assert.equal((await failing(new Error('picker_unavailable'))).error, 'picker_unavailable');
  assert.equal((await failing(new Error('picker_timeout'))).error, 'picker_timeout');
  assert.equal((await failing(new Error('EIO: ' + root))).error, 'operation_failed');
  assert.deepEqual(logged.map((line) => JSON.parse(line).code), ['picker_unavailable', 'operation_failed']);
  assert.equal(logged.join('').includes('studio-fail-'), false);
  picker = async ({ nonce }) => ({ nonce, path: join(root, 'gone') });
  assert.equal((await registry.select({ mode: 'open' }, 's')).error, 'project_moved');
  assert.equal(logged.length, 2);
});

test('AC-DESK-03 a Windows without PowerShell reports that the dialog cannot open', { skip: process.platform !== 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-no-shell-'));
  // Outside node --test the real picker runs; the folder given as Windows holds no program, so nothing can open.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const code = `const { createProjectRegistry } = await import(${JSON.stringify(new URL('../../tools/studio/projects.mjs', import.meta.url).href)});
    process.env.SystemRoot = process.argv[1];
    console.log(JSON.stringify(await createProjectRegistry({ stateDir: process.argv[1] }).select({ mode: 'open' }, 's')));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code, root], { env, encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.deepEqual(JSON.parse(result.stdout), { error: 'picker_unavailable' }, result.stderr);
});

test('AC-DESK-03 a Studio that has stopped neither waits forever for its dialog nor writes what it answers later', { timeout: 20000 }, async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-late-')), folder = mkdtempSync(join(tmpdir(), 'studio-late-projects-'));
  const b = join(folder, 'b'); mkdirSync(b);
  let signal, answer;
  const old = createProjectRegistry({ stateDir, picker: (request) => new Promise((done) => { signal = request.signal; answer = () => done({ nonce: request.nonce, path: folder }); }) });
  const waiting = old.select({ mode: 'create', name: 'a' }, 's');
  while (!answer) await new Promise((r) => setTimeout(r, 5));
  await old.close(); // This dialog ignores that it should end.
  assert.equal(signal.aborted, true);
  assert.equal((await createProjectRegistry({ stateDir, picker: async ({ nonce }) => ({ nonce, path: b }) }).select({ mode: 'open' }, 's')).status, 'selected');
  answer();
  assert.deepEqual(await waiting, { error: 'interrupted' });
  assert.equal(existsSync(join(folder, 'a')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'projects.json'), 'utf8')).map(({ path }) => path), [b]);
  assert.deepEqual(await old.select({ mode: 'open' }, 's'), { error: 'interrupted' });
});

test('AC-DESK-03 a project on a network folder or a drive that does not answer never holds Studio when the dialog opens', { skip: process.platform !== 'win32', timeout: 20000 }, async (t) => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-network-')), local = mkdtempSync(join(tmpdir(), 'studio-local-')), looked = [];
  const { stat } = fs.promises, { statSync } = fs;
  t.after(() => { fs.promises.stat = stat; fs.statSync = statSync; syncBuiltinESMExports(); });
  fs.promises.stat = (path, ...rest) => { looked.push(path); return path.startsWith('Q:') ? new Promise(() => {}) : stat(path, ...rest); };
  fs.statSync = (path, ...rest) => { looked.push(path); return statSync(path, ...rest); };
  syncBuiltinESMExports();
  const startFor = async (...paths) => {
    writeFileSync(join(stateDir, 'projects.json'), JSON.stringify(paths.map((path) => ({ id: path, name: 'p', path, selectedPath: path, identity: '1' }))));
    let start; await createProjectRegistry({ stateDir, picker: async ({ nonce, startIn }) => { start = startIn; return { nonce, path: null }; } }).select({ mode: 'open' }, 's');
    return start;
  };
  assert.equal(await startFor(join(local, 'p'), '\\\\server\\share\\p'), local);
  assert.deepEqual(looked.filter((path) => String(path).startsWith('\\\\')), []);
  assert.equal(await startFor(join(local, 'p'), 'Q:\\work\\p'), homedir());
});

test('AC-DESK-03 the order of the projects follows the last time each was opened and survives a restart; an old list goes by when each was chosen', async () => {
  const { createProjectRegistry } = await import('../../tools/studio/projects.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-recent-')), stateDir = join(root, 'state'), file = join(stateDir, 'projects.json');
  let path; const start = () => createProjectRegistry({ stateDir, picker: async ({ nonce }) => ({ nonce, path }) });
  const registry = start(), ids = {}, names = (from) => from.recent().map((id) => Object.keys(ids).find((name) => ids[name] === id));
  for (const name of ['a', 'b', 'c']) { path = join(root, name); mkdirSync(path); ids[name] = (await registry.select({ mode: 'open' }, 's')).project.id; }
  writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).map(({ opened, ...entry }) => entry))); // As written by a Studio before this.
  const later = start();
  assert.deepEqual(names(later), ['c', 'b', 'a']);
  assert.equal(later.opened(ids.a), true);
  assert.deepEqual(names(later), ['a', 'c', 'b']);
  assert.deepEqual(names(start()), ['a', 'c', 'b']);
  path = join(root, 'b'); await later.select({ mode: 'open' }, 's');
  assert.deepEqual(names(start()), ['b', 'a', 'c']);
  assert.equal(later.opened('unknown'), false);
  // A Studio that has stopped writes nothing: another one may already be using this folder.
  await later.close(); assert.equal(later.opened(ids.c), false);
  assert.deepEqual(names(start()), ['b', 'a', 'c']);
});

test('AC-DESK-03 the page can only say which known project it opened', async (t) => {
  const { createStudioServer } = await import('../../tools/studio/server.mjs'), { sessionOf } = await import('./session.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-opened-')); let path;
  const app = createStudioServer({ stateDir: join(root, 'state'), fixture: true, desktop: true, picker: async ({ nonce }) => ({ nonce, path }) });
  const origin = await app.listen(0), headers = { origin, 'content-type': 'application/json' }; t.after(() => app.close());
  Object.assign(headers, await sessionOf(await fetch(origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(app.bootstrap) })));
  const post = (route, body, more = {}) => fetch(origin + route, { method: 'POST', headers: { ...headers, ...more }, body: JSON.stringify(body) });
  const ids = [];
  for (const name of ['a', 'b']) { path = join(root, name); mkdirSync(path); ids.push((await (await post('/api/projects/select', { mode: 'open' })).json()).project.id); }
  const names = async () => (await (await fetch(origin + '/api/projects', { headers })).json()).projects.map(({ name }) => name);
  assert.deepEqual(await names(), ['b', 'a']);
  assert.deepEqual(await (await post('/api/projects/open', { projectId: ids[0] })).json(), { status: 'opened' });
  assert.deepEqual(await names(), ['a', 'b']);
  assert.equal((await post('/api/projects/open', { projectId: 'unknown' })).status, 404);
  assert.equal((await post('/api/projects/open', { projectId: ids[1], path: root })).status, 400);
  assert.equal((await post('/api/projects/open', { projectId: ids[1] }, { 'X-Studio-Session-Key': 'x' })).status, 401);
  assert.deepEqual(await names(), ['a', 'b']);
});
