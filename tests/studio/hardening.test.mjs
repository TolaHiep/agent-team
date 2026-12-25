import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, symlinkSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { assertShareable, createWorkflow, safeFile } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';

const digest = (text) => createHash('sha256').update(text).digest('hex');
const context = () => ({ sessionId: 's', store: { appendEvent() {} } });
const fresh = (name) => mkdtempSync(join(tmpdir(), name));
const setup = () => {
  const root = join(fresh('studio-hardening-'), 'project'); mkdirSync(root);
  return { root, stateDir: join(root, '..', 'state'), projects: [{ id: 'p', path: root, files: ['result.txt'] }], fixture: true };
};

test('AC-STU-07 PoC 8.3 short names of control folders are rejected before any write', (t) => {
  const { root } = setup();
  for (const dir of ['.team', '.git/hooks', '.claude']) mkdirSync(join(root, dir), { recursive: true });
  t.diagnostic(`8.3 alias TEAM~1 ${existsSync(join(root, 'TEAM~1')) ? 'exists' : 'is disabled'} on this volume`);
  for (const path of ['TEAM~1/baseline.json', 'GIT~1/hooks/pre-commit', 'CLAUDE~1/settings.json', 'src/LONGNA~12/file.txt']) {
    assert.throws(() => safeFile(root, path), /permission_denied/, path);
  }
  assert.equal(safeFile(root, 'src/name~draft.txt'), join(root, 'src/name~draft.txt'));
});

test('AC-STU-07 agent, editor and CI control files are rejected at any depth and case', async () => {
  const { root } = setup();
  for (const path of ['.github/workflows/ci.yml', 'src/.GitHub/copilot-instructions.md', '.mcp.json', 'pkg/.MCP.JSON', '.gemini/settings.json',
    '.agent/rules.md', 'a/.Agents/x.md', '.cursor/rules', '.vscode/tasks.json', 'web/.VSCode/settings.json', '.codex/config.toml']) {
    assert.throws(() => safeFile(root, path), /permission_denied/, path);
  }
  const options = setup(), ctx = context();
  options.workflow = { command: async () => ({ status: 'idle' }) };
  options.propose = async () => ({ title: 't', summary: 's', ac: ['AC-01: x'], files: ['.vscode/tasks.json'], hasUI: false, testCommand: 'node t.mjs' });
  assert.equal((await createIntake(options).command({ action: 'dispatch', projectId: 'p', goal: 'g' }, ctx)).error, 'permission_denied');
});

function liveSetup({ plan, existing = {}, edits, testCmd = 'node --test' }) {
  const options = setup(); options.fixture = false;
  const { root } = options;
  options.workshopRoot = join(root, '..', 'workshop');
  mkdirSync(join(root, '.team'));
  mkdirSync(join(options.workshopRoot, '.state/sessions'), { recursive: true });
  const docs = { '.team/spec.md': '- AC-DESK-04 [P0]: result', '.team/gate.config.json': JSON.stringify({ profile: 'node', test_cmd: testCmd, results: { format: 'junit', path: '.team/junit.xml' } }),
    ...(plan ? { '.team/plan.md': plan } : {}) };
  for (const [path, content] of Object.entries({ ...docs, ...existing })) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), content); }
  writeFileSync(join(options.workshopRoot, '.state/sessions/s.json'), JSON.stringify({ phase: 4, route: 'feature', phaseId: 'approved', project_path: root }));
  options.projects[0].approved = { phaseId: 'approved', files: Object.fromEntries(Object.entries(docs).map(([path, content]) => [path, digest(content)])) };
  options.projects[0].files = [...new Set(['result.txt', ...edits.map((edit) => edit.path)])];
  options.gate = { executable: process.execPath, cliScript: fileURLToPath(new URL('../fixtures/studio/gate-cli.mjs', import.meta.url)), image: 'sha256:' + 'a'.repeat(64) };
  options.runtimeAdapter = {
    inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] }),
    launch: async ({ packet, onSpawn }) => {
      onSpawn(process.pid);
      return { stopped: true, tokens: 5, result: { verdict: 'pass', edits: packet.role === 'coder' ? edits : [], ...(packet.role === 'lead' ? { plan: [{ role: 'coder', difficulty: 'high', goal: 'build' }] } : {}) } };
    },
  };
  return options;
}
async function coderStep(options) {
  const flow = createWorkflow(options), ctx = context();
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  return flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
}

