import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { runProcess } from './adapters.mjs';
import { logOperationError } from './events.mjs';
import { processIdentity } from './process-identity.mjs';
import { writeAtomic } from './workflow.mjs';

const minute = 60 * 1000;
const pairingTtl = 2 * minute;
const dialogSilence = 10 * 1000;
const deviceTtl = 30 * 24 * 60 * minute;
const lastSeenStep = 5 * minute;
const maxDevices = 5;
const unnamed = 'Điện thoại';

const help = {
  tailscale_missing: 'Chưa thấy Tailscale trên máy này. Hãy cài Tailscale rồi bật lại.',
  tailscale_stopped: 'Tailscale chưa chạy. Hãy mở Tailscale, bấm Connect rồi bật lại.',
  tailscale_login_required: 'Tailscale chưa đăng nhập hoặc máy chưa được duyệt. Hãy đăng nhập trong ứng dụng Tailscale rồi bật lại.',
  tailscale_https_required: 'Tailnet chưa bật chứng chỉ HTTPS. Hãy bật HTTPS Certificates ở trang DNS trong bảng quản trị Tailscale rồi bật lại.',
  tailscale_user_required: 'Máy này không gắn với một tài khoản Tailscale cá nhân nên không kiểm được người mở. Hãy đăng nhập Tailscale bằng tài khoản của Sếp.',
  tailscale_unrecognized: 'Không đọc được trạng thái Tailscale. Hãy cập nhật Tailscale rồi thử lại.',
  port_in_use: 'Cổng dành cho điện thoại đã có việc khác dùng trong Tailscale Serve, hoặc cấu hình Serve có dạng lạ. Studio không thay đổi gì.',
  port_not_allowed: 'Không được dùng cổng này cho điện thoại.',
  target_not_allowed: 'Địa chỉ đích không hợp lệ.',
  serve_failed: 'Tailscale không mở được địa chỉ cho điện thoại. Hãy thử bật lại.',
  serve_changed: 'Cấu hình Tailscale Serve đã bị việc khác thay đổi. Studio để nguyên; hãy kiểm tra Tailscale Serve trên máy này.',
  serve_stale: 'Địa chỉ cũ của Studio còn trong Tailscale Serve mà không xác định được tiến trình giữ nó. Hãy khởi động lại Tailscale rồi thử lại.',
  serve_stopped: 'Địa chỉ cho điện thoại đã ngừng vì Tailscale đóng kết nối. Hãy bật lại.',
  remote_not_configured: 'Bản Studio này chưa được chỉ định chương trình Tailscale nên không mở được cho điện thoại. Hãy mở Studio bằng ứng dụng trên máy tính.',
  remote_state_corrupt: 'Tệp cấu hình truy cập điện thoại bị hỏng nên đã tắt. Hãy bật lại và ghép lại điện thoại.',
  remote_failed: 'Không đổi được truy cập điện thoại. Xem nhật ký Studio.',
};

export const hash = (value) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
export const matches = (value, digest) => typeof value === 'string' && timingSafeEqual(Buffer.from(hash(value), 'hex'), Buffer.from(digest, 'hex'));
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const live = (child) => child.exitCode === null && child.signalCode === null;
// 443, 8443 and 10000 are the ports Funnel can publish to the internet.
const portAllowed = (port) => Number.isInteger(port) && port > 1023 && port < 65536 && port !== 8443 && port !== 10000;
const targetAllowed = (target) => {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(target)?.[1];
  return typeof target === 'string' && port !== undefined && Number(port) < 65536;
};
const deviceName = (name) => typeof name === 'string'
  ? [...name.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, 40).join('') || unnamed : unnamed;
const publicDevice = ({ id, name, createdAt, expiresAt, lastSeen }) => ({ id, name, createdAt, expiresAt, lastSeen });

