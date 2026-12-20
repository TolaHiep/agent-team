// Chạy gitleaks / osv-scanner / semgrep, chuẩn hoá về Finding. Fail-closed:
// tool không chạy, mã thoát lạ, hết giờ, JSON hỏng => errors, không bao giờ là "sạch".
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { runCmd } from './run.mjs';

const LOCKFILE = /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|requirements.*\.txt|poetry\.lock|Pipfile\.lock|go\.sum|Cargo\.lock|composer\.lock)$/;
const SKIP_DIRS = new Set(['node_modules', '.git']);

const rel = (dir, f) => {
  const abs = isAbsolute(f) ? f : resolve(dir, f);
  return relative(resolve(dir), abs).replaceAll('\\', '/');
};
const mk = (tool, rule, file, line, severity, confidence) => ({
  tool, rule, file, line, severity, confidence, key: `sec:${tool}:${rule}:${file}:${line}`,
});

// dir mặc định '' => giữ nguyên đường dẫn trong JSON (đã tương đối)
export function normalizeGitleaks(json, dir = '') {
  // không bao giờ copy Secret/Match
  return json.map((l) => mk('gitleaks', l.RuleID, dir ? rel(dir, l.File) : String(l.File).replaceAll('\\', '/'), l.StartLine, 'high', 'high'));
}

function osvScore(group, vulns) {
  const n = Number.parseFloat(group?.max_severity);
  if (Number.isFinite(n)) return n;
  let best = NaN;
  for (const v of vulns) for (const s of v.severity ?? []) {
    const x = Number.parseFloat(s.score);
    if (Number.isFinite(x) && /^[\d.]+$/.test(String(s.score))) best = Number.isNaN(best) ? x : Math.max(best, x);
  }
  return best;
}
const osvSev = (s) => (Number.isNaN(s) ? 'medium' : s >= 9 ? 'critical' : s >= 7 ? 'high' : s >= 4 ? 'medium' : 'low');
// ponytail: không tính CVSS từ vector; thiếu điểm số thì coi 'medium' (đủ để hiện, không chặn)

export function normalizeOsv(json, dir = '') {
  const out = [];
  for (const r of json.results ?? []) {
    const file = dir ? rel(dir, r.source?.path ?? '') : String(r.source?.path ?? '').replaceAll('\\', '/');
    for (const p of r.packages ?? []) {
      for (const v of p.vulnerabilities ?? []) {
        const group = (p.groups ?? []).find((g) => g.ids?.includes(v.id));
        const f = mk('osv', v.id, file, 1, osvSev(osvScore(group, [v])), 'high');
        f.key = `sec:osv:${v.id}:${file}:${p.package?.name}@${p.package?.version}`; // lockfile không có dòng: dùng gói làm khoá
        out.push(f);
      }
    }
  }
  return out;
}

const SEMGREP_SEV = { CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low', ERROR: 'high', WARNING: 'medium', INFO: 'low' };
export function normalizeSemgrep(json, dir = '') {
  return (json.results ?? []).map((r) =>
    mk('semgrep', r.check_id, dir ? rel(dir, r.path) : String(r.path).replaceAll('\\', '/'), r.start?.line ?? 0, SEMGREP_SEV[r.extra?.severity] ?? 'high', 'medium'));
}

async function hasLockfile(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && await hasLockfile(join(dir, e.name))) return true;
    } else if (LOCKFILE.test(e.name)) return true;
  }
  return false;
}

const parse = (text) => {
  try { return JSON.parse(text); } catch (e) { throw new Error(`JSON hỏng: ${e.message}`); }
};
const why = (r, okCodes) =>
  r.timedOut ? 'quá thời gian' : r.code === null ? `không chạy được: ${r.err.trim().slice(0, 200)}` : !okCodes.includes(r.code) ? `mã thoát bất thường ${r.code}: ${r.err.trim().slice(0, 200)}` : null;

