// How long one run of a tool may take, by role. The clock of Studio is moved by hand; the tool is a real process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../../tools/studio/adapters.mjs';
import { createLedger } from '../../tools/studio/ledger.mjs';
import { createRunner } from '../../tools/studio/runner.mjs';
import { host } from './approvals-kit.mjs';
import { host as chatHost } from './chat-kit.mjs';

const minute = 60000;
function started(role, { mode } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-limits-')), root = join(dir, 'project'), script = join(dir, 'tool.mjs'), go = join(dir, 'go'); mkdirSync(root);
  writeFileSync(script, `import { existsSync, readFileSync } from 'node:fs'; readFileSync(0);
    while (!existsSync(${JSON.stringify(go)})) await new Promise((done) => setTimeout(done, 20));
    console.log(JSON.stringify({ verdict: 'pass', edits: [] }));`);
  const runner = createRunner({ stateDir: join(dir, 'control'), ledger: createLedger({ stateDir: join(dir, 'control') }), fixture: true, fixtureScript: script, runtimeAdapter: { launch },
    configuration: async () => ({ verified: true, executable: process.execPath, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }], allowedModels: ['sample'] }) });
  const controller = new AbortController();
  let up; const running = new Promise((resolve) => { up = resolve; });
  const outcome = runner.runRole({ role, difficulty: 'high', risk: 'high', packet: { goal: 'g', ...(mode ? { mode } : {}) }, project: { id: 'p', root }, taskId: 't', step: 0, label: 'x', state: {}, signal: controller.signal,
    onEvent: (type) => type === 'started' && up() }).then((run) => run.response.result.verdict, (error) => error);
  return { running, outcome, controller, finish: () => writeFileSync(go, '') };
}

test('AC-STU-04 a run far beyond two minutes still delivers its answer, and stops exactly at the limit of its role', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [role, minutes, name, mode] of [['lead', 8, 'Trưởng phòng'], ['explorer', 8, 'Explorer'], ['reviewer', 15, 'Reviewer'], ['qa', 15, 'QA'], ['coder', 30, 'Coder'], ['ui-designer', 30, 'UI Designer'], ['coder', 5, 'Coder', 'chat']]) {
    const slow = started(role, { mode }); await slow.running;
    t.mock.timers.tick(minutes * minute - 1); slow.finish();
    assert.equal(await slow.outcome, 'pass', role);
    const late = started(role, { mode }); await late.running;
    t.mock.timers.tick(minutes * minute);
    const error = await late.outcome;
    assert.equal(error.message, 'timeout', role); assert.ok(error.help.includes(`${name} chạy quá ${minutes} phút`), error.help);
  }
});

test('AC-STU-04 Sếp still stops a run at once, however much time its role has', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = started('coder'); await s.running; s.controller.abort();
  assert.equal((await s.outcome).message, 'interrupted');
});

test('AC-STU-04 the job, also after a restart, and a chat answer say whose run took too long', async () => {
  const s = host(({ role }) => (role === 'coder' ? { error: 'timeout' } : {})), help = /Coder chạy quá 30 phút/;
  const failed = await s.approve(await s.to('start')); assert.equal(failed.error, 'timeout'); assert.match(failed.help, help);
  assert.match((await s.status()).help, help); s.reopen();
  const status = await s.status(); assert.deepEqual([status.status, status.error], ['blocked', 'timeout']); assert.match(status.help, help);
  // Going on clears it.
  assert.equal((await s.command({ action: 'resume', runId: status.runId })).status, 'approval_required'); assert.equal((await s.status()).help, undefined);
  const chat = chatHost(() => ({ error: 'timeout' })); chat.send('@qa Chạy chưa?');
  assert.match((await chat.wait({ kind: 'reply', state: 'failed' })).text, /QA chạy quá 5 phút/);
});
