import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readState, writeState, assertGatePassed, assertFree, sessionId, GATED_ROUTES, ROUTES } from './lib/state.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TPL = path.join(ROOT, 'templates');
// Mỗi máy tự khai thư mục dự án trong workshop.local.json (không commit). Không có thì dùng ~/projects.
const LOCAL = path.join(ROOT, 'workshop.local.json');
const home = (...p) => path.join(os.homedir(), ...p);
const DEFAULT_ROOTS = {
  personal: home('projects'), company: home('projects'),
  ...(fs.existsSync(LOCAL) ? JSON.parse(fs.readFileSync(LOCAL, 'utf8')).roots : {}),
};
for (const k in DEFAULT_ROOTS) DEFAULT_ROOTS[k] = DEFAULT_ROOTS[k].replace(/^~(?=$|[\\/])/, os.homedir());
const TEAM_FILES = ['spec.md', 'plan.md', 'tasks.md', 'trace.md', 'decisions.md', 'gate.config.json'];
const STATUS_HEADING = '## TRẠNG THÁI';

const tpl = (f) => fs.readFileSync(path.join(TPL, f), 'utf8');

function checkRoute(route) {
  if (!ROUTES.includes(route)) {
    throw new Error(`Tuyến không hợp lệ: "${route}". Chọn một trong: ${ROUTES.join(', ')}.`);
  }
}

// Copy template vào .team/, không ghi đè file đã có.
function seedTeam(dir) {
  const team = path.join(dir, '.team');
  fs.mkdirSync(team, { recursive: true });
  for (const f of TEAM_FILES) {
    const dst = path.join(team, f);
    if (!fs.existsSync(dst)) fs.copyFileSync(path.join(TPL, f), dst);
  }
}

function ensureStatus(dir) {
  const f = path.join(dir, 'CLAUDE.md');
  const status = tpl('STATUS.md').replace('YYYY-MM-DD', new Date().toISOString().slice(0, 10));
  if (!fs.existsSync(f)) return fs.writeFileSync(f, status);
  const old = fs.readFileSync(f, 'utf8');
  if (!old.includes(STATUS_HEADING)) fs.writeFileSync(f, `${status}\n${old}`);
}

function newState(project_path, route) {
  return { project_path, route, phase: 0, waiting_user: false, rounds: {}, max_rounds: 5 };
}

export function createProject({ name, kind, route, roots = DEFAULT_ROOTS, workshop = ROOT, sid = null }) {
  if (!name || !name.trim()) throw new Error('Thiếu tên dự án.');
  if (/[\\/]|\.\./.test(name)) throw new Error('Tên dự án không được chứa /, \\ hoặc ..');
  if (!['personal', 'company'].includes(kind)) {
    throw new Error(`kind không hợp lệ: "${kind}". Chọn personal hoặc company.`);
  }
  checkRoute(route);
  assertGatePassed(readState(workshop, sid));
  const dir = path.resolve(roots[kind], name.trim());
  if (GATED_ROUTES.includes(route)) assertFree(workshop, dir, sid);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) {
    throw new Error(`Thư mục đã tồn tại và không rỗng: ${dir}. Không ghi đè.`);
  }
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  seedTeam(dir);
  ensureStatus(dir);
  writeState(workshop, newState(dir, route), sid);
  return dir;
}

export function attachRepo({ path: p, route, workshop = ROOT, sid = null, takeover = false }) {
  checkRoute(route);
  assertGatePassed(readState(workshop, sid));
  const dir = path.resolve(p);
  if (GATED_ROUTES.includes(route) && !takeover) assertFree(workshop, dir, sid);
  if (!fs.existsSync(dir) || !fs.existsSync(path.join(dir, '.git'))) {
    throw new Error(`Thư mục không phải repo git: ${dir}. Hãy chạy git init trước hoặc chọn đúng thư mục.`);
  }
  let ex;
  try {
    ex = path.resolve(dir, execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch { throw new Error(`Thư mục không phải repo git hợp lệ (git bị hỏng): ${dir}.`); }
  seedTeam(dir);
  ensureStatus(dir);
  const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
  if (!cur.split(/\r?\n/).some((l) => l.trim() === '.team/')) {
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    fs.appendFileSync(ex, `${cur && !cur.endsWith('\n') ? '\n' : ''}.team/\n`);
  }
  writeState(workshop, newState(dir, route), sid);
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const opt = (k) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
  try {
    const out = cmd === 'new' ? createProject({ name: arg, kind: opt('kind'), route: opt('route'), sid: sessionId() })
      : cmd === 'attach' ? attachRepo({ path: arg, route: opt('route'), sid: sessionId(), takeover: rest.includes('--takeover') })
      : (() => { throw new Error('Dùng: new <tên> --kind personal|company --route <tuyến> | attach <đường dẫn> --route <tuyến> [--takeover]'); })();
    console.log(out);
  } catch (e) { console.error(e.message); process.exit(1); }
}
