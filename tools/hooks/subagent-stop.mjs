// Hook SubagentStop: coder ở pha 4 chỉ được dừng khi test_cmd xanh. Lớp phụ (Claude/Codex).
// Tên subagent: stdin có `agent_type` (docs Claude Code). Mỗi lần chặn tính vào rounds['sub'+phase]; quá max_rounds thì cho qua.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hookState, bumpRound, GATED_ROUTES, gateScope } from '../lib/state.mjs';
import { runCmd } from '../lib/run.mjs';
import { formatHookOutput } from '../lib/decide-stop.mjs';
import { WORKSHOP, agentArg, hookError } from './stop.mjs';

async function main() {
  const agent = agentArg(process.argv.slice(2));
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* stdin rỗng/hỏng */ }
  if (String(input.agent_type ?? '').toLowerCase() !== 'coder') return;
  let state, sid;
  try { ({ state, sid } = hookState(WORKSHOP, input, agent)); }
  catch (e) { return hookError(agent, 'state hỏng: ' + e.message); }
  if (!state || state.phase !== 4 || state.waiting_user || !GATED_ROUTES.includes(state.route) || typeof state.project_path !== 'string') return;
  const max = Number.isInteger(state.max_rounds) && state.max_rounds > 0 ? state.max_rounds : 5;
  if ((state.rounds?.['sub4'] ?? 0) >= max) { console.error('Cảnh báo: coder đã bị chặn đủ số vòng, cho phép dừng.'); return; }
  function configError(reason) {
    bumpRound(WORKSHOP, 'sub4', sid);
    return hookError(agent, reason);
  }
  try {
    if (gateScope(state.scope, state.route) === 'focused') {
      const { runGate } = await import('../gate.mjs');
      const result = await runGate(state.project_path, { phase: 4, route: state.route, scope: state.scope, deadlineSec: 600, saveReport: false });
      if (result.decision === 'PASS') return;
      return configError(result.issues.map(({msg}) => msg).join('\n').slice(0, 1900));
    }
  } catch (e) { return configError(e.message); }
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(path.join(state.project_path, '.team', 'gate.config.json'), 'utf8')); }
  catch (e) { return configError(e.message); }
  if (cfg?.phase4) cfg = cfg.phase4;
  if (typeof cfg?.test_cmd !== 'string' || !cfg.test_cmd.trim()) return configError('Thiếu test_cmd');
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const own = Number(cfg.timeout_sec) > 0 ? Number(cfg.timeout_sec) : 600;
  const r = await runCmd(cfg.test_cmd, { cwd: state.project_path, timeoutSec: Math.min(own, 600), env });
  if (r.code === 0 && !r.timedOut) return;
  const tail = (r.timedOut ? 'quá thời gian' : `${r.out}\n${r.err}`).trim().split(/\r?\n/).slice(-20).join('\n');
  bumpRound(WORKSHOP, 'sub4', sid);
  return formatHookOutput(agent, { action: 'block', reason: `test chưa xanh: ${tail}`.slice(0, 2000) });
}

// Luôn exit 0 ngay sau khi ghi stdout: tiến trình con sót lại không giữ được hook.
main().catch((e) => hookError(agentArg(process.argv.slice(2)), e.message))
  .then((out) => process.stdout.write(out ?? '', () => process.exit(0)));
