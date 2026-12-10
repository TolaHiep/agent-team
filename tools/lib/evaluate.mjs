// Quyết định PASS/FAIL của gate. Thuần, fail-closed: nghi ngờ thì FAIL.
import { coverage } from './trace.mjs';
import { GATED_ROUTES, ROUTES } from './state.mjs';

const UI_BLOCKING = new Set(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C9', 'C10', 'C11']);
const UI_NOTES_ONLY = new Set(['C8', 'C12']); // C12: ảnh chụp, LLM chấm ở chỗ khác
const pct = (x) => `${Math.round(x * 100)}%`;
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const CONFIDENCES = ['high', 'medium', 'low'];
const UNFILTERABLE = ['run:', 'tool:', 'route:', 'ac:', 'ac-']; // lỗi của gate và lỗi phủ AC: baseline không được che
const isObj = (x) => x !== null && typeof x === 'object';
const findingKey = (f) => f.key ?? `sec:${f.tool}:${f.rule}:${String(f.file).replaceAll('\\', '/')}:${f.line}`;
const wellFormed = (f) => isObj(f) && SEVERITIES.includes(f.severity) && CONFIDENCES.includes(f.confidence);
const blocks = (f) => ['critical', 'high'].includes(f.severity) && ['high', 'medium'].includes(f.confidence) && f.verdict !== 'false_positive';

export function evaluate({ phase, route, results, acs, ui, security, docsMissing, runErrors, baseline } = {}) {
  if (route === 'explore' || route === 'review') return { decision: 'PASS', issues: [], notes: [] };
  if (!ROUTES.includes(route)) {
    return { decision: 'FAIL', issues: [{ key: 'route:unknown', msg: `Tuyến không hợp lệ: ${route}` }], notes: [] };
  }
  if (!Number.isInteger(phase)) {
    return { decision: 'FAIL', issues: [{ key: 'run:bad-phase', msg: `Pha không hợp lệ: ${String(phase)}` }], notes: [] };
  }
  if (!GATED_ROUTES.includes(route) || phase < 4) {
    return { decision: 'PASS', issues: [], notes: ['chưa tới pha chấm'] };
  }

  let issues = [];
  const notes = [];
  const add = (key, msg) => issues.push({ key, msg });

  const badInput = [['results', results], ['acs', acs]].filter(([, v]) => !Array.isArray(v));
  for (const [name] of badInput) add('run:bad-input', `Đầu vào ${name} phải là một mảng`);
  if (!badInput.length) {
    if (route !== 'docs') {
      for (const e of runErrors ?? []) add(e.key, e.msg);
      if (!results.length) add('run:no-results', 'Không có kết quả test');
      for (const r of results) {
        if (r.status === 'skip') add(`test-skip:${r.name}`, `Test bị bỏ qua: ${r.name}`);
        else if (r.status !== 'pass') add(`test-fail:${r.name}`, `Test thất bại: ${r.name}`);
      }
    }

    if (phase >= 5 && route !== 'docs') {
      if (route === 'feature' && !acs.length) add('ac-missing', 'Spec thiếu tiêu chí chấp nhận (AC)');
      if (acs.length) {
        const c = coverage(acs, results);
        for (const a of c.byAc) if (a.priority === 'P0' && a.status !== 'FULL') add(`ac:${a.id}`, `AC P0 chưa được test phủ: ${a.id}`);
        if (c.p1 < 0.8) add('ac-p1', `Phủ AC P1 chỉ ${pct(c.p1)}, cần ≥ 80%`);
        if (c.total < 0.8) add('ac-total', `Phủ AC tổng chỉ ${pct(c.total)}, cần ≥ 80%`);
      }

      if (Array.isArray(ui)) {
        for (const u of ui) {
          if (u?.pass === true) continue;
          const where = `${u?.check} ${u?.page} ${u?.viewport} ${u?.theme}${u?.detail ? `: ${u.detail}` : ''}`;
          if (UI_NOTES_ONLY.has(u?.check)) notes.push(`UI không chặn (${where})`);
          else add(`ui:${u?.check}:${u?.page}:${u?.viewport}:${u?.theme}`, `Lỗi giao diện ${where}`); // check lạ (C99) cũng chặn
        }
      } else if (route === 'ui-major' || route === 'ui-minor') add('tool:ui-missing', 'Chưa có kết quả kiểm giao diện');
      else if (ui !== undefined) add('run:bad-input', 'Đầu vào ui phải là một mảng');

      if (!isObj(security) || !Array.isArray(security.findings) || !Array.isArray(security.errors)) {
        add('tool:security-missing', 'Chưa chạy quét bảo mật hoặc kết quả hỏng');
      } else {
        for (const e of security.errors) {
          const tool = isObj(e) && typeof e.tool === 'string' && e.tool ? e.tool : 'unknown';
          add(`tool:${tool}`, `Công cụ bảo mật lỗi (${tool}): ${isObj(e) ? e.msg : String(e)}`);
        }
        for (const f of security.findings) {
          if (!wellFormed(f)) {
            add('tool:bad-finding', `Finding bảo mật không hợp lệ: ${JSON.stringify(f)}`);
            continue;
          }
          if (!blocks(f)) continue;
          const msg = `Lỗ hổng ${f.severity}/${f.confidence} (${f.tool}:${f.rule}) tại ${f.file}:${f.line}`;
          if (security.threatModelAssumed === true && f.tool === 'llm') notes.push(`${msg} — LLM, giả định mô hình đe dọa nên chỉ ghi chú`);
          else add(findingKey(f), msg);
        }
      }
    }
  }

  if (phase >= 6) {
    if (Array.isArray(docsMissing)) for (const p of docsMissing) add(`docs:${p}`, `Thiếu tài liệu: ${p}`);
    else add('tool:docs-missing', 'Chưa kiểm tài liệu hoặc kết quả hỏng');
  }

  if (baseline !== undefined && !Array.isArray(baseline)) notes.push('baseline không hợp lệ, bỏ qua');
  else if (baseline?.length) {
    const before = issues.length;
    issues = issues.filter((i) => UNFILTERABLE.some((p) => i.key.startsWith(p)) || !baseline.includes(i.key));
    if (before > issues.length) notes.push(`bỏ qua ${before - issues.length} lỗi có sẵn từ trước`);
  }
  return { decision: issues.length ? 'FAIL' : 'PASS', issues, notes };
}
