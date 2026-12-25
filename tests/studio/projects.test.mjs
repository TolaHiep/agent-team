import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    assert.equal((await registry.select({ mode: 'create', name }, 's')).error, 'permission_denied');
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
  assert.equal((await registry.select({ mode: 'open' }, 's')).error, 'project_moved');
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
    assert.equal((await registry.select({ mode: 'open' }, 's')).error, 'project_moved');
  }
  path = alias;
  assert.equal((await registry.select({ mode: 'create', name: 'new-project' }, 's')).error, 'project_moved');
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
