import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { sceneBrowser } from './office-page.mjs';
import { launchBrowser } from './browser.mjs';
import './ask-once.mjs';
import { sessionOf } from './session.mjs';
const temp = () => mkdtempSync(join(tmpdir(), 'studio-phase5-'));
const context = { sessionId: 's', store: { appendEvent() {} } };

test('AC-STU-04 PHASE5-R1 crashed workflow claims a stopped run but rejects changed diff and live owner', async () => {
  for (const kind of ['stopped', 'changed', 'live', 'untracked', 'gate']) {
    const root = temp(), stateDir = temp();
    const options = { projects: [{ id: 'p', path: root, files: ['result.txt'] }], stateDir, fixture: true };
    const first = await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'hello' }, context);
    const file = join(stateDir, readdirSync(stateDir).find((f) => f.endsWith('.lock')));
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    Object.assign(saved, { inFlight: true, stopped: false, status: 'running', ownerPid: kind === 'live' ? process.pid : 2147483647, processTracked: kind !== 'untracked', processPid: null });
    if (kind === 'gate') saved.stage = 'gate';
    writeFileSync(file, JSON.stringify(saved));
    if (kind === 'changed') writeFileSync(join(root, 'result.txt'), 'external change');
    const flow = createWorkflow(options);
    const status = await flow.command({ action: 'status', projectId: 'p' }, context);
    assert.equal(status.status, 'blocked'); assert.equal(status.taskId, first.taskId);
    const result = await flow.command({ action: 'resume', projectId: 'p', runId: first.runId }, context);
    // N1: gate chưa ghi tên container nghĩa là docker run chưa được gọi, nên coi là đã dừng.
    const claimable = kind === 'stopped' || kind === 'gate';
    assert.equal(result.status, claimable ? 'approval_required' : 'blocked', kind);
    if (kind === 'changed') assert.equal(result.error, 'project_changed');
    if (claimable) {
      assert.notEqual(result.approvalId, first.approvalId);
      assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).ownerId, saved.ownerId);
    }
  }
});

test('AC-DESK-04 AC-STU-04 PHASE5-R2 slow intake exposes task ID and interrupts its actual CLI', async () => {
  const root = temp(), stateDir = temp();
  const projects = [{ id: 'p', path: root }];
  const workflow = createWorkflow({ projects, stateDir: join(stateDir, 'control'), fixture: true });
  const intake = createIntake({ projects, stateDir: join(stateDir, 'intake'), fixture: true, workflow });
  const pending = intake.command({ action: 'dispatch', projectId: 'p', goal: 'slow-intake' }, context);
  let status;
  for (let i = 0; i < 150; i++) {
    status = await intake.command({ action: 'status', projectId: 'p' }, context);
    const file = readdirSync(join(stateDir, 'intake')).find((f) => f.endsWith('.intake'));
    if (status.status === 'running' && file && JSON.parse(readFileSync(join(stateDir, 'intake', file), 'utf8')).processPid) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(status.status, 'running'); assert.ok(status.taskId);
  assert.equal((await intake.command({ action: 'interrupt', projectId: 'p' }, { ...context, sessionId: 'foreign' })).error, 'permission_denied');
  assert.equal((await intake.command({ action: 'interrupt', projectId: 'p' }, context)).status, 'blocked');
  assert.equal((await pending).error, 'interrupted');
  const stopped = await intake.command({ action: 'status', projectId: 'p' }, context);
  assert.equal(stopped.canCancel, true); assert.equal(stopped.taskId, status.taskId);
  assert.equal((await intake.command({ action: 'cancel-intake', projectId: 'p', taskId: stopped.taskId, cancelId: stopped.cancelId }, context)).status, 'cancelled');
  assert.equal(existsSync(join(root, '.team')), false);
});

test('AC-DESK-01 PHASE5-R3 stale PID identity is reclaimed without stopping the unrelated live process', async () => {
  const { reconcileDesktopLock, processIdentity } = await import('../../tools/studio/desktop.mjs');
  const stateDir = temp(), file = join(stateDir, 'desktop.lock');
  const identity = await processIdentity(process.pid);
  assert.equal(typeof identity, 'string'); assert.ok(identity);
  writeFileSync(file, JSON.stringify({ pid: process.pid, identity: 'previous-boot', secret: 'old' }));
  await reconcileDesktopLock(stateDir);
  assert.equal(existsSync(file), false); assert.doesNotThrow(() => process.kill(process.pid, 0));
  writeFileSync(file, JSON.stringify({ pid: process.pid, identity, secret: 'current' }));
  await assert.rejects(reconcileDesktopLock(stateDir), /desktop_running/);
  assert.equal(existsSync(file), true);
});

async function server(t, options = {}) {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const app = createStudioServer({ stateDir: temp(), desktop: true, fixture: true, ...options });
  await app.listen(0); t.after(() => app.close());
  const auth = await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(app.bootstrap) });
  const session = await sessionOf(auth);
  const command = async (body) => {
    const response = await fetch(app.origin + '/api/commands', { method: 'POST', headers: { ...session, origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }) });
    assert.equal(response.status, 200); return response.json();
  };
  return { app, session, command };
}

