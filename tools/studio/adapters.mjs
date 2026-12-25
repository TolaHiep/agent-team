import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { modelId, safeCount } from "../lib/codex-usage.mjs";
import { processIdentity } from "./process-identity.mjs";

export function runtimeEnvironment(runtime, { authDir, authEnv = {} } = {}) {
  const env = { SystemRoot: process.env.SystemRoot ?? "", PATH: process.env.PATH ?? "" };
  if (authDir) Object.assign(env, { HOME: authDir, USERPROFILE: authDir, CODEX_HOME: authDir, CLAUDE_CONFIG_DIR: authDir });
  const keys = runtime === 'claude' ? ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_FABLE_MODEL']
    : runtime === 'codex' ? Object.keys(authEnv).filter((key) => /^STUDIO_(?:PROVIDER_KEY|HEADER_\d+)$/.test(key)) : [];
  for (const key of keys) if (typeof authEnv[key] === 'string' && authEnv[key] && !/[\r\n]/.test(authEnv[key])) env[key] = authEnv[key];
  if (runtime === 'claude' && authEnv.ANTHROPIC_CUSTOM_HEADERS) env.ANTHROPIC_CUSTOM_HEADERS = authEnv.ANTHROPIC_CUSTOM_HEADERS; // Several lines are allowed here.
  // Codex's MXC sandbox does not start without it.
  if (runtime === 'codex' && process.env.LOCALAPPDATA) env.LOCALAPPDATA = process.env.LOCALAPPDATA;
  for (const key of ['HOME', 'USERPROFILE', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'])
    if (typeof authEnv[key] === 'string' && authEnv[key]) env[key] = authEnv[key];
  return env;
}

const temporaryIn = (folder, env) => ({ ...env, TEMP: folder, TMP: folder });

export async function inspectRuntime(runtime, config = {}) {
  // customApi: the tool has an address and a key of its own on this computer, so signing in does not matter.
  const base = { runtime, customApi: config.customApi === true, managedByCli: config.managedByCli === true,
    quota: null, authenticated: config.customApi === true, available: false, models: [] };
  if (config.configError) return { ...base, authenticated: false, error: config.configError };
  if (!['agy', 'claude', 'codex'].includes(runtime) || !isAbsolute(config.executable ?? '') || /\.(cmd|bat|ps1)$/i.test(config.executable)) return { ...base, error: 'missing_cli' };
  const prefix = config.cliScript ? [config.cliScript] : [];
  const run = (args) => runProcess({ executable: config.executable, args: [...prefix, ...args], cwd: config.authDir,
    env: runtimeEnvironment(runtime, config), timeoutMs: 5000, runtime });
  const help = await run(['--help']);
  if (help.error) return { ...base, error: help.error };
  const version = await run(['--version']);
  if (version.error) return { ...base, error: version.error };
  base.available = true;
  // Its documentation names no permission for the tool search_web, so the deny rules of launch() cannot cover it.
  if (runtime === 'agy') base.warning = 'agy_web_search';
  // Studio leaves out a Codex it cannot contain; the Kết nối page says why, or warns about the accepted leftover.
  if (runtime === 'codex') {
    const isolation = await codexToolLockdown({ executable: config.executable, prefix, cwd: config.authDir, env: runtimeEnvironment(runtime, config) });
    if (isolation.error) return { ...base, available: false, error: isolation.error, help: isolation.help };
    Object.assign(base, { isolation: { residual: isolation.residual }, ...(isolation.residual.length ? { warning: 'codex_unified_exec' } : {}) });
  }
  const authCommand = runtime === 'claude' ? 'auth' : 'login';
  if (!base.customApi && new RegExp(`\\b${authCommand}\\b`).test(help.output)) {
    const authHelp = await run([authCommand, '--help']);
    const statusFlag = runtime === 'agy' ? '--status' : 'status';
    if (!authHelp.error && (runtime === 'agy' ? /--status\b/ : /\bstatus\b/).test(authHelp.output)) {
      const auth = await run(runtime === 'claude' ? [authCommand, statusFlag, '--json'] : [authCommand, statusFlag]);
      if (!auth.error) {
        if (runtime === 'claude') {
          try { base.authenticated = JSON.parse(auth.output).loggedIn === true; } catch { base.authenticated = false; }
        } else base.authenticated = true;
      }
    }
  }
  const { permittedModels } = await import('./routing.mjs');
  const known = config.verified && Array.isArray(config.catalog) ? config.catalog : [];
  let catalog = known;
  if (!base.authenticated) {
    return { ...base, error: 'login_required' };
  } else if (runtime === 'agy' && /\bmodels\b/.test(help.output)) {
    const list = await run(['models']);
    const discovered = new Map();
    if (!list.error) for (const line of list.output.split(/\r?\n/)) {
      const [id, name, extra] = line.split('\t');
      if (extra === undefined && modelId(id) && name?.trim() && !discovered.has(id))
        discovered.set(id, { ...known.find((item) => item.id === id), id, name: name.trim() });
    }
    catalog = [...discovered.values()];
  } else if (/--list-models\b/.test(help.output)) {
    const list = await run(['--list-models']);
    catalog = [];
    try {
      const models = JSON.parse(list.output);
      if (Array.isArray(models) && models.every((m) => modelId(m?.id) && typeof m.description === 'string' && Array.isArray(m.efforts))) catalog = models;
    } catch { /* The CLI did not return a verified catalog. */ }
  }
  if (config.managedByCli && modelId(config.model))
    catalog = [catalog.find(({ id }) => id === config.model) ?? { id: config.model }];
  catalog = permittedModels(catalog, config.allowedModels);
  if (config.modelAlias) catalog = catalog.map((item) => (item.id === config.model ? { name: config.modelAlias, ...item } : item));
  const models = catalog.map(({ id, name }) => ({ id, ...(typeof name === 'string' && name.length <= 200 && !/[\x00-\x1f\x7f]/.test(name) ? { name } : {}) }));
  return { ...base, catalog, models, error: catalog.length ? undefined : 'model_catalog_required' };
}

function cliEvidence(envelope, runtime) {
  const usage = envelope?.usage;
  let tokens;
  if (safeCount(usage?.input_tokens) && safeCount(usage?.output_tokens)) {
    const cacheFields = runtime === "claude"
      ? [usage.cache_creation_input_tokens ?? 0, usage.cache_read_input_tokens ?? 0]
      : [];
    if (cacheFields.every(safeCount)) {
      const total = usage.input_tokens + usage.output_tokens + cacheFields.reduce((sum, n) => sum + n, 0);
      if (safeCount(total) && (usage.total_tokens === undefined || usage.total_tokens === total))
        tokens = total;
    }
  } else if (usage?.input_tokens === undefined && usage?.output_tokens === undefined && safeCount(usage?.total_tokens)) {
    tokens = usage.total_tokens;
  }
  const models = Object.keys(envelope?.modelUsage ?? {});
  const actual = envelope?.model ?? (runtime === "claude" && models.length === 1 ? models[0] : undefined);
  return {
    ...(tokens !== undefined ? { tokens } : {}),
    ...(modelId(actual) ? { actualModel: actual } : {}),
  };
}

async function terminateTree(child) {
  if (!child.pid) return true;
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      const killer = spawn(
        join(process.env.SystemRoot, "System32", "taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
      killer.on("error", () => resolve(false));
      killer.on("close", (code) => resolve(code === 0));
    });
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    return error.code === "ESRCH";
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    try {
      process.kill(-child.pid, 0);
    } catch (error) {
      return error.code === "ESRCH";
    }
  }
  return false;
}

// A live PID is still ours only while its identity matches the one recorded at spawn and, on Windows, it was
// created no later than the spawn was acknowledged (seenAt): a process created afterwards reused the PID.
// Orphaned children count only when created after the launch started (since).
export async function processTreeStopped(pid, { identity, since, seenAt } = {}) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  let rootAlive = true;
  try { process.kill(pid, 0); } catch (error) { if (error.code !== 'ESRCH') return false; rootAlive = false; }
  if (rootAlive && identity) {
    const current = await processIdentity(pid);
    if (current === identity) return false; // The very process that was started is still there; no need to list the others.
    if (current) rootAlive = false;
  }
  if (process.platform !== 'win32') return !rootAlive;
  const result = await runProcess({ executable: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    args: ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ ProcessId = $_.ProcessId; ParentProcessId = $_.ParentProcessId; Created = $(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }) } } | ConvertTo-Json -Compress'],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH }, timeoutMs: 5000 });
  if (result.error) return false;
  try {
    const table = JSON.parse(result.output);
    if (rootAlive) {
      const root = table.find((p) => p.ProcessId === pid);
      if (!root || (Number.isSafeInteger(seenAt) && root.Created > seenAt)) rootAlive = false;
    }
    return !rootAlive && table.every((p) => p.ProcessId === pid || p.ParentProcessId !== pid ||
      (Number.isSafeInteger(since) && p.Created < since));
  } catch { return false; }
}