test('AC-STU-07 existing test conventions and runner configuration at any depth are pinned', async () => {
  for (const path of ['conftest.py', 'pkg/test_core.py', 'pkg/core_test.py', 'svc/handler_test.go', 'src/a.spec.ts', 'jest.config.js', 'web/vitest.config.mts',
    'playwright.config.mjs', 'pytest.ini', 'pyproject.toml', 'setup.cfg', 'tox.ini', 'Makefile', 'sub/package.json', '.mocharc.yml', 'karma.conf.js']) {
    const options = liveSetup({ existing: { [path]: 'original' }, edits: [{ path, content: 'weakened' }] });
    const step = await coderStep(options);
    assert.equal(step.error, 'gate_inputs_changed', path);
    assert.equal(readFileSync(join(options.root, path), 'utf8'), 'original', path);
  }
});

test('AC-STU-07 new tests need the approved plan while new runner configuration is always rejected', async () => {
  const plan = '# Plan\n\nPhạm vi được duyệt:\n- result.txt\n- tests/new.test.mjs\n- tests/conftest.py\n- jest.config.js\n';
  for (const [path, approved, expected] of [
    ['tests/new.test.mjs', false, 'gate_inputs_changed'],
    ['src/extra_test.go', true, 'gate_inputs_changed'],
    ['tests/conftest.py', true, 'gate_inputs_changed'],
    ['jest.config.js', true, 'gate_inputs_changed'],
    ['tests/new.test.mjs', true, undefined],
  ]) {
    const options = liveSetup({ plan: approved ? plan : undefined, edits: [{ path: 'result.txt', content: 'ok' }, { path, content: 'test' }] });
    const step = await coderStep(options);
    assert.equal(step.error, expected, path + JSON.stringify(step));
    assert.equal(existsSync(join(options.root, path)), expected === undefined, path);
    if (!expected) assert.equal(step.stage, 'gate');
  }
});

test('AC-STU-07 PoC files that node --test discovers by default cannot be weakened', async () => {
  const testCmd = 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml';
  const failing = "import test from 'node:test';import assert from 'node:assert';test('AC-DESK-04 result',()=>assert.fail('not done'));";
  for (const path of ['ac-test.mjs', 'test-ac.mjs', 'ac_test.mjs', 'src/ac.tests.cjs', 'lib/spec-ac.js']) {
    const options = liveSetup({ testCmd, existing: { [path]: failing }, edits: [{ path, content: "import test from 'node:test';test('AC-DESK-04 result',()=>{});" }] });
    const step = await coderStep(options);
    assert.equal(step.error, 'gate_inputs_changed', path);
    assert.equal(readFileSync(join(options.root, path), 'utf8'), failing, path);
  }
  for (const path of ['contest-x.mjs', 'src/attestation.mjs', 'latest.js']) {
    const options = liveSetup({ testCmd, existing: { [path]: 'old' }, edits: [{ path, content: 'new' }] });
    const step = await coderStep(options);
    assert.equal(step.stage, 'gate', path + JSON.stringify(step));
    assert.equal(readFileSync(join(options.root, path), 'utf8'), 'new', path);
  }
});

test('AC-STU-07 CamelCase, e2e and mock test conventions are pinned while prose and look-alike names stay editable', async () => {
  for (const path of ['UserServiceTest.java', 'TestUser.java', 'AppTest.kt', 'FooTests.cs', 'BarTestCase.php', 'spec/userSpec.js', 'spec/helpers/h.js',
    'cypress/e2e/login.cy.js', 'e2e/login.e2e.ts', '__mocks__/x.js', 'tests/notes.md', 'spec/README.txt']) {
    const options = liveSetup({ existing: { [path]: 'original' }, edits: [{ path, content: 'weakened' }] });
    assert.equal((await coderStep(options)).error, 'gate_inputs_changed', path);
    assert.equal(readFileSync(join(options.root, path), 'utf8'), 'original', path);
  }
  for (const path of ['latest.js', 'attest.js', 'contest-x.mjs', 'Testimony.md', 'manifest.json', 'docs/spec.md', 'docs/test-plan.md', 'notes/Test-results.txt']) {
    const options = liveSetup({ existing: { [path]: 'old' }, edits: [{ path, content: 'new' }] });
    const step = await coderStep(options);
    assert.equal(step.stage, 'gate', path + JSON.stringify(step));
    assert.equal(readFileSync(join(options.root, path), 'utf8'), 'new', path);
  }
});

