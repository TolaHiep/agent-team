// Gate thật (Playwright + ui-audit + gitleaks/osv/semgrep) trên fixture web, dùng cho các tệp e2e-*.test.mjs. Mỗi tệp một cặp cổng để
// chạy song song: `port` cho server mà gate dựng, `port + 1` cho webServer của Playwright.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runGate } from '../tools/gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'proj-web');
// Fixture không chứa đường dẫn máy: thay chỗ giữ chỗ bằng gốc xưởng khi chép.
const fill = (f, map) => fs.writeFileSync(f, Object.entries(map).reduce((s, [k, v]) => s.replaceAll(k, v), fs.readFileSync(f, 'utf8')));
export const T = { timeout: 400_000 };
const env = (() => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; })();
export const keys = (r) => r.issues.map((i) => i.key);

export async function gate(t, port, mutate = () => {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-web-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.cpSync(FIX, d, { recursive: true });
  fill(path.join(d, '.team', 'gate.config.json'), { '{{WORKSHOP}}': ROOT.replaceAll('\\', '/') });
  fill(path.join(d, 'ac.spec.mjs'), { '{{WORKSHOP_URL}}': pathToFileURL(ROOT).href });
  for (const file of ['.team/gate.config.json', 'playwright.config.mjs']) fill(path.join(d, file), { 4917: String(port), 4918: String(port + 1) });
  mutate(d);
  return { d, r: await runGate(d, { env, phase: 5, route: 'feature' }) };
}
