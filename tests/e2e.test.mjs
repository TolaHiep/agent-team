// Chạy thử đầu cuối: gate thật (Playwright + ui-audit + gitleaks/osv/semgrep) trên fixture web. Chậm (~1,5 phút mỗi ca).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runGate } from '../tools/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'proj-web');
// Fixture không chứa đường dẫn máy: thay chỗ giữ chỗ bằng gốc xưởng khi chép.
const fill = (f, map) => fs.writeFileSync(f, Object.entries(map).reduce((s, [k, v]) => s.replaceAll(k, v), fs.readFileSync(f, 'utf8')));
const T = { timeout: 400_000 };
const env = (() => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; })();
const keys = (r) => r.issues.map((i) => i.key);

async function gate(t, mutate = () => {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-web-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.cpSync(FIX, d, { recursive: true });
  fill(path.join(d, '.team', 'gate.config.json'), { '{{WORKSHOP}}': ROOT.replaceAll('\\', '/') });
  fill(path.join(d, 'ac.spec.mjs'), { '{{WORKSHOP_URL}}': pathToFileURL(ROOT).href });
  mutate(d);
  return { d, r: await runGate(d, { env, phase: 5, route: 'feature' }) };
}

test('trang tốt: PASS', T, async (t) => {
  const { d, r } = await gate(t);
  t.diagnostic(`notes: ${JSON.stringify(r.notes)}`);
  assert.equal(r.decision, 'PASS', JSON.stringify(r));
  assert.deepEqual(r.issues, []);
  assert.ok(!r.notes.some((n) => /bỏ qua|chưa tới|không hợp lệ/.test(n)), JSON.stringify(r.notes)); // không bước nào bị bỏ
  assert.ok(fs.statSync(path.join(d, '.team', 'junit.xml')).size > 0, 'thiếu junit.xml');
  assert.ok(fs.readdirSync(path.join(d, '.team', 'ui-audit')).length > 0, 'ui-audit không ghi gì');
});

test('trang tràn ngang: FAIL với ui:C1', T, async (t) => {
  const { r } = await gate(t, (d) => {
    const f = path.join(d, '.team', 'gate.config.json');
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    c.web.pages = ['/overflow.html'];
    fs.writeFileSync(f, JSON.stringify(c));
  });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).some((k) => k.startsWith('ui:C1:')), JSON.stringify(keys(r)));
});

test('secret AWS giả trong mã nguồn: FAIL với sec:gitleaks', T, async (t) => {
  const { r } = await gate(t, (d) => {
    fs.mkdirSync(path.join(d, 'src'));
    // khoá giả, ghép lúc chạy để chính repo xưởng không chứa chuỗi giống secret
    fs.writeFileSync(path.join(d, 'src', 'config.js'), `export const awsKey = '${'AKIA' + 'Z7QX2M4K6N3P5R2T'}';\n`);
  });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).some((k) => k.startsWith('sec:gitleaks:')), JSON.stringify(keys(r)));
});
