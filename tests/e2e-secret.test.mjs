// Chạy thử đầu cuối, xem e2e-kit.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gate, T, keys } from './e2e-kit.mjs';


test('secret AWS giả trong mã nguồn: FAIL với sec:gitleaks', T, async (t) => {
  const { r } = await gate(t, 4937, (d) => {
    fs.mkdirSync(path.join(d, 'src'));
    // khoá giả, ghép lúc chạy để chính repo xưởng không chứa chuỗi giống secret
    fs.writeFileSync(path.join(d, 'src', 'config.js'), `export const awsKey = '${'AKIA' + 'Z7QX2M4K6N3P5R2T'}';\n`);
  });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).some((k) => k.startsWith('sec:gitleaks:')), JSON.stringify(keys(r)));
});
