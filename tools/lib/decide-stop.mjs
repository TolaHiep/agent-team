// Logic thuần của hook Stop: quyết định cho dừng, chặn hay báo ATTENTION.
import { GATED_ROUTES, ROUTES, isSeoGate } from './state.mjs';

export function decideStop(state, gate, round, gateCmd = 'node tools/gate.mjs <project>') {
  const allow = (reason) => ({ action: 'allow', reason });
  if (!state) return allow('Không có dự án đang chạy.');
  if (state.waiting_user) return allow('Đang chờ người dùng.');
  if (!Number.isInteger(state.phase)) return allow('State có phase không hợp lệ, hook bỏ qua (gate sẽ báo).');
  if (!ROUTES.includes(state.route)) return allow('State có route không hợp lệ, hook bỏ qua (gate sẽ báo).');
  if (!GATED_ROUTES.includes(state.route) && !isSeoGate(state.route, state.phase)) return allow('Tuyến không cần gate.');
  if (state.phase < 4 || state.phase > 6) return allow('Pha chưa cần gate.');
  if (!gate || gate.decision === 'PASS') return allow('Gate PASS.');
  const max = Number.isInteger(state.max_rounds) && state.max_rounds > 0 ? state.max_rounds : 5;
  const msgs = (gate.issues ?? []).slice(0, 10).map((i) => i.msg);
  if (!Number.isFinite(round) || !Number.isInteger(round) || round > max) return { action: 'attention', reason: `Gate vẫn FAIL sau ${max} vòng: ${msgs.join('; ')}` };
  const reason = `Gate FAIL (vòng ${round}/${max}): ${msgs.join('; ')} — sửa rồi chạy lại \`${gateCmd}\``;
  return { action: 'block', reason: reason.slice(0, 2000) };
}

const KEY = { claude: 'block', codex: 'block', gemini: 'deny', antigravity: 'continue' };
export function formatHookOutput(agent, d) {
  if (d.action !== 'block') return null;
  return JSON.stringify({ decision: KEY[agent] ?? 'block', reason: d.reason });
}
