// Chạy thử đầu cuối, xem e2e-kit.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gate, T } from './e2e-kit.mjs';

test('trang tốt: PASS', T, async (t) => {
  const { d, r } = await gate(t, 4917);
  t.diagnostic(`notes: ${JSON.stringify(r.notes)}`);
  assert.equal(r.decision, 'PASS', JSON.stringify(r));
  assert.deepEqual(r.issues, []);
  assert.ok(!r.notes.some((n) => /bỏ qua|chưa tới|không hợp lệ/.test(n)), JSON.stringify(r.notes)); // không bước nào bị bỏ
  assert.ok(fs.statSync(path.join(d, '.team', 'junit.xml')).size > 0, 'thiếu junit.xml');
  assert.ok(fs.readdirSync(path.join(d, '.team', 'ui-audit')).length > 0, 'ui-audit không ghi gì');
});
