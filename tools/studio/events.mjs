import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { modelId } from "../lib/codex-usage.mjs";
import { shortText } from "./redact.mjs";

const roles = new Set([
  "lead",
  "explorer",
  "ba",
  "architect",
  "ui-designer",
  "coder",
  "reviewer",
  "qa",
  "security",
  "writer",
  "seo",
]);
const types = new Set([
  "started",
  "status",
  "handoff",
  "revision",
  "completed",
  "blocked",
  "approval",
  "gate",
  "interrupted",
  "failover",
  "wait",
  "talk",
]);
const reasons = new Set([
  "missing_cli",
  "api_unreachable",
  "cli_config_invalid",
  "login_required",
  "quota_exhausted",
  "budget_exhausted",
  "timeout",
  "stream_error",
  "interrupted",
  "permission_denied",
  "answer_rejected",
  "approval_mode_changed",
  "gate_place_changed",
  "model_capability_required",
  "review_changes",
  "gate_failed",
  "approval_required",
  "unmeasured",
  "project_changed",
  "project_moved",
  "gate_inputs_changed",
  "project_busy",
  "symlink_unsupported",
  "no_model_candidate",
  "operation_failed",
  "picker_unavailable",
  "browser_unavailable",
  "budget_required",
  "model_catalog_required",
  "config_unavailable",
  "gate_config_invalid",
  "gate_dependencies",
  "tool_isolation_unavailable",
  "stale_lock_removed",
  "journal_damaged",
  "intake_checkpoint_rebound",
  "intake_checkpoint_orphaned",
  "rate_limited",
  "fallback_unavailable",
  "revision_limit",
  "budget_unverifiable",
  "codex_unified_exec",
  // Only in histories written before 24/12/2026.
  "router_error",
  "router_config_invalid",
  "routes_invalid",
]);
const fields = new Set([
  "eventId",
  "projectId",
  "sessionId",
  "taskId",
  "runId",
  "seq",
  "time",
  "type",
  "actor",
  "recipient",
  "confirmed",
  "reason",
  "files",
  "runtime",
  "requestedModel",
  "actualModel",
  "modelVerified",
  "tokens",
  "gate",
  "previousRuntime",
  "waitUntil",
  "attempt",
  "goal",
  "step",
  "summary",
  "text",
  "source",
]);
// Fields that exist on one event type only. Text is a short display line; it never carries packets, code or CLI output.
const ownFields = { goal: "started", step: "started", summary: "completed", text: "talk",
  previousRuntime: "failover", waitUntil: "wait", attempt: "wait" };
// "chat" marks what an agent does to answer Sếp, apart from work on a job; on talk, source says who chose the words.
const chatTypes = ["started", "status", "completed", "blocked", "interrupted", "failover", "wait"];
const textLimits = { goal: 200, step: 80, summary: 500, text: 280 };
const runtimes = ["agy", "claude", "codex"];
const id = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value);

export function operationError(error) {
  const code = error?.message;
  return reasons.has(code) ? code : "operation_failed";
}

let operationLog = null;
// Desktop runs the server without a console, so codes and stack locations also go to a rotating file (current + .1).
export function configureOperationLog(file, maxBytes = 1048576) {
  operationLog = file ? { file, maxBytes } : null;
  if (file) mkdirSync(dirname(file), { recursive: true });
}

export function logOperationError(error) {
  const code = operationError(error);
  const stack = [...new Set(String(error?.stack ?? '').match(/\b(?:server|workshop-state|gate-deps|workflow|runner|ledger|redact|remote|chat|approvals|settings|intake|events|projects|browser-access|routing|adapters|desktop|local-config)\.mjs:\d+:\d+\b/g) ?? [])];
  const line = JSON.stringify({ source: 'studio', time: new Date().toISOString(), code, stack }) + '\n';
  process.stderr.write(line);
  if (operationLog) {
    try {
      const { file, maxBytes } = operationLog;
      if (existsSync(file) && statSync(file).size + Buffer.byteLength(line) > maxBytes) renameSync(file, file + '.1');
      appendFileSync(file, line, { mode: 0o600 });
    } catch { /* Logging never changes the outcome of an operation. */ }
  }
  return code;
}

