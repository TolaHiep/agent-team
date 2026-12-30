// A Studio the way the desktop app runs it (fixture: false): request step, workflow, workshop state and isolated gate are
// real, only the tools and Docker are stand-ins. Every agent run is a process of its own.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { sessionOf } from './session.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
export const gateCli = here('../fixtures/studio/gate-cli.mjs');
export const repository = {
  'gia.mjs': 'export const sapXep = (ds) => ds;\n',
  'gia.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sapXep } from './gia.mjs';\ntest('AC-01 giá tăng dần', () => assert.deepEqual(sapXep([3, 1, 2]), [1, 2, 3]));\n",
};
export async function desktop(t, { names = ['a', 'b'], files = repository, gate = { executable: process.execPath, cliScript: gateCli, image: 'sha256:' + 'a'.repeat(64) }, ...more } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'studio-live-')), stateDir = join(root, 'state'), workshopRoot = join(root, 'workshop'), auth = join(stateDir, 'control', 'auth');
  mkdirSync(workshopRoot);
  const paths = Object.fromEntries(names.map((name) => [name, join(root, name)]));
  for (const path of Object.values(paths)) {
    mkdirSync(path);
    for (const [name, text] of Object.entries(files)) { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), text); }
  }
  const runtimes = Object.fromEntries(['agy', 'claude', 'codex'].map((runtime) => {
    mkdirSync(join(auth, runtime), { recursive: true });
    return [runtime, { executable: process.execPath, cliScript: here('../uat/fake-cli.mjs'), verified: true, allowedModels: ['sample'],
      catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }], managedByCli: true, authDir: join(auth, runtime) }];
  }));
  const queue = Object.values(paths), ids = {};
  let headers;
  const s = {
    root, stateDir, workshopRoot, paths, ids,
    async start() {
      s.app = createStudioServer({ desktop: true, approval: 'step', fixture: false, stateDir, workshopRoot, runtimes, gate, rateLimit: 5000, picker: async ({ nonce }) => ({ nonce, path: queue.shift() ?? null }), ...more });
      await s.app.listen(0);
      headers = { Origin: s.app.origin, 'Content-Type': 'application/json' };
      const signedIn = await fetch(s.app.origin + '/api/bootstrap', { method: 'POST', headers, body: JSON.stringify(s.app.issueBootstrap()) });
      Object.assign(headers, await sessionOf(signedIn));
      s.sessionId = (await signedIn.json()).sessionId;
    },
    // `between` runs while Studio is closed.
    async reopen(between = () => {}) { await s.app.close(); await between(); await s.start(); },
    post: async (path, body) => (await fetch(s.app.origin + path, { method: 'POST', headers, body: JSON.stringify(body) })).json(),
    get: async (path) => (await fetch(s.app.origin + path, { headers })).json(),
    job: (name) => s.get('/api/job?projectId=' + ids[name]),
    command: (name, body) => s.post('/api/commands', { projectId: ids[name], requestId: randomUUID(), ...body }),
    dispatch: (name, goal = 'Sắp xếp giá') => s.command(name, { action: 'dispatch', goal }),
    decide: (name, { taskId, approvalId, revision }, decision = 'approve') => s.command(name, { action: 'approve', decision, taskId, approvalId, revision }),
    // Sếp approves whatever version waits in that project now.
    async approve(name) {
      const now = await s.job(name); assert.equal(now.status, 'approval_required', name + ' ' + JSON.stringify(now));
      return s.decide(name, now);
    },
    // From a new request to the approval of the gate.
    async toGate(name, goal) {
      const asked = await s.dispatch(name, goal); assert.equal(asked.stage, 'spec', JSON.stringify(asked));
      const ready = await s.approve(name); assert.equal(ready.status, 'approval_required', JSON.stringify(ready));
      const done = await s.approve(name); assert.equal(done.stage, 'gate', JSON.stringify(done));
      return done;
    },
    rules: (...rules) => writeFileSync(join(auth, 'scenario.json'), JSON.stringify(rules.map((rule, i) => ({ id: 'r' + i, ...rule })))),
    runs: () => (existsSync(join(auth, 'runs.jsonl')) ? readFileSync(join(auth, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
    report: (name) => JSON.parse(readFileSync(join(paths[name], '.team', 'gate-report.json'), 'utf8')),
    // The states this Studio keeps in the workshop, by file name.
    states: () => { const dir = join(workshopRoot, '.state', 'sessions'); return existsSync(dir) ? Object.fromEntries(readdirSync(dir).map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8'))])) : {}; },
    append: (path, text) => appendFileSync(path, text),
  };
  t.after(() => s.app.close());
  await s.start();
  for (const name of names) ids[name] = (await s.post('/api/projects/select', { mode: 'open' })).project.id;
  return s;
}