async function server(t, options = {}) {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const dir = fresh('studio-hardening-http-');
  const publicDir = join(dir, 'public'); mkdirSync(publicDir);
  writeFileSync(join(publicDir, 'index.html'), '<h1>Studio</h1>');
  const app = createStudioServer({ stateDir: dir, publicDir, projects: [{ id: 'demo' }], ...options });
  await app.listen(0); t.after(() => app.close());
  const request = (path, init = {}) => fetch(app.origin + path, { ...init, headers: { Origin: app.origin, ...init.headers } });
  return { app, dir, request };
}

test('AC-STU-07 S6 static files and health checks cannot exhaust the UI or launcher', async (t) => {
  const { app, request } = await server(t, { rateLimit: 2 });
  for (let i = 0; i < 6; i++) {
    assert.equal((await request('/', { headers: { 'Sec-Fetch-Dest': 'image' } })).status, 200);
    assert.equal((await request('/health')).status, 200);
  }
  const auth = await request('/api/bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(app.bootstrap) });
  assert.equal(auth.status, 200);
  assert.equal((await request('/', { headers: { Cookie: auth.headers.get('set-cookie').split(';')[0] } })).status, 200);
});

test('AC-STU-04 AC-STU-07 N4 operation errors persist to a bounded rotating log without content', async () => {
  const { configureOperationLog, logOperationError } = await import('../../tools/studio/events.mjs');
  const file = join(fresh('studio-log-'), 'logs', 'studio.log');
  configureOperationLog(file, 300);
  const error = new Error('secret prompt C:/private/key.pem');
  error.stack = 'Error: secret prompt\n    at run (file:///C:/private/tools/studio/intake.mjs:12:3)';
  for (let i = 0; i < 6; i++) logOperationError(error);
  const current = readFileSync(file, 'utf8'), previous = readFileSync(file + '.1', 'utf8');
  assert.match(current, /"code":"operation_failed"/); assert.match(current, /intake\.mjs:12:3/);
  assert.ok(statSync(file).size <= 300 && statSync(file + '.1').size <= 300);
  assert.doesNotMatch(current + previous, /secret|private|key\.pem/);
  assert.equal(readdirSync(join(file, '..')).length, 2);
  configureOperationLog(null);
});

test('AC-STU-04 N4 the server writes operation errors into its state directory', async (t) => {
  const { logOperationError, configureOperationLog } = await import('../../tools/studio/events.mjs');
  const { dir } = await server(t);
  t.mock.method(process.stderr, 'write', () => true);
  logOperationError(new Error('project_busy'));
  configureOperationLog(null);
  assert.match(readFileSync(join(dir, 'logs', 'studio.log'), 'utf8'), /project_busy/);
});

test('AC-STU-04 AC-STU-08 what Studio saved while it still chose routes opens, shows and goes on', async () => {
  const { createEventStore } = await import('../../tools/studio/events.mjs');
  const { reasons } = await import('../../tools/studio/public/agents.mjs');
  for (const routes of ['{"claude":"router","codex":"direct"}', '{"claude":"rou']) {
    const options = setup(), store = { events: [], appendEvent(event) { this.events.push(event); } }, ctx = { sessionId: 's', store }, command = (flow, body) => flow.command({ projectId: 'p', ...body }, ctx);
    const first = createWorkflow(options), job = await command(first, { action: 'dispatch', goal: 'fail:unavailable:claude' });
    assert.equal((await command(first, { action: 'approve', approvalId: job.approvalId, decision: 'approve' })).error, 'api_unreachable');
    const lock = join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.lock'))), saved = JSON.parse(readFileSync(lock, 'utf8').replaceAll('fail:unavailable:claude', 'hello')), file = join(options.stateDir, 'routes.json');
    writeFileSync(file, routes);
    writeFileSync(lock, JSON.stringify({ ...saved, blockedReason: 'router_error', controls: { ...saved.controls, 'routes.json': digest(routes) }, retrySelection: { runtime: 'claude', route: 'router', model: 'sample', effort: 'high' } }));
    const flow = createWorkflow(options), status = await command(flow, { action: 'status' });
    assert.deepEqual([status.status, status.error, status.projectChanged], ['blocked', 'router_error', false]);
    assert.equal((await flow.connection('claude')).error, undefined);
    const resumed = await command(flow, { action: 'resume', runId: status.runId });
    const done = await command(flow, { action: 'approve', approvalId: resumed.approvalId, decision: 'approve' }); assert.equal(done.status, 'completed', JSON.stringify([resumed, done]));
    assert.equal(readFileSync(file, 'utf8'), routes, 'left as it was');
  }
  const journal = join(fresh('studio-old-journal-'), 'p.jsonl'), old = ['router_error', 'router_config_invalid', 'routes_invalid'];
  writeFileSync(journal, old.map((reason, i) => JSON.stringify({ projectId: 'p', sessionId: 's', eventId: 'e' + i, taskId: 't', runId: 'r', type: 'blocked', actor: 'coder', reason, seq: i + 1, time: 1 })).join('\n') + '\n');
  for (const readOnly of [true, false]) { const opened = createEventStore({ file: journal, projectId: 'p', sessionId: 's', readOnly }); assert.equal(opened.damaged, 0); assert.deepEqual(opened.snapshot().events.map(({ reason }) => reason), old); }
  for (const code of old) assert.ok(reasons[code], code);
  assert.doesNotMatch(Object.values(reasons).join(), /9Router/i);
});

test('AC-STU-04 1.2.7 finished intake removes its temporary CLI folder', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  const temp = fresh('studio-intake-temp-'), saved = process.env.TEMP, folders = [];
  process.env.TEMP = temp;
  try {
    const options = setup(), ctx = context();
    const flow = createWorkflow({ ...options, runtimeAdapter: { launch: (input) => { folders.push(input.cwd); return launch(input); } } });
    const result = await createIntake({ ...options, stateDir: join(options.stateDir, '..', 'intake'), workflow: flow }).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    assert.equal(result.stage, 'spec', JSON.stringify(result));
  } finally { process.env.TEMP = saved; }
  assert.equal(folders.length, 1); assert.ok(folders[0].startsWith(temp)); assert.equal(existsSync(folders[0]), false);
});

