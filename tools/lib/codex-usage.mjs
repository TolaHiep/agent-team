import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const uuid = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export const safeCount = n => Number.isSafeInteger(n) && n >= 0;
export const modelId = id => typeof id === 'string' && id.length <= 128 && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*(?:\[1m\])?$/.test(id);
export function requireField(ok, reason = 'format') {
  if (!ok) throw Object.assign(new Error(reason), { reason });
}

// Chỉ tìm tên tệp khớp UUID. Không mở các phiên bên cạnh để đoán quan hệ cha/con.
function findRollout(id) {
  requireField(uuid(id), 'identity');
  const root = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
  requireField(!lstatSync(root).isSymbolicLink(), 'link');
  const base = realpathSync.native(root);
  const matches = [];
  function scan(dir, depth) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (depth === 3) {
        if (!item.name.startsWith('rollout-') || !item.name.endsWith('-' + id + '.jsonl')) continue;
        requireField(item.isFile(), 'link');
        matches.push(join(dir, item.name));
      } else if (item.isDirectory() && (depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(item.name)) {
        scan(join(dir, item.name), depth + 1);
      }
    }
  }
  scan(base, 0);
  requireField(matches.length === 1, matches.length ? 'ambiguous' : 'missing');
  const file = matches[0];
  requireField(realpathSync.native(file) === file, 'link');
  return file;
}

function* events(id) {
  const file = findRollout(id);
  const before = lstatSync(file);
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    requireField(stat.isFile() && stat.nlink === 1 && stat.dev === before.dev && stat.ino === before.ino, 'link');
    const chunk = Buffer.allocUnsafe(65536);
    const decoder = new StringDecoder('utf8');
    let pending = '';
    let remaining = stat.size;
    while (remaining) {
      const bytes = readSync(fd, chunk, 0, Math.min(remaining, chunk.length));
      requireField(bytes, 'incomplete');
      remaining -= bytes;
      const lines = (pending + decoder.write(chunk.subarray(0, bytes))).split('\n');
      pending = lines.pop();
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    if (pending.trim()) yield JSON.parse(pending);
  } finally {
    closeSync(fd);
  }
}

const fields = ['input_tokens', 'output_tokens', 'cached_input_tokens', 'reasoning_output_tokens', 'total_tokens'];
const zero = Object.fromEntries(fields.map(key => [key, 0]));
export function difference(end, start = zero) {
  requireField(end && start && fields.every(key => safeCount(end[key]) && safeCount(start[key])));
  const counts = Object.fromEntries(fields.map(key => [key, end[key] - start[key]]));
  requireField(fields.every(key => safeCount(counts[key])), 'decreased');
  requireField(counts.cached_input_tokens <= counts.input_tokens && counts.reasoning_output_tokens <= counts.output_tokens
    && counts.total_tokens === counts.input_tokens + counts.output_tokens, 'format');
  return counts;
}

function verifyHeader(event, id, expected) {
  const meta = event.payload;
  requireField(event.type === 'session_meta' && meta?.id === id, 'link');
  if (!expected) {
    requireField(id === process.env.CODEX_THREAD_ID && !meta.parent_thread_id && !meta.source?.subagent, 'identity');
    return;
  }
  const parent = process.env.CODEX_THREAD_ID;
  const spawn = meta.source?.subagent?.thread_spawn;
  requireField(parent !== id && [meta, spawn].every(link => link?.parent_thread_id === parent
    && link.agent_role === expected.role && link.agent_path === expected.agentPath), 'link');
}

export function readTurn(id, expected) {
  let header = false;
  let counts, turn;
  const seen = new Set();
  for (const event of events(id)) {
    if (!header) {
      verifyHeader(event, id, expected);
      header = true;
      continue;
    }
    const { payload, type, timestamp } = event;
    requireField(type !== 'session_meta' && typeof type === 'string');
    if (type === 'event_msg' && payload?.type === 'task_started') {
      requireField(uuid(payload.turn_id) && !seen.has(payload.turn_id), 'identity');
      seen.add(payload.turn_id);
      turn = { id: payload.turn_id, index: seen.size, started: Date.parse(timestamp), before: counts };
    } else if (type === 'turn_context') {
      requireField(turn && payload.turn_id === turn.id && modelId(payload.model) && /^[a-z]{1,16}$/.test(payload.effort), 'context');
      const permissions = digest([payload.permission_profile, payload.sandbox_policy, payload.approval_policy]);
      requireField(!turn.model || (turn.model === payload.model && turn.effort === payload.effort && turn.permissions === permissions), 'context');
      Object.assign(turn, { model: payload.model, effort: payload.effort, permissions });
    } else if (type === 'event_msg' && payload?.type === 'token_count') {
      requireField(turn && !turn.ended && turn.model, 'context');
      const next = difference(payload.info?.total_token_usage);
      difference(next, counts);
      turn.counts = counts = next;
    } else if (type === 'event_msg' && payload?.type === 'task_complete') {
      requireField(turn && turn.id === payload.turn_id && !turn.ended, 'identity');
      turn.ended = Date.parse(timestamp);
      requireField(safeCount(turn.ended) && turn.ended >= turn.started);
    }
  }
  requireField(turn?.counts && safeCount(turn.started) && turn.model && (expected ? turn.ended : !turn.ended), 'incomplete');
  return turn;
}