// Every port a serve config mentions, or null when its shape is not one this code knows.
function servedPorts(config, nested = false) {
  if (!plain(config)) return null;
  const ports = [];
  for (const [section, entries] of Object.entries(config)) {
    if (nested && section === 'Tun') continue;
    if (!plain(entries)) return null;
    for (const [key, value] of Object.entries(entries)) {
      if (!nested && (section === 'Foreground' || section === 'Services')) {
        const inner = servedPorts(value, true);
        if (!inner) return null;
        ports.push(...inner);
        continue;
      }
      const port = { TCP: /^(\d+)$/, Web: /:(\d+)$/, AllowFunnel: /:(\d+)$/ }[section]?.exec(key)?.[1];
      if (port === undefined || (section === 'AllowFunnel' ? typeof value !== 'boolean' : !plain(value))) return null;
      ports.push(Number(port));
    }
    if (!['TCP', 'Web', 'AllowFunnel', ...(nested ? [] : ['Foreground', 'Services'])].includes(section)) return null;
  }
  return ports;
}

// 'ours' only when the port appears nowhere but in one foreground session that is exactly what Studio asked for.
function locate(config, { host, port, target }) {
  const ports = servedPorts(config);
  if (!ports) return { found: 'changed' };
  if (!ports.includes(port)) return { found: 'absent' };
  const { Foreground = {}, ...others } = config;
  const [id, session] = Object.entries(Foreground).find(([, item]) => servedPorts(item, true).includes(port)) ?? [];
  const { [id]: _, ...sessions } = Foreground;
  if (Object.keys(sessions).length) others.Foreground = sessions;
  const expected = { TCP: { [port]: { HTTPS: true } }, Web: { [`${host}:${port}`]: { Handlers: { '/': { Proxy: target } } } } };
  return isDeepStrictEqual(session, expected) && !servedPorts(others).includes(port) ? { found: 'ours', others } : { found: 'changed' };
}

// ---- What a phone may do. Anything not listed here is refused by the server or left out of the answer.
const phoneRoutes = new Set(['GET /api/projects', 'GET /api/job', 'GET /api/chat', 'GET /api/events', 'POST /api/chat', 'POST /api/commands', 'POST /api/pair']);
// The page of the phone: chat only, no office, no 3D library. agents.mjs holds the labels chat.mjs draws with.
const phoneFile = (path) => /^(?:index\.html|(?:boot|phone|chat|review|roster|agents)\.mjs|(?:studio|phone|chat)\.css|assets\/(?:icons[\w-]*\.mjs|[\w-]+\.woff2))$/.test(path);
// The only door for a phone: `file` is the static file the path stands for.
export const phoneMay = (method, pathname, file) => phoneRoutes.has(method + ' ' + pathname) || (method === 'GET' && !pathname.startsWith('/api/') && phoneFile(file));
// [required fields, optional fields] of each command besides action, projectId and requestId.
const phoneCommands = {
  approve: [['taskId', 'approvalId', 'decision'], ['revision', 'note', 'approvalMode', 'gatePlace']], revise: [['taskId', 'approvalId', 'text'], ['revision']],
  interrupt: [['taskId'], []], cancel: [['taskId'], ['cancelId']], 'cancel-intake': [['taskId', 'cancelId'], []], 'resume-queue': [[], []],
};
// 'refused' for a command that belongs to the computer, 'invalid' for missing or unknown fields.
export function checkPhoneCommand({ action, ...fields }) {
  if (typeof action !== 'string' || !Object.hasOwn(phoneCommands, action)) return 'refused';
  const [required, optional] = phoneCommands[action], allowed = ['projectId', 'requestId', ...required, ...optional];
  return Object.keys(fields).every((key) => allowed.includes(key)) && required.every((key) => fields[key] !== undefined) ? 'ok' : 'invalid';
}
const shape = (names, nested) => ({ ...Object.fromEntries(names.split(' ').map((name) => [name, true])), ...nested });
const messageShape = shape('messageId clientMessageId projectId seq order time author kind text mentions taskId replyTo state reason runtime previousRuntime model tokens waitUntil step approvalId revision stage work gate scope',
  { receipts: shape('any lead explorer ui-designer coder reviewer qa') });
