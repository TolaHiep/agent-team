// Gate: chạy test, (web) kiểm UI, quét bảo mật, kiểm docs, ghi .team/gate-report.json. Fail-closed.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runCmd, startServer } from './lib/run.mjs';
import { readState, sessionId, GATED_ROUTES, gateScope } from './lib/state.mjs';
import { validateTimeout } from './lib/command.mjs';
import { checkSeo } from './lib/seo-gate.mjs';
import { parseAcs, parseJunit, parseAcceptance } from './lib/trace.mjs';
import { evaluate } from './lib/evaluate.mjs';
import { runScanners } from './lib/scanners.mjs';
import { audit as uiAudit, prepareOut } from './ui-audit.mjs';

// AGENT_TEAM_ROOT chỉ để test ghi đè gốc xưởng.
const WORKSHOP = process.env.AGENT_TEAM_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readOr = (f, dflt) => { try { return fs.readFileSync(f, 'utf8'); } catch { return dflt; } };
// Ngân sách thời gian chung: Stop hook bị giết ở 900s sẽ thành fail-open, nên gate tự dừng trước.
const withBudget = (p, sec) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(Object.assign(new Error('hết ngân sách thời gian'), { gateTimeout: true })), Math.max(sec, 0) * 1000);
  Promise.resolve(p).then(res, rej).finally(() => clearTimeout(t));
});
const tail = (s) => s.trim().split(/\r?\n/).slice(-20).join('\n');
const baselineDigest = (raw, {phase, route, uiChecked, osvSkipped}) =>
  createHash('sha256').update(JSON.stringify([raw, phase, route, uiChecked, ...(osvSkipped === true ? [true] : [])])).digest('hex');

