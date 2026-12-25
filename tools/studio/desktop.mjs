import { createServer, connect } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join, resolve, delimiter } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { spawn } from 'node:child_process';
import { createStudioServer } from './server.mjs';
import { readCodexConfig, readClaudeConfig, loadVerifiedModels } from './local-config.mjs';
import { forgetSandboxes, runProcess } from './adapters.mjs';
import { gateImage } from './workflow.mjs';
export { processIdentity } from './process-identity.mjs';
import { processIdentity } from './process-identity.mjs';
import { logOperationError } from './events.mjs';
import { sharedReading } from './pace.mjs';

const defaultState = join(homedir(), '.agent-studio');
const pipeName = (dir) => process.platform === 'win32' ? '\\\\.\\pipe\\agent-studio-' + createHash('sha256').update(resolve(dir).toLowerCase()).digest('hex').slice(0, 32) : join(dir, 'desktop.sock');
export async function reconcileDesktopLock(stateDir) {
  const file = join(stateDir, 'desktop.lock');
  if (!existsSync(file)) return;
  const saved = readFileSync(file, 'utf8'), owner = JSON.parse(saved);
  if (!Number.isSafeInteger(owner.pid) || owner.pid < 1) throw new Error('desktop_running');
  let alive = true;
  try { process.kill(owner.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; else throw error; }
  if (alive) {
    const identity = await processIdentity(owner.pid);
    if (!identity || !owner.identity || identity === owner.identity) throw new Error('desktop_running');
  }
  if (existsSync(file) && readFileSync(file, 'utf8') === saved) unlinkSync(file);
}
export async function desktopControl(stateDir, action) {
  const owner = JSON.parse(readFileSync(join(stateDir, 'desktop.lock'), 'utf8'));
  return new Promise((resolve, reject) => {
    const socket = connect(pipeName(stateDir));
    let data = '';
    socket.setTimeout(2000, () => socket.destroy(new Error('desktop_unavailable')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify({ action, secret: owner.secret }) + '\n'));
    socket.on('data', (chunk) => { data += chunk; if (data.length > 8192) socket.destroy(new Error('desktop_unavailable')); });
    socket.on('end', () => { try { const result = JSON.parse(data); if (result.application !== 'agent-studio' || result.error) throw new Error(result.error ?? 'desktop_unavailable'); resolve(result); } catch (error) { reject(error); } });
  });
}
export async function startDesktopHost({ stateDir = defaultState, port = 4173, fixture = false, ...options } = {}) {
  mkdirSync(stateDir, { recursive: true });
  const file = join(stateDir, 'desktop.lock');
  const identity = await processIdentity(process.pid);
  if (!identity) throw new Error('desktop_identity_unavailable');
  const owner = { pid: process.pid, identity, secret: randomBytes(32).toString('hex') };
  try { writeFileSync(file, JSON.stringify(owner), { flag: 'wx', mode: 0o600 }); }
  catch { throw new Error('desktop_running'); }
  let app, controller, closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app?.close();
    if (controller?.listening) await new Promise((r) => controller.close(r));
    if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).secret === owner.secret) unlinkSync(file);
  };
  try {
    app = createStudioServer({ ...options, stateDir, desktop: true, fixture });
    await app.listen(port);
    controller = createServer((socket) => {
      let data = ''; socket.setTimeout(2000, () => socket.destroy());
      socket.on('error', () => {});
      socket.on('data', async (chunk) => {
        data += chunk;
        if (data.length > 1024) return socket.destroy();
        if (!data.endsWith('\n')) return;
        socket.pause();
        try {
          const request = JSON.parse(data);
          if (request.secret !== owner.secret || !['open', 'stop'].includes(request.action)) return socket.end('{}');
          if (request.action === 'stop' && app.busy?.()) return socket.end(JSON.stringify({ application: 'agent-studio', error: 'desktop_busy' }));
          socket.end(JSON.stringify({ application: 'agent-studio', origin: app.origin, ...(request.action === 'open' ? { bootstrap: app.issueBootstrap() } : {}) }));
          if (request.action === 'stop') await close();
        } catch { socket.end('{}'); }
      });
    });
    await new Promise((r, j) => { controller.once('error', j); controller.listen(pipeName(stateDir), r); });
    // Tailscale can take seconds to answer; opening Studio does not wait for it.
    app.reconcileRemote();
    return { app, close };
  } catch (error) { await close(); throw error; }
}