const queueShape = shape('limit paused', { items: [shape('taskId messageId role goal')] });
const countShape = shape('measured unmeasured');
const jobShape = shape('status stage taskId approvalId revision reviseCount decisions risk roles error reason help waitUntil canCancel cancelId cancelOnly projectChanged decision scope failedTests approvalMode gatePlace gateMissing', {
  origin: shape('messageId text goal by firstRole label'),
  proposal: shape('title summary ac files hasUI testCommand mockup risk', { web: shape('start_cmd url pages themes') }),
  // Written from the proposal and shown for approval. previousDocuments stays out: it holds files of the project.
  documents: shape('.team/spec.md .team/plan.md .team/tasks.md .team/gate.config.json design/mockup/intake.md'),
  attempts: [shape('runtime reason')], requests: [shape('text revision at')], budget: shape('project task'), usage: { project: countShape, task: countShape }, queue: queueShape,
});
const pageShape = shape('hasMore seq', { messages: [messageShape], queue: queueShape });

// ---- Absolute paths in texts for a phone: a path inside the project keeps its relative part, any other only its last name.
// Texts come from agents, so everything is read once from left to right.
const separator = String.raw`[\\/]+`, name = String.raw`(?=[^\s\\/])`, fileUrl = '[Ff][Ii][Ll][Ee]:';
const pathStart = [
  String.raw`(?<![\p{L}\p{N}])(?:${fileUrl}(?:${separator})?)?(?:(?<![\\/])[\\/]{2,}[?.]${separator})?(?<drive>[A-Za-z]):${separator}${name}`, // C:\ file:///C:/ \\?\C:\
  String.raw`(?:${fileUrl}[\\/]*|(?<![\p{L}\p{N}_.~\\/-]))/(?:(?:mnt|cygdrive)/+)?(?<mount>[A-Za-z])/+${name}`, // /c/ /mnt/c/
  String.raw`[\\/](?<user>[A-Za-z])${separator}(?=[Uu]sers[\\/])`, // The same with an option in front: -I/c/Users
  String.raw`(?<![\p{L}\p{N}_.~\\/-])(?:/(?=(?:home|Users|root|tmp|var|etc|opt|usr|private|mnt|Volumes)/+[^\s/])|\\(?=[Uu]sers\\+[^\s\\]))`,
  String.raw`(?<![\p{L}\p{N}:\\/])[\\/]{2,}[?.]${separator}(?:UNC${separator})?${name}`,
  String.raw`(?<![\p{L}\p{N}:\\/])[\\/]{2,}(?=[^\s\\/]{1,255}[\\/]+[^\s\\/])`, // \\server\share
  String.raw`${fileUrl}${separator}${name}`,
].join('|');
const forbidden = String.raw`\\/:*?"<>|\r\n\t` + '`';
export function hidePaths(roots) {
  const at = (match) => (match.groups.drive ?? match.groups.mount ?? match.groups.user ?? '').toLowerCase();
  const bases = roots.flatMap((root) => {
    const start = new RegExp(pathStart, 'u').exec(root);
    if (start?.index !== 0) return [];
    const parts = root.slice(start[0].length).split(/[\\/]+/).filter(Boolean).map((part) => part.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'));
    return [{ drive: at(start), inside: new RegExp(parts.join(separator) + separator + name, 'iuy') }];
  });
  return (text) => {
    if (!/[\\/]/.test(text)) return text;
    const starts = new RegExp(pathStart, 'gu');
    // A folder name may hold spaces when the same kind of separator follows it, but nothing after a file extension.
    const steps = Object.fromEntries(['\\', '/'].map((kind) => [kind, new RegExp(`([^\\s${forbidden}]{1,255})[\\\\/]+|((?:(?!\\.\\w{1,8}\\s)[^${forbidden}'"]){1,255})[${kind === '/' ? '/' : '\\\\'}]+`, 'uy')]));
    const last = new RegExp(`[^\\s${forbidden}'),;\\]}]*`, 'uy'), restOfName = /(?: \p{Lu}[\p{L}\p{N}.…]*)*/uy;
    let output = '', from = 0;
    for (let start; (start = starts.exec(text));) {
      let end = starts.lastIndex, step;
      const parts = [], folder = steps[text[end - 1] === '/' ? '/' : '\\'];
      const inside = bases.filter(({ drive }) => drive === at(start)).map((base) => { base.inside.lastIndex = end; return base.inside.test(text) ? base.inside.lastIndex : 0; }).find(Boolean);
      while ((folder.lastIndex = end, step = folder.exec(text))) { parts.push(step[1] ?? step[2]); end = folder.lastIndex; }
      last.lastIndex = end;
      let file = last.exec(text)[0].replace(/[.!…]+$/, (tail) => (tail.includes('…') ? tail : ''));
      end += file.length;
      output += text.slice(from, start.index);
      if (inside && !parts.includes('..')) { from = starts.lastIndex = inside; continue; }
      // The folder of a user carries the name of that person.
      if (/^(?:users|home|documents and settings)$/i.test(parts.at(-1))) { restOfName.lastIndex = end; end += restOfName.exec(text)[0].length; file = ''; }
      output += file ? '…\\' + file : '…';
      from = starts.lastIndex = end;
    }
    return output + text.slice(from);
  };
}

const scalar = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);
// Copies only the fields a shape names; true stands for a single value or a list of them.
function pick(value, wanted, hide) {
  if (value === null) return null;
  const single = (item) => (typeof item === 'string' ? hide(item) : item);
  if (wanted === true) return scalar(value) ? single(value) : Array.isArray(value) && value.every(scalar) ? value.map(single) : undefined;
  if (Array.isArray(wanted)) return Array.isArray(value) ? value.map((item) => pick(item, wanted[0], hide)) : undefined;
  return plain(value) ? Object.fromEntries(Object.entries(wanted).filter(([key]) => Object.hasOwn(value, key)).map(([key, inner]) => [key, pick(value[key], inner, hide)])) : undefined;
}
// Job status and command results, a page of chat, one chat message: no absolute path, no session id. roots are the names of the project folder.
export function phoneViews(roots) {
  const hide = hidePaths(roots), view = (wanted) => (value) => pick(value, wanted, hide);
  return { job: view(jobShape), page: view(pageShape), message: view(messageShape) };
}