test('AC-STU-05 AGY login is rechecked and remains visible without verified models', async (t) => {
  const stateDir = temp();
  const authDir = join(stateDir, 'control', 'auth', 'agy');
  mkdirSync(authDir, { recursive: true });
  writeFileSync(join(authDir, 'fixture-login-required'), '');
  writeFileSync(join(authDir, 'fixture-models-unavailable'), '');
  const cliScript = fileURLToPath(new URL('../fixtures/studio/cli.mjs', import.meta.url));
  const { app, command } = await server(t, { stateDir, fixture: false, runtimes: { agy: { executable: process.execPath, cliScript } } });
  const before = await command({ action: 'check-connection', runtime: 'agy' });
  assert.equal(before.authenticated, false);
  assert.equal(before.error, 'login_required');
  const login = await command({ action: 'login', runtime: 'agy' });
  assert.equal(login.authenticated, true);
  assert.equal(login.available, false);
  assert.equal(login.error, 'model_catalog_required');
  const authFile = join(authDir, 'fixture-auth');
  writeFileSync(authFile, 'existing fixture session');
  const alreadySignedIn = await command({ action: 'login', runtime: 'agy' });
  assert.equal(alreadySignedIn.authenticated, true);
  assert.equal(readFileSync(authFile, 'utf8'), 'existing fixture session');

  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(app.origin + '/connections#' + new URLSearchParams(app.issueBootstrap()));
  // Thẻ Kết nối dùng tên sản phẩm theo design/mockup/connections.html.
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Antigravity', exact: true }) });
  await card.getByText('Đã đăng nhập', { exact: true }).waitFor({ timeout: 5000 });
  await card.getByText(/CLI chưa cung cấp danh mục model/).waitFor();
  assert.equal(await card.getByRole('list', { name: 'Danh sách model Antigravity' }).count(), 0);
  assert.equal(await card.getByText(/Model được phép/).isVisible(), false);
  await card.getByRole('button', { name: 'Kiểm tra lại Antigravity' }).click();
  await card.getByText('Đã đăng nhập', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('#notice').innerText(), /Cần đăng nhập/);
});

test('AC-STU-05 AC-STU-06 PHASE5-R4 empty registry supports connection commands, also after a restart, and knows no choice of route', async (t) => {
  const stateDir = temp();
  for (let start = 0; start < 2; start++) {
    const s = await server(t, { stateDir });
    for (const action of ['login', 'check-connection']) for (const runtime of ['claude', 'codex']) {
      const checked = await s.command({ action, runtime });
      assert.deepEqual([checked.available, checked.authenticated, checked.customApi, checked.error], [true, true, false, undefined], JSON.stringify(checked));
    }
    const post = async (body) => (await fetch(s.app.origin + '/api/commands', { method: 'POST', headers: { ...s.session, origin: s.app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 'r' + start, ...body }) })).status;
    for (const body of [{ action: 'dispatch', goal: 'no project' }, { action: 'set-route', runtime: 'claude', route: 'direct' }, { action: 'check-connection', runtime: 'claude', route: 'router' }]) assert.equal(await post(body), 400, body.action);
    await s.app.close();
  }
});

test('AC-DESK-04 PHASE5-R2 browser can interrupt a pending proposal', async (t) => {
  const path = temp();
  const { app, command, session } = await server(t, { picker: async ({ nonce }) => ({ nonce, path }) });
  const selected = await (await fetch(app.origin + '/api/projects/select', { method: 'POST', headers: { ...session, origin: app.origin, 'content-type': 'application/json' }, body: '{"mode":"open"}' })).json();
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(app.origin + '/#' + new URLSearchParams(app.issueBootstrap()));
  await page.locator('#notice').filter({ hasText: 'Đã kết nối' }).waitFor();
  await page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 60000 }); // Building the scene blocks the page.
  // The sample CLI is only this slow for one exact goal, which a chat message cannot carry.
  const dispatched = command({ action: 'dispatch', projectId: selected.project.id, goal: 'slow-intake' }); t.after(() => dispatched);
  await page.locator('#log').getByText('Lập đề xuất').waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Ngắt công việc', exact: true }).click({ timeout: 3000 });
  await page.getByRole('button', { name: 'Hủy yêu cầu bị ngắt', exact: true }).waitFor({ timeout: 4500 }); // The CLI would end by itself after five seconds.
  assert.equal((await command({ action: 'interrupt', projectId: selected.project.id })).status, 'blocked');
});