// The local Id of the approved gate image, or undefined. Also looked up by digest, in case the tag has moved on.
export async function findGateImage({ executable, cliScript }) {
  for (const name of [gateImage.tag, 'node@' + gateImage.digest]) {
    const inspected = await runProcess({ executable, args: [...(cliScript ? [cliScript] : []), 'image', 'inspect', name, '--format', '{{json .Id}} {{json .RepoDigests}}'],
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH }, timeoutMs: 5000 });
    const [, id, digests] = /^"(sha256:[a-f0-9]{64})" (\[.*\]|null)$/.exec(inspected.output?.trim() ?? '') ?? [];
    if (id && (id === gateImage.digest || JSON.parse(digests)?.some((digest) => digest.endsWith('@' + gateImage.digest)))) return id;
  }
}

// Docker of this computer and the approved image in it, as far as they are there.
async function findDocker() {
  const executable = (process.env.PATH ?? '').split(delimiter).map((path) => join(path, 'docker.exe')).find((path) => existsSync(path));
  const image = executable && await findGateImage({ executable });
  return { ...(executable ? { executable } : {}), ...(image ? { image } : {}) };
}
// Where the three tools are and what the files on this computer configure for them. lastCodex: see readCodexConfig.
async function loadRuntimes(stateDir, fixture = false, lastCodex) {
  const fixtureScript = fileURLToPath(new URL('../../tests/fixtures/studio/cli.mjs', import.meta.url));
  const known = loadVerifiedModels(stateDir);
  const runtimes = {};
  const npmScripts = { codex: '@openai/codex/bin/codex.js', claude: '@anthropic-ai/claude-code/cli.js' };
  for (const runtime of ['agy', 'claude', 'codex']) {
    let command = {};
    if (fixture) command = { executable: process.execPath, cliScript: fixtureScript, verified: true, allowedModels: ['sample'], catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] };
    else for (const path of (process.env.PATH ?? '').split(delimiter)) {
      const exe = join(path, runtime + '.exe');
      const script = npmScripts[runtime] && join(path, 'node_modules', npmScripts[runtime]);
      if (existsSync(exe)) { command = { executable: exe }; break; }
      if (script && existsSync(script)) { command = { executable: process.execPath, cliScript: script }; break; }
    }
    const authDir = join(stateDir, 'control', 'auth', runtime);
    mkdirSync(authDir, { recursive: true });
    runtimes[runtime] = { ...command, ...known[runtime], authDir };
    if (!fixture && runtime === 'claude') {
      const userHome = homedir();
      const cli = readClaudeConfig(join(userHome, '.claude', 'settings.json'), { managedByCli: true });
      runtimes.claude = { ...runtimes.claude, ...cli,
        allowedModels: known.claude?.allowedModels ?? cli.allowedModels,
        authEnv: { ...(cli.authEnv ?? {}), HOME: userHome, USERPROFILE: userHome,
          CLAUDE_CONFIG_DIR: join(userHome, '.claude') }, managedByCli: true };
    }
  }
  if (fixture) return { runtimes };
  const home = homedir(), codexHome = join(home, '.codex'), codex = await readCodexConfig(join(codexHome, 'config.toml'), { last: lastCodex });
  runtimes.codex = { ...runtimes.codex, ...codex, allowedModels: known.codex?.allowedModels ?? codex.allowedModels,
    authEnv: { ...codex.authEnv, HOME: home, USERPROFILE: home, CODEX_HOME: codexHome } };
  return { runtimes };
}
export async function loadDesktopOptions(stateDir, fixture = false) {
  const [options, gate] = await Promise.all([loadRuntimes(stateDir, fixture), fixture ? {} : findDocker()]);
  return { ...options, ...(gate.image ? { gate } : {}) };
}
// Listen first: Python, Docker and CLI discovery can take seconds on a cold start. Until loaded, API calls wait.
// A load that fails or exceeds timeoutMs counts as loaded with no configuration; every runtime then reports
// config_unavailable (not yet checked) and a late result is ignored.
// `reload` reads everything again: the runtimes before each run and check, Docker when it is missing or a check is asked for. A
// changed configuration is a new object and an unchanged one stays the same, so a run keeps the one it started with and
// whatever was found out with an old one can be told from the rest.
export async function serveDesktop({ stateDir, fixture = false, port, load = loadRuntimes, findGate = findDocker, timeoutMs = 60000, ...options }) {
  const runtimes = {}, gate = {}, lastCodex = {};
  async function loadInTime() {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('config_unavailable')), timeoutMs); });
    try { return (await Promise.race([load(stateDir, fixture, lastCodex), late])).runtimes; } catch (error) {
      logOperationError(error);
      return Object.fromEntries(['agy', 'claude', 'codex'].map((runtime) => [runtime, { configError: 'config_unavailable' }]));
    } finally { clearTimeout(timer); }
  }
  const findAgain = sharedReading(async (live) => {
    const found = fixture ? {} : await findGate();
    if (!live()) return;
    delete gate.image;
    Object.assign(gate, found);
  });
  const reload = {
    runtimes: sharedReading(async (live) => {
      for (const [runtime, config] of Object.entries(await loadInTime())) {
        if (!live() || isDeepStrictEqual(runtimes[runtime], config)) continue;
        runtimes[runtime] = config;
        if (runtime === 'codex') forgetSandboxes();
      }
    }),
    gate: () => findAgain().catch(logOperationError), // Without an answer the gate says itself that Docker is missing.
  };
  return startDesktopHost({ stateDir, fixture, port, runtimes, gate, reload, configuring: Promise.all([reload.runtimes(), reload.gate()]), ...options });
}
const failures = {
  desktop_running: 'Một phiên Agent Studio khác đang giữ khoá nhưng không trả lời. Chạy lối tắt "Agent Studio - Stop" hoặc đợi một phút rồi mở lại.',
  desktop_start_failed: 'Máy chủ Studio không lên kịp. Kiểm tra cổng 4173 có bị chương trình khác dùng không và xem logs/studio.log trong thư mục .agent-studio.',
  desktop_unavailable: 'Không liên lạc được với phiên Agent Studio đang chạy. Nếu Studio chưa mở thì không cần dừng; nếu đang mở, đóng trình duyệt rồi thử lại.',
  desktop_busy: 'Studio đang chạy một lượt việc. Ngắt lượt việc trong Studio rồi dừng lại.',
  desktop_browser_failed: 'Studio đã chạy nhưng không mở được trình duyệt. Kiểm tra Chrome hoặc trình duyệt mặc định.',
  desktop_identity_unavailable: 'Không xác định được tiến trình Studio. Kiểm tra PowerShell của Windows còn chạy được.',
};
async function main() {
  const index = process.argv.indexOf('--state-dir');
  const stateDir = index < 0 ? defaultState : resolve(process.argv[index + 1]);
  const fixture = process.argv.includes('--fixture');
  const action = process.argv.includes('--serve') ? 'serve' : process.argv.includes('--stop') ? 'stop' : 'open';
  if (action === 'serve') {
    // The one place that names the real Tailscale program: a fixed path, never looked up in PATH. Nothing runs until Sếp turns phone access on.
    const tailscale = fixture ? {} : { executable: join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe') };
    const host = await serveDesktop({ stateDir, fixture, tailscale });
    process.on('SIGINT', () => host.close()); process.on('SIGTERM', () => host.close()); return;
  }
  let result;
  try { result = await desktopControl(stateDir, action); }
  catch (error) {
    if (action === 'stop') throw new Error(error?.message === 'desktop_busy' ? 'desktop_busy' : 'desktop_unavailable');
    await reconcileDesktopLock(stateDir);
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve', '--state-dir', stateDir, ...(fixture ? ['--fixture'] : [])], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {}); child.unref();
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try { result = await desktopControl(stateDir, 'open'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    if (!result) throw new Error('desktop_start_failed');
  }
  if (action === 'stop') return;
  const health = await fetch(result.origin + '/health', { redirect: 'error', signal: AbortSignal.timeout(1000) }).then((r) => r.json()).catch(() => null);
  if (health?.application !== 'agent-studio') throw new Error('desktop_unavailable');
  const url = result.origin + '/#' + new URLSearchParams(result.bootstrap);
  const open = await runProcess({ executable: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoProfile', '-File', fileURLToPath(new URL('./desktop.ps1', import.meta.url)), '-Action', 'open'], input: url,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH }, timeoutMs: 3000 });
  if (open.error) throw new Error('desktop_browser_failed');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    const code = Object.hasOwn(failures, error?.message) ? error.message : /^E[A-Z]+$/.test(error?.code ?? '') ? error.code : 'desktop_failed';
    const step = process.argv.includes('--stop') ? 'dừng' : process.argv.includes('--serve') ? 'khởi động máy chủ' : 'mở';
    if (process.argv.includes('--serve')) logOperationError(error);
    process.stderr.write(`Không thể ${step} Agent Studio (mã ${code}). ${failures[code] ?? 'Kiểm tra Node, cổng 4173 và quyền thư mục .agent-studio, rồi thử lại.'}\n`);
    process.exitCode = 1;
  });
