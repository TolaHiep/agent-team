// A project with npm packages: its node_modules goes into the gate read-only, and what cannot work there is said before
// any tool runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gateDependencies } from '../../tools/studio/gate-deps.mjs';
import { runIsolatedGate, safeFile, snapshot } from '../../tools/studio/workflow.mjs';
import { host } from './approvals-kit.mjs';
import { host as chatHost, leadAssigns } from './chat-kit.mjs';

const pe = Buffer.from('MZ\x90\0'), elf = Buffer.from('\x7fELF', 'latin1');
const put = (root, files) => { for (const [path, content] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); } };
const needs = (...names) => ({ 'package.json': JSON.stringify({ devDependencies: Object.fromEntries(names.map((name) => [name, '1.0.0'])) }) });
const library = (name) => ({ [`node_modules/${name}/package.json`]: '{}', [`node_modules/${name}/index.js`]: 'export default 1;' });
const project = (files) => { const root = mkdtempSync(join(tmpdir(), 'studio-deps-')); put(root, files); return root; };
const refusal = (root) => gateDependencies(root).then((value) => assert.fail('accepted ' + value), (error) => { assert.equal(error.message, 'gate_dependencies'); return error.help; });

test('AC-DESK-04 AC-UAT-01 only packages that can run in the Linux container are accepted, and the refusal names the others', async () => {
  assert.equal(await gateDependencies(project({ 'a.py': '' })), null);
  assert.equal(await gateDependencies(project({ 'package.json': '{"name":"x"}' })), null);
  const good = project({ ...needs('mot', '@nhom/hai'), ...library('mot'), ...library('@nhom/hai'), ...library('is-windows'), 'node_modules/.bin/mot': '', 'node_modules/.bin/mot.exe': '',
    // Built for every system, so the Linux one is there too.
    'node_modules/mot/prebuilds/win32-x64/a.node': pe, 'node_modules/mot/prebuilds/linux-x64/a.node': elf, ...library('@esbuild/win32-x64'), ...library('@esbuild/linux-x64') });
  assert.equal(await gateDependencies(good), join(realpathSync.native(good), 'node_modules'));
  assert.match(await refusal(project(needs('mot'))), /chưa có node_modules.*npm install/);
  assert.match(await refusal(project({ ...needs('mot', 'hai'), ...library('mot') })), /thiếu.*hai/i);
  for (const [files, name] of [
    [{ 'node_modules/sqlite/build/Release/a.node': pe }, 'sqlite'], [{ 'node_modules/mot/node_modules/@sau/trong/a.node': pe }, '@sau/trong'],
    [library('@esbuild/win32-x64'), '@esbuild/win32-x64'], [library('lightningcss-win32-x64-msvc'), 'lightningcss-win32-x64-msvc'], [library('turbo-windows-64'), 'turbo-windows-64'],
    [{ 'node_modules/.bin/chay.exe': pe }, '.bin/chay.exe'],
  ]) { const help = await refusal(project({ ...needs('mot'), ...library('mot'), ...files })); assert.ok(help.includes(name) && /Linux/.test(help), help); }
});

test('AC-STU-07 a node_modules that leads elsewhere never enters the gate, and no agent may write into it', async () => {
  const outside = project(library('mot')), root = project(needs('mot'));
  symlinkSync(join(outside, 'node_modules'), join(root, 'node_modules'), 'junction');
  assert.match(await refusal(root), /liên kết/);
  const inner = project({ ...needs('mot'), ...library('hai') }); symlinkSync(join(outside, 'node_modules', 'mot'), join(inner, 'node_modules', 'mot'), 'junction');
  assert.match(await refusal(inner), /liên kết.*mot/);
  for (const path of ['node_modules/mot/index.js', 'src/Node_Modules/mot/index.js']) assert.throws(() => safeFile(outside, path), /permission_denied/);
});

