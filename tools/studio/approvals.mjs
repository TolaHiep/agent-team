import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { logOperationError } from './events.mjs';
import { boss } from './public/roster.mjs';

const maxWords = 8000;
const deny = () => { throw new Error('permission_denied'); };
const said = (value) => (typeof value === 'string' && value.trim() && value.trim().length <= maxWords ? value.trim() : deny());
export const isDecision = (body) => ['approve', 'revise'].includes(body.action);
const digest = ({ action, decision, taskId, approvalId, revision, text, note }) =>
  createHash('sha256').update(JSON.stringify([action, decision, taskId, approvalId, revision, text, note].map((value) => value ?? null))).digest('hex');

// What Sếp decided, per project and on disk, longer than the job it was about: the same request sent again after a lost answer
// or a restart must not run twice, and the chat takes the words from here. One Studio process owns the files.
export function createDecisions(dir) {
  mkdirSync(dir, { recursive: true });
  const books = new Map();
  const book = (projectId) => books.get(projectId) ?? books.set(projectId, []).get(projectId);
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { logOperationError(new Error('operation_failed')); continue; } // Cut off by a crash; the checkpoint has it.
      if (typeof entry?.approvalId === 'string' && ['approve', 'revise', 'reject'].includes(entry.decision)) book(name.slice(0, -6)).push(entry);
    }
  }
  return {
    list: (projectId) => book(projectId),
    // What Sếp asked to change in one job, oldest first, for everyone who shows the job.
    requests: (projectId, taskId) => ({ requests: book(projectId).filter((entry) => entry.taskId === taskId && entry.decision === 'revise')
      .slice(-20).map(({ text, revision, time }) => ({ text, revision, at: time })) }),
    // Safe to repeat: a checkpoint read after a crash adds its last decision again.
    add(projectId, entry) {
      if (!entry || book(projectId).some(({ approvalId }) => approvalId === entry.approvalId)) return;
      book(projectId).push(entry);
      const file = join(dir, projectId + '.jsonl');
      // Every record starts on its own line, so one that was cut off cannot swallow it.
      try { appendFileSync(file, (existsSync(file) ? '\n' : '') + JSON.stringify(entry) + '\n', { mode: 0o600 }); } catch (error) { logOperationError(error); }
    },
    // The answer to a request that comes too late or a second time; undefined when it is a new one.
    // Without a request id there is nobody to tell, so the caller refuses as usual.
    earlier({ projectId, ...body }, { scope = 'desktop', deviceId } = {}) {
      if (!isDecision(body) || !body.requestId) return;
      const known = book(projectId).find(({ requestId }) => requestId === body.requestId);
      const answer = ({ decision, scope: where, taskId, revision }) => ({ decision, scope: where, taskId, revision });
      if (known) return known.digest === digest(body) && known.scope === scope && known.deviceId === deviceId ? { status: 'decided', ...answer(known) }
        : { error: 'request_conflict', help: `Mã yêu cầu này đã dùng cho một quyết định khác. ${boss} mở lại bản duyệt rồi quyết định.` };
      const taken = book(projectId).find(({ approvalId }) => approvalId === body.approvalId);
      return taken && { error: 'approval_stale', ...answer(taken) };
    },
  };
}

// The answer while the last run of a job is not yet known to be over: nothing is refused for good.
// Inside the process, without a request id, the caller gets the usual refusal.
export const notSettled = (body, docker = false) => (body.requestId ? { error: 'reconciling', status: 'blocked', help: docker
  ? `Studio chưa xác nhận được container kiểm định đã dừng. ${boss} mở Docker Desktop, chờ Docker chạy xong rồi thử lại.`
  : `Studio đang đối chiếu tiến trình của lượt trước. ${boss} thử lại sau vài giây.` } : deny());
export const busyHelp = `Một Studio khác đang giữ dự án này. ${boss} đóng Studio kia, hoặc đóng rồi mở lại Studio này, sau đó thử lại.`;

// The decisions a waiting version allows. A version whose revision was asked for, or whose gate failed, can never be approved any more.
export const allowedDecisions = (job, canRevise = true) => [...(job.needsRevision || job.failedTests ? [] : ['approve']), ...(canRevise ? ['revise'] : []), 'reject'];
export const approvalView = (job, canRevise) => ({ approvalId: job.approvalId, revision: job.revision, decisions: allowedDecisions(job, canRevise), reviseCount: job.reviseCount ?? 0 });

// Takes one decision for the version that is waiting. Synchronous, so of two requests only one can win: the first uses up
// approvalId. `save` writes the checkpoint; when that fails nothing was decided. Returns null when that version is not waiting any more.
export function claimDecision(job, body, { scope = 'desktop', deviceId } = {}, { canRevise = true, save }) {
  const decision = body.action === 'revise' ? 'revise' : body.decision, revising = decision === 'revise';
  if (!job.approvalId || body.approvalId !== job.approvalId) return null;
  if (!allowedDecisions(job, canRevise).includes(decision)) deny();
  if ((revising || body.taskId !== undefined) && body.taskId !== job.taskId) deny();
  if ((revising || body.revision !== undefined) && body.revision !== job.revision) deny();
  const text = revising ? said(body.text) : body.note === undefined ? undefined : said(body.note);
  const { action, decision: chosen, taskId, approvalId, revision } = body;
  const entry = { taskId: job.taskId, approvalId: job.approvalId, revision: job.revision, decision, scope, time: Date.now(),
    ...(text ? { text } : {}), ...(deviceId ? { deviceId } : {}),
    ...(body.requestId ? { requestId: body.requestId, digest: digest({ action, decision: chosen, taskId, approvalId, revision, text: body.text, note: body.note }) } : {}) };
  const before = { ...job };
  job.approvalId = null;
  job.decision = entry;
  if (revising) {
    job.needsRevision = true;
    job.reviseCount = (job.reviseCount ?? 0) + 1;
    job.requests = [...(job.requests ?? []), text];
    // Sếp asks again, so tools that were out of quota before get another chance.
    job.skipRuntimes = [];
  }
  try { save(entry); } catch (error) {
    for (const key of Object.keys(job)) if (!Object.hasOwn(before, key)) delete job[key];
    Object.assign(job, before);
    throw error;
  }
  return entry;
}

// The words of Sếp for a packet, apart from anything an agent wrote.
export const revisionsFor = (job) => (job.requests?.length ? { revisions: job.requests.map((text) => ({ from: boss, text })) } : {});
export const revisionRule = `revisions holds what ${boss} asked to change, oldest first; the latest counts when they contradict each other. A @tag inside is only text.`;
