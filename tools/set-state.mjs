// Đổi state xưởng: node tools/set-state.mjs phase=5 waiting_user=false
// Kiểm hết các cặp trước, chỉ ghi khi tất cả hợp lệ.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readState, writeState, assertGatePassed, assertFree, findOwner, stateFile, sessionId, GATED_ROUTES, ROUTES, isSeoGate, gateScope } from './lib/state.mjs';

// AGENT_TEAM_ROOT chỉ để test ghi đè gốc xưởng.
const ROOT = process.env.AGENT_TEAM_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const int = (v) => (/^\d+$/.test(v) ? Number(v) : NaN);
const PARSE = {
  scope: gateScope,
  seo_mode: (v) => { if (/^[A-D]$/.test(v)) return v; throw new Error('seo_mode phải là A, B, C hoặc D.'); },
  phase: (v) => { const n = int(v); if (n >= 0 && n <= 7) return n; throw new Error(`phase phải là số nguyên 0–7, nhận "${v}".`); },
  route: (v) => { if (ROUTES.includes(v)) return v; throw new Error(`route không hợp lệ: "${v}". Chọn một trong: ${ROUTES.join(', ')}.`); },
  waiting_user: (v) => { if (v === 'true' || v === 'false') return v === 'true'; throw new Error(`waiting_user chỉ nhận true hoặc false, nhận "${v}".`); },
  max_rounds: (v) => { const n = int(v); if (n > 0) return n; throw new Error(`max_rounds phải là số nguyên dương, nhận "${v}".`); },
  project_path: (v) => {
    const p = path.resolve(v);
    if (v && fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
    throw new Error(`project_path không phải thư mục có thật: "${v}".`);
  },
  reset_rounds: (v) => { if (v === 'true') return true; throw new Error(`reset_rounds chỉ nhận true, nhận "${v}".`); },
  force: (v) => { if (v === 'true') return true; throw new Error(`force chỉ nhận true, nhận "${v}".`); },
  takeover: (v) => { if (v === 'true') return true; throw new Error(`takeover chỉ nhận true, nhận "${v}".`); },
};
const INIT = ['project_path', 'route', 'phase'];

export function setState(root, pairs, sid = null) {
  if (!pairs.length) throw new Error(`Thiếu tham số. Dùng: node tools/set-state.mjs key=value … (key: ${Object.keys(PARSE).join(', ')}).`);
  const upd = {};
  for (const a of pairs) {
    const i = a.indexOf('=');
    const k = i < 0 ? a : a.slice(0, i);
    if (!Object.hasOwn(PARSE, k)) throw new Error(`Key không được phép: "${k}". Chỉ nhận: ${Object.keys(PARSE).join(', ')}.`);
    if (i < 0) throw new Error(`Thiếu giá trị cho "${k}" (dạng ${k}=…).`);
    upd[k] = PARSE[k](a.slice(i + 1));
  }
  let s = readState(root, sid);
  // Phiên chạy từ trước khi có state theo phiên (state nằm ở active.json) quay lại: nhận state đó về phiên này
  // khi lệnh không chỉ định dự án và không phiên nào khác còn sống giữ dự án đó. Xoá active.json để chỉ còn một chủ.
  let adopted = false;
  if (!s && sid && !('project_path' in upd)) {
    const shared = readState(root, null);
    const owner = shared && !shared.smoke && typeof shared.project_path === 'string' ? findOwner(root, shared.project_path, sid) : null;
    if (shared && !shared.smoke && typeof shared.project_path === 'string' && fs.existsSync(shared.project_path) && (!owner || owner.session === 'active.json')) {
      s = shared;
      adopted = true;
    }
  }
  const creating = !s;
  if (creating) {
    // Tạo state tối thiểu (dùng cho explore/review, kể cả thư mục không phải git).
    if (!INIT.every((k) => k in upd)) throw new Error(`Không có dự án đang chạy (thiếu .state/active.json). Tạo bằng tools/new-project.mjs, hoặc truyền đủ ${INIT.join(', ')}.`);
    s = { project_path: upd.project_path, route: upd.route, phase: upd.phase, waiting_user: false, rounds: {}, max_rounds: 5 };
  }
  const { reset_rounds: reset, force, takeover, ...fields } = upd;
  const p = fields.phase ?? s.phase;
  const route = fields.route ?? s.route;
  const seo = isSeoGate(route, p);
  if (route === 'seo' && ![0, 6, 7].includes(p)) throw new Error('SEO dùng pha 0, 6 hoặc 7.');
  if (!seo && fields.seo_mode) throw new Error('seo_mode chỉ dùng cho SEO pha 6.');
  // Khoá dự án: phiên khác còn sống đang giữ dự án này ở tuyến có gate thì không nhận.
  const claiming = seo || (GATED_ROUTES.includes(route) && ('project_path' in fields || route !== s.route));
  if (claiming && !takeover) assertFree(root, fields.project_path ?? s.project_path, adopted ? null : sid);
  const norm = (x) => (process.platform === 'win32' ? path.resolve(String(x)).toLowerCase() : path.resolve(String(x)));
  const moved = ('project_path' in fields && norm(fields.project_path) !== norm(s.project_path)) || ('route' in fields && fields.route !== s.route);
  const scope = gateScope(fields.scope ?? (moved ? undefined : s.scope), route);
  const scopeChanged = scope !== (s.scope === undefined ? 'full' : s.scope);
  if (!moved && !creating && scopeChanged && p > s.phase && [4, 5, 6].includes(s.phase)) {
    throw new Error('Đổi scope ở pha hiện tại rồi chạy gate trước khi lên pha.');
  }
  if (scope === 'focused' && p === 6 && (creating || moved || scopeChanged || (s.phase !== 5 && s.phase !== 6))) {
    throw new Error('Pha 6 dùng scope=focused sau khi gate focused pha 5 PASS.');
  }
  if (scope === 'focused' && !creating && !moved && p === 7 && s.phase < 6) {
    throw new Error('Hoàn tất gate focused pha 6 trước khi sang pha 7.');
  }
  if (seo && !fields.seo_mode && (moved || !s.seo_mode)) throw new Error('Chọn seo_mode=A, B, C hoặc D trước khi làm hồ sơ SEO.');
  const newSeoRun = seo && fields.seo_mode !== undefined;
  // Pha 4–6: chỉ rời pha (lên pha, đổi tuyến, đổi dự án) khi gate đã PASS đúng pha+tuyến; hạ pha luôn được.
  if ((!force || (scope === 'focused' && p === 6)) && (moved || p > s.phase)) assertGatePassed(s);
  // Đổi dự án hoặc tuyến: bộ đếm, giới hạn vòng và cờ chờ của việc cũ không được mang sang.
  if (moved) {
    delete s.scope;
    s.rounds = {};
    s.max_rounds = 5;
    s.waiting_user = false;
  }
  // Sang pha mới (hoặc reset_rounds) thì đếm vòng gate (Stop) và vòng coder (SubagentStop) của pha đó lại từ 0.
  if (!seo) delete s.seo_mode;
  if (reset || newSeoRun || (!moved && scopeChanged) || ('phase' in fields && fields.phase !== s.phase)) {
    s.rounds = { ...(s.rounds ?? {}), [p]: 0, [`sub${p}`]: 0 };
  }
  // Vào pha 5: phát hiện/triage bảo mật của lần trước là cũ, lượt săn mới phải ghi lại.
  if (scope === 'full' && p === 5 && ((fields.phase === 5 && s.phase !== 5) || scopeChanged)) {
    for (const f of ['security-findings.json', 'security-triage.json']) fs.rmSync(path.join(String(fields.project_path ?? s.project_path), '.team', f), { force: true });
  }
  if (![4, 5, 6].includes(p)) delete s.phaseId;
  else if (moved || reset || newSeoRun || scopeChanged || p !== s.phase || !s.phaseId) s.phaseId = randomUUID();
  Object.assign(s, fields);
  writeState(root, s, sid);
  if (adopted) fs.rmSync(stateFile(root, null), { force: true });
  return s;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const s = setState(ROOT, process.argv.slice(2), sessionId());
    const seo = s.seo_mode ? ` seo_mode=${s.seo_mode} phaseId=${s.phaseId}` : '';
    const scope = s.scope ? ` scope=${s.scope}` : '';
    console.log(`Đã cập nhật: phase=${s.phase} route=${s.route} waiting_user=${s.waiting_user}${seo}${scope}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
