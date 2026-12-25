import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneBrowser } from './office-page.mjs';
import { launchBrowser } from './browser.mjs';

test('AC-DESK-01 desktop open prefers registered Chrome and falls back to the default browser', () => {
  const script = fileURLToPath(new URL('../../tools/studio/desktop.ps1', import.meta.url));
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const address = 'http://127.0.0.1:4173/#sessionId=fixture&code=abc';
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  for (const hasChrome of [true, false]) {
    const command = [
      'function Get-ItemPropertyValue { param($LiteralPath, $Name, $ErrorAction)',
      hasChrome ? "if ($LiteralPath -like '*chrome.exe') { '" + chrome + "' }" : '',
      '}',
      'function Test-Path { param($LiteralPath, $PathType) $LiteralPath -eq ' + "'" + chrome + "' }",
      'function Start-Process { param($FilePath, $ArgumentList) @{ file = $FilePath; arguments = $ArgumentList } | ConvertTo-Json -Compress }',
      "& '" + script.replaceAll("'", "''") + "' -Action open -Fixture",
    ].join('\n');
    const result = spawnSync(powershell, ['-NoProfile', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {
      input: address, encoding: 'utf8', windowsHide: true, timeout: 5000,
    });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), hasChrome ? { file: chrome, arguments: address } : { file: address, arguments: null });
  }
});

test('AC-DESK-01 repeated desktop open returns new bootstrap without starting another server, rejects foreign control', async (t) => {
  const { startDesktopHost, desktopControl } = await import('../../tools/studio/desktop.mjs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-desktop-'));
  const host = await startDesktopHost({ stateDir, port: 0, fixture: true }); t.after(() => host.close());
  const a = await desktopControl(stateDir, 'open'), b = await desktopControl(stateDir, 'open');
  assert.equal(a.origin, b.origin); assert.notEqual(a.bootstrap.code, b.bootstrap.code);
  const health = await fetch(a.origin + '/health'); assert.equal((await health.json()).application, 'agent-studio');
  assert.equal((await fetch(a.origin + '/api/desktop-control')).status, 401);
  await assert.rejects(startDesktopHost({ stateDir, port: 0, fixture: true }), /desktop_running/);
});

test('AC-DESK-01 port collision never opens a foreign service', async (t) => {
  const { createServer } = await import('node:http');
  const { startDesktopHost } = await import('../../tools/studio/desktop.mjs');
  const foreign = createServer((req, res) => res.end('foreign'));
  await new Promise((r) => foreign.listen(0, '127.0.0.1', r)); t.after(() => foreign.close());
  await assert.rejects(startDesktopHost({ stateDir: mkdtempSync(join(tmpdir(), 'studio-collision-')), port: foreign.address().port, fixture: true }), /EADDRINUSE/);
});

test('AC-DESK-05 fixture desktop loads isolated runtimes and completes proposal code review without reading a real account', async (t) => {
  const { startDesktopHost, loadDesktopOptions } = await import('../../tools/studio/desktop.mjs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-full-desktop-'));
  const path = mkdtempSync(join(tmpdir(), 'studio-new-project-'));
  const options = await loadDesktopOptions(stateDir, true);
  for (const key of ['customApi', 'providerArgs', 'authEnv']) assert.equal(options.runtimes.codex[key], undefined);
  const host = await startDesktopHost({ stateDir, port: 0, fixture: true, ...options, picker: async ({ nonce }) => ({ nonce, path }) });
  t.after(() => host.close());
  const origin = host.app.origin;
  const auth = await fetch(origin + '/api/bootstrap', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(host.app.bootstrap) });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const post = async (url, body) => (await fetch(origin + url, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const selected = await post('/api/projects/select', { mode: 'open' });
  const command = (body) => post('/api/commands', { projectId: selected.project.id, requestId: crypto.randomUUID(), ...body });
  const proposal = await command({ action: 'dispatch', goal: 'hello' });
  assert.equal(proposal.stage, 'spec');
  const ready = await command({ action: 'approve', approvalId: proposal.approvalId, revision: proposal.revision, decision: 'approve' });
  assert.equal(ready.taskId, proposal.taskId);
  const done = await command({ action: 'approve', approvalId: ready.approvalId, decision: 'approve' });
  assert.equal(done.status, 'completed'); assert.equal(done.taskId, proposal.taskId);
  assert.match(readFileSync(join(path, 'result.txt'), 'utf8'), /Kết quả/);
  const history = await (await fetch(origin + '/api/snapshot?projectId=' + selected.project.id, { headers: { cookie } })).json();
  assert.equal(new Set(history.events.map((e) => e.taskId)).size, 1);
  // Codex is only a fallback, so a run without quota errors uses the other two.
  assert.deepEqual([...new Set(history.events.map((e) => e.runtime).filter(Boolean))].sort(), ['agy', 'claude']);
});

