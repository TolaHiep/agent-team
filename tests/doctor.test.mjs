import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTools } from '../tools/doctor.mjs';
import { runCmd } from '../tools/lib/run.mjs';

test('AC-COMPAT-01 doctor phân biệt thiếu, lỗi thoát và hết giờ bằng runner thật', async () => {
  const r = await checkTools({path:'', run: ([file]) => {
    if (file === 'git') return runCmd([process.execPath, '-e', 'process.exit(42)']);
    if (file === 'npx') return runCmd([process.execPath, '-e', 'setTimeout(()=>{},5000)'], {timeoutSec:0.1});
    return runCmd(['missing-tool-for-doctor-test']);
  }});
  const byName = Object.fromEntries(r.map(x => [x.name, x]));
  assert.equal(byName.git.reason, 'error');
  assert.match(byName.git.hint,/42/);
  assert.equal(byName.playwright.reason,'timeout');
  assert.equal(byName.semgrep.reason,'missing');
});

test('checkTools trả đủ 6 tool, mỗi tool có ok boolean', async () => {
  const r = await checkTools();
  assert.deepEqual(r.map(x => x.name), ['node','git','playwright','gitleaks','osv-scanner','semgrep']);
  for (const x of r) assert.equal(typeof x.ok, 'boolean');
});
test('tool thiếu có hint tiếng Việt', async () => {
  const r = await checkTools({ path: '' }); // PATH rỗng → mọi tool thiếu, trừ node đang chạy
  assert.equal(r.find(x => x.name === 'node').ok, true);
  assert.ok(r.filter(x => !x.ok).every(x => /cài/i.test(x.hint)));
});
