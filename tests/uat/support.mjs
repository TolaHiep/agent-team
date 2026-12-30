// What every UAT file shares: a Studio of its own per case, the page Sếp sees, and pictures for the trace.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base } from 'playwright/test';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { refused } from './no-windows.mjs';
import { sessionOf } from '../studio/session.mjs';
import '../studio/pids.mjs'; // And ask-once.mjs: the sample tools and Windows are not asked the same question again.

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const sample = [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }];
export const repository = {
  'README.md': '# Cửa hàng\n',
  'gia.mjs': 'export const sapXep = (ds) => ds;\n',
  'gia.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sapXep } from './gia.mjs';\ntest('AC-01 giá tăng dần', () => assert.deepEqual(sapXep([3, 1, 2]), [1, 2, 3]));\n",
};

// A Studio the way the desktop app runs it (request step, approvals, isolated gate), with the CLI of the UAT in place of
// the three tools and a program that runs the tests of the copy in place of Docker.
export async function liveOptions(names = ['cua-hang'], files = repository) {
  const root = mkdtempSync(join(tmpdir(), 'studio-uat-')), stateDir = join(root, 'state'), workshopRoot = join(root, 'xuong'), auth = join(stateDir, 'control', 'auth');
  mkdirSync(workshopRoot);
  const paths = Object.fromEntries(names.map((name) => [name, join(root, 'du-an', name)]));
  for (const path of Object.values(paths)) {
    mkdirSync(path, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text);
  }
  const runtimes = Object.fromEntries(['agy', 'claude', 'codex'].map((runtime) => {
    mkdirSync(join(auth, runtime), { recursive: true });
    return [runtime, { executable: process.execPath, cliScript: here('./fake-cli.mjs'), verified: true, allowedModels: ['sample'], catalog: sample, managedByCli: true, authDir: join(auth, runtime) }];
  }));
  const queue = Object.values(paths);
  return { root, paths, auth, options: { desktop: true, approval: 'step', fixture: false, stateDir, workshopRoot, runtimes, rateLimit: 5000, picker: async ({ nonce }) => ({ nonce, path: queue.shift() ?? null }),
    gate: { executable: process.execPath, cliScript: here('../fixtures/studio/gate-cli.mjs'), image: 'sha256:' + 'a'.repeat(64) } } };
}
// Folders of a finished case. A tool that is still ending may hold a file on Windows; what stays is only a temporary folder.
export function clean(...folders) { for (const folder of folders) try { rmSync(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* See above. */ } }
// What a test does behind the page: steer the tools, read what they got, look at the files.
export function backstage({ paths, auth }) {
  let next = 0;
  const [first] = Object.keys(paths);
  return {
    rules(...rules) { const file = join(auth, 'scenario.json'); writeFileSync(file + '.tmp', JSON.stringify(rules.map((rule) => ({ id: rule.id ?? 'r' + next++, ...rule })))); renameSync(file + '.tmp', file); },
    // A marker the sample CLI knows, for example a feature that cannot be switched off.
    mark: (runtime, name) => writeFileSync(join(auth, runtime, name), ''),
    go: (name) => writeFileSync(join(auth, 'go-' + name), ''),
    runs: () => (existsSync(join(auth, 'runs.jsonl')) ? readFileSync(join(auth, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
    steps() { return this.runs().map(({ role, mode, runtime }) => (mode === 'work' ? role : role + ':' + mode) + '/' + runtime); },
    read: (path, project = first) => (existsSync(join(paths[project], path)) ? readFileSync(join(paths[project], path), 'utf8') : null),
    write: (path, text, project = first) => writeFileSync(join(paths[project], path), text),
  };
}
// Speaks to the server as the page on this computer does, with a session of its own.
export async function session(app) {
  const headers = { Origin: app.origin, 'Content-Type': 'application/json' };
  const post = async (path, body) => (await fetch(app.origin + path, { method: 'POST', headers, body: JSON.stringify(body) })).json();
  const signedIn = await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(app.issueBootstrap()) });
  Object.assign(headers, await sessionOf(signedIn));
  return { post, headers, get: async (path) => (await fetch(app.origin + path, { headers })).json() };
}
export async function register(app, names) {
  const { post } = await session(app), ids = [];
  for (const name of names) ids.push((await post('/api/projects/select', { mode: 'open' })).project.id);
  return ids;
}

export const test = base.extend({
  // A case that would have opened a real window fails, whatever the product made of the refusal.
  quiet: [async ({}, use) => {
    refused.length = 0;
    await use();
    expect(refused, 'ca này định mở cửa sổ hoặc chương trình thật trên máy (thiếu picker giả?)').toEqual([]);
  }, { auto: true }],
  // Errors of the page fail the case that saw them.
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await use(page);
    expect(errors, 'lỗi JavaScript trên trang').toEqual([]);
  },
  // live(): the desktop app with fake tools. sample(): the sample mode. Both are closed after the case.
  live: async ({}, use) => {
    const open = [], folders = [];
    await use(async (names = ['cua-hang'], { files, ...more } = {}) => {
      const made = await liveOptions(names, files); folders.push(made.root);
      const start = async () => { const app = createStudioServer({ ...made.options, ...more }); await app.listen(0); open.push(app); return app; };
      const app = await start(), ids = await register(app, names);
      return Object.assign(backstage(made), { app, ids, tools: made.options.runtimes, paths: made.paths, id: ids[0], events: () => app.stores.get(ids[0]).snapshot().events,
        async reopen() { await this.app.close(); open.splice(open.indexOf(this.app), 1); this.app = await start(); } });
    });
    for (const app of open) await app.close();
    clean(...folders);
  },
  sample: async ({}, use) => {
    const open = [], folders = [];
    await use(async (options = {}) => {
      folders.push(mkdtempSync(join(tmpdir(), 'studio-uat-')));
      const app = createStudioServer({ fixture: true, stateDir: folders.at(-1), projects: [{ id: 'demo' }], ...options });
      await app.listen(0); open.push(app);
      return app;
    });
    for (const app of open) await app.close();
    clean(...folders);
  },
});
export { expect };

// For the files that draw the office, in test.use(): software WebGL needs about two seconds per frame; on Windows the headless
// browser can use the GPU or WARP instead (as tests/studio/office-page.mjs does).
export const sceneBrowser = process.platform === 'win32' ? { args: ['--use-angle=d3d11'] } : {};
export const button = (scope, name) => scope.getByRole('button', { name, exact: true });
export const log = (page) => page.locator('#log');
export const draft = (page) => page.getByLabel('Tin nhắn cho nhóm');
export const flat = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ');
export const noWebgl = () => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...options) { return type.startsWith('webgl') ? null : getContext.call(this, type, ...options); };
};
// scene: the cases about the office draw it; the others use the list, which is much lighter.
export async function enter(page, app, { path = '/', scene = false } = {}) {
  if (!scene) await page.addInitScript(noWebgl);
  await page.goto(app.origin + path + '#' + new URLSearchParams(app.issueBootstrap()));
  if (path === '/') await expect(page.locator('#notice')).toHaveText('Đã kết nối');
  if (path === '/' && scene) await expect(page.locator('#room')).not.toHaveAttribute('aria-busy', 'true', { timeout: 30000 });
}
export async function say(page, text) {
  await draft(page).fill(text);
  await button(page, 'Gửi').click();
}
export const dialog = (page) => page.getByRole('dialog');
// Opens the approval that waits in the chat and returns its dialog. Right after a decision the card of the old version can
// still be there for a second (review.spec.mjs has a case about that); then Sếp closes it and presses the new one.
export async function review(page) {
  await expect(async () => {
    if (await dialog(page).isVisible()) await button(dialog(page), 'Đóng').click();
    await button(log(page), 'Xem và duyệt').click({ timeout: 25000 });
    await expect(page.locator('#review-actions')).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 35000 });
  return dialog(page);
}
export async function decide(page, name) {
  await button(await review(page), name).click();
  await expect(dialog(page)).toBeHidden();
}
// For a decision whose work may stop at once: then the dialog stays open and says why. Answers those words, "" when it closed.
export async function decideAnyway(page, name) {
  await button(await review(page), name).click();
  const status = page.locator('#approve-status.bad:not(:empty)');
  await expect(status.or(page.locator('#approve-dialog:not([open])'))).toBeAttached();
  if (!(await dialog(page).isVisible())) return '';
  const words = await status.innerText();
  await button(dialog(page), 'Đóng').click();
  return words;
}
export const shot = (page, name, options) => page.screenshot({ path: here('../../.team/uat-shots/' + name + '.png'), ...options });
export async function readable(page, include) {
  const { violations } = await new AxeBuilder({ page }).include(include).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join())).toEqual([]);
}
export const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'không tràn ngang').toBe(true);
export { randomUUID };
