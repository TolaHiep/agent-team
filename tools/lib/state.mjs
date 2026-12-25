import fs from 'node:fs';
import path from 'node:path';

export const GATED_ROUTES = ['feature', 'bugfix', 'ui-major', 'ui-minor', 'refactor', 'docs'];
export const isSeoGate = (route, phase) => route === 'seo' && phase === 6;
export const ROUTES = ['explore', 'feature', 'bugfix', 'ui-major', 'ui-minor', 'refactor', 'review', 'docs', 'seo'];

export function gateScope(scope = 'full', route) {
  if (scope !== 'full' && scope !== 'focused') throw new Error('scope phải là focused hoặc full.');
  if (scope === 'focused' && route !== undefined && route !== 'bugfix' && route !== 'ui-minor') throw new Error('scope=focused chỉ dùng cho bugfix và ui-minor.');
  return scope;
}

export class StateError extends Error {
  constructor(msg) { super(msg); this.name = 'StateError'; }
}

// State theo phiên: mỗi phiên (Claude, Codex...) một file, để nhiều phiên chạy song song không ghi đè nhau.
// Không có mã phiên (công cụ không cấp) thì dùng file chung active.json như cũ.
// AGENT_TEAM_SESSION ghi đè mã phiên (công cụ khác, hoặc test).
export function sessionId(env = process.env) {
  const raw = env.AGENT_TEAM_SESSION || env.CLAUDE_CODE_SESSION_ID || env.CODEX_THREAD_ID || '';
  const id = String(raw).replace(/[^A-Za-z0-9_-]/g, '');
  return id || null;
}

const dir = (root) => path.join(root, '.state');
const sessionsDir = (root) => path.join(dir(root), 'sessions');
export const stateFile = (root, sid) => (sid ? path.join(sessionsDir(root), `${sid}.json`) : path.join(dir(root), 'active.json'));

export function readState(root, sid = null) {
  let raw;
  try { raw = fs.readFileSync(stateFile(root, sid), 'utf8'); }
  catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new StateError(`Không đọc được file trạng thái: ${e.message}`);
  }
  try { return JSON.parse(raw); }
  catch (e) { throw new StateError(`File trạng thái bị hỏng (JSON không hợp lệ): ${e.message}`); }
}