// deadline: mốc tuyệt đối (ms) của gate; mỗi bước chỉ được min(timeoutSec, thời gian còn lại).
export async function runScanners(dir, { env, timeoutSec = 300, deadline = Infinity, run = runCmd } = {}) {
  // ponytail: changedOnly chưa hỗ trợ, luôn quét cả thư mục; sau này giới hạn theo git diff
  dir = resolve(dir);
  const findings = [], errors = [];
  let osvSkipped;
  let opts;
  const step = async (tool, fn) => {
    const sec = Math.min(timeoutSec, (deadline - Date.now()) / 1000);
    if (!(sec > 0)) { errors.push({ tool, msg: 'hết ngân sách thời gian' }); return; }
    opts = { cwd: dir, env, timeoutSec: sec };
    try { await fn(); } catch (e) { errors.push({ tool, msg: String(e.message ?? e) }); }
  };

  await step('gitleaks', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'gl-'));
    try {
      const report = join(tmp, 'r.json');
      const r = await run(['gitleaks', 'detect', '--no-git', '--source', dir, '--report-format', 'json', '--report-path', report, '--redact'], opts);
      const bad = why(r, [0, 1]);
      if (bad) throw new Error(bad);
      let txt;
      try { txt = await readFile(report, 'utf8'); } catch { throw new Error(`không có báo cáo: ${r.err.trim().slice(0, 200)}`); }
      findings.push(...normalizeGitleaks(parse(txt), dir));
    } finally { await rm(tmp, { recursive: true, force: true }); }
  });

  await step('osv', async () => {
    if (!await hasLockfile(dir)) {
      osvSkipped = true;
      return;
    }
    const r = await run(['osv-scanner', 'scan', '-r', dir, '--format', 'json'], opts);
    if (r.code === 128 && /No package sources found/.test(r.err)) {
      osvSkipped = true;
      return;
    }
    const bad = why(r, [0, 1]);
    if (bad) throw new Error(bad);
    findings.push(...normalizeOsv(parse(r.out), dir));
  });

  await step('semgrep', async () => {
    // ponytail: `--config auto` bắt buộc bật metrics; dùng p/default để giữ --metrics off. Vẫn cần mạng: offline => lỗi tool.
    const r = await run(['semgrep', 'scan', '--config', 'p/default', '--json', '--metrics', 'off', dir], opts);
    const bad = why(r, [0]);
    if (bad) throw new Error(bad);
    const j = parse(r.out);
    const hard = (j.errors ?? []).filter((e) => e.level === 'error');
    if (!Array.isArray(j.results)) throw new Error('JSON thiếu results');
    if (hard.length) throw new Error(`semgrep báo lỗi quét: ${String(hard[0].message ?? hard[0].type).slice(0, 200)}`);
    findings.push(...normalizeSemgrep(j, dir));
  });

  const team = async (name) => {
    try { return (await readFile(join(dir, '.team', name), 'utf8')).replace(/^\uFEFF/, ''); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  await step('llm', async () => {
    const t = await team('security-findings.json');
    if (t === null) throw new Error('chưa có .team/security-findings.json — lượt săn chưa chạy');
    const a = JSON.parse(t);
    if (!Array.isArray(a)) throw new Error('phải là một mảng');
    for (const f of a) {
      const file = String(f?.file).replaceAll('\\', '/');
      const n = { tool: 'llm', rule: f?.rule, file, line: f?.line, severity: f?.severity, confidence: f?.confidence };
      if (typeof f?.message === 'string') n.message = f.message;
      findings.push({ ...n, key: `sec:llm:${n.rule}:${file}:${n.line}` });
    }
  });
  await step('triage', async () => {
    const t = await team('security-triage.json');
    if (t === null) return;
    const a = JSON.parse(t);
    if (!Array.isArray(a)) throw new Error('phải là một mảng');
    for (const v of a) {
      const reason = typeof v?.reason === 'string' ? v.reason.trim() : '';
      if (v?.verdict === 'false_positive' && !reason) continue; // thiếu lý do: bỏ qua
      if (v?.verdict !== 'false_positive' && v?.verdict !== 'confirmed') continue;
      for (const f of findings) if (f.key === v.key) { f.verdict = v.verdict; if (reason) f.reason = reason; }
    }
  });
  return { findings, errors, ...(osvSkipped ? { osvSkipped } : {}) };
}