export async function runGate(projectDir, { phase, route, phaseId, seo_mode, scope = 'full', baseline = false, saveReport = true, deadlineSec = 840, env, scan = runScanners, audit = uiAudit } = {}) {
  const team = path.join(projectDir, '.team');
  const focused = gateScope(scope, route) === 'focused';
  if (focused && baseline) throw new Error('baseline cần scope=full.');
  if (route === 'seo') {
    if (baseline) throw new Error('SEO không dùng baseline.');
    if (phase === 0) return {decision:'PASS', issues:[], notes:['Tư vấn SEO không cần hồ sơ.']};
    const out = checkSeo(path.join(team, 'seo'), phase, phaseId, seo_mode);
    return writeReport(team, out, {phase, route, phaseId, seo_mode, scope});
  }
  const runErrors = [];
  const err = (key, msg) => runErrors.push({ key, msg });
  const gated = Number.isInteger(phase) && phase >= 4 && GATED_ROUTES.includes(route);
  const needTests = gated && route !== 'docs' && (!focused || phase < 6);
  const deadline = Date.now() + deadlineSec * 1000; // mốc tuyệt đối, truyền xuống máy quét
  const left = () => (deadline - Date.now()) / 1000;
  const basePath = path.join(team, 'baseline.json');
  if (baseline && fs.existsSync(basePath)) throw new Error('baseline đã có; xoá tay nếu người dùng đồng ý');
  const input = { phase, route, scope, results: [], acs: [], runErrors };
  let selected = [];

  if (gated) {
    let cfg;
    try {
      cfg = JSON.parse(fs.readFileSync(path.join(team, 'gate.config.json'), 'utf8'));
      if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('không phải object');
    } catch (e) { err('run:no-config', `Thiếu hoặc hỏng gate.config.json: ${e.message}`); }

    if (cfg) {
      if (!focused) {
        try { input.acs = parseAcs(readOr(path.join(team, 'spec.md'), '')); }
        catch (e) { err('ac-duplicate', e.message); }
      }
      if (focused) {
        const focus = cfg.focused;
        if (Array.isArray(focus?.acs) && focus.acs.length && new Set(focus.acs).size === focus.acs.length &&
            focus.acs.every((id) => typeof id === 'string' && /^AC-(?:[A-Z][A-Z0-9]*-)?\d{2,}$/.test(id))) {
          selected = focus.acs;
          if (phase === 5) {
            try {
              input.acs = parseAcs(readOr(path.join(team, 'spec.md'), ''), selected);
              for (const id of selected) if (!input.acs.some((ac) => ac.id === id)) err(`ac:${id}`, `AC trong focused.acs chưa khai báo trong spec.md: ${id}`);
            } catch (e) { err('ac-duplicate', e.message); }
          }
        } else err('run:bad-focused', 'focused.acs cần mảng mã AC không rỗng và không trùng.');
        if (needTests) {
          try { validateTimeout(focus?.timeout_sec); }
          catch (e) { err('run:bad-focused', `focused.timeout_sec không hợp lệ: ${e.message}`); }
          const test = phase === 4 && Object.hasOwn(focus ?? {}, 'phase4') ? focus.phase4 : focus;
          if (!runErrors.length) await runTests(projectDir, { ...test, timeout_sec: focus.timeout_sec }, input, err, env, left);
        }
      } else if (needTests) await runTests(projectDir, phase === 4 && cfg.phase4 ? cfg.phase4 : cfg, input, err, env, left);
      if (!focused && phase >= 5 && route !== 'docs') {
        if (cfg.profile === 'web') input.ui = await runWeb(projectDir, cfg, err, audit, left);
        const plan = readOr(path.join(team, 'plan.md'), '');
        // ponytail: scan thua cuộc đua ngân sách thì tiến trình quét tự chết theo timeout (≤ deadline) của nó
        if (left() <= 0) err('run:gate-timeout', 'Hết ngân sách thời gian trước bước quét bảo mật');
        else try { input.security = { ...(await withBudget(scan(projectDir, { env, timeoutSec: 300, deadline }), left())), threatModelAssumed: hasThreatAssumption(plan) }; }
        catch (e) {
          if (e.gateTimeout) err('run:gate-timeout', 'Hết ngân sách thời gian ở bước quét bảo mật');
          input.security = { findings: [], errors: [{ tool: 'scanners', msg: String(e.message ?? e) }], threatModelAssumed: false };
        }
      }
      if (phase >= 6) {
        const missing = (p) => {
          if (typeof p !== 'string') return true;
          const file = path.resolve(projectDir, p);
          return !fs.statSync(file, {throwIfNoEntry:false})?.isFile() || !readOr(file, '').trim();
        };
        if (!Array.isArray(cfg.docs)) err('run:bad-docs', 'Cần khai báo mảng docs');
        else {
          input.docsMissing = cfg.docs.filter(missing);
          if (route !== 'docs' && missing('.team/report.md')) input.docsMissing.push('.team/report.md');
        }
      }
    }
  }

  let out;
  if (baseline) {
    const r = evaluate(input);
    fs.mkdirSync(team, { recursive: true });
    const raw = JSON.stringify(r.issues.map((i) => i.key), null, 2);
    fs.writeFileSync(basePath, raw);
    const uiChecked = Array.isArray(input.ui);
    const osvSkipped = input.security?.osvSkipped;
    out = { decision: 'PASS', issues: [], notes: [`Đã ghi baseline ${r.issues.length} lỗi có sẵn`],
      uiChecked, osvSkipped, baselineDigest: baselineDigest(raw, {phase, route, uiChecked, osvSkipped}) };
  } else if (focused) {
    out = { ...evaluate(input), scope, acs: selected };
    out.notes.push(`Phạm vi focused, AC đã chọn: ${selected.join(', ') || 'chưa khai báo'}.`);
    out.notes.push(phase >= 6
      ? 'Chỉ kiểm tài liệu. Bỏ qua chạy lại test, kiểm giao diện toàn phần và quét bảo mật.'
      : 'Chỉ chạy lệnh test trong focused. Bỏ qua kiểm giao diện toàn phần và quét bảo mật.');
  } else {
    const raw = readOr(basePath, undefined);
    let b;
    if (raw !== undefined) { try { b = JSON.parse(raw); } catch { b = null; } }
    if (Array.isArray(b)) {
      try {
        const report = JSON.parse(readOr(path.join(team, 'baseline-report.json'), 'null'));
        if (report?.route === route && report.baselineDigest === baselineDigest(raw, report)) input.baselineScope = report;
      } catch { /* Báo cáo cũ hoặc hỏng không chứng minh được phạm vi đã kiểm. */ }
    }
    out = evaluate({ ...input, baseline: b });
  }
  return saveReport || baseline ? writeReport(team, out, {phase, route, phaseId, scope}, baseline) : out;
}