const pinnedImage = 'sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202';
function dockerStub(images) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-docker-stub-'));
  const cliScript = join(dir, 'docker.mjs'), calls = join(dir, 'calls.jsonl');
  writeFileSync(cliScript, `import { appendFileSync } from 'node:fs';
    const args = process.argv.slice(2), images = ${JSON.stringify(images)};
    appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
    if (args[0] !== 'image') process.exit(125);
    const found = images[args[2]];
    if (!found) { console.error('No such image'); process.exit(1); }
    console.log(JSON.stringify(found.Id) + ' ' + JSON.stringify(found.RepoDigests));`);
  return { docker: { executable: process.execPath, cliScript }, calls: () => readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) };
}
test('AC-UAT-01 the gate image counts only when its Id or a RepoDigest is the approved sha256', async () => {
  const { findGateImage } = await import('../../tools/studio/desktop.mjs');
  const classic = 'sha256:' + 'b'.repeat(64), tag = 'node:24-bookworm-slim';
  for (const [images, expected] of [
    [{ [tag]: { Id: pinnedImage, RepoDigests: ['node@' + pinnedImage] } }, pinnedImage],
    // The classic image store reports the config digest as Id; docker run still gets that local Id.
    [{ [tag]: { Id: classic, RepoDigests: ['node@' + pinnedImage] } }, classic],
    [{ [tag]: { Id: classic, RepoDigests: ['node@sha256:' + 'c'.repeat(64)] } }, undefined],
    // A tag that moved on does not hide the approved image pulled by digest.
    [{ [tag]: { Id: classic, RepoDigests: [] }, ['node@' + pinnedImage]: { Id: pinnedImage, RepoDigests: ['node@' + pinnedImage] } }, pinnedImage],
    [{ 'agent-studio-gate:local': { Id: pinnedImage, RepoDigests: [] } }, undefined],
    [{}, undefined],
  ]) assert.equal(await findGateImage(dockerStub(images).docker), expected, JSON.stringify(images));
});

test('AC-UAT-01 the gate container runs the local image Id as an ordinary user with every isolation flag', async () => {
  const { runIsolatedGate, snapshot } = await import('../../tools/studio/workflow.mjs');
  const root = mkdtempSync(join(tmpdir(), 'studio-gate-args-')); mkdirSync(join(root, '.team'));
  writeFileSync(join(root, '.team', 'spec.md'), '- AC-01 [P0]: example');
  writeFileSync(join(root, '.team', 'gate.config.json'), JSON.stringify({ profile: 'node', test_cmd: 'node --test', results: { format: 'junit', path: '.team/junit.xml' } }));
  const stub = dockerStub({}), workshopRoot = fileURLToPath(new URL('../../', import.meta.url));
  const job = { root, project: {}, runId: 'r', snapshot: snapshot(root) };
  const failed = await runIsolatedGate(job, { ...stub.docker, image: pinnedImage, workshopRoot });
  assert.equal(failed.error, 'gate_failed');
  const [run] = stub.calls();
  assert.equal(run[0], 'run');
  assert.equal(run[run.indexOf('node') - 1], pinnedImage);
  assert.equal(run[run.indexOf('--user') + 1], '1000:1000');
  for (const flag of ['--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1g', '--cpus=2'])
    assert.ok(run.includes(flag), flag);
  assert.equal(run[run.indexOf('--tmpfs') + 1], '/tmp:rw,nosuid,size=256m');
  // One mount only: the temporary copy, never the project itself.
  const mounts = run.filter((arg, i) => run[i - 1] === '--mount' || /^(?:-v|--volume|--mount=)/.test(arg));
  assert.equal(mounts.length, 1);
  const [, source] = /^type=bind,source=(.+),target=\/project$/.exec(mounts[0]) ?? [];
  assert.ok(source?.startsWith(join(tmpdir(), 'studio-gate-')) && source !== root, mounts[0]);
  for (const image of ['node:24-bookworm-slim', 'node@' + pinnedImage]) {
    const refused = await runIsolatedGate(job, { ...stub.docker, image, workshopRoot });
    assert.equal(refused.error, 'permission_denied', image);
    for (const { help } of [failed, refused]) {
      assert.ok(help.includes('docker pull node:24-bookworm-slim@' + pinnedImage), help);
      assert.doesNotMatch(help, /agent-studio-gate/);
    }
  }
});

test('AC-DESK-04 REVIEW-R5 browser presents interrupted intake cancellation instead of unknown state', async (t) => {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const { readdirSync } = await import('node:fs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-cancel-ui-'));
  const path = mkdtempSync(join(tmpdir(), 'studio-cancel-project-'));
  const options = { stateDir, fixture: true, desktop: true, picker: async ({ nonce }) => ({ nonce, path }), propose: async () => ({ title: 'Cancel test', summary: 'Review cancellation', ac: ['AC-DESK-04: cancellation works'], files: ['result.txt'], hasUI: false, testCommand: 'node --test' }) };
  const first = createStudioServer(options); await first.listen(0);
  const auth = await fetch(first.origin + '/api/bootstrap', { method: 'POST', headers: { origin: first.origin, 'content-type': 'application/json' }, body: JSON.stringify(first.bootstrap) });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const post = async (url, body) => (await fetch(first.origin + url, { method: 'POST', headers: { cookie, origin: first.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const selected = await post('/api/projects/select', { mode: 'open' });
  await post('/api/commands', { action: 'dispatch', projectId: selected.project.id, requestId: 'start', goal: 'build' });
  await first.close();
  const file = join(stateDir, 'intake', readdirSync(join(stateDir, 'intake')).find((f) => f.endsWith('.intake')));
  const saved = JSON.parse(readFileSync(file, 'utf8')); delete saved.proposal; saved.stopped = true; writeFileSync(file, JSON.stringify(saved));
  const restarted = createStudioServer(options); await restarted.listen(0); t.after(() => restarted.close());
  // Drawing the 3D office in software blocks the page for about five seconds, so every answer from the server waits.
  const browser = await launchBrowser(sceneBrowser); t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(restarted.origin + '/#' + new URLSearchParams(restarted.bootstrap));
  const cancel = page.getByRole('button', { name: 'Hủy yêu cầu bị ngắt', exact: true });
  await cancel.waitFor({ state: 'visible', timeout: 5000 });
  await cancel.click();
  await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('Đã cập nhật'));
  assert.equal(await page.getByRole('button', { name: 'Kiểm tra trạng thái', exact: true }).count(), 0);
  assert.equal(await cancel.count(), 0);
});
