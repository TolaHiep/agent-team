// Keeps the event loop free for timers and requests while several agents work at once.

// Comparing a project is thousands of short steps that finish one right after another. All of them share one allowance of
// time: once it is used up the next step waits until everything else has had its turn. Counted in time and not in files, so it
// also holds while the CPU is busy with other programs.
const turnMs = 15;
let turnedAt = 0, turn = null;
export async function breathe() {
  // Everybody waits for the same turn; with one each, every agent would get an allowance of its own in the same turn.
  while (performance.now() - turnedAt >= turnMs)
    await (turn ??= new Promise(setImmediate).then(() => { turnedAt = performance.now(); turn = null; }));
}

// For steps that cannot be divided, such as starting a program: one per turn of the loop, however many agents ask at once.
let line = Promise.resolve();
export const takeTurn = () => (line = line.then(() => new Promise(setImmediate)));

// For a reading that many ask for and that may not be older than the question: one runs, and everybody who asks meanwhile
// shares the one that starts after it. A reading that hangs is given up with `timeout`, so the next one can start; its live()
// is false from then on, and what it still finds may not be kept. The limit is far above the first look at a large project
// (6 seconds for 6,000 files) and above the minute the configuration may take.
export function sharedReading(read, limitMs = 90000) {
  let running, next;
  return function ask() {
    if (running) return (next ??= running.catch(() => {}).then(() => { next = undefined; return ask(); }));
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), limitMs); timer.unref(); });
    const reading = running = Promise.race([Promise.resolve().then(() => read(() => running === reading)), late])
      .finally(() => { clearTimeout(timer); running = undefined; });
    return reading;
  };
}
