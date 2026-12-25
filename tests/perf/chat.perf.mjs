// How long Studio keeps everybody else waiting. Tests in this folder measure time: run them one at a time, before the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pause, until, host } from '../studio/chat-kit.mjs';

test('AC-CHAT-06 a large project never blocks Studio for more than 200 ms while agents answer, with or without a job', async (t) => {
  const s = host();
  for (let d = 0; d < 40; d++) { mkdirSync(join(s.path, 'd' + d)); for (let i = 0; i < 50; i++) writeFileSync(join(s.path, 'd' + d, i + '.bin'), Buffer.alloc(60000, i)); }
  writeFileSync(join(s.path, 'large.bin'), Buffer.alloc(150 * 1024 * 1024));
  for (const job of [false, true]) {
    if (job) { const { status } = await s.command({ action: 'dispatch', goal: 'build' }); assert.equal(status, 'approval_required'); }
    let last = Date.now(), worst = 0;
    const timer = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); }, 5);
    t.after(() => clearInterval(timer)); // A failed wait must end the test, not keep its process alive.
    await pause(50); worst = 0;
    const from = Date.now(), sent = s.send('@explorer @qa @coder hỏi');
    assert.ok(Date.now() - from < 300); assert.ok(s.find({ messageId: sent.messageId }));
    if (job) await s.status();
    // How long the answer takes on a busy computer is not what this test is about: up to 30 seconds.
    await until(() => s.find({ messageId: sent.messageId, state: 'done' }), 'answer', 1500);
    clearInterval(timer);
    assert.ok(worst < 200, `blocked ${worst} ms, job: ${job}`);
  }
});