function validate(event, projectId, sessionId) {
  if (
    !event ||
    typeof event !== "object" ||
    Array.isArray(event) ||
    Object.keys(event).some((key) => !fields.has(key))
  )
    throw new Error("invalid_event");
  if (
    !id(event.eventId) ||
    event.projectId !== projectId ||
    event.sessionId !== sessionId ||
    !id(event.taskId) ||
    !id(event.runId) ||
    !types.has(event.type)
  )
    throw new Error("invalid_event_scope");
  for (const key of ["actor", "recipient"])
    if (event[key] !== undefined && !roles.has(event[key]))
      throw new Error("invalid_role");
  if (
    ["handoff", "revision"].includes(event.type) &&
    (!event.actor || !event.recipient || event.confirmed !== true)
  )
    throw new Error("unconfirmed_handoff");
  if (event.reason !== undefined && !reasons.has(event.reason))
    throw new Error("invalid_reason");
  for (const key of ["runtime", "previousRuntime"])
    if (event[key] !== undefined && !runtimes.includes(event[key]))
      throw new Error("invalid_runtime");
  for (const [key, type] of Object.entries(ownFields))
    if (event[key] !== undefined && event.type !== type)
      throw new Error("invalid_field_type");
  if (event.source !== undefined && event.type !== "talk" && !(event.source === "chat" && chatTypes.includes(event.type)))
    throw new Error("invalid_field_type");
  for (const [key, limit] of Object.entries(textLimits))
    if (event[key] !== undefined && (typeof event[key] !== "string" || !event[key] || event[key].length > limit))
      throw new Error("invalid_text");
  if (event.type === "talk" && (!event.actor || !event.recipient || event.actor === event.recipient ||
      event.text === undefined || !["agent", "host"].includes(event.source)))
    throw new Error("invalid_talk");
  if (event.type === "failover" && (!event.actor || !event.runtime || !event.previousRuntime ||
      event.runtime === event.previousRuntime || !["quota_exhausted", "rate_limited"].includes(event.reason)))
    throw new Error("invalid_failover");
  if (event.type === "wait" && (!event.actor || !event.runtime || event.reason !== "rate_limited" ||
      !Number.isSafeInteger(event.waitUntil) || event.waitUntil < 0 || ![1, 2, 3].includes(event.attempt)))
    throw new Error("invalid_wait");
  for (const key of ["requestedModel", "actualModel"])
    if (event[key] !== undefined && !modelId(event[key]))
      throw new Error("invalid_model");
  if (event.actualModel !== undefined && event.modelVerified !== true)
    throw new Error("unverified_model");
  for (const key of ["confirmed", "modelVerified"])
    if (event[key] !== undefined && typeof event[key] !== "boolean")
      throw new Error("invalid_flag");
  if (
    event.tokens !== undefined &&
    (!Number.isSafeInteger(event.tokens) || event.tokens < 0 || !event.runtime)
  )
    throw new Error("invalid_tokens");
  if (event.gate !== undefined && !["PASS", "FAIL"].includes(event.gate))
    throw new Error("invalid_gate");
  if (
    event.files !== undefined &&
    (!Array.isArray(event.files) ||
      event.files.length > 100 ||
      event.files.some(
        (file) =>
          typeof file !== "string" ||
          file.length > 240 ||
          /[\\\x00-\x1f\x7f<>:"|?*]/.test(file) ||
          file.startsWith("/") ||
          file
            .split("/")
            .some((part) => !part || part === "." || part === ".."),
      ))
  )
    throw new Error("invalid_files");
  if (
    !Number.isSafeInteger(event.seq) ||
    event.seq < 1 ||
    !Number.isSafeInteger(event.time) ||
    event.time < 0
  )
    throw new Error("invalid_sequence");
}

// Only the trusted coordinator calls appendEvent; raw adapter output is never an event.
export function createEventStore({
  file,
  projectId,
  sessionId,
  now = Date.now,
  readOnly = false,
}) {
  if (!id(projectId) || !id(sessionId)) throw new Error("invalid_scope");
  if (!readOnly) mkdirSync(dirname(file), { recursive: true });
  const events = [];
  const seen = new Map();
  const bus = new EventEmitter();
  let needsSeparator = false, last = 0, damaged = 0;
  const keyOf = (event) => event.eventId;
  const payloadOf = (event) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(event)
          .filter(([key]) => !["seq", "time"].includes(key))
          .sort(([a], [b]) => a.localeCompare(b)),
      ),
    );
  if (existsSync(file)) {
    const source = readFileSync(file, "utf8");
    const lines = source ? source.split("\n") : [];
    needsSeparator = source.length > 0 && !source.endsWith("\n");
    if (lines.at(-1) === "") lines.pop();
    const kept = [];
    let unfinished = false, trailing = 0;
    for (const [index, line] of lines.entries()) {
      try {
        const event = JSON.parse(line);
        validate(event, projectId, sessionId);
        // A number may be missing where a damaged record was left out before; it never goes back.
        if (event.seq <= last || seen.has(keyOf(event))) throw new Error("invalid_journal");
        kept.push(line); events.push(event); seen.set(keyOf(event), event);
        last = event.seq; trailing = 0;
      } catch (error) {
        unfinished = error instanceof SyntaxError && index === lines.length - 1 && needsSeparator;
        // Older sessions are read as-is and never repaired: only an unfinished last line may be skipped.
        if (readOnly && !unfinished) throw error;
        if (!unfinished) { damaged++; trailing++; }
      }
    }
    if (!readOnly && (damaged || unfinished)) {
      writeFileSync(`${file}.corrupt-${randomUUID()}`, source, { mode: 0o600, flag: 'wx' });
      const temporary = `${file}.recovered-${randomUUID()}`;
      writeFileSync(temporary, kept.map((record) => record + '\n').join(''), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, file);
      needsSeparator = false;
      last += trailing; // The chat may already know what those records said under their numbers.
    }
  }
  return {
    // Complete records that could not be read and were left out; the file as it was lies next to the journal.
    damaged,
    appendEvent(input) {
      if (readOnly) throw new Error("read_only_journal");
      const event = {
        projectId,
        sessionId,
        eventId: randomUUID(),
        ...structuredClone(input),
        seq: last + 1,
        time: now(),
      };
      // Masked here so no caller can write raw text into the journal; empty text is the same as none.
      for (const [key, limit] of Object.entries(textLimits)) {
        if (typeof event[key] !== "string") continue;
        event[key] = shortText(event[key], limit);
        if (event[key] === undefined) delete event[key];
      }
      validate(event, projectId, sessionId);
      const key = keyOf(event);
      if (seen.has(key)) {
        if (payloadOf(seen.get(key)) !== payloadOf(event))
          throw new Error("event_id_conflict");
        return structuredClone(seen.get(key));
      }
      appendFileSync(file, (needsSeparator ? '\n' : '') + JSON.stringify(event) + "\n", { mode: 0o600 });
      needsSeparator = false;
      last = event.seq;
      events.push(event);
      seen.set(key, event);
      bus.emit("event", structuredClone(event));
      return structuredClone(event);
    },
    snapshot(after = 0) {
      if (!Number.isSafeInteger(after) || after < 0)
        throw new Error("invalid_cursor");
      const runs = new Map();
      for (const event of events) {
        if (event.type === "approval") continue;
        const key = event.taskId + ":" + event.runId;
        const previous = runs.get(key) || {};
        runs.set(key, {
          ...previous,
          ...(event.type === "started" ? { started: true } : {}),
          ...(event.runtime ? { runtime: event.runtime } : {}),
          ...(event.tokens !== undefined ? { tokens: event.tokens } : {}),
        });
      }
      const usage = { measuredTokens: {}, unmeasured: 0 };
      for (const run of runs.values()) {
        if (!run.started && run.tokens === undefined) continue;
        if (run.tokens === undefined) usage.unmeasured++;
        else
          usage.measuredTokens[run.runtime] =
            (usage.measuredTokens[run.runtime] || 0) + run.tokens;
      }
      return {
        projectId,
        sessionId,
        seq: last,
        events: structuredClone(events.filter((event) => event.seq > after)),
        usage,
        quota: null,
      };
    },
    subscribe(listener) {
      bus.on("event", listener);
      return () => bus.off("event", listener);
    },
  };
}
