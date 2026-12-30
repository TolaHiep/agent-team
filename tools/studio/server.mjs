import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
  mkdtempSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { join, relative, isAbsolute, extname } from "node:path";
import { tmpdir, homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEventStore, logOperationError, configureOperationLog } from "./events.mjs";
import { createWorkflow, roleRuntimes as defaultRoleRuntimes } from "./workflow.mjs";
import { createSettings } from "./settings.mjs";
import { createProjectRegistry } from './projects.mjs';
import { codeForm, createBrowserAccess } from './browser-access.mjs';
import { createIntake } from './intake.mjs';
import { createChat } from './chat.mjs';
import { inspectRuntime } from './adapters.mjs';
import { sharedReading } from './pace.mjs';
import { checkPhoneCommand, createRemoteAccess, hash, matches, phoneMay, phoneViews } from './remote.mjs';

export const commandNames = ["dispatch", "approve", "resume", "check-connection", "login", "interrupt", "cancel-intake", "cancel", "set-budget",
  "revise", "resume-queue"];
const identifier = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value);
const fail = (status, code, details) => {
  throw Object.assign(new Error("request_rejected"), { status, code, details });
};
const deviceCookie = "__Host-studio_device=", sessionCookie = "studio_session=";
// What Sếp can do about phones, with the only fields each action takes.
const remoteActions = { enable: [], disable: [], pair: [], "cancel-pair": [], allow: ["number"], revoke: ["id"] };
// Events that change what /api/job answers; talk, handoffs and chat turns do not.
const jobEvents = ["started", "completed", "blocked", "approval", "gate", "interrupted", "failover", "wait"];
const words = (value) => typeof value === "string" && value.trim() && value.length <= 8000;
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};
const mime = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
// The public files are a fixed set read once at startup; files outside publicDir (junctions included) are never served.
function loadStatic(publicDir) {
  const files = new Map();
  let root;
  try { root = realpathSync(publicDir); } catch { return files; }
  const add = (path) => {
    try {
      const file = realpathSync(join(root, path));
      const rel = relative(root, file);
      if (!rel.startsWith("..") && !isAbsolute(rel) && mime[extname(file)])
        files.set(path, { type: mime[extname(file)], body: readFileSync(file) });
    } catch { /* Missing files answer 404. */ }
  };
  for (const path of readdirSync(root)) if (/\.(?:mjs|css|html)$/.test(path)) add(path);
  try {
    for (const entry of readdirSync(join(root, "assets"), { recursive: true })) {
      const path = "assets/" + entry.replaceAll("\\", "/");
      if (/^assets\/[\w./-]+\.(?:png|jpg|jpeg|webp|svg|woff2|mjs|css)$/.test(path)) add(path);
    }
  } catch { /* No assets folder. */ }
  return files;
}

async function bodyOf(req, limit = 16384) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    fail(415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks));
    if (!body || Array.isArray(body) || typeof body !== "object") fail(400);
    return body;
  } catch {
    fail(400);
  }
}

