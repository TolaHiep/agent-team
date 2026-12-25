// Hook Stop/AfterAgent: chặn kết thúc khi gate FAIL, tối đa max_rounds vòng, rồi ghi ATTENTION.md.
// Stdin (Claude Code docs): Stop có session_id, cwd, stop_hook_active, last_assistant_message...;
// SubagentStop thêm agent_id, agent_type, agent_transcript_path. Claude Code tự giới hạn 8 lần chặn liên tiếp
// (reset khi agent gọi tool). Ta cố ý bỏ qua stop_hook_active: giới hạn thật là rounds[phase] trong state.
// AGENT_TEAM_GATE (chỉ để test, chỉ có hiệu lực khi có NODE_TEST_CONTEXT): đường dẫn module thay cho tools/gate.mjs.
// Luôn exit 0 ngay sau khi ghi stdout (tiến trình con sót lại không giữ được hook); chỉ chặn bằng JSON trên stdout.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hookState, bumpRound, ROUTES } from '../lib/state.mjs';
import { decideStop, formatHookOutput } from '../lib/decide-stop.mjs';

export const WORKSHOP = process.env.AGENT_TEAM_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AGENTS = ['claude', 'codex', 'gemini', 'antigravity'];

export function agentArg(argv) {
  const i = argv.indexOf('--agent');
  const a = i >= 0 ? argv[i + 1] : 'claude';
  if (AGENTS.includes(a)) return a;
  console.error(`Cảnh báo: --agent "${a}" không hợp lệ, dùng claude.`);
  return 'claude';
}

export function hookError(agent, reason) {
  console.error(reason);
  return formatHookOutput(agent, { action: 'block', reason: 'Chưa nghiệm thu. ' + reason });
}

async function main() {
  const agent = agentArg(process.argv.slice(2));
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* stdin rỗng/hỏng */ }
  let state, sid;
  try { ({ state, sid } = hookState(WORKSHOP, input, agent)); }
  catch (e) { return hookError(agent, 'state hỏng: ' + e.message); }
  if (state === null) return;
  if (!Number.isInteger(state.phase) || state.phase < 0 || state.phase > 7 || !ROUTES.includes(state.route)) return hookError(agent, 'state có pha hoặc tuyến không hợp lệ');
  // Chỉ chạy gate khi decideStop (với gate giả FAIL) sẽ không cho qua.
  if (decideStop(state, { decision: 'FAIL', issues: [] }, 1).action === 'allow') return;
  if (typeof state.project_path !== 'string' || !fs.statSync(state.project_path, {throwIfNoEntry:false})?.isDirectory()) return hookError(agent, 'Không thấy thư mục dự án');
  const max = Number.isInteger(state.max_rounds) && state.max_rounds > 0 ? state.max_rounds : 5;
  if ((state.rounds?.[state.phase] ?? 0) > max) return; // đã ghi ATTENTION.md rồi
  const gatePath = fileURLToPath(new URL('../gate.mjs', import.meta.url));
  const fake = process.env.NODE_TEST_CONTEXT && process.env.AGENT_TEAM_GATE;
  let gate;
  try {
    const { runGate } = await import(fake ? pathToFileURL(fake).href : '../gate.mjs');
    gate = await runGate(state.project_path, { phase: state.phase, route: state.route, phaseId: state.phaseId, seo_mode: state.seo_mode, scope: state.scope });
  }
  catch (e) { gate = { decision: 'FAIL', issues: [{ key: 'run:gate-crash', msg: `Gate bị lỗi: ${e.message}` }] }; }
  if (gate.decision === 'PASS') return;
  const round = bumpRound(WORKSHOP, state.phase, sid);
  const d = decideStop(state, gate, round, `node "${gatePath}" "${state.project_path}"`);
  if (d.action === 'attention') {
    const body = `# CẦN NGƯỜI XEM\n\n**Lý do:** ${d.reason}\n\n**Số vòng:** ${round - 1}/${max}\n\n## Lỗi\n\n${gate.issues.map((i) => `- ${i.msg}`).join('\n')}\n\nChi tiết: ${path.join(state.project_path, '.team', 'gate-report.json')}\n`;
    fs.writeFileSync(path.join(state.project_path, 'ATTENTION.md'), body);
    return;
  }
  return formatHookOutput(agent, d);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => hookError(agentArg(process.argv.slice(2)), e.message))
    .then((out) => process.stdout.write(out ?? '', () => process.exit(0)));
}
