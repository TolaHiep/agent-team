// How long text of any shape keeps Studio busy. Measured as the CPU time of this thread, so other programs do not count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { maskSecrets, shortText } from '../../tools/studio/redact.mjs';
import { parseMentions } from '../../tools/studio/public/roster.mjs';

const cpu = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
const worked = (run) => { const from = cpu(); run(); return cpu() - from; };

test('AC-UX-05 masking stays fast on 200,000 characters of any shape', () => {
  const size = 200000, fill = (piece) => piece.repeat(Math.ceil(size / piece.length)).slice(0, size);
  for (const piece of ['a-', 'a', 'A1b', 'eyJabcdefgh-', 'eyJabcdefgh.', 'password', 'password=', 'token: ', 'a=', '://a:', 'https://a:b', 'mật khẩu ', 'authorization', 'Bearer ', '-----BEGIN PRIVATE KEY-----',
    '-----BEGIN ', 'sk-', 'abcdef0123', '"', '" : "', ' ', '\n', '\u200b', 'x_', '.', '@', '😀', '👨\u200d', '\ufe0f']) {
    const text = fill(piece);
    for (const run of [() => maskSecrets(text), () => shortText(text, 280)]) {
      const ms = worked(run);
      assert.ok(ms < 100, `${JSON.stringify(piece)} took ${Math.round(ms)} ms`);
    }
  }
});

test('AC-CHAT-03 long hostile text parses in linear time', () => {
  for (const unit of ['\r', '\n', '\u2028', '\u2029', '\r\u2028 ', ' ', '`', '`\n', '` ``\n', '\n```', '@a@', '> ']) {
    const text = unit.repeat(30000 / unit.length);
    const elapsed = worked(() => parseMentions(text));
    assert.ok(elapsed < 50, `${JSON.stringify(unit)} took ${Math.round(elapsed)} ms`);
  }
});
