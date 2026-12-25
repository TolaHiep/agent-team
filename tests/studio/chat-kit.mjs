// Shared by the test files that start with the same name.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChat } from '../../tools/studio/chat.mjs';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { createEventStore } from '../../tools/studio/events.mjs';

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(read, label = read.toString(), tries = 400) {
  for (let i = 0; i < tries; i++) { const value = await read(); if (value) return value; await pause(20); }
  assert.fail('timeout: ' + label);
}
export const proposal = { title: 'Dự án thử', summary: 'Ghi kết quả', ac: ['AC-01: có kết quả'], files: ['result.txt'], hasUI: false, risk: 'low', testCommand: 'node --test' };
export const quota = { error: 'quota_exhausted' };
export const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
// The whole path a message takes (chat, intake, workflow, runner, ledger, journal) in live mode with a fake CLI.
// `answer(packet, runtime)` returns extra result fields or a failure; the gate itself never runs here.
// `around(body, next)` stands between the chat and intake, to slow a command down or let another one in first.
export function host(answer = () => ({}), { projectIds = ['p'], around = (_body, next) => next(), resolveProject } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-chat-')), workshopRoot = join(directory, 'workshop');
  mkdirSync(workshopRoot);
  const projects = projectIds.map((id) => ({ id, path: join(directory, id) }));
  for (const { path } of projects) mkdirSync(path);
  const launches = [], running = new Set();
  let peak = 0;
  const runtimeAdapter = {
    inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] }),
    launch: async ({ packet, runtime, signal, onSpawn }) => {
      const launched = { role: packet.role, mode: packet.mode, runtime, packet };
      launches.push(launched); running.add(launched); peak = Math.max(peak, running.size);
      onSpawn(process.pid);
      const stopped = new Promise((resolve) => signal.addEventListener('abort', () => resolve({ error: 'interrupted' }), { once: true }));
      const extra = await Promise.race([answer(packet, runtime), stopped]);
      running.delete(launched);
      if (extra?.error) return { stopped: true, ...extra };
      const defaults = packet.mode === 'chat' ? (packet.role === 'lead' ? { reply: 'Em nghe', assignments: [] } : { intent: 'answer', reply: packet.role + ' trả lời' })
        : packet.role === 'intake' ? { intake: proposal } : packet.role === 'lead' ? { plan: [{ role: 'coder', difficulty: 'high', goal: 'build' }] }
          : packet.role === 'coder' ? { edits: [{ path: 'result.txt', content: 'round ' + packet.revision }] } : {};
      const { tokens, ...fields } = { tokens: 5, ...extra };
      return { stopped: true, tokens, actualModel: 'sample-real', result: { verdict: 'pass', edits: [], ...defaults, ...fields } };
    },
  };
  let stores, flow, chat, intake;
  const open = () => {
    stores = Object.fromEntries(projectIds.map((id) => [id, createEventStore({ file: join(directory, id + '.events.jsonl'), projectId: id, sessionId: 's' })]));
    flow = createWorkflow({ projects, stateDir: join(directory, 'control'), workshopRoot, runtimeAdapter, limitsFile: join(directory, 'intake', 'budgets.json') });
    intake = createIntake({ projects, stateDir: join(directory, 'intake'), workflow: flow, workshopRoot });
    chat = createChat({ projects, stateDir: join(directory, 'chat'), workflow: flow, resolveProject, command: (body, context) => around(body, () => intake.command(body, context)), contextFor: (id) => ({ sessionId: 's', store: stores[id] }) });
    for (const id of projectIds) chat.open(id);
  };
  open();
  const s = {
    directory, projects, launches, adapter: runtimeAdapter, path: projects[0].path, chatFile: join(directory, 'chat', 'p.jsonl'),
    get chat() { return chat; }, get flow() { return flow; }, get peak() { return peak; }, restart: open,
    send: (text, { projectId = 'p', ...body } = {}) => chat.send({ projectId, clientMessageId: randomUUID(), text, ...body }),
    all: (projectId = 'p') => chat.page(projectId, { limit: 50 }).messages,
    find: (match, projectId) => s.all(projectId).find((m) => Object.entries(match).every(([key, value]) => JSON.stringify(m[key]) === JSON.stringify(value))),
    wait: (match, projectId) => until(() => s.find(match, projectId), JSON.stringify(match)),
    command: (body) => chat.command({ projectId: 'p', ...body }, { sessionId: 's', store: stores.p }),
    status: () => s.command({ action: 'status' }),
    // A command that does not pass through the chat.
    direct: (body) => intake.command({ projectId: 'p', ...body }, { sessionId: 's', store: stores.p }),
    // Approves whatever is waiting now, once.
    async approve() {
      const now = await until(async () => { const status = await s.status(); return status.status === 'approval_required' && status; }, 'approval');
      return s.command({ action: 'approve', approvalId: now.approvalId, ...(now.revision ? { revision: now.revision } : {}), decision: 'approve' });
    },
    events: (type) => stores.p.snapshot().events.filter((e) => !type || e.type === type),
    lines: () => readFileSync(join(directory, 'chat', 'p.jsonl'), 'utf8'),
    chats: () => launches.filter((l) => l.mode === 'chat').map((l) => l.role),
    intakes: () => launches.filter((l) => l.role === 'intake').length,
  };
  return s;
}
export const assign = (...assignments) => ({ reply: 'Để em giao việc', assignments });
export const leadAssigns = (...assignments) => ({ role, mode }) => (mode === 'chat' && role === 'lead' ? assign(...assignments) : {});
// Sửa sau review B1.
// Việc A đang viết code (coder chưa trả lời) và giữ làn ghi.
export async function writing(extra = () => ({})) {
  let release, s;
  s = host(async (packet, runtime) => (packet.mode === 'chat' ? (packet.role === 'lead' ? assign({ role: 'coder', kind: 'task', goal: 'Việc' }) : extra(packet, runtime))
    : packet.role === 'coder' ? new Promise((resolve) => { release = () => resolve({}); }) : {}));
  s.send('Việc A'); await s.approve();
  const approving = s.approve(); await until(() => release);
  return { s, approving, release: () => release() };
}