const image = 'sha256:' + 'a'.repeat(64);
function gateOf(files) {
  const root = join(mkdtempSync(join(tmpdir(), 'studio-gate, deps-')), 'dự án'); mkdirSync(root);
  put(root, { ...files, '.team/spec.md': '- AC-01 [P0]: x', '.team/gate.config.json': JSON.stringify({ profile: 'node', test_cmd: 'x', results: { format: 'junit', path: '.team/junit.xml' } }) });
  const cli = join(root, '..', 'docker.mjs'), calls = join(root, '..', 'calls.json');
  writeFileSync(cli, `import { writeFileSync } from 'node:fs'; if (process.argv[2] === 'run') writeFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2))); process.exit(125);`);
  return { root, run: () => runIsolatedGate({ root, project: {}, runId: 'r', snapshot: snapshot(root) }, { executable: process.execPath, cliScript: cli, image, workshopRoot: root }), args: () => JSON.parse(readFileSync(calls, 'utf8')) };
}
test('AC-UAT-01 AC-STU-07 the gate mounts the copy and, read-only, exactly the node_modules of the project; every isolation flag stays', async () => {
  const s = gateOf({ ...needs('mot'), ...library('mot') }); await s.run();
  const args = s.args(), mounts = args.filter((_, i) => args[i - 1] === '--mount');
  assert.equal(mounts.length, 2); assert.match(mounts[0], /^type=bind,source=.*studio-gate-.*,target=\/project$/);
  // Quoted, so a comma in the name of a folder cannot add an option.
  assert.equal(mounts[1], `type=bind,"source=${join(realpathSync.native(s.root), 'node_modules')}",target=/project/node_modules,readonly`);
  for (const flag of ['--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1g', '--cpus=2']) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf('--user') + 1], '1000:1000'); assert.ok(!args.some((arg) => /^(?:-v|--volume|--privileged)/.test(arg)));
  // Checked again when the gate starts: the folder may have changed since the work was given.
  const swapped = gateOf({ ...needs('mot'), ...library('mot') }); renameSync(join(swapped.root, 'node_modules'), join(swapped.root, '..', 'moved'));
  symlinkSync(join(swapped.root, '..', 'moved'), join(swapped.root, 'node_modules'), 'junction');
  const refused = await swapped.run(); assert.equal(refused.error, 'gate_dependencies'); assert.match(refused.help, /liên kết/); assert.throws(swapped.args, /ENOENT/);
});

test('AC-DESK-04 a project whose gate could not run is refused before any token is spent, and says what to do', async () => {
  const s = host(undefined, { files: needs('mot') });
  const refused = await s.command({ action: 'dispatch', goal: 'x' });
  assert.equal(refused.error, 'gate_dependencies'); assert.match(refused.help, /npm install/); assert.deepEqual([s.launches, s.has('intake')], [[], false]);
  put(s.path, library('mot'));
  const now = await s.to('spec'), launches = s.launches.length;
  // Gone again before the approval: the request keeps waiting, still nothing runs.
  rmSync(join(s.path, 'node_modules'), { recursive: true });
  const stopped = await s.approve(now); assert.equal(stopped.error, 'gate_dependencies');
  const status = await s.status(); assert.deepEqual([status.stage, status.error, status.decisions.includes('approve')], ['spec', 'gate_dependencies', true]); assert.match(status.help, /npm install/);
  assert.equal(s.launches.length, launches);
  put(s.path, library('mot')); assert.equal((await s.approve(status)).status, 'approval_required');
  // From the chat Sếp reads the same words, and the work behind it keeps its place.
  const chat = chatHost(leadAssigns({ role: 'coder', kind: 'task', goal: 'Một' }, { role: 'coder', kind: 'task', goal: 'Hai' })); put(chat.path, needs('mot'));
  chat.send('Làm hai việc'); assert.match((await chat.wait({ kind: 'notice', reason: 'gate_dependencies' })).text, /npm install/);
  await chat.wait({ kind: 'notice', reason: 'queue_paused' }); assert.equal(chat.intakes(), 0);
});
