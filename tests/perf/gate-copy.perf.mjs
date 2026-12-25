// How long Studio stands still while the copy for the gate is cleaned: the size of the index and the number of key files are
// chosen by whoever made the project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { removeKeys } from '../../tools/studio/gate-deps.mjs';

test('AC-STU-07 AC-STU-04 a large index together with many key files never keeps the server waiting', async (t) => {
  const entries = Number(process.env.STUDIO_PERF_ENTRIES ?? 150000), keys = Number(process.env.STUDIO_PERF_KEYS ?? 1500);
  const base = mkdtempSync(join(tmpdir(), 'studio-index-')), root = join(base, 'p'), copy = join(base, 'copy', 'project'), id = '0'.repeat(39) + '1';
  mkdirSync(join(root, 'keys'), { recursive: true }); mkdirSync(join(copy, 'keys'), { recursive: true });
  const git = (input, ...args) => assert.equal(spawnSync('git', ['-C', root, ...args], { input, windowsHide: true }).status, 0);
  git('', 'init', '-q'); git(Array.from({ length: entries }, (_, i) => `100644 ${id}\tsource/folder${i % 500}/file${i}.txt\n`).join(''), 'update-index', '--index-info');
  for (let i = 0; i < keys; i++) writeFileSync(join(copy, 'keys', i + '.pem'), 'x');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const delay = monitorEventLoopDelay({ resolution: 5 }), from = performance.now(); delay.enable();
  const { left, unread } = await removeKeys(root, copy);
  await new Promise((resolve) => setTimeout(resolve, 20)); delay.disable();
  t.diagnostic(`total ${Math.round(performance.now() - from)} ms, longest stop ${Math.round(delay.max / 1e6)} ms`);
  assert.deepEqual([left.length, unread.length], [keys, 0]);
  assert.ok(delay.max / 1e6 < 400, `stood still for ${Math.round(delay.max / 1e6)} ms`);
});
