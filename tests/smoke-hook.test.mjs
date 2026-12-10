import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
process.env.AGENT_TEAM_ROOT = ws;
const { setup, status, clean } = await import('../tools/smoke-hook.mjs');
const statePath = path.join(ws, '.state', 'active.json');

test('setup dựng dự án trượt + state pha 5; status đọc vòng; clean chỉ xoá thứ mình tạo', () => {
  const dir = setup();
  assert.match(fs.readFileSync(path.join(dir, 'ac.test.js'), 'utf8'), /1 \+ 1, 3/);
  const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.deepEqual([s.phase, s.route, s.max_rounds, s.smoke], [5, 'feature', 1, true]);
  assert.deepEqual(status(), { project: dir, rounds: 0, attention: false });
  assert.equal(clean(), true);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(fs.existsSync(statePath), false);
});

test('không đè state của dự án thật', () => {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify({ project_path: ws, route: 'feature', phase: 4, rounds: {} }));
  assert.throws(() => setup(), /dự án thật/);
  assert.equal(clean(), false);
  assert.equal(fs.existsSync(statePath), true);
});