const initial = () => ({ enabled: false, host: null, login: null, port: 10443, serve: null, devices: [] });

function validState(value) {
  const text = (item) => typeof item === 'string' && item.length > 0;
  const integer = (item) => Number.isSafeInteger(item) && item > 0;
  const digest = (item) => /^[0-9a-f]{64}$/.test(item);
  return plain(value) && typeof value.enabled === 'boolean' && portAllowed(value.port) &&
    (value.enabled ? text(value.host) && text(value.login) : [value.host, value.login].every((item) => item === null || text(item))) &&
    (value.serve === null || (plain(value.serve) && value.serve.mode === 'foreground' && text(value.serve.host) && portAllowed(value.serve.port) &&
      targetAllowed(value.serve.target) && integer(value.serve.at) && (value.serve.pid === undefined || integer(value.serve.pid)) &&
      (value.serve.identity === undefined || text(value.serve.identity)))) &&
    Array.isArray(value.devices) && value.devices.length <= maxDevices && value.devices.every((device) => plain(device) &&
      text(device.id) && text(device.name) && digest(device.cookieHash) && digest(device.keyHash) &&
      [device.createdAt, device.expiresAt, device.lastSeen].every(integer));
}

export function createRemoteAccess({
  stateDir,
  // No default: without executable, or both run and spawnServe, every Tailscale command is refused.
  executable,
  env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
  run = executable && ((args) => runProcess({ executable, args, env, timeoutMs: 10000, maxOutput: 4 * 1024 * 1024 })),
  // Not detached: on Windows the serve process then dies together with Studio, and its serve entry with it.
  spawnServe = executable && ((args) => spawn(executable, args, { env, stdio: 'ignore', windowsHide: true })),
  identity = processIdentity,
  now = Date.now,
  waitMs = 10000,
  // The serve process ended by itself, for example because Tailscale restarted.
  onStopped = () => {},
}) {
  const file = join(stateDir, 'remote.json');
  let state = initial();
  let error;
  let active = false;
  let child;
  let pairing;
  let queue = Promise.resolve();
  const seenTries = new Map(); // Device id → when saving its lastSeen was last tried.

  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (validState(saved)) state = saved; else error = 'remote_state_corrupt';
  } catch (failure) {
    if (failure.code !== 'ENOENT') error = 'remote_state_corrupt';
  }

  // Memory changes only after the disk write succeeded, so nothing is reported that a restart would undo.
  function commit(patch) {
    const next = { ...state, ...patch };
    mkdirSync(stateDir, { recursive: true });
    // writeAtomic has no mode option; it keeps the mode of an existing temporary file.
    writeFileSync(file + '.tmp', '', { mode: 0o600 });
    writeAtomic(file, JSON.stringify(next));
    state = next;
  }

  const serial = (action) => {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  };
  const liveDevices = () => state.devices.filter((device) => device.expiresAt > now());
  const origin = () => `https://${state.host}:${state.port}`;
  const report = (code = error) => ({ enabled: state.enabled, active, url: state.enabled ? origin() : null,
    devices: liveDevices().map(publicDevice), ...(code ? { error: code, help: help[code] } : {}) });
  const known = (failure) => {
    if (Object.hasOwn(help, failure.message)) return failure.message;
    logOperationError(failure);
    return 'remote_failed';
  };

  async function query(args) {
    if (!run || !spawnServe) throw new Error('remote_not_configured');
    const result = await run(args);
    if (result.error) throw new Error(result.error === 'missing_cli' ? 'tailscale_missing' : 'tailscale_stopped');
    try { return JSON.parse(result.output); } catch { return undefined; }
  }
  // A machine without any serve config may print null.
  const readServe = async () => {
    const config = await query(['serve', 'status', '--json']);
    return config === null ? {} : config;
  };

  async function machine() {
    const status = await query(['status', '--json']);
    if (!plain(status)) throw new Error('tailscale_unrecognized');
    if (['NeedsLogin', 'NeedsMachineAuth'].includes(status.BackendState)) throw new Error('tailscale_login_required');
    if (status.BackendState !== 'Running') throw new Error('tailscale_stopped');
    const host = String(status.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) throw new Error('tailscale_unrecognized');
    if (!Array.isArray(status.CertDomains) || !status.CertDomains.includes(host)) throw new Error('tailscale_https_required');
    // Serve sends no user header for tagged machines, so requests could never be tied to one account.
    const login = status.User?.[status.Self.UserID]?.LoginName;
    if (status.Self.Tags?.length || typeof login !== 'string' || !login) throw new Error('tailscale_user_required');
    return { host, login };
  }

  // Without a recorded identity (crash right after spawning) the Windows start time and path must fit the intent.
  function fitsIntent(current, serve) {
    const [, ticks, path] = /^(\d+):(.+)$/s.exec(current) ?? [];
    if (!ticks || path.toLowerCase() !== executable?.toLowerCase()) return false;
    const started = Number((BigInt(ticks) - 621355968000000000n) / 10000n);
    return started >= serve.at - 1000 && started <= serve.at + 5000;
  }

  async function stopServe(serve) {
    if (child) {
      const running = child;
      child = undefined;
      if (live(running)) running.kill();
    } else if (serve.pid) {
      const current = await identity(serve.pid);
      if (current && (serve.identity ? current === serve.identity : fitsIntent(current, serve))) {
        try { process.kill(serve.pid); } catch { /* Already gone, or not ours to stop; the entry check below decides. */ }
      }
    }
  }

  async function release() {
    const { serve } = state;
    if (!serve) return;
    if (locate(await readServe(), serve).found === 'changed') throw new Error('serve_changed');
    await stopServe(serve);
    for (const deadline = Date.now() + waitMs; ;) {
      const { found } = locate(await readServe(), serve);
      if (found === 'absent') break;
      if (found === 'changed') throw new Error('serve_changed');
      if (Date.now() > deadline) throw new Error('serve_stale');
      await delay(100);
    }
    commit({ serve: null });
  }

  async function open(target, port) {
    const { host, login } = await machine();
    if (active && isDeepStrictEqual([state.serve.host, state.serve.port, state.serve.target, state.login], [host, port, target, login]) &&
        locate(await readServe(), state.serve).found === 'ours') return;
    await release();
    const before = await readServe();
    if (servedPorts(before)?.includes(port) !== false) throw new Error('port_in_use');

    const serve = { mode: 'foreground', host, port, target, at: now() };
    commit({ enabled: true, host, login, port, serve });
    const started = spawnServe(['serve', `--https=${port}`, target]);
    child = started;
    let missing = false;
    started.once('error', () => { missing = true; });
    started.once('exit', () => {
      if (child === started && active) { deactivate(); error = 'serve_stopped'; onStopped(); }
    });
    if (started.pid) {
      commit({ serve: { ...serve, pid: started.pid } });
      const current = await identity(started.pid);
      // The PID may already belong to another process once ours has exited.
      if (current && child === started && live(started)) commit({ serve: { ...state.serve, identity: current } });
    }
    for (const deadline = Date.now() + waitMs; ;) {
      const { found, others } = locate(await readServe(), serve);
      if (missing) throw new Error('tailscale_missing');
      if (!live(started)) throw new Error('serve_failed');
      if (found === 'ours' && isDeepStrictEqual(others, before)) return;
      if (found !== 'absent') throw new Error('serve_changed');
      if (Date.now() > deadline) throw new Error('serve_failed');
      await delay(100);
    }
  }

  function deactivate() {
    active = false;
    pairing = undefined;
  }

  // A failed save must not leave the serve entry behind: both steps always run, the first error is returned.
  async function cleanUp(patch) {
    let first;
    for (const step of [() => patch && commit(patch), release]) {
      try { await step(); } catch (failure) {
        const code = known(failure);
        first ??= code;
      }
    }
    return first;
  }

  async function start(target, port, keepEnabled) {
    error = undefined;
    try {
      await open(target, port);
      if (!child || !live(child)) throw new Error('serve_failed');
      active = true;
    } catch (failure) {
      deactivate();
      error = known(failure);
      await cleanUp(keepEnabled ? undefined : { enabled: false });
    }
    return report();
  }

  async function shut(patch) {
    deactivate();
    error = await cleanUp(patch);
    return report();
  }

  function currentPairing() {
    if (pairing && (now() >= pairing.expiresAt || (pairing.state !== 'allowed' && now() - pairing.dialogSeen > dialogSilence))) pairing = undefined;
    return pairing;
  }

  return {
    status: () => report(),

    enable: ({ target, port = 10443 } = {}) => serial(() => {
      if (!portAllowed(port)) return report('port_not_allowed');
      if (!targetAllowed(target)) return report('target_not_allowed');
      return start(target, port, false);
    }),
    disable: () => serial(() => shut(state.enabled ? { enabled: false } : undefined)),
    // Studio is closing: same cleanup as disable, but the next reconcile turns it on again.
    stop: () => serial(() => shut()),
    reconcile: ({ target } = {}) => serial(() => {
      if (!state.enabled && !state.serve) return report();
      if (!state.enabled || target === undefined) return shut();
      return targetAllowed(target) ? start(target, state.port, true) : report('target_not_allowed');
    }),

    // For a change that could not be saved.
    failed(failure) {
      const code = known(failure);
      return { error: code, help: help[code] };
    },

    issuePairing() {
      if (!active) return { error: 'remote_off' };
      if (liveDevices().length >= maxDevices) return { error: 'device_limit' };
      const code = secret();
      pairing = { state: 'waiting', codeHash: hash(code), expiresAt: now() + pairingTtl, dialogSeen: now() };
      return { url: `${origin()}/#pair=${code}`, expiresAt: pairing.expiresAt };
    },
    claimPairing({ code, name } = {}) {
      const current = currentPairing();
      if (current?.state !== 'waiting' || !matches(code, current.codeHash)) return { error: 'pair_invalid' };
      const ticket = secret();
      const number = String(randomInt(1000000)).padStart(6, '0');
      pairing = { state: 'claimed', ticketHash: hash(ticket), number, name: deviceName(name), expiresAt: now() + pairingTtl, dialogSeen: current.dialogSeen };
      return { ticket, number, expiresAt: pairing.expiresAt };
    },
    // The number binds the click to the phone the dialog was showing.
    allowPairing({ number } = {}) {
      const current = currentPairing();
      if (current?.state !== 'claimed' || number !== current.number) return { error: 'pair_invalid' };
      const cookie = secret();
      const key = secret();
      // Until the phone collects its credentials the device only lives as long as the pairing, even across a crash.
      const device = { id: randomUUID(), name: current.name, cookieHash: hash(cookie), keyHash: hash(key),
        createdAt: now(), expiresAt: now() + pairingTtl, lastSeen: now() };
      commit({ devices: [...liveDevices(), device] });
      pairing = { ...current, state: 'allowed', expiresAt: now() + pairingTtl, deviceId: device.id, credentials: { cookie, key } };
      return { device: publicDevice(device) };
    },
    // Once allowed, the phone still has to collect its credentials, so closing the dialog no longer cancels.
    cancelPairing() {
      if (pairing?.state !== 'allowed') pairing = undefined;
      return { state: 'none' };
    },
    // Desktop polling keeps the dialog alive; anything not explicitly 'desktop' is treated as a phone holding a ticket.
    pairingStatus({ source, ticket } = {}) {
      const current = currentPairing();
      if (source === 'desktop') {
        if (!current) return { state: 'none' };
        current.dialogSeen = now();
        const { state: step, number, name, expiresAt } = current;
        return { state: step, expiresAt, ...(number ? { number, name } : {}) };
      }
      if (!current?.ticketHash || !matches(ticket, current.ticketHash)) return { state: 'cancelled' };
      if (current.state !== 'allowed') return { state: 'waiting' };
      const collected = liveDevices().some(({ id }) => id === current.deviceId);
      if (collected) commit({ devices: state.devices.map((item) => item.id === current.deviceId ? { ...item, expiresAt: item.createdAt + deviceTtl } : item) });
      pairing = undefined;
      return collected ? { state: 'allowed', ...current.credentials } : { state: 'cancelled' };
    },

    authenticate({ cookie, key } = {}) {
      if (!active) return null;
      const device = liveDevices().find((item) => matches(cookie, item.cookieHash) && matches(key, item.keyHash));
      if (!device) return null;
      // Asked before every write to a phone: a save that fails is slow, so it waits as long as one that worked.
      if (now() - Math.max(device.lastSeen, seenTries.get(device.id) ?? 0) >= lastSeenStep) {
        seenTries.set(device.id, now());
        try { commit({ devices: state.devices.map((item) => item === device ? { ...item, lastSeen: now() } : item) }); }
        catch (failure) { logOperationError(failure); }
      }
      return publicDevice(device);
    },
    // Throws when the change cannot be saved: the device must not be reported as removed then.
    revoke({ id } = {}) {
      if (!state.devices.some((device) => device.id === id)) return { error: 'device_not_found' };
      commit({ devices: state.devices.filter((device) => device.id !== id) });
      return { revoked: id };
    },

    // source comes from the listener that accepted the connection, never from the request.
    checkRequest(source, req) {
      const headers = new Map();
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        headers.set(name, [...(headers.get(name) ?? []), req.rawHeaders[i + 1]]);
      }
      const only = (name, value) => headers.get(name)?.length === 1 && headers.get(name)[0] === value;
      const from = (scheme, host) => only('host', host) && (!headers.has('origin') || only('origin', `${scheme}://${host}`));
      const proxied = [...headers].filter(([name]) => /^(?:tailscale-|x-forwarded-)/.test(name));
      if (source === 'desktop') return from('http', `127.0.0.1:${req.socket.localPort}`) && !proxied.length;
      if (source !== 'phone' || !active) return false;
      const host = `${state.host}:${state.port}`;
      return from('https', host) && proxied.every(([, values]) => values.length === 1) && !headers.has('tailscale-funnel-request') &&
        only('x-forwarded-host', host) && only('x-forwarded-proto', 'https') && isIP(headers.get('x-forwarded-for')?.[0] ?? '') !== 0 &&
        only('tailscale-user-login', state.login);
    },
  };
}