test('AC-DESK-01 N9 desktop listens before CLI and Docker configuration finishes', async (t) => {
  const { serveDesktop } = await import('../../tools/studio/desktop.mjs');
  let finish;
  const loading = new Promise((resolve) => { finish = resolve; });
  const host = await Promise.race([
    serveDesktop({ stateDir: fresh('studio-cold-'), port: 0, fixture: true, load: () => loading }),
    new Promise((resolve) => setTimeout(() => resolve('blocked'), 15000)),
  ]);
  assert.notEqual(host, 'blocked');
  t.after(() => host.close());
  assert.equal((await (await fetch(host.app.origin + '/health')).json()).application, 'agent-studio');
  const auth = await fetch(host.app.origin + '/api/bootstrap', { method: 'POST', headers: { origin: host.app.origin, 'content-type': 'application/json' }, body: JSON.stringify(host.app.bootstrap) });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  let answered = false;
  const pending = fetch(host.app.origin + '/api/connections', { headers: { cookie } }).then(async (r) => { answered = true; return r.json(); });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(answered, false);
  finish({ runtimes: {} });
  assert.equal((await pending).connections.length, 3);
});

test('AC-DESK-02 N10 Python candidates are ordered by version and tried until tomllib loads', async () => {
  const { pythonCandidates, readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  const root = fresh('studio-python-');
  for (const name of ['Python39', 'Python311', 'Python310', 'Other']) { mkdirSync(join(root, name)); writeFileSync(join(root, name, 'python.exe'), ''); }
  assert.deepEqual(pythonCandidates(root).map((path) => path.split(/[\\/]/).at(-2)), ['Python311', 'Python310', 'Python39']);
  const real = ['Python314', 'Python313', 'Python312', 'Python311'].map((name) => join(homedir(), 'AppData/Local/Programs/Python', name)).find((dir) => existsSync(join(dir, 'python.exe')));
  if (process.platform !== 'win32' || !real) return;
  const file = join(root, 'config.toml');
  writeFileSync(file, 'model = "gpt-5"\n');
  assert.equal((await readCodexConfig(file, { python: pythonCandidates(root) })).configError, 'cli_config_invalid');
  symlinkSync(real, join(root, 'Python38'), 'junction');
  assert.equal((await readCodexConfig(file, { python: pythonCandidates(root) })).model, 'gpt-5');
});

test('AC-STU-08 N14 reading an older session never rewrites its journal', async (t) => {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const dir = fresh('studio-history-ro-');
  const old = '00000000-0000-4000-8000-000000000001';
  const journal = join(dir, 'live', old, 'demo.jsonl');
  mkdirSync(join(journal, '..'), { recursive: true });
  const event = { projectId: 'demo', sessionId: old, eventId: 'e1', taskId: 'T01', runId: 'r1', type: 'started', seq: 1, time: 1 };
  writeFileSync(journal, JSON.stringify(event) + '\n');
  appendFileSync(journal, '{"projectId":"demo","sess');
  const source = readFileSync(journal, 'utf8');
  const app = createStudioServer({ stateDir: dir, projects: [{ id: 'demo' }] });
  await app.listen(0); t.after(() => app.close());
  const headers = { origin: app.origin, 'content-type': 'application/json' };
  const auth = await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(app.bootstrap) });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const sessions = await (await fetch(app.origin + '/api/sessions?projectId=demo', { headers: { cookie } })).json();
  assert.equal(sessions.sessions.find((s) => s.sessionId === old).seq, 1);
  const history = await (await fetch(`${app.origin}/api/snapshot?projectId=demo&sessionId=${old}`, { headers: { cookie } })).json();
  assert.equal(history.events.length, 1);
  assert.equal(readFileSync(journal, 'utf8'), source);
  assert.deepEqual(readdirSync(join(journal, '..')), ['demo.jsonl']);
});