function writeReport(team, out, metadata, baseline = false) {
  fs.mkdirSync(team, { recursive: true });
  fs.writeFileSync(path.join(team, baseline ? 'baseline-report.json' : 'gate-report.json'), JSON.stringify({ ...out, ...metadata, at: new Date().toISOString() }, null, 2));
  return out;
}

function hasThreatAssumption(plan) {
  let inModel = false;
  for (const line of plan.split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(line)) inModel = /^##\s+Mô hình đe d(?:oạ|ọa)\s*$/iu.test(line);
    else if (inModel && /\(giả định\)\s*$/.test(line)) return true;
  }
  return false;
}

async function runTests(dir, cfg, input, err, env, left) {
  if (typeof cfg.test_cmd !== 'string' || !cfg.test_cmd.trim()) return err('run:test-cmd', 'gate.config.json chưa có test_cmd');
  // results: một {format, path} hoặc mảng (vd. unit test và Playwright UAT ghi hai file riêng)
  const list = cfg.results == null ? [] : Array.isArray(cfg.results) ? cfg.results : [cfg.results];
  const focused = input.scope === 'focused';
  if (focused && !list.length) return err('run:no-results', 'focused.results cần khai báo ít nhất một tệp kết quả test.');
  const files = [];
  for (const x of list) {
    const p = typeof x?.path === 'string' && x.path ? path.resolve(dir, x.path) : null;
    const rel = p && path.relative(dir, p);
    if (!p || !rel || rel.startsWith('..') || path.isAbsolute(rel) || (fs.existsSync(p) && !fs.statSync(p).isFile())) {
      err('run:bad-results', `results.path phải là file nằm trong dự án: ${x?.path}`);
      continue;
    }
    if (focused && (!['junit', 'acceptance'].includes(x.format) || /^\.team[\\/](?:baseline(?:-report)?|gate-report)\.json$/i.test(rel))) {
      err('run:bad-results', `focused.results không hợp lệ: ${x.path}`);
      continue;
    }
    files.push({ p, format: x.format, name: x.path });
  }
  if (focused && input.runErrors.length) return;
  for (const f of files) fs.rmSync(f.p, { force: true }); // file cũ không được che việc test không chạy
  const own = Number(cfg.timeout_sec) > 0 ? Number(cfg.timeout_sec) : 600;
  const eff = Math.min(own, left());
  if (eff <= 0) return err('run:gate-timeout', 'Hết ngân sách thời gian trước bước chạy test');
  const cenv = { ...(env ?? process.env) };
  delete cenv.NODE_TEST_CONTEXT; // gate chạy trong node --test thì test con vẫn phải in kết quả
  const r = await runCmd(cfg.test_cmd, { cwd: dir, timeoutSec: eff, env: cenv });
  if (r.timedOut) err(eff < own ? 'run:gate-timeout' : 'run:test-timeout', `Lệnh test quá thời gian (${Math.round(eff)}s)`);
  else if (r.code === null) err('run:test-cmd', `Không chạy được lệnh test: ${tail(r.err || r.out)}`);
  for (const f of files) {
    const raw = readOr(f.p, undefined);
    if (raw === undefined) { if (focused || files.length > 1) err('run:no-results', `Không có file kết quả test: ${f.name}`); continue; }
    try {
      if (f.format !== 'junit' && f.format !== 'acceptance') throw new Error(`format lạ: ${f.format}`);
      const results = f.format === 'acceptance' ? parseAcceptance(raw) : parseJunit(raw);
      if (focused && (!results.length || results.some(({ name }) => !name.trim()))) throw new Error('cần kết quả test có tên');
      input.results.push(...results);
    } catch (e) { err('run:bad-results', `Không đọc được file kết quả test ${f.name}: ${e.message}`); }
  }
  if (r.code !== null && r.code !== 0 && !r.timedOut && !input.results.some((x) => x.status !== 'pass')) err('run:test-cmd', `Lệnh test thoát mã ${r.code}: ${tail(r.out + '\n' + r.err)}`);
}

