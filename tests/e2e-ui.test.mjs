// Chạy thử đầu cuối, xem e2e-kit.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gate, T, keys } from './e2e-kit.mjs';


test('trang tràn ngang: FAIL với ui:C1', T, async (t) => {
  const { r } = await gate(t, 4927, (d) => {
    const f = path.join(d, '.team', 'gate.config.json');
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    c.web.pages = ['/overflow.html'];
    fs.writeFileSync(f, JSON.stringify(c));
  });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).some((k) => k.startsWith('ui:C1:')), JSON.stringify(keys(r)));
});