export function createStudioServer({
  stateDir = join(homedir(), ".agent-studio"),
  publicDir = fileURLToPath(new URL("./public", import.meta.url)),
  projects = [],
  fixture = false,
  now = Date.now,
  bootstrapTtlMs = 120000,
  sessionTtlMs = 1800000,
  sessionMaxAgeMs = 43200000,
  rateLimit = fixture ? 1200 : 120,
  onCommand,
  runtimes = {},
  gate = {},
  reload = { runtimes() {}, gate() {} },
  desktop = false,
  picker,
  askBrowser,
  propose,
  workshopRoot,
  projectDefaults = {},
  configuring = Promise.resolve(),
  roleRuntimes = defaultRoleRuntimes,
  approval = desktop ? "once" : "step", // Until Sếp chooses on the Kết nối page, see settings.mjs.
  // Options of createRemoteAccess, plus retryMs. Only desktop.mjs names the real Tailscale program.
  tailscale = {},
} = {}) {
  configureOperationLog(join(stateDir, "logs", "studio.log"));
  mkdirSync(stateDir, { recursive: true });
  const settings = createSettings({ file: join(stateDir, fixture ? "fixture-settings.json" : "settings.json"), approval, chains: roleRuntimes });
  const chosen = () => ({ approval: settings.approval, roleRuntimes: settings.chains, customOrder: settings.custom, gate: settings.gate, unread: settings.unread });
  const staticFiles = loadStatic(publicDir);
  const registry = desktop ? createProjectRegistry({ stateDir: join(stateDir, 'registry'), protectedRoot: stateDir, workshopRoot, picker }) : null;
  const browserAccess = desktop ? createBrowserAccess({ ask: askBrowser, now, taken: registry.busy }) : null;
  if (registry) projects = registry.list().map((p) => ({ ...projectDefaults, ...p }));
  if (fixture)
    projects = projects.map((project) => ({
      ...project,
      path: project.path || mkdtempSync(join(tmpdir(), "studio-project-")),
      files: project.files || ["result.txt"],
    }));
  const workflow = !onCommand ? createWorkflow({
    projects,
    stateDir: join(stateDir, fixture ? "fixture-control" : "control"),
    fixture,
    runtimes,
    gate,
    reload,
    workshopRoot,
    resolveProject: registry?.resolve,
    roleRuntimes: () => settings.chains,
    approval: () => settings.approval,
    gatePlace: () => settings.gate,
    ...(desktop ? { limitsFile: join(stateDir, 'intake', 'budgets.json') } : {}),
  }) : null;
  onCommand ??= desktop ? createIntake({ projects, stateDir: join(stateDir, 'intake'), workflow, fixture, resolveProject: registry.resolve, propose, workshopRoot }).command : workflow.command;
  const chat = workflow ? createChat({ projects, stateDir: join(stateDir, fixture ? 'fixture-chat' : 'chat'), workflow, command: onCommand, contextFor,
    resolveProject: registry?.resolve, ready: configuring, now }) : null;
  if (chat) onCommand = chat.command;
  const ownerFile = join(
    stateDir,
    fixture ? "fixture-owner.json" : "owner.json",
  );
  const sessionId = existsSync(ownerFile)
    ? JSON.parse(readFileSync(ownerFile, "utf8")).sessionId
    : randomUUID();
  if (!identifier(sessionId)) throw new Error("invalid_owner");
  if (!existsSync(ownerFile))
    writeFileSync(ownerFile, JSON.stringify({ sessionId }), { flag: "wx" });
  const tickets = new Map();
  const sessions = new Map(); // By the hash of the cookie; each with the hash of its key.
  function issueBootstrap() {
    const code = randomBytes(32).toString("hex");
    tickets.set(code, now() + bootstrapTtlMs);
    return { sessionId, code };
  }
  const bootstrap = issueBootstrap();
  let origin, closing = false;
  const sessionRequests = new Map();
  let windowStart = now();
  const stores = new Map();
  const journalRoot = join(stateDir, fixture ? "fixture" : "live");
  // What every command of this Studio runs with; nothing in it can come from a request body.
  function contextFor(projectId) {
    return { sessionId, fixture, store: stores.get(projectId) };
  }
  function addStore(project) {
    if (!identifier(project.id) || stores.has(project.id))
      throw new Error("invalid_project");
    stores.set(
      project.id,
      createEventStore({
        file: join(journalRoot, sessionId, project.id + ".jsonl"),
        projectId: project.id,
        sessionId,
        now,
      }),
    );
    chat?.open(project.id);
    const { damaged } = stores.get(project.id);
    if (damaged) {
      logOperationError(new Error("journal_damaged"));
      chat?.contextOf(project.id).told(undefined, randomUUID(), `Nhật ký của dự án này có ${damaged} dòng bị hỏng nên Lịch sử có thể thiếu. Việc và tin nhắn không bị ảnh hưởng; bản gốc được giữ lại cạnh tệp nhật ký.`, "journal_damaged");
    }
    // A page hears of a change and asks once, so what was read before the change must not be the answer.
    const changed = () => refreshChecks({ projectId: project.id });
    stores.get(project.id).subscribe(changed);
    chat?.subscribe(project.id, changed);
  }
  for (const project of projects) addStore(project);
  function historyStore(projectId, historySession) {
    if (!stores.has(projectId) || !/^[0-9a-f-]{36}$/.test(historySession))
      fail(403);
    if (historySession === sessionId) return stores.get(projectId);
    const file = join(journalRoot, historySession, projectId + ".jsonl");
    if (!existsSync(file)) fail(403);
    const root = realpathSync(journalRoot);
    const rel = relative(root, realpathSync(file));
    if (rel.startsWith("..") || isAbsolute(rel)) fail(403);
    return createEventStore({
      file,
      projectId,
      sessionId: historySession,
      now,
      readOnly: true,
    });
  }
  const commandCache = new Map();
  const streams = new Set(); // {res, source, holder}: holder is the session cookie or the device id.

  // ---- Phone access: a second listener that is open exactly while Tailscale serves it.
  const { retryMs = [5000, 15000, 30000, 60000, 60000, 60000], ...remoteOptions } = tailscale;
  const remote = createRemoteAccess({
    // The sample mode and a server without the desktop app never touch the devices of the real Studio.
    stateDir: fixture ? join(stateDir, "fixture-remote") : desktop ? stateDir : join(stateDir, "server-remote"),
    now,
    // The sample mode may only use a stand-in for Tailscale, never a program on this machine.
    ...(fixture && !(remoteOptions.run && remoteOptions.spawnServe) ? {} : remoteOptions),
    // Unless a turn that was already waiting has opened it again.
    onStopped: () => { turn(() => (remote.status().active ? undefined : closePhone())); retryRemote(); },
  });
  let phone, turns = Promise.resolve(), offs = 0, retryTimer, retries = 0, retryFrom = 0;
  const turn = (action) => {
    const result = turns.then(action);
    turns = result.catch(logOperationError);
    return result;
  };
  async function closePhone() {
    const open = phone;
    phone = undefined;
    if (!open) return;
    open.closeAllConnections();
    await new Promise((resolve) => open.close(resolve));
  }
  // Off means off at once: the listener closes first, and an opening that is still under way or waiting gives up.
  const closeRemote = (change) => {
    offs++;
    clearTimeout(retryTimer);
    const closed = closePhone();
    return turn(async () => { await closed; return change(); });
  };
  const openRemote = (change) => {
    const asked = offs;
    return turn(async () => {
      if (closing || offs !== asked) return remote.status();
      if (!phone) {
        const opened = listener("phone");
        await listen(opened, 0);
        phone = opened;
        if (offs !== asked) { await closePhone(); return remote.status(); }
      }
      const status = await change({ target: `http://127.0.0.1:${phone.address().port}` });
      if (!status.active) await closePhone();
      return status;
    });
  };
  const reconcileRemote = () => (remote.status().enabled ? openRemote(remote.reconcile) : turn(() => remote.reconcile()));
  // Tailscale restarts after an update or a sleep. A few tries only, and never against a port somebody else has taken.
  function retryRemote() {
    clearTimeout(retryTimer);
    if (now() - retryFrom > 10 * 60000) { retries = 0; retryFrom = now(); }
    if (closing || retries >= retryMs.length) return;
    retryTimer = setTimeout(async () => {
      try {
        const { error } = await reconcileRemote();
        if (["serve_stopped", "serve_failed", "tailscale_stopped"].includes(error)) retryRemote();
      } catch (failure) { logOperationError(failure); }
    }, retryMs[retries++]);
    retryTimer.unref();
  }
  function remoteCommand({ action, ...given }) {
    if (typeof action !== "string" || !Object.hasOwn(remoteActions, action) || Object.keys(given).join() !== remoteActions[action].join() ||
        Object.values(given).some((value) => typeof value !== "string")) fail(400);
    if (action === "enable") return openRemote(remote.enable);
    if (action === "disable") return closeRemote(remote.disable);
    if (action === "pair") return remote.issuePairing();
    if (action === "cancel-pair") return remote.cancelPairing();
    try {
      if (action === "allow") return remote.allowPairing(given);
      const result = remote.revoke(given);
      // Destroyed, not ended: nothing still waiting for a slow reader goes out.
      for (const stream of streams) if (stream.holder === result.revoked) stream.res.destroy();
      return result;
    } catch (failure) { saveFailed(failure); }
  }
  const saveFailed = (failure) => { const { error, help } = remote.failed(failure); fail(500, error, { help }); };
  // The only API a phone reaches before it is paired: {code, name} once, then {ticket} until Sếp has decided.
  async function pairPhone(req, res) {
    if (req.headers.origin === undefined) fail(403);
    const body = await bodyOf(req), asking = Object.hasOwn(body, "ticket");
    if (Object.keys(body).some((key) => !(asking ? ["ticket"] : ["code", "name"]).includes(key)) || typeof (asking ? body.ticket : body.code) !== "string") fail(400);
    countRequest(asking ? "pair status" : "pair", asking ? rateLimit : 10);
    if (!asking) return json(res, 200, remote.claimPairing(body));
    let answer;
    try { answer = remote.pairingStatus({ source: "phone", ticket: body.ticket }); } catch (failure) { saveFailed(failure); }
    const { cookie, ...rest } = answer;
    if (cookie) res.setHeader("Set-Cookie", `${deviceCookie}${cookie}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
    return json(res, 200, rest);
  }
  function countRequest(key, limit) {
    const count = (sessionRequests.get(key) || 0) + 1;
    sessionRequests.set(key, count);
    if (count > limit) fail(429);
  }
  const cookiesOf = (req) => (req.headers.cookie || "").split(";").map((value) => value.trim());
  // Who is asking. live() is asked again before every effect and every byte that follows.
  // The browser sends the cookie to every port of 127.0.0.1, so whoever serves another one sees it. The key is kept by the
  // page, for its own port alone, and comes in a header; it takes both.
  function desktopSession(req) {
    const requestTime = now(), key = req.headers["x-studio-session-key"];
    for (const cookie of cookiesOf(req).filter((value) => value.startsWith(sessionCookie))) {
      const holder = hash(cookie), session = sessions.get(holder);
      if (session?.expires > requestTime && matches(key, session.keyHash)) return { cookie, holder };
    }
    return null;
  }
  function desktopAccess(req) {
    const { cookie, holder } = desktopSession(req) ?? fail(401);
    const session = sessions.get(holder);
    if (now() - session.created >= sessionMaxAgeMs) { sessions.delete(holder); fail(401); }
    const renew = () => { session.expires = Math.min(session.created + sessionMaxAgeMs, now() + sessionTtlMs); };
    renew();
    return { holder, live: () => now() < session.expires, renew,
      cookie: `${cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.ceil((session.created + sessionMaxAgeMs - now()) / 1000)}` };
  }
  function phoneAccess(req) {
    const cookies = cookiesOf(req).filter((cookie) => cookie.startsWith(deviceCookie));
    const credentials = { cookie: cookies.length === 1 ? cookies[0].slice(deviceCookie.length) : undefined, key: req.headers["x-studio-device-key"] };
    const device = remote.authenticate(credentials);
    if (!device) fail(401);
    return { holder: device.id, deviceId: device.id, live: () => remote.authenticate(credentials) !== null, renew() {} };
  }
  // Every browser has a session of its own; a new one ends no other. Returns the key, which only this answer carries.
  function startSession(res) {
    const cookie = sessionCookie + randomBytes(32).toString("hex"), key = randomBytes(32).toString("base64url");
    sessions.set(hash(cookie), { keyHash: hash(key), created: now(), expires: now() + Math.min(sessionTtlMs, sessionMaxAgeMs) });
    res.setHeader("Set-Cookie", `${cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.ceil(sessionMaxAgeMs / 1000)}`);
    return key;
  }
  let activeCommands = 0;
  // Page loads reuse a recent check: each check launches CLIs, and job status may launch PowerShell to
  // reconcile processes. An explicit command (Kiểm tra, Đăng nhập, any job action) refreshes them; events and chat
  // messages refresh the job of their project.
  const connectionTtlMs = 30000, jobTtlMs = 1000;
  let connectionCheck;
  const connections = async () => {
    await reload.runtimes();
    const from = ['agy', 'claude', 'codex'].map((runtime) => runtimes[runtime]);
    if (connectionCheck && now() < connectionCheck.expires && from.every((config, i) => config === connectionCheck.from[i])) return connectionCheck.result;
    const result = Promise.all(['agy', 'claude', 'codex'].map(async (runtime) => {
      const config = runtimes[runtime] ?? {};
      if (workflow) return workflow.connection(runtime);
      const { catalog, ...publicResult } = await inspectRuntime(runtime, config);
      return publicResult;
    }));
    const entry = connectionCheck = { result, from, expires: Infinity };
    result.then(() => { if (connectionCheck === entry) entry.expires = now() + connectionTtlMs; },
      () => { if (connectionCheck === entry) connectionCheck = null; });
    return result;
  };
  let looked = false; // For Docker, among others. Before that a missing image says nothing.
  configuring.then(() => { looked = true; }, () => {});
  const jobChecks = new Map(), jobReadings = new Map();
  const jobStatus = (projectId) => {
    const cached = jobChecks.get(projectId);
    if (cached && now() < cached.expires) return cached.result;
    if (!jobReadings.has(projectId)) jobReadings.set(projectId, sharedReading(async () => {
      const status = await onCommand({ action: "status", projectId }, contextFor(projectId));
      return workflow ? { ...status, approvalMode: settings.approval, gatePlace: settings.gate, ...(looked && status.status === 'approval_required' && workflow.gateMissing() ? { gateMissing: true } : {}), ...workflow.accounting(projectId, status.taskId) } : status;
    }));
    const result = jobReadings.get(projectId)(), entry = { result, expires: Infinity };
    jobChecks.set(projectId, entry);
    result.then(() => { if (jobChecks.get(projectId) === entry) entry.expires = now() + jobTtlMs; },
      () => { if (jobChecks.get(projectId) === entry) jobChecks.delete(projectId); });
    return result;
  };
  // The project opened last on this computer first: every page lists them like this and opens the first one by itself.
  function byRecent() {
    const order = registry?.recent() ?? [];
    return projects.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
  // What another project needs from Sếp, for the list of projects. It asks for the state alone, never for changed files.
  const attentionChecks = new Map();
  const attention = (projectId) => {
    const cached = attentionChecks.get(projectId);
    if (!workflow || (cached && now() < cached.expires)) return cached?.result ?? null;
    const result = Promise.resolve(onCommand({ action: "status", projectId }, { ...contextFor(projectId), brief: true }))
      .then(({ status }) => ({ approval_required: "approval", blocked: "blocked" })[status] ?? null, (error) => { logOperationError(error); return null; });
    attentionChecks.set(projectId, { result, expires: now() + jobTtlMs });
    return result;
  };
  const refreshChecks = (body) => {
    attentionChecks.delete(body.projectId);
    jobChecks.delete(body.projectId);
    if (["check-connection", "login"].includes(body.action)) connectionCheck = null;
  };
  // source is fixed by the listener that accepted the connection; nothing in a request changes it.
  const listener = (source) => {
    const created = createServer((req, res) => handle(source, req, res));
    created.requestTimeout = 10000;
    created.headersTimeout = 10000;
    return created;
  };
  const listen = (target, port) => new Promise((resolve, reject) => {
    target.once("error", reject);
    target.listen(port, "127.0.0.1", resolve);
  });
  async function handle(source, req, res) {
    const fromPhone = source === "phone";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      // Host, Origin and proxy headers must be exactly what this listener expects; Origin may only be absent.
      if (!remote.checkRequest(source, req) || req.headers["sec-fetch-site"] === "cross-site") fail(403);
      if (now() - windowStart >= 60000) {
        sessionRequests.clear();
        windowStart = now();
        for (const entries of [tickets, sessions]) {
          for (const [key, value] of entries) {
            if ((value?.expires ?? value) <= windowStart) entries.delete(key);
          }
        }
      }
      const url = new URL(req.url, "http://127.0.0.1"), path = staticPath(url);
      // Everything a phone may reach passes here, so a route added below stays closed to it until phoneMay names it.
      if (fromPhone && !phoneMay(req.method, url.pathname, path)) {
        if (!url.pathname.startsWith("/api/")) fail(404);
        phoneAccess(req); // 401 while not paired, like the rest of the API.
        fail(403, "desktop_only");
      }
      if (url.pathname.startsWith('/api/') && req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'empty') fail(403);
      // Browsers label requests from another 127.0.0.1 port as same-site and still attach the SameSite=Strict
      // cookie (no-cors requests carry no Origin). The API only answers its own page or a direct navigation.
      if (url.pathname.startsWith('/api/') && req.headers['sec-fetch-site'] !== undefined &&
          !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) fail(403);
      if (fromPhone && url.pathname === "/api/pair" && req.method === "POST") return await pairPhone(req, res);
      // Static files and /health stay unlimited: counting them before authentication let any local page starve the UI and launcher.
      if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, { application: 'agent-studio', version: 1, fixture });
      if (url.pathname === "/api/bootstrap" && req.method === "POST") {
        if (req.headers.origin === undefined) fail(403);
        const body = await bodyOf(req);
        if (
          Object.keys(body).some((key) => !["sessionId", "code"].includes(key))
        )
          fail(400);
        const expires = tickets.get(body.code);
        if (
          body.sessionId !== sessionId ||
          expires === undefined ||
          now() >= expires
        )
          fail(401);
        tickets.delete(body.code);
        // All tabs share one cookie and one key, so a new tab goes on with a session that still holds.
        const key = desktopSession(req) ? undefined : startSession(res);
        return json(res, 200, {
          key,
          sessionId,
          fixture,
          desktop,
          projects: byRecent().map((p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}) })),
        });
      }
      // A browser without a session. It learns nothing before the user has said yes in a dialog of Windows; then only this
      // response, still open, gets the session.
      if (browserAccess && url.pathname === "/api/browser-access" && req.method === "POST") {
        const gone = new AbortController();
        res.on("close", () => gone.abort());
        if (req.headers.origin === undefined) fail(403);
        const { code, ...rest } = await bodyOf(req);
        if (Object.keys(rest).length || typeof code !== "string" || !codeForm.test(code)) fail(400);
        const { allowed, ...refusal } = await browserAccess.request({ code, headers: req.headers, signal: gone.signal });
        if (!allowed || gone.signal.aborted) return json(res, 200, refusal);
        return json(res, 200, { status: "allowed", key: startSession(res) });
      }
      // This endpoint exists only in explicitly launched synthetic mode.
      if (
        fixture &&
        url.pathname === "/api/fixture-bootstrap" &&
        req.method === "GET"
      ) {
        for (const [code, expires] of tickets) if (expires <= now()) tickets.delete(code);
        if (tickets.size >= 100) fail(429);
        return json(res, 200, issueBootstrap());
      }
      if (url.pathname.startsWith("/api/")) {
        const access = fromPhone ? phoneAccess(req) : desktopAccess(req);
        if (req.method === "GET" || req.method === "POST") countRequest(access.holder, rateLimit);
        if (access.cookie) res.setHeader("Set-Cookie", access.cookie);
        // A phone removed while its request was being read or answered gets no effect and no data.
        const stillPaired = () => { if (fromPhone && !access.live()) fail(401); };
        const read = async (limit) => { const body = await bodyOf(req, limit); stillPaired(); return body; };
        const reply = (body, view, projectId) => { stillPaired(); return json(res, 200, fromPhone && view ? viewsOf(projectId)[view](body) : body); };
        if (req.method === "POST") {
          if (req.headers.origin === undefined) fail(403);
          if (url.pathname === "/api/remote") return reply(await remoteCommand(await read()));
          if (registry && url.pathname === '/api/projects/select') {
            const selection = await bodyOf(req);
            if (Object.keys(selection).some((key) => !['mode', 'name'].includes(key))) fail(400);
            if (browserAccess.busy()) return json(res, 200, { error: 'browser_ask_open' }); // One dialog at a time.
            const result = await registry.select(selection, sessionId);
            if (result.project) {
              const known = projects.find((p) => p.id === result.project.id);
              if (known) Object.assign(known, result.project);
              else { const project = { ...projectDefaults, ...result.project }; projects.push(project); addStore(project); }
              return json(res, 200, { status: result.status, project: { id: result.project.id, name: result.project.name } });
            }
            return json(res, 200, result);
          }
          // The page has opened a project: only its place in the list changes.
          if (registry && url.pathname === '/api/projects/open') {
            const body = await bodyOf(req);
            if (Object.keys(body).some((key) => key !== 'projectId')) fail(400);
            if (!registry.opened(body.projectId)) fail(404);
            return json(res, 200, { status: 'opened' });
          }
          // How often Studio asks, where the gate runs and the order of the tools. A phone never gets here: phoneMay does not name this route.
          if (url.pathname === "/api/settings") {
            if (!settings.set(await read())) fail(400);
            jobChecks.clear();
            for (const { reread } of streams) reread?.(); // An approval on some screen may show the other level or place.
            return json(res, 200, chosen());
          }
          // 8,000 Vietnamese characters can take 24 KB, more once escaped; the text itself is limited by characters.
          if (chat && url.pathname === "/api/chat") {
            const message = await read(65536);
            return reply(chat.send(message), "message", message.projectId);
          }
          if (url.pathname !== "/api/commands") fail(404);
          const body = await read(65536);
          if (fromPhone) {
            const verdict = checkPhoneCommand(body);
            if (verdict !== "ok") verdict === "refused" ? fail(403, "desktop_only") : fail(400);
          }
          const allowed = [
            "action",
            "projectId",
            "requestId",
            "goal",
            "taskId",
            "runId",
            "approvalId",
            "decision",
            "runtime",
            "revision",
            "tokens",
            "cancelId",
            "note",
            "text",
            "approvalMode",
            "gatePlace",
          ];
          if (
            body.revision !== undefined && (!Number.isSafeInteger(body.revision) || body.revision < 1)
          ) fail(400);
          if (
            Object.keys(body).some((key) => !allowed.includes(key)) ||
            !commandNames.includes(body.action) ||
            (!stores.has(body.projectId) && !(['check-connection', 'login'].includes(body.action) && body.projectId === undefined)) ||
            !identifier(body.requestId)
          )
            fail(400);
          // Words of Sếp: `text` says what to change and belongs to revise, `note` may explain a decision.
          if (body.action === "revise" ? !words(body.text) : body.text !== undefined) fail(400);
          if (body.approvalMode !== undefined && (body.decision !== "approve" || !["once", "step"].includes(body.approvalMode))) fail(400);
          if (body.gatePlace !== undefined && (body.decision !== "approve" || !["docker", "host"].includes(body.gatePlace))) fail(400);
          if (body.note !== undefined && (body.action !== "approve" || !words(body.note))) fail(400);
          // null clears a limit; a missing number is a mistake, not a request to clear.
          if (body.action === "set-budget"
            ? body.tokens !== null && !(Number.isSafeInteger(body.tokens) && body.tokens > 0 && body.tokens <= 1000000000)
            : body.tokens !== undefined)
            fail(400);
          for (const key of ["taskId", "runId", "approvalId", "cancelId"])
            if (body[key] !== undefined && !identifier(body[key])) fail(400);
          if (
            body.goal !== undefined &&
            (typeof body.goal !== "string" || body.goal.length > 8000)
          )
            fail(400);
          if (
            body.runtime !== undefined &&
            !["agy", "claude", "codex"].includes(body.runtime)
          )
            fail(400);
          if (
            body.decision !== undefined &&
            !["approve", "reject"].includes(body.decision)
          )
            fail(400);
          // The same request from another device is a conflict, so no device reads the result of another.
          const signature = JSON.stringify([source, access.deviceId ?? null,
            Object.fromEntries(
              Object.entries(body).sort(([a], [b]) => a.localeCompare(b)),
            ),
          ]);
          const key = body.projectId + ":" + body.requestId;
          const old = commandCache.get(key);
          if (old && old.signature !== signature) fail(409, "request_conflict");
          if (!old) {
            if (commandCache.size >= 1000) {
              for (const [cacheKey, cached] of commandCache) {
                if (cached.done) commandCache.delete(cacheKey);
                if (commandCache.size < 1000) break;
              }
              if (commandCache.size >= 1000) fail(429);
            }
            activeCommands++;
            refreshChecks(body);
            const result = configuring
              .then(() => {
                if (fromPhone && !access.live()) throw new Error("permission_denied");
                return onCommand(body, { ...contextFor(body.projectId), scope: source, deviceId: access.deviceId });
              })
              .catch((error) => ({ error: logOperationError(error) }))
              .finally(() => { activeCommands--; commandCache.get(key).done = true; refreshChecks(body); });
            commandCache.set(key, { signature, result, done: false });
          }
          const result = await commandCache.get(key).result;
          stillPaired();
          // Known from the record of decisions although the cache has forgotten it, for example after a restart.
          if (result?.error === "request_conflict") fail(409, result.error, { help: result.help });
          return reply(result, "job", body.projectId);
        }
        if (req.method !== "GET") fail(405);
        // Asking with ?pairing=1 says that the pairing dialog is still open.
        if (url.pathname === "/api/remote")
          return json(res, 200, { ...remote.status(), ...(url.searchParams.has("pairing") ? { pairing: remote.pairingStatus({ source: "desktop" }) } : {}) });
        // Desktop loads CLI and Docker configuration after listening; checks wait for it instead of reporting missing CLIs.
        // The role table is the one execute() uses; outside Desktop no CLI is checked on page load.
        if (url.pathname === '/api/connections') {
          if (!desktop) return json(res, 200, { connections: [], ...chosen() });
          await configuring;
          const found = await connections();
          return json(res, 200, { connections: found, ...chosen() });
        }
        if (url.pathname === "/api/projects")
          return json(res, 200, {
            ...(fromPhone ? {} : { sessionId, desktop }),
            fixture,
            projects: await Promise.all(byRecent().map(async (p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}), attention: await attention(p.id) }))),
          });
        const projectId = url.searchParams.get("projectId") || byRecent()[0]?.id;
        if (!stores.has(projectId)) fail(404);
        if (url.pathname === "/api/job") {
          await configuring;
          return reply(await jobStatus(projectId), "job", projectId);
        }
        if (chat && url.pathname === "/api/chat") {
          const number = (name) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
          return reply(chat.page(projectId, { before: number("before"), limit: number("limit") }), "page", projectId);
        }
        if (url.pathname === "/api/events") return streamEvents({ source, access, projectId, req, res, url });
        if (url.pathname === "/api/sessions") {
          // startedAt lets the page show "Phiên #NNN · dd/mm/yyyy" instead of a raw id.
          const sessions = [{ sessionId, current: true, startedAt: stores.get(projectId).snapshot().events[0]?.time }];
          for (const entry of readdirSync(journalRoot, {
            withFileTypes: true,
          })) {
            if (
              !entry.isDirectory() ||
              entry.name === sessionId ||
              !/^[0-9a-f-]{36}$/.test(entry.name)
            )
              continue;
            try {
              const snapshot = historyStore(projectId, entry.name).snapshot();
              sessions.push({
                sessionId: entry.name,
                current: false,
                seq: snapshot.seq,
                startedAt: snapshot.events[0]?.time,
              });
            } catch {
              /* Invalid or unrelated journals are never exposed. */
            }
          }
          return json(res, 200, { projectId, fixture, sessions });
        }
        const historySession = url.searchParams.get("sessionId") || sessionId;
        const store = historyStore(projectId, historySession);
        if (url.pathname === "/api/snapshot")
          return json(res, 200, { ...store.snapshot(cursor(req, url)), fixture });
        fail(404);
      }
      if (req.method !== "GET") fail(405);
      const file = staticFiles.get(path);
      if (!file) fail(404);
      res.writeHead(200, { "Content-Type": file.type });
      res.end(file.body);
    } catch (error) {
      if (!res.headersSent)
        json(res, error.status || 500, {
          error: error.status === 401 ? "session_required" : error.code && error.status ? error.code : "request_rejected",
          ...(error.status ? error.details : {}),
        });
      else res.end();
    }
  }
  // The static file a page address stands for.
  function staticPath(url) {
    if (["/", "/connections", "/history"].includes(url.pathname)) return "index.html";
    try { return decodeURIComponent(url.pathname).slice(1); } catch { return ""; }
  }
  // What a phone sees of one project. The folder may be registered under a link or a short name, so its real name counts too.
  function viewsOf(projectId) {
    const path = projects.find((project) => project.id === projectId)?.path, roots = path ? [path] : [];
    try { if (path) roots.push(realpathSync.native(path)); } catch { /* A moved folder keeps its registered path. */ }
    return phoneViews(roots);
  }
  const cursor = (req, url) => {
    const after = Number(req.headers["last-event-id"] ?? url.searchParams.get("after") ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) fail(400);
    return after;
  };
  // The page on this computer gets the journal and the chat; a phone gets the chat and the news that a job has changed.
  function streamEvents({ source, access, projectId, req, res, url }) {
    const fromPhone = source === "phone", { holder, live } = access, store = stores.get(projectId);
    const historySession = url.searchParams.get("sessionId") || sessionId;
    if (!fromPhone && historyStore(projectId, historySession) !== store) fail(403);
    const after = fromPhone ? 0 : cursor(req, url);
    // Chat frames are opt-in and carry no id, so Last-Event-ID keeps meaning the journal.
    let chatSent = chat && url.searchParams.has("chatAfter") ? Number(url.searchParams.get("chatAfter")) : null;
    if (chatSent !== null && (!Number.isSafeInteger(chatSent) || chatSent < 0)) fail(400);
    // Eight streams in all. A session holds at most 4 and a phone 2, and phones together leave 4 to this computer.
    // A phone that changed networks leaves dead streams behind: its next one takes the place of its own oldest.
    const mine = [...streams].filter((stream) => stream.holder === holder);
    if (fromPhone && mine.length >= 2) { streams.delete(mine[0]); mine[0].res.destroy(); }
    const open = [...streams];
    if (open.length >= 8 || (!fromPhone && mine.length >= 4) || (fromPhone && open.filter((stream) => stream.source === "phone").length >= 4)) fail(429, fromPhone ? undefined : "streams_full");
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      Connection: "keep-alive",
    });
    const entry = { res, source, holder }, views = fromPhone ? viewsOf(projectId) : null;
    streams.add(entry);
    // One writer per stream: it reads on from the last sent event and waits whenever the socket is full, so a slow
    // reader costs no memory, gets every event once, and nothing is written after the stream has ended.
    let sent = after, writing = false, stalledSince = 0, jobChange = null, lastPing = now();
    const isOpen = () => !res.writableEnded && !res.destroyed;
    // A removed phone gets nothing more, not even what was already waiting for it.
    const stop = () => { if (fromPhone) res.destroy(); else res.end(); };
    const drained = () => new Promise((resolve) => {
      const done = () => { res.off("drain", done); res.off("close", done); resolve(); };
      res.once("drain", done); res.once("close", done);
    });
    const pending = () => {
      const frames = jobChange ? [{ text: `event: job\ndata: ${JSON.stringify(jobChange)}\n\n`, done: () => { jobChange = null; } }] : [];
      if (!fromPhone) frames.push(...store.snapshot(sent).events.map((event) => ({ text: `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`, done: () => { sent = event.seq; } })));
      const changes = chatSent === null ? null : chat.after(projectId, chatSent);
      if (changes?.gap) frames.push({ text: `event: chat-gap\ndata: ${JSON.stringify({ projectId, seq: changes.seq })}\n\n`, done: () => { chatSent = changes.seq; } });
      for (const message of changes?.messages ?? [])
        frames.push({ text: `event: chat\ndata: ${JSON.stringify(views ? views.message(message) : message)}\n\n`, done: () => { chatSent = message.seq; } });
      return frames;
    };
    const flush = async () => {
      if (writing) return;
      writing = true;
      try {
        for (let frames; isOpen() && (frames = pending()).length;) {
          for (const { text, done } of frames) {
            if (!live()) return stop();
            const ready = res.write(text);
            done();
            if (ready) continue;
            stalledSince = now();
            await drained();
            stalledSince = 0;
            if (!isOpen()) return;
          }
        }
      } finally { writing = false; }
    };
    const failed = (error) => { logOperationError(error); res.destroy(); };
    res.on("error", () => res.destroy());
    flush().then(() => { if (isOpen() && live()) res.write(": connected\n\n"); }).catch(failed);
    entry.reread = () => { jobChange ??= { projectId, type: "settings" }; flush().catch(failed); };
    const unsubscribe = store.subscribe((event) => {
      if (fromPhone && jobEvents.includes(event.type) && event.source !== "chat") jobChange = { projectId, taskId: event.taskId, type: event.type };
      flush().catch(failed);
    });
    const leaveChat = chatSent === null ? null : chat.subscribe(projectId, () => { flush().catch(failed); });
    const timer = setInterval(() => {
      if (!isOpen()) return;
      if (!live()) return stop();
      access.renew();
      // A reader that takes nothing for a minute gives its slot back; it continues from Last-Event-ID.
      if (stalledSince) { if (now() - stalledSince >= 60000) res.destroy(); }
      else if (!fromPhone) res.write(": heartbeat\n\n");
      else if (now() - lastPing >= 15000) { lastPing = now(); res.write("event: ping\ndata: {}\n\n"); }
    }, 1000);
    res.on("close", () => {
      clearInterval(timer);
      unsubscribe();
      leaveChat?.();
      streams.delete(entry);
    });
  }
  const server = listener("desktop");
  return {
    bootstrap,
    issueBootstrap,
    busy: () => activeCommands > 0 || Boolean(chat?.busy()),
    stores,
    get origin() {
      return origin;
    },
    // Opens phone access again when it was on, and clears away what a crashed Studio left behind. Never throws.
    reconcileRemote: () => reconcileRemote().then(({ error }) => { if (error === "tailscale_stopped") retryRemote(); }).catch(logOperationError),
    async listen(port = 4173) {
      await listen(server, port);
      origin = `http://127.0.0.1:${server.address().port}`;
      return origin;
    },
    async close() {
      closing = true;
      const phoneClosed = closeRemote(remote.stop), dialogsClosed = Promise.all([registry?.close(), browserAccess?.close()]);
      for (const stream of streams) stream.res.end();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await chat?.close();
      await phoneClosed;
      await dialogsClosed;
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const fixture = process.argv.includes("--fixture");
  const portIndex = process.argv.indexOf("--port");
  const configIndex = process.argv.indexOf("--config");
  const config =
    !fixture && configIndex >= 0
      ? JSON.parse(readFileSync(process.argv[configIndex + 1], "utf8"))
      : {};
  const app = createStudioServer({
    ...config,
    fixture,
    ...(fixture
      ? {
          stateDir: mkdtempSync(join(tmpdir(), "studio-fixture-")),
          projects: [{ id: "demo" }],
        }
      : {}),
  });
  await app.listen(portIndex < 0 ? 4173 : Number(process.argv[portIndex + 1]));
  process.stdout.write(
    `Agent Studio${fixture ? " (dữ liệu mẫu)" : ""}: ${app.origin}/#sessionId=${app.bootstrap.sessionId}&code=${app.bootstrap.code}\n`,
  );
  process.once("SIGINT", () => app.close());
  process.once("SIGTERM", () => app.close());
}
