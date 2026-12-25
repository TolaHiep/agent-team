// The code under test writes its own result file, and Studio reads it in the server process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAcceptance, parseJunit } from '../../tools/lib/trace.mjs';

const cpu = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };

test('AC-STU-07 a hostile result file of 400 KB is read in linear time', () => {
  const size = 400 * 1024, fill = (piece, end = '') => piece.repeat(Math.ceil(size / piece.length)) + end;
  const files = { open: fill('<testcase '), quote: fill('<testcase a="'), comment: fill('<!-- '), closedOnce: fill('<testcase>', '</testcase>'), late: fill('<testcase>', '<skipped/><failure/></testcase>'),
    noQuote: fill('<testcase name=a/>'), names: fill('<testcase name="AC-01"/>'), attributes: '<testcase' + fill(' name=') + '>', spaces: '<testcase' + fill(' ') + '>' };
  for (const [name, xml] of Object.entries(files)) {
    const from = cpu();
    try { parseJunit(xml); } catch (error) { assert.match(error.message, /cắt cụt/); }
    const ms = cpu() - from;
    assert.ok(ms < 400, `${name} took ${Math.round(ms)} ms`);
  }
  for (const json of [fill('['), '[' + fill('{"ac":"AC-01","pass":true},') + '{"ac":"x"}]', '[{"ac":"' + fill(' ') + '"}]']) {
    const from = cpu();
    try { parseAcceptance(json); } catch (error) { assert.match(error.message, /acceptance\.json/); }
    assert.ok(cpu() - from < 400);
  }
});