async function pendingIntakePage(t) {
  let finish;
  const pending = new Promise((r) => { finish = r; });
  const path = temp();
  const { app, session } = await server(t, { picker: async ({ nonce }) => ({ nonce, path }), propose: async () => {
    await pending;
    return { title: 'Polling test', summary: 'Review polling', ac: ['AC-STU-04: polling is bounded'], files: ['result.txt'], hasUI: false, testCommand: 'node --test' };
  } });
  t.after(finish);
  await fetch(app.origin + '/api/projects/select', { method: 'POST', headers: { ...session, origin: app.origin, 'content-type': 'application/json' }, body: '{"mode":"open"}' });
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const loaded = page.waitForResponse((r) => r.url().includes('/api/snapshot?'));
  await page.goto(app.origin + '/#' + new URLSearchParams(app.issueBootstrap()));
  await loaded;
  const dispatch = async () => {
    await page.getByLabel('Tin nhắn cho nhóm').fill('Thêm pending-proposal');
    await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  };
  return { page, dispatch, finish };
}

test('AC-STU-04 PHASE5-R2-POLL polling waits one second, never overlaps and stops at a running task ID', async (t) => {
  const { page, dispatch, finish } = await pendingIntakePage(t);
  const starts = [];
  let pending = 0, peak = 0;
  await page.route('**/api/job?*', async (route) => {
    starts.push(Date.now()); peak = Math.max(peak, ++pending);
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, 1300));
    await route.fulfill({ response }); pending--;
  });
  const start = Date.now();
  await dispatch();
  await page.getByRole('button', { name: 'Ngắt công việc', exact: true }).waitFor({ timeout: 15000 });
  await new Promise((r) => setTimeout(r, 2600)); // Whatever was still being read has answered.
  const reads = starts.length;
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(starts.length, reads, 'no more status requests while nothing happens');
  assert.ok(starts[0] - start >= 1000, 'first poll must wait at least one second');
  assert.equal(peak, 1, 'status requests must not overlap');
  assert.equal(await page.getByRole('button', { name: 'Ngắt công việc', exact: true }).count(), 1);
  finish();
  await page.getByRole('button', { name: 'Xem và duyệt', exact: true }).waitFor();
});

test('AC-STU-04 PHASE5-R2-POLL late status cannot overwrite the completed proposal approval', async (t) => {
  const { page, dispatch, finish } = await pendingIntakePage(t);
  let release, sampled;
  const held = new Promise((r) => { release = r; }); t.after(release);
  const firstPoll = new Promise((r) => { sampled = r; });
  let calls = 0;
  await page.route('**/api/job?*', async (route) => {
    const response = await route.fetch();
    if (++calls === 1) { sampled(); await held; }
    await route.fulfill({ response });
  });
  await dispatch(); await firstPoll;
  finish();
  await page.getByRole('button', { name: 'Xem và duyệt', exact: true }).waitFor();
  release();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await page.getByRole('button', { name: 'Xem và duyệt', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Ngắt công việc', exact: true }).count(), 0);
});

test('AC-STU-05 AC-DESK-02 AGY discovers models on login, check and startup for immediate native intake', async (t) => {
  const stateDir = temp(), path = temp();
  const authDir = join(stateDir, 'control', 'auth', 'agy');
  mkdirSync(authDir, { recursive: true });
  writeFileSync(join(authDir, 'fixture-login-required'), '');
  const cliScript = fileURLToPath(new URL('../fixtures/studio/cli.mjs', import.meta.url));
  const { app, session, command } = await server(t, {
    stateDir, fixture: false, workshopRoot: temp(), picker: async ({ nonce }) => ({ nonce, path }),
    runtimes: { agy: { executable: process.execPath, cliScript, allowedModels: ['sample-light'] } },
  });
  const models = [{ id: 'sample-light', name: 'AGY Fast' }];
  for (const action of ['login', 'check-connection']) {
    const result = await command({ action, runtime: 'agy' });
    assert.equal(result.authenticated, true);
    assert.deepEqual(result.models, models);
  }
  const selected = await (await fetch(app.origin + '/api/projects/select', {
    method: 'POST', headers: { ...session, origin: app.origin, 'content-type': 'application/json' }, body: '{"mode":"open"}',
  })).json();
  const intake = await command({ action: 'dispatch', projectId: selected.project.id, goal: 'auth-intake' });
  assert.equal(intake.status, 'approval_required', JSON.stringify(intake));
  assert.equal(intake.proposal.summary, 'auth-intake');
  const { connections } = await (await fetch(app.origin + '/api/connections', { headers: session })).json();
  assert.deepEqual(connections.find(({ runtime }) => runtime === 'agy').models, models);
});