export function writeState(root, s, sid = null, env = process.env) {
  const f = stateFile(root, sid);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const pid = Number(env.CLAUDE_PID);
  const out = sid && Number.isInteger(pid) && pid > 0 ? { ...s, pid } : s;
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(out, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

export function bumpRound(root, phase, sid = null) {
  const s = readState(root, sid);
  if (!s) throw new StateError('Không có dự án đang chạy để tăng số vòng.');
  s.rounds ??= {};
  const cur = s.rounds[phase];
  s.rounds[phase] = (Number.isInteger(cur) && cur > 0 ? cur : 0) + 1;
  writeState(root, s, sid, {}); // pid cũ nằm sẵn trong s
  return s.rounds[phase];
}

const STALE_MS = 2 * 3600 * 1000; // file không có pid: coi là bỏ dở sau 2 giờ không đổi
function alive(s, mtimeMs, now) {
  if (Number.isInteger(s.pid) && s.pid > 0) {
    try { process.kill(s.pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
  }
  return now - mtimeMs < STALE_MS;
}

const samePath = (a, b) => {
  const n = (x) => (process.platform === 'win32' ? path.resolve(String(x)).toLowerCase() : path.resolve(String(x)));
  return n(a) === n(b);
};

// Phiên khác (còn sống) đang giữ dự án này? Trả mô tả phiên đó hoặc null. Chỉ tính tuyến có gate.
export function findOwner(root, projectPath, sid = null, now = Date.now()) {
  const cands = [];
  try { for (const f of fs.readdirSync(sessionsDir(root))) if (f.endsWith('.json')) cands.push([f.slice(0, -5), path.join(sessionsDir(root), f)]); } catch { /* chưa có thư mục */ }
  cands.push([null, stateFile(root, null)]);
  for (const [id, f] of cands) {
    if (id === sid) continue;
    let s, st;
    try { st = fs.statSync(f); s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    if (!s || s.smoke || typeof s.project_path !== 'string') continue;
    if (!GATED_ROUTES.includes(s.route) && !isSeoGate(s.route, s.phase)) continue;
    if (!samePath(s.project_path, projectPath) || !alive(s, st.mtimeMs, now)) continue;
    return { session: id ?? 'active.json', route: s.route, phase: s.phase };
  }
  return null;
}

export function assertFree(root, projectPath, sid = null) {
  const o = findOwner(root, projectPath, sid);
  if (o) throw new StateError(`Dự án ${projectPath} đang do phiên khác giữ (${o.session}, tuyến ${o.route}, pha ${o.phase}). Hai phiên cùng một dự án sẽ ghi đè baseline và gate của nhau. Làm tiếp ở phiên đó, hoặc đóng phiên đó rồi chạy lại; chắc chắn phiên kia đã chết thì thêm takeover=true.`);
}

// Hook chọn state theo session_id trong stdin. Có file của phiên thì dùng; Claude luôn cấp mã phiên cho
// set-state nên không có file nghĩa là phiên này không làm dự án nào: không đọc file chung của phiên khác.
// Codex có thể truyền CODEX_THREAD_ID cho shell. Phiên có mã không dùng state chung.
export function hookState(root, input, agent, env = process.env) {
  if (agent === 'codex' && (env.AGENT_TEAM_SESSION || env.CODEX_THREAD_ID)) {
    const candidates = env.AGENT_TEAM_SESSION ? [env.AGENT_TEAM_SESSION] : [input?.session_id, env.CODEX_THREAD_ID];
    for (const raw of candidates) {
      const sid = sessionId({ AGENT_TEAM_SESSION: raw });
      if (!sid) continue;
      const state = readState(root, sid);
      if (state) return { sid, state };
    }
    const shared = readState(root, null);
    return {sid: null, state: shared?.smoke ? shared : null};
  }
  for (const raw of [input?.session_id, env.AGENT_TEAM_SESSION]) {
    const sid = sessionId({ AGENT_TEAM_SESSION: raw });
    if (sid && fs.existsSync(stateFile(root, sid))) return { sid, state: readState(root, sid) };
  }
  if (sessionId({ AGENT_TEAM_SESSION: input?.session_id }) && agent === 'claude') {
    const shared = readState(root, null); // ngoại lệ: state kiểm hook (smoke-hook setup) dựng từ terminal, không có mã phiên
    return { sid: null, state: shared?.smoke ? shared : null };
  }
  return { sid: null, state: readState(root, null) };
}

// Mọi đường ghi đè phiên đang ở pha có gate phải kiểm cùng một báo cáo.
export function assertGatePassed(s) {
  if (![4, 5, 6].includes(s?.phase)) return;
  const scope = gateScope(s.scope, s.route);
  if (!s.phaseId) throw new Error(`State cũ thiếu phaseId. Chạy node tools/set-state.mjs phase=${s.phase} rồi chạy lại gate trước khi chuyển pha.`);
  let rep = null;
  try { rep = JSON.parse(fs.readFileSync(path.join(String(s.project_path), '.team', 'gate-report.json'), 'utf8')); } catch { /* chưa có hoặc hỏng */ }
  if (!(rep?.decision === 'PASS' && rep.phase === s.phase && rep.route === s.route && rep.phaseId === s.phaseId &&
        (rep.scope === undefined ? 'full' : rep.scope) === scope &&
        (!isSeoGate(s.route, s.phase) || (s.seo_mode && rep.seo_mode === s.seo_mode)))) {
    throw new Error(`Gate pha ${s.phase} (tuyến ${s.route}) chưa PASS nên không được lên pha, đổi tuyến hay đổi dự án. Chạy gate cho PASS trước; chỉ dùng force=true sau ATTENTION khi người dùng bảo.`);
  }
}
