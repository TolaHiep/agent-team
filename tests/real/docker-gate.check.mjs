// The gate of Studio in the real Docker, with the approved image and nothing else (AC-UAT-01). No fake CLI here: without
// Docker Desktop or the image these tests fail and say what to run. Containers of other work are never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { findGateImage } from '../../tools/studio/desktop.mjs';
import { gateImage, runIsolatedGate, snapshot } from '../../tools/studio/workflow.mjs';

const workshopRoot = fileURLToPath(new URL('../../', import.meta.url));
const approved = 'sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202';
const docker = (process.env.PATH ?? '').split(delimiter).map((path) => join(path, process.platform === 'win32' ? 'docker.exe' : 'docker')).find((path) => existsSync(path));
const ask = (...args) => spawnSync(docker, args, { encoding: 'utf8', timeout: 20000, windowsHide: true });
const junit = 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml';

// What the container really is, seen from the inside: the ordinary user, no network, a read-only system and one mount.
const inside = `import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
test('AC-01 the container is closed off', () => {
  assert.deepEqual([process.getuid(), process.getgid()], [1000, 1000]);
  assert.deepEqual(Object.keys(networkInterfaces()).filter((name) => name !== 'lo'), []);
  assert.throws(() => writeFileSync('/etc/studio', 'x'), /EROFS|EACCES/);
  assert.throws(() => writeFileSync('/home/node/studio', 'x'), /EROFS/);
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8').trim().split('\\n').map((line) => line.split(' ')[4]);
  const system = /^\\/($|proc|sys|dev|tmp$|etc\\/(resolv\\.conf|hostname|hosts)$)/;
  assert.deepEqual(mounts.filter((path) => !system.test(path)), ['/project']);
});
`;
const passing = `import test from 'node:test';\ntest('AC-01 result', () => {});\n`;
const failing = `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('AC-01 result', () => assert.equal(1, 2));\n`;

async function gate(t, testFile, test_cmd) {
  assert.ok(docker, 'Không thấy docker trong PATH. Cài hoặc mở Docker Desktop rồi chạy lại.');
  // The same lookup the desktop app uses, so an image under the right name with another content is refused here too.
  const image = await findGateImage({ executable: docker });
  assert.ok(image, `Docker Desktop chưa chạy hoặc thiếu image. Mở Docker Desktop, chạy: docker pull ${gateImage.tag}@${approved}`);
  assert.equal(gateImage.digest, approved);
  const root = mkdtempSync(join(tmpdir(), 'studio-docker-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.team'));
  writeFileSync(join(root, '.team', 'spec.md'), '- AC-01 [P0]: KHI chạy thử THÌ có kết quả\n');
  writeFileSync(join(root, '.team', 'gate.config.json'), JSON.stringify({ profile: 'node', test_cmd, results: { format: 'junit', path: '.team/junit.xml' } }));
  writeFileSync(join(root, 'result.test.mjs'), testFile);
  const started = [], from = performance.now();
  const result = await runIsolatedGate({ root, project: {}, runId: 'docker-gate', snapshot: snapshot(root) },
    { executable: docker, image, workshopRoot, onStart: (name) => started.push(name) });
  t.diagnostic(`${Math.round(performance.now() - from)} ms`);
  assert.equal(started.length, 1);
  assert.match(started[0], /^studio-gate-[0-9a-f-]{36}$/);
  const left = ask('container', 'ls', '--all', '--filter', 'name=' + started[0], '--format', '{{.Names}} {{.Status}}');
  assert.equal(left.status, 0, left.stderr);
  assert.equal(left.stdout.trim(), '', 'container của lượt này phải biến mất');
  assert.equal(result.stopped, true);
  const report = JSON.parse(readFileSync(join(root, '.team', 'gate-report.json'), 'utf8'));
  // The run works on a copy: apart from the report nothing appears in the repository.
  assert.equal(existsSync(join(root, '.team', 'junit.xml')), false);
  return { result, report, keys: report.issues.map(({ key }) => key) };
}

test('AC-UAT-01 a passing test in the real container gives PASS, as user 1000 without network', async (t) => {
  const { result, report, keys } = await gate(t, inside, junit);
  // PASS is only possible when user 1000 could write .team/junit.xml on the mounted copy: no result file is a FAIL.
  assert.deepEqual([report.decision, keys, result.result?.decision, result.error], ['PASS', [], 'PASS', undefined], JSON.stringify(report));
});

test('AC-UAT-01 a failing test in the real container gives FAIL test-fail', async (t) => {
  const { result, report, keys } = await gate(t, failing, junit);
  assert.deepEqual([report.decision, result.error, result.result], ['FAIL', 'gate_failed', undefined], JSON.stringify(report));
  assert.ok(keys.length && keys.every((key) => key.startsWith('test-fail:')), keys.join());
});

test('AC-UAT-01 a green JUnit file from a command that ends in an error gives FAIL run:test-cmd', async (t) => {
  const { result, report, keys } = await gate(t, passing, junit + '; exit 3');
  assert.deepEqual([report.decision, result.error, keys], ['FAIL', 'gate_failed', ['run:test-cmd']], JSON.stringify(report));
});