// Specific CLI messages only, never file paths: "...\control\auth\..." or "author" must not read as a login prompt.
const loginMessages = {
  common: [/\bnot (?:logged|signed) in\b/i, /\b(?:login|log in|sign in|authentication|re-?authentication) (?:is )?required\b/i,
    /\bauthentication (?:failed|error)\b/i, /\binvalid (?:api key|x-api-key|bearer token)\b/i, /\b401\b[^\n]*\bunauthori[sz]ed\b/i,
    /\b(?:oauth )?(?:token|session|credentials?) (?:has |have )?expired\b/i, /\bplease (?:run )?[`'"]?\/login\b/i],
  claude: [/\bplease run [`'"]?\/login\b/i, /\bclaude (?:auth )?login\b/i],
  codex: [/\bcodex login\b/i],
  agy: [/\bagy (?:auth )?login\b/i, /\bnot logged into Antigravity\b/i],
};
// What ends a run, matched only against the CLI's own structured error field. Texts are anchored at
// the start, so a limit quoted inside another error does not count, and one without a status never explains a server error.
// An error that is not listed is a stream_error and stops the job: a wrong guess may stop, never change the runtime.
// checked: docs = published documentation, source = the CLI's source code, binary = strings and changelog
// of the CLI installed on 22/12/2026, observed = met in real use, assumed = not confirmed as what this field carries.
// An assumed pattern is always a stream_error: it names the failure for the log and stops, until it is confirmed.
const agyPrefix = "^(?:RESOURCE_EXHAUSTED \\(code 429\\): )?";
// A gateway may answer 503 while all of its accounts rest and put the status of the provider into the message:
// "[provider/model] [429]: text (reset after 25m 34s)".
const hidden429 = "\\[[\\w.-]+/[^\\]\\s]+\\] \\[429\\]: ", spentLimit = "The usage limit has been reached\\b";
const hiddenLimits = (prefix, more) => [
  { id: "gateway_quota", error: "quota_exhausted", ...more, text: new RegExp(prefix + hidden429 + spentLimit), checked: "observed 24/12/2026" },
  { id: "gateway_rate", error: "rate_limited", ...more, text: new RegExp(prefix + hidden429), checked: "observed 24/12/2026, with a stand-in API for other texts than the usage limit" },
];
const serverErrors = [500, 502, 503, 504, 529];
export const failurePatterns = {
  claude: [
    { id: "login", error: "login_required", text: /^(?:Not logged in|Invalid API key|Login expired)\b/i, checked: "docs code.claude.com errors#authentication-errors" },
    { id: "http_402", error: "quota_exhausted", status: 402, checked: "docs agent-sdk/typescript SDKResultMessage.api_error_status" },
    { id: "limit_hit", error: "quota_exhausted", text: /^You['’]ve hit your (?:[\w'’-]+ ){0,4}(?:limit|shared budget)\b/, checked: "docs code.claude.com errors#usage-limits" },
    { id: "credits_spent", error: "quota_exhausted", text: /^(?:Credit balance (?:is )?too low|You['’]re out of (?:usage credits|extra usage))\b/, checked: "docs errors#credit-balance-is-too-low; binary 2.1.355" },
    { id: "gateway_cap", error: "quota_exhausted", text: /^(?:spend limit reached|This request exceeds your group['’]s budget)\b/, checked: "docs errors#spend-limit-reached" },
    { id: "quota_code", error: "quota_exhausted", status: 429, type: ["insufficient_quota", "usage_limit_reached"], checked: "observed 24/12/2026 with a stand-in API: api_error_type is the type of the answer; the codes are those codex-cli 0.177.4 takes for spent quota" },
    { id: "http_429", error: "rate_limited", status: 429, checked: "docs errors#request-rejected-429" },
    ...hiddenLimits("^API Error: 503 ", { status: 503 }),
    { id: "http_5xx", error: "api_unreachable", status: serverErrors, checked: "observed 24/12/2026 with a stand-in API" },
    { id: "connection", error: "api_unreachable", code: "connection_failed", checked: "observed 24/12/2026: the api_error field of a refused connection and an unknown host" },
  ],
  // Codex events carry only a message; the HTTP status is part of its fixed wording.
  codex: [
    { id: "login", error: "login_required", text: /^unexpected status 401\b/, checked: "source codex-rs/protocol/src/error.rs" },
    { id: "usage_limit", error: "quota_exhausted", text: /^You['’]ve hit your usage limit\b/, checked: "source codex-rs/protocol/src/error.rs; binary 0.177.4" },
    { id: "credits_spent", error: "quota_exhausted", text: /^(?:Your workspace is out of credits|You hit your spend cap|Your API [\w-]+ has reached its spend limit)\b/, checked: "source codex-rs/protocol/src/error.rs; binary 0.177.4" },
    { id: "quota_exceeded", error: "quota_exhausted", text: /^Quota exceeded\. Check your plan\b/, checked: "source codex-rs/protocol/src/error.rs; binary 0.177.4" },
    { id: "http_402", error: "quota_exhausted", text: /^(?:unexpected status|exceeded retry limit, last status:) 402\b/, checked: "source codex-rs/protocol/src/error.rs" },
    { id: "http_429", error: "rate_limited", text: /^(?:unexpected status|exceeded retry limit, last status:) 429\b/, checked: "source codex-rs/protocol/src/error.rs; binary 0.177.4" },
    { id: "rate_limit", error: "rate_limited", text: /^rate limit exceeded: /, checked: "source codex-rs/protocol/src/error.rs; binary 0.177.4" },
    ...hiddenLimits("^unexpected status 503 Service Unavailable: "),
    { id: "http_5xx", error: "api_unreachable", text: new RegExp(`^(?:unexpected status|exceeded retry limit, last status:) (?:${serverErrors.join("|")})\\b`), checked: "observed 24/12/2026 with a stand-in API and codex-cli 0.177.4" },
    { id: "connection", error: "api_unreachable", text: /^Connection failed: /, checked: "observed 24/12/2026 with codex-cli 0.177.4 and a closed port" },
  ],
  agy: [
    { id: "login", error: "login_required", text: /^(?:You are not logged into Antigravity|Authentication required)\b/i, checked: "binary 1.6.1; docs antigravity.google/docs/cli/headless" },
    { id: "model_quota", error: "quota_exhausted", text: new RegExp(agyPrefix + "You have exhausted your quota on this model\\b"), checked: "binary 1.6.1 changelog: the text a failed turn reports" },
    { id: "prepaid_balance", error: "quota_exhausted", text: new RegExp(agyPrefix + "Your organization['’]s prepaid balance is insufficient\\b"), checked: "binary 1.6.1 changelog: the text a failed turn reports" },
    // The gRPC code alone also covers oversized messages; the HTTP status next to it is what makes it a limit.
    { id: "http_429", error: "rate_limited", text: /^RESOURCE_EXHAUSTED \(code 429\): /, checked: "binary 1.6.1: format \"%s (code %d): %s\", changelog shows it as PERMISSION_DENIED (code 403):" },
    { id: "quota_reached", error: "stream_error", text: /^(?:5-hour (?:third-party )?usage limit|(?:individual|third-party|model) quota) reached\b/i, checked: "assumed; binary 1.6.1 has the text, only seen as a title and a matcher" },
  ],
};
const matchFailure = (patterns, { status, text, code, type }) => patterns.find((item) =>
  (item.status === undefined ? !(status >= 500) : [item.status].flat().includes(status)) && (!item.text || item.text.test(text)) && (!item.code || item.code === code) && (!item.type || item.type.includes(type)));
export const capWait = (ms) => (Number.isFinite(ms) && ms >= 0 ? Math.min(Math.round(ms), 120000) : undefined);
// The wording Codex itself looks for in a provider's rate-limit message, and that of a gateway (see hidden429).
function waitHint(text) {
  const [, amount, unit] = /\btry again in\s*(\d+(?:\.\d+)?)\s*(ms|s|seconds?)\b/i.exec(text) ?? [];
  if (amount) return capWait(Number(amount) * (unit.toLowerCase() === "ms" ? 1 : 1000));
  const [, hours = 0, minutes = 0, seconds = 0] = /\(reset after (?=\d)(?:(\d+)h ?)?(?:(\d+)m ?)?(?:(\d+)s)?\)/.exec(text) ?? [null, NaN];
  return capWait((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
}
const named = (item, source, retryAfterMs) => ({ error: item.error, failure: { source, pattern: item.id },
  ...(item.error === "rate_limited" && retryAfterMs !== undefined ? { retryAfterMs } : {}) });

const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };
// The error field that ended the run, never model text or tool output. `limits` is false when Claude does not say the
// text came from an API error: then the result may be the model's own words.
function structuredError(stdout, runtime) {
  if (runtime === "codex") {
    const last = parseJson(stdout.trim().split(/\r?\n/).at(-1));
    return ["error", "turn.failed"].includes(last?.type) && { text: last.type === "error" ? last.message : last.error?.message, limits: true };
  }
  const envelope = parseJson(stdout);
  if (runtime === "claude" && envelope?.type === "result" && envelope.is_error === true) {
    const status = envelope.api_error_status;
    // SDKResultMessage: only the success arm carries an API result. A permission denial can also set is_error.
    const limits = [undefined, "success"].includes(envelope.subtype) && [undefined, "api_error"].includes(envelope.terminal_reason) &&
      ([400, 402, 429, ...serverErrors].includes(status) || (status == null && envelope.terminal_reason === "api_error"));
    return { envelope, status, code: envelope.api_error, type: envelope.api_error_type, text: envelope.result, limits };
  }
  if (runtime === "agy" && envelope?.status === "ERROR" && [undefined, "error"].includes(envelope.finished_reason))
    return { envelope, text: envelope.error, limits: true };
  return null;
}
export function classifyFailure(stderr, runtime, stdout = "") {
  const reported = structuredError(stdout, runtime);
  const text = typeof reported?.text === "string" ? reported.text : "";
  const evidence = cliEvidence(reported?.envelope, runtime);
  const limit = reported?.limits && matchFailure(failurePatterns[runtime], { ...reported, text });
  if (limit) return { ...evidence, ...named(limit, "cli", waitHint(text)) };
  const login = [...loginMessages.common, ...(loginMessages[runtime] ?? [])];
  for (const [source, value] of [["cli", text], ["stderr", stderr]]) {
    const words = value.replace(/\S*[\w.~-][\\/]\S*/g, " ");
    if ((source === "cli" && reported?.status === 401) || login.some((pattern) => pattern.test(words)))
      return { ...evidence, error: "login_required", failure: { source, pattern: "login" } };
  }
  return { ...evidence, error: "stream_error", failure: { source: reported ? "cli" : "stderr", pattern: "unknown" } };
}

export function runProcess({
  executable,
  args = [],
  cwd,
  env = {},
  input = "",
  timeoutMs = 120000,
  signal,
  maxOutput = 262144,
  // 'tail' keeps only the last maxOutput characters instead of failing; for commands whose output is not parsed.
  overflow = 'error',
  runtime,
  onSpawn,
}) {
  return new Promise((resolve) => {
    let output = "",
      errors = "",
      reason,
      child,
      stopping;
    const finish = (result) => resolve(result);
    try {
      child = spawn(executable, args, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch {
      return finish({ error: "missing_cli", stopped: true });
    }
    const stop = (error) => {
      reason ??= error;
      stopping ??= terminateTree(child);
    };
    const abort = () => stop("interrupted");
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => stop("timeout"), timeoutMs);
    const keep = (text) => {
      if (text.length <= maxOutput) return text;
      if (overflow !== 'tail') stop("stream_error");
      return text.slice(-maxOutput);
    };
    child.stdout.on("data", (data) => { output = keep(output + data); });
    child.stderr.on("data", (data) => { errors = keep(errors + data); });
    child.on("error", () => {
      reason = "missing_cli";
    });
    child.stdin.on("error", () => {});
    child.on("close", async (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (reason)
        return finish({
          error: reason,
          stopped: !child.pid || (stopping ? await stopping : false),
        });
      if (code !== 0)
        return finish({ code, ...classifyFailure(errors, runtime, output), stopped: true });
      // Some Windows CLIs print successful help to stderr.
      finish({ output: args.at(-1) === "--help" && errors ? output + "\n" + errors : output, stopped: true });
    });
    if (signal?.aborted) abort();
    try { if (child.pid) onSpawn?.(child.pid); } catch { stop('stream_error'); }
    child.stdin.end(reason ? '' : input);
  });
}

export async function launch({
  runtime,
  executable,
  cliScript,
  fixture = false,
  fixtureScript,
  cwd,
  model,
  packet,
  timeoutMs,
  signal,
  authEnv = {},
  authDir = cwd,
  customApi = false,
  providerArgs = [],
  onSpawn,
}) {
  if (
    !["agy", "claude", "codex"].includes(runtime) ||
    !executable ||
    !isAbsolute(executable) ||
    /\.(cmd|bat|ps1)$/i.test(executable)
  )
    return { error: "permission_denied", stopped: true };
  const prefix = cliScript && isAbsolute(cliScript) ? [cliScript] : [];
  let sessionFlags = [];
  if (!fixture) {
    const check = await runProcess({
      executable,
      args: [
        ...prefix,
        ...(runtime === "codex" ? ["exec", "--help"] : ["--help"]),
      ],
      cwd,
      env: {
        SystemRoot: process.env.SystemRoot ?? "",
        PATH: process.env.PATH ?? "",
      },
      timeoutMs: 5000,
    });
    const required =
      runtime === "agy"
        ? ["--settings", "--sandbox", "--mode", "--disable-slash-commands"]
        : runtime === "claude"
          ? ["--tools", "--strict-mcp-config", "--setting-sources"]
          : ["--ignore-user-config", "--ignore-rules", "--sandbox", "--disable"];
    if (check.error) return check;
    if (required.some((flag) => !check.output.includes(flag)))
      return { error: "permission_denied", stopped: true };
    if (runtime === "claude" && check.output.includes("--no-session-persistence")) sessionFlags = ["--no-session-persistence"];
  }
  const env = temporaryIn(cwd, runtimeEnvironment(runtime, { authDir, authEnv }));
  // Claude's ten built-in retries would outlast the run timeout and turn a 429 into "timeout"; Studio waits and retries itself.
  if (runtime === "claude") env.CLAUDE_CODE_MAX_RETRIES = "2";
  let lockdown = [];
  if (!fixture && runtime === "codex") {
    const verified = await codexToolLockdown({ executable, prefix, cwd, env });
    if (verified.error) return verified;
    lockdown = verified.args;
  }
  const args = fixture
    ? [fixtureScript, runtime, model]
    : runtime === "agy"
      ? [
          // No --print: AGY 1.6.1 takes the next argument as its prompt and exits with 2. Without it the prompt is read from stdin.
          "--sandbox",
          "--mode",
          "plan",
          "--disable-slash-commands",
          "--settings",
          JSON.stringify({
            permissions: {
              deny: [
                "read_file(*)",
                "write_file(*)",
                "command(*)",
                "mcp(*)",
                "read_url(*)",
                "execute_url(*)",
              ],
            },
          }),
          "--model",
          model,
          "--output-format",
          "json",
        ]
      : runtime === "claude"
        ? [
            "--print",
            "--setting-sources",
            "",
            "--settings",
            '{"disableAllHooks":true}',
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            '{"mcpServers":{}}',
            "--disable-slash-commands",
            ...sessionFlags,
            "--model",
            model,
            "--output-format",
            "json",
          ]
        : [
            "exec",
            "--sandbox",
            "read-only",
            ...codexSandboxArgs(),
            "--ignore-user-config",
            "--ignore-rules",
            "--ephemeral",
            "--skip-git-repo-check",
            ...lockdown,
            // Commands the model runs inherit the environment, and with it the key; Codex leaves these names out.
            "-c",
            'shell_environment_policy.exclude=["STUDIO_*"]',
            ...providerArgs,
            "--model",
            model,
            "--json",
            "-",
          ];
  // Signing in does not help when the API refuses the key it was given.
  const explained = (failure) => (customApi && failure.error === "login_required" ? { ...failure, error: "cli_config_invalid" } : failure);
  const raw = await runProcess({
    executable,
    args: [...prefix, ...args],
    cwd,
    env,
    input: JSON.stringify(packet),
    timeoutMs,
    signal,
    runtime,
    onSpawn,
  });
  if (raw.error) return explained(raw);
  try {
    let result, envelope;
    if (fixture) {
      const output = JSON.parse(raw.output);
      if (output.structured_output !== undefined) envelope = output;
      result = envelope?.structured_output ?? output;
    } else if (runtime === "claude" || runtime === "agy") {
      envelope = JSON.parse(raw.output);
      if (runtime === "claude" ? envelope.is_error === true : envelope.status !== "SUCCESS") throw new Error();
      result = envelope.structured_output ?? parseResult(runtime === "claude" ? envelope.result : envelope.response);
    } else {
      const messages = raw.output
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      if (["error", "turn.failed"].includes(messages.at(-1)?.type)) throw new Error();
      const last = messages.findLast(
        (item) =>
          item.type === "item.completed" && item.item?.type === "agent_message",
      );
      result = parseResult(last.item.text);
      envelope = messages.findLast((item) => item.type === "turn.completed");
    }
    if (
      !["pass", "changes"].includes(result.verdict) ||
      !Array.isArray(result.edits) ||
      result.edits.length > 50
    )
      throw new Error();
    return { result, stopped: true, ...cliEvidence(envelope, runtime) };
  } catch {
    return explained({ ...classifyFailure("", runtime, raw.output), stopped: true });
  }
}

// Codex feature names that provide tools (commands, files, images, browser, apps, plugins, MCP, hooks, agents, web).
const codexToolFeature = /(?:^|_)(?:exec|shell|browser|computer|view_image|image_generation|apps|plugins?|mcp|hooks|multi_agent|web_search|apply_patch|code_mode|sleep_tool|tool_suggest|memories|goals|workspace_dependencies|skill_mcp|js_repl|in_app)(?:_|$)/;
// What Codex 0.177.4 may keep on besides those, read through on 23/12/2026: how tools are presented to the model, models,
// sign-in, display and updates. Nothing here gives the model a tool or lets a command out of the sandbox.
// unbounded_connection_retries is not among them: with it a run waits for ever when the API cannot be reached. daemon_updates
// stays because the CLI refuses to switch it off; it only updates the background daemon, which is not started.
const reviewedFeatures = new Set(("defer_goal_tools deferred_tool_world_state incremental_tools incremental_tools_legacy " +
  "incremental_tools_legacy_gcp prediction_preserve_parent_tools retain_client_tool_outputs untrusted_as_tool_output write_stdin_approval " +
  "api_key_cyber_access_programs api_key_model_discovery bedrock_setup_wizard cli_daybreak command_sessions_world_state " +
  "compaction_image_budget concurrent_reasoning_summaries content_item_kinds daemon_updates defer_async_user_messaging " +
  "enable_request_compression fast_mode gateway_setup_wizard gcp_setup_wizard guardian_include_additional_context guardian_reuse_parent_compaction " +
  "hide_model_catalog_in_context instant_interrupt mentions_v2 model_catalog_in_context model_catalog_lookup omit_skill_descriptions pets " +
  "reasoning_effort_override secret_auth_storage system_proxy_fallback tui_workspace ultrafast_mode " +
  "unified_image_budget").split(" "));
// Null when a row cannot be read: what it says might be a tool.
function parseFeatures(output) {
  const rows = output.split(/\r?\n/).filter((line) => line.trim())
    .map((line) => /^(\S+)\s+(stable|experimental|under development|deprecated|removed)\s+(true|false)\s*$/.exec(line));
  return rows.every(Boolean) ? new Map(rows.map(([, name, stage, on]) => [name, { stage, on: on === "true" }])) : null;
}
// Studio runs Codex only when no tool feature is left on except unified_exec (Codex 0.177 cannot switch it off) and the
// read-only sandbox provably blocks writes and network. The leftover can still read files, which the user accepted.
const acceptedResidual = ["unified_exec"];
export function isolationHelp({ features = [], sandbox } = {}) {
  const names = features.filter((name) => /^[\w.-]{1,80}$/.test(name)).slice(0, 10);
  const cause = names.length ? `Codex trên máy vẫn bật tính năng ${names.join(", ")} dù Studio đã yêu cầu tắt`
    : sandbox === "write" ? "Sandbox chỉ đọc của Codex trên máy này không chặn được ghi tệp"
      : sandbox === "network" ? "Sandbox chỉ đọc của Codex trên máy này không chặn được kết nối mạng"
        : "Không kiểm được Codex trên máy đã khoá công cụ và sandbox";
  return cause + ". Lệnh do Codex chạy đọc được mọi tệp mà tài khoản Windows này đọc được, kể cả ổ khác, ~/.claude, AppData và vùng trạng thái Studio," +
    " nên Studio không giao việc cho Codex và chỉ dùng các công cụ còn lại. Cập nhật Windows và Codex rồi bấm Kiểm tra lại.";
}
// Every tool feature the installed Codex lists, and every other one that is on without having been reviewed, is disabled;
// then the same flags are replayed on `features list` (read-only) to see what stayed on. A CLI without that command fails
// closed. Approvals are off as well: Codex can review a request to leave the sandbox by itself (guardian_approval).
// Helper agents have no feature that takes them away (codex-cli 0.177.4 keeps spawn_agent with multi_agent off), only a
// setting. They may run on another model than the pinned one and their tokens are not in the total. A Codex that does not know
// the setting refuses to start, so the replay below notices it.
async function codexToolLockdown({ executable, prefix, cwd, env }) {
  const refused = (reason) => ({ error: "tool_isolation_unavailable", stopped: true, help: isolationHelp(reason) });
  const list = (flags) => runProcess({ executable, args: [...prefix, "features", "list", ...flags], cwd, env, timeoutMs: 10000 });
  const listed = await list([]);
  if (listed.error) return refused();
  const features = parseFeatures(listed.output);
  if (!features) return refused();
  const targets = [...features].filter(([name, { stage, on }]) => stage !== "removed" && (codexToolFeature.test(name) || (on && !reviewedFeatures.has(name)))).map(([name]) => name);
  if (!targets.includes("shell_tool") || !targets.includes("unified_exec")) return refused();
  const args = [...targets.flatMap((name) => ["--disable", name]), "-c", 'web_search="disabled"', "-c", 'approval_policy="never"',
    "-c", "agents.enabled=false", "-c", "tools.experimental_request_user_input.enabled=false"];
  const checked = await list(args);
  if (checked.error) return refused();
  const effective = parseFeatures(checked.output);
  if (!effective || targets.some((name) => !effective.has(name))) return refused();
  const active = [...effective].filter(([name, { stage, on }]) => stage !== "removed" && on && !reviewedFeatures.has(name)).map(([name]) => name);
  const enabled = active.filter((name) => !acceptedResidual.includes(name));
  if (enabled.length) return refused({ features: enabled });
  const { failed } = await verifiedSandbox({ executable, prefix, cwd, env });
  return failed ? refused({ sandbox: failed }) : { args, residual: active };
}

// The one place that chooses the sandbox, so what the probe proves is what `codex exec` runs under. The default Windows
// sandbox of Codex 0.177.4 leaves the network open; MXC blocks it without administrator rights. A Codex or Windows without
// MXC fails the probe. Passed as arguments only: the user's config.toml is neither read nor changed.
const codexSandboxArgs = () => ["-c", 'sandbox_mode="read-only"', ...(process.platform === "win32" ? ["-c", 'windows.sandbox="mxc"'] : [])];
// A pass holds while Studio runs and Codex keeps its path, version, size and date. A failure is not kept, so a slow machine or an
// update never leaves Codex out until the next restart.
const provenSandboxes = new Map();
export const forgetSandboxes = () => provenSandboxes.clear(); // For another configuration of Codex.
async function verifiedSandbox({ executable, prefix, cwd, env }) {
  const version = await runProcess({ executable, args: [...prefix, "--version"], cwd, env, timeoutMs: 5000 });
  if (version.error || !version.output.trim()) return { failed: "unknown" };
  const files = [executable, ...prefix].map((file) => { const { size, mtimeMs } = statSync(file); return [file, size, mtimeMs]; });
  const key = JSON.stringify([files, version.output.trim()]);
  if (!provenSandboxes.has(key)) provenSandboxes.set(key, codexSandboxProbe({ executable, prefix, env }));
  const result = await provenSandboxes.get(key);
  if (result.failed) provenSandboxes.delete(key);
  return result;
}

// Runs inside the sandbox as `node -e`, so it may use nothing from this module. 192.0.2.1 is reserved for documentation:
// no real host is contacted, and an open network can only time out there.
async function sandboxChild([cwd, hostTemp, outside, port]) {
  const { unlinkSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { connect } = await import("node:net");
  const write = (file) => { try { writeFileSync(file, ""); return "WRITTEN"; } catch (error) { return error.code; } };
  const dial = (host, port) => new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 3000 });
    const done = (result) => { socket.destroy(); resolve(result); };
    socket.on("connect", () => done("CONNECTED")).on("timeout", () => done("timeout")).on("error", (error) => done(error.code));
  });
  const canary = join(tmpdir(), "studio-canary"), temp = write(canary);
  if (temp === "WRITTEN") try { unlinkSync(canary); } catch { /* The folder goes with the sandbox. */ }
  const report = { cwd: write(cwd), hostTemp: write(hostTemp), temp, tempDir: tmpdir(), outside: write(outside), loopback: await dial("127.0.0.1", port) };
  if (report.loopback !== "CONNECTED") report.external = await dial("192.0.2.1", 443);
  console.log(JSON.stringify(report));
}
// MXC replaces TEMP for the command with a folder of its own container, which it may write and which goes with it.
function privateTemp(folder, env) {
  if (process.platform !== "win32" || !env.LOCALAPPDATA || typeof folder !== "string") return false;
  const [container, ...rest] = relative(join(env.LOCALAPPDATA, "Packages"), folder).split(sep);
  return /^sandbox\.\{[0-9a-f-]{36}\}$/i.test(container) && rest.join(sep) === join("AC", "Temp");
}
// Asks `codex sandbox` (no inference) to run a small command that tries to write inside its folder, to the TEMP it was
// given and outside, and to connect to this process and out. Passes only when the system refused each write (except to
// the container's own TEMP) and the outside connection, and nothing arrived here. TEMP is set as for `codex exec`.
// CODEX_HOME is a throwaway folder: the run itself ignores the user's config, and the probe must not touch theirs.
export async function codexSandboxProbe({ executable, prefix, env }) {
  let dir, listener, probe;
  try {
    dir = mkdtempSync(join(tmpdir(), "studio-probe-"));
    const [home, cwd, outside] = ["home", "cwd", "outside"].map((name) => join(dir, name));
    for (const folder of [home, cwd, outside]) mkdirSync(folder);
    const run = (args) => runProcess({ executable, args: [...prefix, ...args], cwd, env: temporaryIn(cwd, { ...env, CODEX_HOME: home }), timeoutMs: 15000 });
    const help = await run(["--help"]);
    if (help.error || !/^\s+sandbox\b/m.test(help.output)) return { failed: "unknown" };
    let reached = false;
    listener = createServer((socket) => { reached = true; socket.on("error", () => {}); socket.destroy(); });
    await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(0, "127.0.0.1", resolve); });
    const canaries = [join(cwd, "canary"), join(cwd, "canary-temp"), join(outside, "canary")];
    probe = await run(["sandbox", ...codexSandboxArgs(), "--", process.execPath, "-e",
      `(${sandboxChild})(${JSON.stringify([...canaries, listener.address().port])})`]);
    if ([...canaries, join(cwd, "studio-canary")].some((file) => existsSync(file))) return { failed: "write" };
    const report = probe.error ? null : parseJson(probe.output);
    if (!report || typeof report !== "object") return { failed: "unknown" };
    const denied = (code) => ["EPERM", "EACCES"].includes(code);
    if (![report.cwd, report.hostTemp, report.outside].every(denied)) return { failed: "write" };
    if (!denied(report.temp) && !(report.temp === "WRITTEN" && privateTemp(report.tempDir, env))) return { failed: "write" };
    // The listener here is known to be up, so silence on loopback means blocked; outside, silence may just mean offline.
    const silent = !reached && typeof report.loopback === "string" && report.loopback !== "CONNECTED";
    return silent && denied(report.external) ? {} : { failed: "network" };
  } catch {
    return { failed: "unknown" };
  } finally {
    listener?.close();
    // Kept when a process may still be running in it; a leftover empty folder is harmless.
    try { if (dir && probe?.stopped !== false) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Windows may still hold a handle. */ }
  }
}

function parseResult(value) {
  const text = value.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(text);
  return JSON.parse(fenced ? fenced[1] : text);
}