async function runWeb(dir, cfg, err, audit, left) {
  const w = cfg.web ?? {};
  if (!Array.isArray(w.pages) || !w.pages.length) { err('run:web-pages', 'gate.config.json: web.pages phải là mảng trang không rỗng'); return undefined; }
  // web.themes / web.viewports (tuỳ chọn): chỉ quét theme dự án có thật; bỏ trống thì đủ ma trận.
  const opt = {};
  for (const [k, re] of [['themes', /^(light|dark)$/], ['viewports', /^\d+x\d+$/]]) {
    if (w[k] === undefined) continue;
    if (!Array.isArray(w[k]) || !w[k].length || !w[k].every((x) => re.test(String(x)))) { err(`run:web-${k}`, `gate.config.json: web.${k} phải là mảng không rỗng (${k === 'themes' ? '"light", "dark"' : 'dạng "360x740"'})`); return undefined; }
    opt[k] = w[k];
  }
  if (left() <= 0) { err('run:gate-timeout', 'Hết ngân sách thời gian trước bước kiểm giao diện'); return undefined; }
  let srv;
  try {
    srv = await startServer(w.start_cmd, w.url, { cwd: dir, timeoutSec: Math.min(60, left()) });
  } catch (e) { err('run:web-start', `Server web không lên: ${e.message}`); return undefined; }
  const ac = new AbortController(); // audit bị bỏ dở thì đóng trình duyệt, không để chạy tiếp
  const outDir = path.join(dir, '.team', 'ui-audit', 'gate');
  try {
    prepareOut(outDir);
    return await withBudget(audit({ baseUrl: w.url, pages: w.pages, outDir, signal: ac.signal, ...opt }), left());
  }
  catch (e) { e.gateTimeout ? err('run:gate-timeout', 'Hết ngân sách thời gian ở bước kiểm giao diện') : err('run:ui-audit', `Kiểm giao diện lỗi: ${e.message}`); return undefined; }
  finally { ac.abort(); await srv.stop(); }
}

function parseArgs(argv) {
  const o = { baseline: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baseline') o.baseline = true;
    else if (argv[i] === '--phase') o.phase = Number(argv[++i]);
    else if (argv[i] === '--route') o.route = argv[++i];
    else rest.push(argv[i]);
  }
  if (rest.length !== 1) throw new Error('Cách dùng: node tools/gate.mjs <projectDir> [--phase N] [--route R] [--baseline]');
  o.dir = path.resolve(rest[0]);
  return o;
}

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

async function main() {
  try {
    const a = parseArgs(process.argv.slice(2));
    let { phase, route } = a;
    const s = readState(WORKSHOP, sessionId());
    const matches = typeof s?.project_path === 'string' && same(path.resolve(s.project_path), a.dir);
    if (phase === undefined || route === undefined) {
      if (!matches) throw new Error('Không có state khớp với dự án này, hãy truyền --phase và --route.');
      phase ??= s.phase; route ??= s.route;
    }
    const current = matches && s.phase === phase && s.route === route;
    if (matches && s.route === 'seo' && s.phase === 6 && !current) throw new Error('Hãy chạy gate đúng pha 6 và tuyến seo của phiên.');
    const scope = matches ? gateScope(s.scope, s.route) : 'full';
    if (scope === 'focused' && !a.baseline && !current) throw new Error('Hãy chạy gate đúng pha và tuyến focused trong state.');
    const r = await runGate(a.dir, { phase, route, baseline: a.baseline, scope: a.baseline ? 'full' : scope, phaseId: current ? s.phaseId : undefined, seo_mode: current ? s.seo_mode : undefined });
    console.log(`${r.decision}${r.issues.map((i) => `\n- [${i.key}] ${i.msg}`).join('')}${r.notes.map((n) => `\n  ghi chú: ${n}`).join('')}`);
    process.exit(r.decision === 'PASS' ? 0 : 1);
  } catch (e) {
    console.error(`Gate lỗi: ${e.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
