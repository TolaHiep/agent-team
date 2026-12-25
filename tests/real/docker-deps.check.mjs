// The npm packages of a project in the real Docker gate, with the approved image and nothing else (AC-UAT-01). The package
// is written here, so nothing is downloaded. Without Docker Desktop or the image this fails and says what to run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { findGateImage } from '../../tools/studio/desktop.mjs';
import { gateImage, runIsolatedGate, snapshot } from '../../tools/studio/workflow.mjs';

const docker = (process.env.PATH ?? '').split(delimiter).map((path) => join(path, process.platform === 'win32' ? 'docker.exe' : 'docker')).find((path) => existsSync(path));

test('AC-UAT-01 AC-DESK-04 a project with an npm package passes the real gate, which cannot write into node_modules nor reach the network', async (t) => {
  assert.ok(docker, 'Không thấy docker trong PATH. Cài hoặc mở Docker Desktop rồi chạy lại.');
  const image = await findGateImage({ executable: docker });
  assert.ok(image, `Docker Desktop chưa chạy hoặc thiếu image. Mở Docker Desktop, chạy: docker pull ${gateImage.tag}@${gateImage.digest}`);
  const base = mkdtempSync(join(tmpdir(), 'studio-docker-deps, ')), root = join(base, 'dự án'); t.after(() => rmSync(base, { recursive: true, force: true }));
  const files = {
    '.team/spec.md': '- AC-01 [P0]: KHI chạy thử THÌ có kết quả\n',
    '.team/gate.config.json': JSON.stringify({ profile: 'node', test_cmd: 'npm test', results: { format: 'junit', path: '.team/junit.xml' } }),
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'cong-cu && node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml' }, devDependencies: { 'thu-vien': '1.0.0' } }),
    // The start file npm writes on Windows next to its .cmd; it has to work in the container.
    'node_modules/.bin/cong-cu': '#!/bin/sh\nbasedir=$(dirname "$0")\nexec node "$basedir/../thu-vien/cli.js" "$@"\n',
    'node_modules/thu-vien/package.json': '{"name":"thu-vien","version":"1.0.0","type":"module","exports":"./index.js"}',
    'node_modules/thu-vien/index.js': 'export const cong = (a, b) => a + b;\n', 'node_modules/thu-vien/cli.js': 'console.log("ok");\n',
    'result.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { cong } from 'thu-vien';
test('AC-01 dùng thư viện', () => {
  assert.equal(cong(1, 2), 3); assert.equal(process.getuid(), 1000);
  for (const path of ['node_modules/moi.js', 'node_modules/thu-vien/index.js', '/etc/studio']) assert.throws(() => writeFileSync(path, 'x'), /EROFS|EACCES/, path);
  assert.deepEqual(Object.keys(networkInterfaces()).filter((name) => name !== 'lo'), []);
  const system = /^\\/($|proc|sys|dev|tmp$|etc\\/(resolv\\.conf|hostname|hosts)$)/;
  assert.deepEqual(readFileSync('/proc/self/mountinfo', 'utf8').trim().split('\\n').map((line) => line.split(' ')[4]).filter((path) => !system.test(path)).sort(), ['/project', '/project/node_modules']);
});
`,
  };
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); }
  const started = [], result = await runIsolatedGate({ root, project: {}, runId: 'docker-deps', snapshot: snapshot(root) },
    { executable: docker, image, workshopRoot: fileURLToPath(new URL('../../', import.meta.url)), onStart: (name) => started.push(name) });
  const report = JSON.parse(readFileSync(join(root, '.team', 'gate-report.json'), 'utf8'));
  assert.deepEqual([report.decision, result.result?.decision, result.stopped], ['PASS', 'PASS', true], JSON.stringify([report, result]));
  // The packages of the project are as they were, and the container is gone.
  assert.deepEqual(readdirSync(join(root, 'node_modules')).sort(), ['.bin', 'thu-vien']); assert.equal(readFileSync(join(root, 'node_modules/thu-vien/index.js'), 'utf8'), files['node_modules/thu-vien/index.js']);
  assert.equal(spawnSync(docker, ['container', 'ls', '--all', '--filter', 'name=' + started[0], '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true }).stdout.trim(), '');
});