test('AC-DESK-01 launcher and PowerShell report a specific code for the failed step', () => {
  const stateDir = fresh('studio-launch-error-');
  const desktop = fileURLToPath(new URL('../../tools/studio/desktop.mjs', import.meta.url));
  const stop = spawnSync(process.execPath, [desktop, '--stop', '--state-dir', stateDir], { encoding: 'utf8', timeout: 10000 });
  assert.equal(stop.status, 1);
  assert.match(stop.stderr, /desktop_unavailable/);
  assert.match(stop.stderr, /dừng/);
  const script = fileURLToPath(new URL('../../tools/studio/desktop.ps1', import.meta.url));
  const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  if (process.platform !== 'win32') return;
  const missing = spawnSync(powershell, ['-NoProfile', '-File', script, '-Action', 'start', '-Fixture', '-StateDir', stateDir, '-NodePath', join(stateDir, 'missing-node.exe')], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /node_missing/);
  const relayed = spawnSync(powershell, ['-NoProfile', '-File', script, '-Action', 'stop', '-Fixture', '-StateDir', stateDir, '-NodePath', process.execPath], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(relayed.status, 1);
  assert.match(relayed.stderr, /desktop_unavailable/);
});

test('AC-STU-07 static files are read once at startup, not on every request', async (t) => {
  const { request, dir } = await server(t);
  writeFileSync(join(dir, 'public', 'index.html'), 'changed after start');
  assert.equal(await (await request('/')).text(), '<h1>Studio</h1>');
  assert.equal((await request('/missing.mjs')).status, 404);
});

test('AC-STU-07 fixture bootstrap keeps at most 100 unexpired codes', async (t) => {
  const { request } = await server(t, { fixture: true });
  for (let i = 0; i < 99; i++) assert.equal((await request('/api/fixture-bootstrap')).status, 200, String(i));
  assert.equal((await request('/api/fixture-bootstrap')).status, 429);
  assert.equal((await (await request('/health')).json()).fixture, true);
});

test('AC-STU-04 atomic writes retry a briefly locked destination', { skip: process.platform !== 'win32' }, async () => {
  const { writeAtomic } = await import('../../tools/studio/workflow.mjs');
  const { spawn } = await import('node:child_process');
  const file = join(fresh('studio-locked-'), 'saved.json');
  writeFileSync(file, 'old');
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const holder = spawn(powershell, ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','ReadWrite','None'); 'locked'; Start-Sleep -Milliseconds 250; $f.Close()`], { windowsHide: true });
  await new Promise((resolve) => holder.stdout.on('data', (chunk) => String(chunk).includes('locked') && resolve()));
  writeAtomic(file, 'new');
  await new Promise((resolve) => holder.on('close', resolve));
  assert.equal(readFileSync(file, 'utf8'), 'new');
});

test('AC-DESK-01 configuration loading that never finishes is cut off and reported as unchecked', async (t) => {
  const { serveDesktop } = await import('../../tools/studio/desktop.mjs');
  const { configureOperationLog } = await import('../../tools/studio/events.mjs');
  t.mock.method(process.stderr, 'write', () => true);
  const host = await serveDesktop({ stateDir: fresh('studio-config-timeout-'), port: 0, load: () => new Promise(() => {}), timeoutMs: 300 });
  t.after(() => { configureOperationLog(null); return host.close(); });
  const origin = host.app.origin;
  const auth = await fetch(origin + '/api/bootstrap', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(host.app.bootstrap) });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const { connections } = await (await fetch(origin + '/api/connections', { headers: { cookie } })).json();
  assert.deepEqual(connections.map((c) => c.error), ['config_unavailable', 'config_unavailable', 'config_unavailable']);
  assert.equal((await (await fetch(origin + '/health')).json()).fixture, false);
});

// Đợt D: bảo mật #2 (cấu hình runner) và #5 (tệp điều khiển agent/hook).
test('AC-STU-07 security #2 runner configuration and setup files cannot be edited by the coder', async () => {
  for (const path of ['vite.config.ts', 'babel.config.js', '.babelrc', '.babelrc.json', '.npmrc', 'bunfig.toml', 'GNUmakefile', 'go.mod', 'Cargo.toml',
    'build.rs', 'tsconfig.json', 'tsconfig.build.json', 'cypress.config.js', 'ava.config.mjs', 'jest.setup.js', 'vitest.setup.ts', 'src/setupTests.js']) {
    const options = liveSetup({ edits: [{ path, content: 'changed' }] }), ctx = context();
    const flow = createWorkflow(options);
    const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    const step = await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
    // .npmrc may hold a token, so the work stops before any agent gets it.
    assert.equal(step.error, path === '.npmrc' ? 'permission_denied' : 'gate_inputs_changed', path);
    assert.equal(existsSync(join(options.root, path)), false, path);
  }
});

test('AC-STU-07 security #5 agent instruction variants and host hooks are control files', () => {
  const { root } = setup();
  for (const path of ['CLAUDE.local.md', 'src/claude.local.md', 'AGENTS.override.md', 'pkg/GEMINI.custom.md', '.husky/pre-commit', 'a/.Husky/x',
    '.pre-commit-config.yaml', '.yarnrc.yml', '.yarnrc', '.cursorrules', '.windsurfrules', '.clinerules', '.githooks/pre-push']) {
    assert.throws(() => safeFile(root, path), /permission_denied/, path);
  }
  for (const path of ['docs/agents-guide.md', 'src/claude-client.mjs', 'README.md']) assert.equal(safeFile(root, path), join(root, path));
});

test('AC-CHAT-07 security key and environment files are stopped again right before their contents go into a packet', async () => {
  const edits = [{ path: 'result.txt', content: 'x' }], options = liveSetup({ edits }), ctx = context(), packets = [];
  writeFileSync(join(options.root, '.env'), 'PRIVATE');
  const { launch } = options.runtimeAdapter;
  options.runtimeAdapter.launch = (input) => { packets.push(input.packet); return launch(input); };
  const step = (flow, body) => flow.command({ projectId: 'p', ...body }, ctx);
  options.projects[0].files = ['result.txt', '.env'];
  const flow = createWorkflow(options), first = await step(flow, { action: 'dispatch', goal: 'build' });
  const refused = await step(flow, { action: 'approve', approvalId: first.approvalId, decision: 'approve' });
  assert.equal(refused.error, 'permission_denied', JSON.stringify(refused)); assert.match(refused.help ?? '', /\.env/); assert.equal(packets.length, 0);
  assert.match((await step(flow, { action: 'status' })).help, /\.env/);
  // "Cần sửa" at the gate reads the files as well.
  const later = liveSetup({ edits }); later.runtimeAdapter.launch = options.runtimeAdapter.launch; writeFileSync(join(later.root, 'site.PEM'), 'PRIVATE');
  const second = createWorkflow(later); let gate = await step(second, { action: 'dispatch', goal: 'build' });
  gate = await step(second, { action: 'approve', approvalId: gate.approvalId, decision: 'approve' }); assert.equal(gate.stage, 'gate');
  later.projects[0].files.push('site.PEM');
  const { taskId } = await step(second, { action: 'status' });
  const back = await step(second, { action: 'revise', taskId, approvalId: gate.approvalId, revision: gate.revision, text: 'Đổi cách ghi' });
  assert.match(back.help ?? '', /site\.PEM/, JSON.stringify(back)); assert.doesNotMatch(JSON.stringify(packets), /PRIVATE/);
});

test('AC-CHAT-07 security a harmless name that leads to a key folder counts as private', () => {
  const { root } = setup();
  mkdirSync(join(root, '.ssh')); mkdirSync(join(root, 'src')); writeFileSync(join(root, '.ssh', 'config'), 'PRIVATE'); writeFileSync(join(root, 'src', 'keys.mjs'), 'ok');
  symlinkSync(join(root, '.ssh'), join(root, 'docs'), 'junction');
  assertShareable(root, ['src/new/deep.mjs']); for (const path of ['docs/config', 'docs/new.txt']) assert.throws(() => assertShareable(root, ['src/keys.mjs', path]), (error) => error.message === 'permission_denied' && error.help.includes(path) && !error.help.includes('keys.mjs'), path);
  assertShareable(root, ['src/keys.mjs', 'src/environment.ts']);
});

test('AC-CHAT-07 security a path of 64 KB is refused at once', () => {
  const { root } = setup();
  for (const path of ['x/'.repeat(32000) + 'a', '.env'.repeat(16000) + '/', 'a'.repeat(64000)]) {
    const from = performance.now();
    assert.throws(() => assertShareable(root, [path]), /permission_denied/); assert.throws(() => safeFile(root, path), /permission_denied/);
    assert.ok(performance.now() - from < 100, 'took ' + (performance.now() - from));
  }
});

test('AC-CHAT-07 security values in a template are hidden from the agents and come back when the coder edits that file', async () => {
  const original = 'PORT=3000\r\nAPI_KEY=that-gia-tri-1\r\nNAME=x\r\n';
  const run = async (content) => {
    const options = liveSetup({ edits: [{ path: '.env.example', content }], existing: { '.env.example': original } }), ctx = context(), packets = [], { launch } = options.runtimeAdapter;
    options.runtimeAdapter.launch = (input) => { packets.push(input.packet); return launch(input); };
    const flow = createWorkflow(options), first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
    const step = await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx);
    assert.doesNotMatch(JSON.stringify(packets), /that-gia-tri/); assert.match(JSON.stringify(packets[0].relevant), /API_KEY=\[đã ẩn\]/);
    return { step, text: readFileSync(join(options.root, '.env.example'), 'utf8') };
  };
  const kept = await run('PORT=4000\nAPI_KEY=[đã ẩn]\nNAME=x\nNEW=1\n');
  assert.equal(kept.step.stage, 'gate', JSON.stringify(kept.step)); assert.equal(kept.text, 'PORT=4000\nAPI_KEY=that-gia-tri-1\nNAME=x\nNEW=1\n');
  // A hidden value the host cannot place is never written as it stands.
  const lost = await run('PORT=4000\nTOKEN_KEY=[đã ẩn]\n');
  assert.equal(lost.step.error, 'permission_denied'); assert.match(lost.step.help, /\.env\.example/); assert.equal(lost.text, original);
});
