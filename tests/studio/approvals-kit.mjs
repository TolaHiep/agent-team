// Shared by the test files that start with the same name.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChat } from '../../tools/studio/chat.mjs';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';
import { createEventStore } from '../../tools/studio/events.mjs';
import './windows.mjs';

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(read, label = read.toString()) {
  for (let i = 0; i < 400; i++) { const value = await read(); if (value) return value; await pause(20); }
  assert.fail('timeout: ' + label);
}
export const quota = { error: 'quota_exhausted' };
export const three = ['approve', 'revise', 'reject'];
export const ac = ['AC-01: có kết quả'];
export const proposal = { title: 'Dự án thử', summary: 'Ghi kết quả', ac, files: ['result.txt', 'extra.txt'], hasUI: false, risk: 'low', testCommand: 'node --test' };
export const web = { hasUI: true, mockup: 'Màn hình một', web: { start_cmd: 'node server.mjs', url: 'http://127.0.0.1:4175', pages: ['/'], themes: ['light'] } };
// Chat, intake, workflow and runner in live mode with a fake CLI. `answer(packet)` returns extra result fields or a failure.
// `mode` is what Sếp chose on the Kết nối page (s.mode changes it), `chains` the order of the tools, `gate` a stand-in for Docker,
// `place` where the gate runs (s.place changes it).
export function host(answer = () => ({}), { proposed = {}, files = {}, pid = process.pid, mode = 'step', chains, gate, place = 'docker' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-approvals-')), path = join(directory, 'p'), workshopRoot = join(directory, 'workshop');
  mkdirSync(path); mkdirSync(workshopRoot);
  for (const [name, content] of Object.entries(files)) { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), content); }
  const launches = [], projects = [{ id: 'p', path }];
  const runtimeAdapter = {
    inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] }),
    launch: async ({ packet, runtime, signal, onSpawn }) => {
      launches.push(packet); s.tools.push(runtime); onSpawn(pid);
      const stopped = new Promise((resolve) => signal.addEventListener('abort', () => resolve({ error: 'interrupted' }), { once: true }));
      const extra = await Promise.race([answer(packet), stopped]);
      if (extra?.error) return { stopped: true, ...extra };
      const defaults = packet.mode === 'revise' ? { goal: 'Mục tiêu mới', files: ['result.txt'], ac }
        : { intake: { intake: { ...proposal, ...proposed, ...(packet.revisions ? { summary: 'Bản ' + (packet.revisions.length + 1) } : {}) } }, lead: { plan: [{ role: 'coder', difficulty: 'high', goal: 'build' }] },
          coder: { edits: [{ path: 'result.txt', content: `lần ${launches.filter(({ role }) => role === 'coder').length}` }] } }[packet.role] ?? {};
      return { stopped: true, tokens: 5, result: { verdict: 'pass', edits: [], ...defaults, ...extra } };
    },
  };
  let store, intake, chat;
  const s = {
    directory, path, launches, tools: [], mode, place, chains, adapter: runtimeAdapter, chatFile: join(directory, 'chat', 'p.jsonl'),
    open() {
      store = createEventStore({ file: join(directory, 'p.events.jsonl'), projectId: 'p', sessionId: 's' });
      const flow = createWorkflow({ projects, stateDir: join(directory, 'control'), workshopRoot, runtimeAdapter, approval: () => s.mode, gatePlace: () => s.place,
        ...(gate ? { gate } : {}), ...(s.chains ? { roleRuntimes: () => s.chains } : {}) });
      intake = createIntake({ projects, stateDir: join(directory, 'intake'), workflow: flow, workshopRoot });
      chat = createChat({ projects, stateDir: join(directory, 'chat'), workflow: flow, command: intake.command, contextFor: () => ({ sessionId: 's', store }) });
      chat.open('p');
    },
    command: (body, context) => chat.command({ projectId: 'p', ...body }, { sessionId: 's', store, scope: 'desktop', ...context }),
    status: () => s.command({ action: 'status' }),
    say: (text) => chat.send({ projectId: 'p', clientMessageId: randomUUID(), text }),
    context: () => ({ store }),
    events: (type) => store.snapshot().events.filter((e) => !type || e.type === type),
    bound: ({ taskId, approvalId, revision }) => ({ taskId, approvalId, revision, requestId: randomUUID() }),
    // The page names the level and the place of the gate it showed.
    approve: (now, more, context) => s.command({ action: 'approve', decision: 'approve', approvalMode: s.mode, gatePlace: s.place, ...s.bound(now), ...more }, context),
    reject: (now, note) => s.command({ action: 'approve', decision: 'reject', ...s.bound(now), ...(note ? { note } : {}) }),
    revise: (now, text = 'Đổi cách ghi', more, context) => s.command({ action: 'revise', ...s.bound(now), text, ...more }, context),
    // Takes a new job to the approval of the given stage.
    async to(stage) {
      let now = await s.command({ action: 'dispatch', goal: 'Mục tiêu đầu' });
      while (now.stage !== stage && !(stage === 'start' && now.status === 'approval_required' && !now.stage)) { assert.equal(now.status, 'approval_required', JSON.stringify(now)); now = await s.approve(now); }
      return s.status();
    },
    chat: (kind) => chat.page('p', { limit: 50 }).messages.filter((m) => m.kind === kind),
    roles: () => launches.map(({ role, mode }) => (mode ? role + ':' + mode : role)),
    read: (name) => (existsSync(join(path, name)) ? readFileSync(join(path, name), 'utf8') : null),
    file: (kind) => { const dir = join(directory, kind === 'lock' ? 'control' : 'intake'); return join(dir, readdirSync(dir).find((name) => name.endsWith('.' + kind))); },
    has: (kind) => readdirSync(join(directory, kind === 'lock' ? 'control' : 'intake')).some((name) => name.endsWith('.' + kind)),
    // Leaves the checkpoint the way a Studio that died right now would, and opens Studio again.
    crash(kind) {
      const file = s.file(kind), saved = JSON.parse(readFileSync(file, 'utf8')), gone = spawnSync(process.execPath, ['-e', '']).pid;
      s.reopen(() => writeFileSync(file, JSON.stringify({ ...saved, ...(kind === 'lock' ? { ownerPid: gone, ownerIdentity: 'gone' } : {}), ...(saved.processPid ? { processPid: gone, processIdentity: 'gone' } : {}) })));
    },
    reopen(before = () => {}) { before(); s.open(); },
  };
  s.open();
  return s;
}
export const stale = (result, decision, scope = 'desktop') => assert.deepEqual([result.error, result.decision, result.scope], ['approval_stale', decision, scope], JSON.stringify(result));
export const outdated = (result) => assert.deepEqual([result.error, result.decision], ['approval_stale', undefined], JSON.stringify(result));
// Mở lại Studio: khe giữa lúc mở và lúc đối chiếu xong tiến trình cũ.
export const { processIdentity } = await import('../../tools/studio/process-identity.mjs');
// Sửa sau review T22-B2.
export const { default: fs } = await import('node:fs');
export const { syncBuiltinESMExports } = await import('node:module');
export const leftovers = (s) => readdirSync(s.path, { recursive: true }).filter((name) => /\.studio-/.test(name));
// Runs `act` and keeps a picture of the whole folder at the moment the nth finished temporary file is about to get its real
// name. rewind() puts that picture back, the way a power cut at that moment leaves the disk, and opens Studio again.
export async function cutAtRename(t, s, nth, act) {
  const { renameSync, cpSync, rmSync } = fs, image = s.directory + '-image-' + randomUUID();
  const restore = () => { fs.renameSync = renameSync; syncBuiltinESMExports(); };
  t.after(restore);
  let seen = 0;
  fs.renameSync = (from, to) => { if (/[\\/]\.studio-[^\\/]+$/.test(from) && ++seen === nth) cpSync(s.directory, image, { recursive: true }); return renameSync(from, to); };
  syncBuiltinESMExports();
  try { await act(); } finally { restore(); }
  return { seen, rewind(prepare = () => {}) {
    s.reopen(() => {
      for (const name of readdirSync(s.directory)) rmSync(join(s.directory, name), { recursive: true });
      cpSync(image, s.directory, { recursive: true }); prepare();
    });
  } };
}
// Sau khi B2 được duyệt.
export const { default: child } = await import('node:child_process');
// Answers the question "which processes are there" with an empty list after the given times, and counts how often it is asked.
export function processList(t, ...delays) {
  const { spawn: real } = child, asked = { count: 0 };
  child.spawn = (file, args, options) => (String(args?.at(-1)).includes('Win32_Process')
    ? real(process.execPath, ['-e', `setTimeout(() => console.log("[]"), ${delays[asked.count++] ?? 0})`], options) : real(file, args, options));
  syncBuiltinESMExports(); t.after(() => { child.spawn = real; syncBuiltinESMExports(); });
  return asked;
}
