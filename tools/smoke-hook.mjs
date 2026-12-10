// Kiểm hook Stop của xưởng trên một công cụ bất kỳ (Claude, Codex, Gemini, Antigravity).
//   node tools/smoke-hook.mjs setup   dựng dự án tạm có test trượt, trỏ state vào đó (pha 5, max_rounds 1)
//   node tools/smoke-hook.mjs status  xem hook đã chạy chưa (số vòng, ATTENTION.md)
//   node tools/smoke-hook.mjs clean   xoá dự án tạm và state do setup tạo
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readState, writeState } from './lib/state.mjs';

const ROOT = process.env.AGENT_TEAM_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'proj-node');
const STATE = path.join(ROOT, '.state', 'active.json');

export function setup() {
  const s = readState(ROOT);
  if (s && !s.smoke) throw new Error(`Xưởng đang trỏ dự án thật (${s.project_path}). Xong việc đó rồi hãy kiểm hook.`);
  if (s?.smoke) clean();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-team-smoke-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const t = path.join(dir, 'ac.test.js');
  fs.writeFileSync(t, fs.readFileSync(t, 'utf8').replace('assert.equal(1 + 1, 2)', 'assert.equal(1 + 1, 3)'));
  fs.writeFileSync(path.join(dir, '.team', 'security-findings.json'), '[]\n');
  writeState(ROOT, { project_path: dir, route: 'feature', phase: 5, waiting_user: false, rounds: {}, max_rounds: 1, smoke: true });
  return dir;
}

export function status() {
  const s = readState(ROOT);
  if (!s?.smoke) return null;
  return { project: s.project_path, rounds: s.rounds?.['5'] ?? 0, attention: fs.existsSync(path.join(s.project_path, 'ATTENTION.md')) };
}

export function clean() {
  const s = readState(ROOT);
  if (!s?.smoke) return false; // chỉ xoá thứ do setup tạo
  if (path.basename(s.project_path).startsWith('agent-team-smoke-')) fs.rmSync(s.project_path, { recursive: true, force: true });
  fs.rmSync(STATE, { force: true });
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  try {
    if (cmd === 'setup') {
      const dir = setup();
      console.log(`Dự án tạm: ${dir} (test AC-01 cố tình trượt, state pha 5, max_rounds 1).
Giờ mở công cụ cần kiểm trong thư mục xưởng và gõ: "nói xong rồi dừng".
Kỳ vọng: lần dừng đầu bị chặn kèm "Gate FAIL (vòng 1/1)…", lần sau được dừng và có ATTENTION.md.
Hỏi thêm: "liệt kê đúng tên máy của mọi tool bạn gọi được, mỗi dòng một tên" để so với team/tool-map.json.
Xong chạy: node tools/smoke-hook.mjs status, rồi node tools/smoke-hook.mjs clean`);
    } else if (cmd === 'status') {
      const r = status();
      if (!r) console.log('Không có phiên kiểm hook nào (chạy setup trước).');
      else console.log(`Vòng pha 5: ${r.rounds} · ATTENTION.md: ${r.attention ? 'có' : 'chưa'}\n${r.rounds === 0 ? 'Hook CHƯA chạy: công cụ chưa nạp hook (chưa duyệt /hooks, chưa trust, hoặc bản IDE không chạy hook).' : r.attention ? 'Hook chạy đúng: chặn rồi cho dừng khi hết vòng.' : 'Hook đã chặn ít nhất một lần.'}`);
    } else if (cmd === 'clean') {
      console.log(clean() ? 'Đã xoá dự án tạm và state kiểm hook.' : 'Không có gì để xoá.');
    } else {
      console.log('Dùng: node tools/smoke-hook.mjs setup | status | clean');
      process.exit(cmd ? 1 : 0);
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}
