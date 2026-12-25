import test from 'node:test';
import assert from 'node:assert/strict';
import { breathe, sharedReading, takeTurn } from '../../tools/studio/pace.mjs';

// Counts how often the event loop came around, which does not depend on how busy the computer is.
function counter() {
  let turns = 0, on = true;
  const next = () => { turns++; if (on) setImmediate(next); };
  setImmediate(next);
  return { get turns() { return turns; }, stop() { on = false; } };
}

test('AC-CHAT-06 work divided among several agents shares one allowance of time before everything else gets its turn', async (t) => {
  let clock = 1000, since = 0, longest = 0;
  t.mock.method(performance, 'now', () => clock);
  let on = true; const free = () => { since = clock; if (on) setImmediate(free); }; setImmediate(free);
  await new Promise(setImmediate);
  // Every step takes 1 ms of this clock. Each agent alone would keep to 15 ms, the three together must do so as well.
  await Promise.all([1, 2, 3].map(async () => { for (let i = 0; i < 100; i++) { clock++; longest = Math.max(longest, clock - since); await breathe(); } }));
  on = false;
  assert.ok(longest <= 20, `${longest} ms without a turn`);
});

test('AC-CHAT-06 programs asked for at the same moment start one per turn of the event loop, in order', async () => {
  const loop = counter(), seen = [];
  await Promise.all(['a', 'b', 'c'].map(async (name) => { await takeTurn(); seen.push([name, loop.turns]); }));
  loop.stop();
  assert.deepEqual(seen.map(([name]) => name), ['a', 'b', 'c']); assert.equal(new Set(seen.map(([, turn]) => turn)).size, 3);
});

test('AC-STU-02 AC-STU-04 a reading that hangs is given up after its limit, the next one answers, and what comes late changes nothing', { timeout: 5000 }, async () => {
  const kept = setTimeout(() => {}, 4000), frees = []; let started = 0, saved;
  const ask = sharedReading(async (live) => {
    const nth = ++started;
    if (nth === 1) await new Promise((resolve) => frees.push(resolve));
    if (live()) saved = nth;
    return nth;
  }, 50);
  const hung = ask().catch((error) => error.message);
  const waiting = [ask(), ask()];
  assert.equal(await hung, 'timeout');
  assert.deepEqual([await Promise.all(waiting), started, saved], [[2, 2], 2, 2]);
  frees[0](); await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(saved, 2);
  assert.equal(await ask(), 3);
  clearTimeout(kept);
});
