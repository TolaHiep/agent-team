// The tests of the gate, in one command: node tests/run.mjs [perf] [unit] [uat] [real]   (all four without a name)
// Every part writes its own junit file and runs to its end. The command fails when any part fails, finds no test or skips one,
// so running two parts side by side never hides a result.
import { spawn } from 'node:child_process';
import { createWriteStream, globSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { run } from 'node:test';
import { junit } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
// These take longest. Started first, none of them is left running alone at the end; the others follow in any order.
const slow = ['ui-audit', 'phone-connection-browser', 'details-browser', 'gate', 'access-browser', 'hardening', 'bubbles', 'approvals', 'routing-usage', 'workflow', 'office-input', 'desktop-phase5', 'remote',
  'phone-browser', 'config-reload', 'e2e-ui', 'e2e-secret', 'e2e-pass', 'review-browser', 'server', 'multi-project', 'adapters', 'jobs-gate', 'chat-browser'];
const rank = (file) => { const at = slow.indexOf(file.replace(/^.*[\\/]|\.test\.mjs$/g, '')); return at < 0 ? slow.length : at; };

async function tests(name, patterns, concurrency) {
  const files = globSync(patterns).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)), bad = [];
  let count = 0;
  if (files.length < patterns.length) bad.push('thiếu tệp test: ' + patterns.join(', '));
  const stream = run({ files, concurrency })
    .on('test:pass', ({ name: test, skip, todo }) => { count++; if (test.endsWith('.mjs')) bad.push('tệp không có ca nào: ' + test); if (skip !== undefined || todo !== undefined) bad.push('bỏ qua: ' + test); })
    .on('test:fail', ({ name: test, file, details }) => { count++; bad.push(`trượt: ${test} (${file})\n${details.error?.cause?.stack ?? details.error?.cause ?? details.error}`); });
  await pipeline(stream, junit, createWriteStream(`.team/${name}.xml`));
  if (!count) bad.push('không có test nào chạy');
  return bad;
}
const parts = {
  perf: () => tests('perf', ['tests/perf/*.perf.mjs'], 1), // Measures time, so nothing else may run.
  // The computer is busy to the last thread with seven; with ten the tests that measure time begin to fail.
  unit: () => tests('junit', ['tests/**/*.test.mjs'], 7),
  uat: () => new Promise((done) => spawn(process.execPath, ['node_modules/playwright/cli.js', 'test', '--config=playwright.config.mjs'], { stdio: 'inherit' })
    .on('error', (error) => done([error.message])).on('close', (code) => done(code === 0 ? [] : ['Playwright thoát mã ' + code]))),
  real: () => tests('real', ['docker-gate', 'docker-deps', 'live-evidence'].map((name) => `tests/real/${name}.check.mjs`), 1),
};
const results = { perf: 'perf', unit: 'junit', uat: 'uat', real: 'real' };
const asked = process.argv.slice(2), wanted = asked.length ? asked : Object.keys(parts), unknown = wanted.filter((name) => !Object.hasOwn(parts, name));
if (unknown.length) { console.error('Không có phần: ' + unknown.join(', ')); process.exit(2); }
for (const name of wanted) rmSync(`.team/${results[name]}.xml`, { force: true }); // A result of another run stands for nothing.
let failed = false;
async function part(name) {
  const from = Date.now(), bad = await parts[name]().catch((error) => [error.stack]);
  if (bad.length) failed = true;
  console.log(`\n== ${name}: ${bad.length ? 'TRƯỢT' : 'đạt'}, ${Math.round((Date.now() - from) / 1000)} giây${bad.map((text) => '\n' + text).join('')}`);
}
// The gates in Docker leave the computer mostly idle, so they run beside the UAT.
for (const group of [['perf'], ['unit'], ['uat', 'real']]) await Promise.all(group.filter((name) => wanted.includes(name)).map(part));
process.exitCode = failed ? 1 : 0;
