// Gate chạy ngay trên máy (spec 30/12 tối, AC-GATE-01..03). Lệnh kiểm thử ở đây chạy thật, không có gì đóng giả.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { host, leftovers, processIdentity, until } from './approvals-kit.mjs';
import { containerDocker, context, liveSetup, lockOf, withLog, withTestCommand } from './jobs-kit.mjs';
import { createWorkflow, runIsolatedGate, snapshot } from '../../tools/studio/workflow.mjs';

const temp = (name) => mkdtempSync(join(tmpdir(), name));
const testCommand = 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml check.test.mjs';
// What the test file saw and did, written outside of the copy.
const notes = () => { const file = join(temp('studio-gate-notes-'), 'seen.json'); return { file, read: () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null) }; };
const suite = (seen, body, imports = '') => `import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawn} from 'node:child_process';${imports}
const note = (value) => { fs.writeFileSync(${JSON.stringify(seen.file)} + '.part', JSON.stringify(value)); fs.renameSync(${JSON.stringify(seen.file)} + '.part', ${JSON.stringify(seen.file)}); };
test('AC-01 kết quả', async () => { ${body} });`;
const onHost = (files, more = {}) => host(() => ({}), { mode: 'once', place: 'host', files, proposed: { testCommand, ...more.proposed }, ...more });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A test that starts two more programs, one of them on its own, and never ends.
const hanging = (seen) => suite(seen, `const run = (options) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', ...options });
  const alone = run({ detached: true }); alone.unref();
  note({ pids: [process.pid, run({}).pid, alone.pid], cwd: process.cwd() }); await new Promise((resolve) => setTimeout(resolve, 600000));`);

test('AC-GATE-01 the approved command runs on this computer without Docker, in a copy, with an environment of its own, and is graded as before', async () => {
  const secrets = { ANTHROPIC_API_KEY: 'bí mật', CLAUDE_CODE_SESSION_ID: 'phiên', STUDIO_ANYTHING: 'x' }, before = { ...process.env };
  Object.assign(process.env, secrets);
  try {
    for (const good of [true, false]) {
      const seen = notes();
      const s = onHost({ 'check.test.mjs': suite(seen, `note({ env: process.env, cwd: process.cwd(), result: fs.readFileSync('result.txt', 'utf8') }); fs.writeFileSync('rác.txt', 'x'); assert.ok(${good}, 'chưa đúng');`) });
      const done = await s.approve(await s.to('spec')), { env, cwd, result } = seen.read();
      assert.equal(result, 'lần 1');
      assert.notEqual(cwd.toLowerCase(), s.path.toLowerCase()); assert.equal(s.read('rác.txt'), null);
      for (const [key, value] of Object.entries(secrets)) { assert.equal(env[key], undefined, key); assert.doesNotMatch(JSON.stringify(env), new RegExp(value + '"')); }
      const own = dirname(cwd).toLowerCase();
      for (const key of ['TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) assert.ok(env[key].toLowerCase().startsWith(own + '\\'), key + ' ' + env[key]);
      // Beside those only what Windows itself puts into every process.
      const plain = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'COMSPEC', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PROMPT', 'SYSTEMDRIVE', 'USERDOMAIN', 'USERNAME', 'WINDIR', 'NODE_TEST_CONTEXT', 'NODE_TEST_WORKER_ID'];
      assert.deepEqual(Object.keys(env).filter((key) => !plain.includes(key.toUpperCase())), []);
      if (good) assert.equal(done.status, 'completed', JSON.stringify(done));
      else assert.deepEqual([done.error, done.failedTests], ['gate_failed', ['test AC-01 kết quả']], JSON.stringify(done));
      assert.equal(JSON.parse(s.read('.team/gate-report.json')).decision, good ? 'PASS' : 'FAIL');
      assert.equal(existsSync(dirname(cwd)), false, 'the copy is gone'); assert.deepEqual(leftovers(s), []);
    }
  } finally { for (const key of Object.keys(secrets)) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; }
});

test('AC-GATE-01 a command that cannot run, wrote no result or changed the project never passes', async () => {
  for (const [command, words] of [['khong-co-lenh-nay', /run:test-cmd/], ['exit 0', /ac:|run:|ac-/]]) {
    const s = onHost({}, { proposed: { testCommand: command } });
    const done = await s.approve(await s.to('spec'));
    assert.equal(done.error, 'gate_failed', command + JSON.stringify(done)); assert.match(s.read('.team/gate-report.json'), words);
  }
  // The tests can reach the real project here: files, and what Git or an agent would run later.
  for (const name of ['lén.txt', '.git/hooks/post-commit']) {
    let s;
    const seen = notes(), files = { '.git/hooks/a.sample': 'x', 'check.test.mjs': suite(seen, `fs.writeFileSync(fs.readFileSync(${JSON.stringify(seen.file + '.target')}, 'utf8'), 'x');`) };
    s = onHost(files); writeFileSync(seen.file + '.target', join(s.path, name));
    const done = await s.approve(await s.to('spec'));
    assert.equal(done.error, 'project_changed', name + JSON.stringify(done)); assert.deepEqual(s.events('gate').map((e) => e.gate), ['FAIL']);
  }
});

test('AC-GATE-01 G1 a command of several lines, of which cmd.exe would run only the first, is refused; one approved before still runs in Docker', async (t) => {
  withLog(t);
  for (const line of ['\n', '\r\n']) {
    const s = host(() => ({}), { proposed: { testCommand: 'npm test' + line + 'npm run lint' } }), refused = await s.command({ action: 'dispatch', goal: 'g' });
    assert.equal(refused.error, 'answer_rejected', JSON.stringify(refused)); assert.match(refused.help, /một dòng.*&&/);
    assert.match(s.launches[0].constraints.join(' '), /single line.*&&/);
  }
  const seen = notes(), options = liveSetup(), dir = temp('studio-gate-lines-');
  writeFileSync(join(options.root, 'check.test.mjs'), suite(seen, "note('đã chạy');").replace('AC-01', 'AC-DESK-04'));
  withTestCommand(options, testCommand + '\nexit 1');
  const run = (more) => runIsolatedGate({ root: options.root, project: options.projects[0], snapshot: snapshot(options.root) }, { workshopRoot: options.workshopRoot, ...more });
  const here = await run({ place: 'host' });
  assert.deepEqual([here.error, here.stopped, seen.read()], ['gate_config_invalid', true, null], JSON.stringify(here)); assert.match(here.help, /nhiều dòng/);
  assert.notEqual((await run({ executable: process.execPath, cliScript: containerDocker(dir), image: 'sha256:' + 'a'.repeat(64) })).error, 'gate_config_invalid');
  assert.equal(seen.read(), 'đã chạy');
  // A request that waits since before the rule can still be approved.
  const s = host(() => ({}));
  await s.to('spec');
  s.reopen(() => { const file = s.file('intake'), saved = JSON.parse(readFileSync(file, 'utf8')); saved.proposal.testCommand = 'npm test\nnpm run lint'; writeFileSync(file, JSON.stringify(saved)); });
  assert.deepEqual((await s.status()).decisions, ['approve', 'revise', 'reject']);
});

test('AC-GATE-01 an interrupt and the time limit end every program the tests started, also one that left the tree', async () => {
  const seen = notes(), s = onHost({ 'check.test.mjs': hanging(seen) });
  const work = s.approve(await s.to('spec')), { pids, cwd } = await until(seen.read);
  assert.deepEqual(pids.map(alive), [true, true, true]);
  await s.command({ action: 'interrupt', taskId: (await s.status()).taskId });
  assert.equal((await work).error, 'interrupted');
  await until(() => !pids.some(alive));
  const stopped = await s.status();
  assert.deepEqual([stopped.status, stopped.stage, stopped.canCancel], ['blocked', 'gate', true]);
  assert.equal(existsSync(dirname(cwd)), false);
  assert.equal((await s.command({ action: 'cancel', taskId: stopped.taskId, cancelId: stopped.cancelId })).status, 'cancelled');

  const options = liveSetup(), again = notes();
  writeFileSync(join(options.root, 'check.test.mjs'), hanging(again));
  const late = await runIsolatedGate({ root: options.root, project: options.projects[0], snapshot: snapshot(options.root) }, { place: 'host', workshopRoot: options.workshopRoot, timeoutMs: 6000 });
  assert.deepEqual([late.error, late.stopped], ['timeout', true], JSON.stringify(late));
  await until(() => !again.read().pids.some(alive));
});

test('AC-GATE-03 the packages of the project can be used, and neither the tests nor the cleaning up touch them', async (t) => {
  withLog(t);
  const manifest = JSON.stringify({ dependencies: { goi: '1', '@nha/goi': '1' }, type: 'module' });
  const module = (name, value) => ({ [`node_modules/${name}/package.json`]: JSON.stringify({ name, type: 'module', exports: './index.js' }), [`node_modules/${name}/index.js`]: `export default ${JSON.stringify(value)};` });
  const packages = { ...module('goi', 'một'), ...module('@nha/goi', 'hai'), 'node_modules/.cache/cũ.txt': 'cũ', 'node_modules/.bin/lenh.cmd': '@exit 0' };
  const imports = "import one from 'goi';import two from '@nha/goi';";
  for (const [body, outcome] of [["assert.deepEqual([one, two], ['một', 'hai']); assert.ok(fs.existsSync('node_modules/.bin/lenh.cmd')); fs.mkdirSync('node_modules/.cache', { recursive: true }); fs.writeFileSync('node_modules/.cache/mới.txt', 'x');", 'completed'],
    ["fs.rmSync('node_modules', { recursive: true }); assert.fail('sai');", 'blocked'], ['process.exit(3);', 'blocked']]) {
    const seen = notes(), elsewhere = temp('studio-gate-elsewhere-'); writeFileSync(join(elsewhere, 'giữ.txt'), 'giữ');
    // The tests leave a link of their own behind as well.
    const s = onHost({ 'package.json': manifest, ...packages, 'check.test.mjs': suite(seen, `note({ cwd: process.cwd() }); fs.mkdirSync('sâu/hơn', { recursive: true }); fs.symlinkSync(${JSON.stringify(elsewhere)}, 'sâu/hơn/nối', 'junction'); ${body}`, imports) });
    const done = await s.approve(await s.to('spec'));
    assert.equal(done.status, outcome, JSON.stringify(done));
    for (const [name, text] of Object.entries(packages)) assert.equal(s.read(name), text, name);
    assert.equal(s.read('node_modules/.cache/mới.txt'), null);
    assert.equal(readFileSync(join(elsewhere, 'giữ.txt'), 'utf8'), 'giữ');
    assert.equal(existsSync(dirname(seen.read().cwd)), false);
  }
  // Packages only Windows can run and links inside node_modules, which stop the gate in Docker, are fine here.
  const seen = notes(), s = onHost({ 'package.json': JSON.stringify({ dependencies: { goi: '1', nha: '1' } }), ...module('goi', 'một'), 'node_modules/@x/may-win32-x64/a.node': 'MZ', 'nha/index.js': 'export default "dự án";', 'nha/package.json': '{"name":"nha","type":"module","exports":"./index.js"}',
    'check.test.mjs': suite(seen, "assert.deepEqual([one, two], ['một', 'dự án']); note(fs.realpathSync('node_modules/nha'));", "import one from 'goi';import two from 'nha';") });
  symlinkSync(join(s.path, 'nha'), join(s.path, 'node_modules', 'nha'), 'junction');
  const done = await s.approve(await s.to('spec'));
  assert.equal(done.status, 'completed', JSON.stringify(done));
  assert.equal(seen.read().toLowerCase().startsWith(s.path.toLowerCase()), false, 'a package of the project itself is the one of the copy');
  assert.equal(s.read('nha/index.js'), 'export default "dự án";');
  // G2: a project that names itself as a package (file:.).
  const own = notes(), self = onHost({ 'package.json': JSON.stringify({ name: 'chinh-no', type: 'module', dependencies: { 'chinh-no': 'file:.' } }), 'node_modules/.package-lock.json': '{}',
    'check.test.mjs': suite(own, "note(fs.realpathSync('node_modules/chinh-no')); fs.writeFileSync('node_modules/chinh-no/rác.txt', 'x');") });
  symlinkSync(self.path, join(self.path, 'node_modules', 'chinh-no'), 'junction');
  const result = await self.approve(await self.to('spec'));
  assert.equal(result.status, 'completed', JSON.stringify(result)); assert.equal(self.read('rác.txt'), null);
  assert.notEqual(own.read().toLowerCase(), self.path.toLowerCase()); assert.equal(existsSync(own.read()), false);
});

test('AC-GATE-03 a Studio killed while the gate runs leaves no program, no lock that stays and no second run', async (t) => {
  withLog(t);
  const options = liveSetup(), seen = notes();
  writeFileSync(join(options.root, 'check.test.mjs'), hanging(seen).replace('AC-01', 'AC-DESK-04'));
  // G5: with a package, which the copy it leaves behind only links to.
  const packages = { 'node_modules/goi/index.js': 'export default 1;', 'node_modules/goi/package.json': '{"name":"goi","exports":"./index.js"}' };
  mkdirSync(join(options.root, 'node_modules', 'goi'), { recursive: true });
  for (const [name, text] of Object.entries(packages)) writeFileSync(join(options.root, name), text);
  const { runtimeAdapter, gate, ...plain } = options, open = (more) => createWorkflow({ ...plain, runtimeAdapter, gatePlace: () => 'host', ...more });
  const file = join(temp('studio-gate-studio-'), 'studio.mjs'), here = (path) => JSON.stringify(new URL(path, import.meta.url).href);
  writeFileSync(file, `import {createWorkflow} from ${here('../../tools/studio/workflow.mjs')};import {context,liveSetup,toGate} from ${here('./jobs-kit.mjs')};
const flow = createWorkflow({ ...${JSON.stringify(plain)}, runtimeAdapter: liveSetup().runtimeAdapter, gatePlace: () => 'host' }), ctx = context(), step = await toGate(flow, ctx);
await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve', approvalMode: 'step', gatePlace: 'host' }, ctx);`);
  const studio = spawn(process.execPath, [file], { stdio: 'inherit' }); t.after(() => studio.kill());
  const { pids, cwd } = await until(seen.read), kept = JSON.parse(readFileSync(lockOf(options), 'utf8'));
  assert.deepEqual([kept.stopped, kept.inFlight, kept.stage, kept.gateAt], [false, true, 'gate', 'host']);
  assert.ok(kept.processPid > 0 && kept.processSince > 0 && kept.processSeenAt >= kept.processSince); assert.deepEqual(kept.gateFolders.map((name) => name.toLowerCase()), [dirname(cwd).toLowerCase()]);
  assert.equal(readdirSync(join(cwd, 'node_modules'), { withFileTypes: true }).find(({ name }) => name === 'goi').isSymbolicLink(), true);
  studio.kill();
  await until(() => !pids.some(alive));
  const flow = open(), ctx = context(), command = (body) => flow.command({ projectId: 'p', ...body }, ctx);
  const status = await until(async () => { const now = await command({ action: 'status' }); return now.canCancel && now; });
  assert.deepEqual([status.status, status.stage, status.approvalId], ['blocked', 'gate', undefined]);
  assert.equal(existsSync(dirname(cwd)), false, 'the copy it left behind is cleaned up');
  for (const [name, text] of Object.entries(packages)) assert.equal(readFileSync(join(options.root, name), 'utf8'), text, name);
  assert.deepEqual(readdirSync(join(options.root, '.team')).includes('gate-report.json'), false);
  assert.equal((await command({ action: 'resume', runId: status.runId })).status, 'approval_required');
});

test('AC-GATE-03 a gate on this computer that still runs keeps its lock, and only a folder of the gate is ever removed', async (t) => {
  withLog(t);
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); t.after(() => child.kill());
  const options = liveSetup(), ctx = context(), innocent = temp('của-sếp-');
  await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const lock = lockOf(options), saved = JSON.parse(readFileSync(lock, 'utf8'));
  writeFileSync(lock, JSON.stringify({ ...saved, inFlight: true, stopped: false, stage: 'gate', gateAt: 'host', gateFolders: [innocent], ownerIdentity: 'previous-process', processPid: child.pid, processIdentity: await processIdentity(child.pid), processTracked: true, processSince: Date.now(), processSeenAt: Date.now() }));
  const flow = createWorkflow(options), status = () => flow.command({ action: 'status', projectId: 'p' }, ctx);
  assert.equal((await status()).canCancel, false);
  child.kill();
  assert.equal((await until(async () => { const now = await status(); return now.canCancel && now; })).status, 'blocked');
  assert.equal(existsSync(innocent), true);
});

test('AC-GATE-03 G3 G4 both folders of a gate are written down, and one that cannot be removed yet is not forgotten', async (t) => {
  withLog(t);
  const options = liveSetup(), folders = [], ctx = context();
  const done = await runIsolatedGate({ root: options.root, project: options.projects[0], snapshot: snapshot(options.root) }, { place: 'host', workshopRoot: options.workshopRoot, onTemp: (path) => folders.push([path, existsSync(path)]) });
  assert.equal(done.result?.decision, 'PASS', JSON.stringify(done));
  assert.deepEqual(folders.map(([path, there]) => [there, existsSync(path)]), [[true, false], [true, false]]);

  await createWorkflow(options).command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  const free = temp('studio-gate-'), held = temp('studio-gate-'), lock = lockOf(options), saved = JSON.parse(readFileSync(lock, 'utf8'));
  // Windows does not remove a folder some program works in.
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', cwd: held }); t.after(() => child.kill());
  await new Promise((resolve) => child.once('spawn', resolve));
  writeFileSync(lock, JSON.stringify({ ...saved, inFlight: true, stopped: false, stage: 'gate', gateAt: 'host', gateFolders: [free, held], ownerIdentity: 'previous-process', processPid: null, processTracked: true }));
  const flow = createWorkflow(options), command = (body) => flow.command({ projectId: 'p', ...body }, ctx);
  const status = await command({ action: 'status' });
  assert.equal(status.canCancel, true); assert.deepEqual([existsSync(free), existsSync(held)], [false, true]);
  assert.deepEqual(JSON.parse(readFileSync(lock, 'utf8')).gateFolders, [held]);
  child.kill(); await new Promise((resolve) => child.once('exit', resolve));
  assert.equal((await command({ action: 'cancel', taskId: status.taskId, cancelId: status.cancelId })).status, 'cancelled');
  assert.equal(existsSync(held), false);
});

// Whether a run came through Docker or not.
function twoPlaces(more) {
  const seen = notes(), dir = temp('studio-gate-docker-'), marker = join(dir, 'docker.txt'), cli = join(dir, 'cli.mjs');
  writeFileSync(cli, `import {appendFileSync} from 'node:fs';if(process.argv[2]==='run')appendFileSync(${JSON.stringify(marker)},'x');await import(${JSON.stringify('file:///' + containerDocker(dir).replaceAll('\\', '/'))});`);
  const s = onHost({ 'check.test.mjs': suite(seen, "note('đã chạy');") }, { gate: { executable: process.execPath, cliScript: cli, image: 'sha256:' + 'a'.repeat(64) }, ...more });
  return Object.assign(s, { ran: () => (existsSync(marker) ? 'docker' : seen.read() ? 'host' : null) });
}
test('AC-GATE-02 the place shown goes with the approval; another one is refused before anything is decided', async () => {
  const s = twoPlaces();
  const now = await s.to('spec');
  for (const [place, shown] of [['host', 'docker'], ['docker', 'host']]) {
    s.place = place;
    const refused = await s.approve(now, { gatePlace: shown });
    assert.equal(refused.error, 'gate_place_changed', JSON.stringify(refused)); assert.match(refused.help, /nơi chạy gate/i);
    assert.equal((await s.status()).approvalId, now.approvalId);
  }
  s.place = 'host';
  assert.equal((await s.approve(now)).status, 'completed'); assert.equal(s.ran(), 'host');
});

test('AC-GATE-02 work approved for Docker never runs on this computer without another question, the other way it goes on', async () => {
  let hold;
  const wait = ({ role }) => (role === 'qa' ? new Promise((resolve) => { hold = () => resolve({}); }) : {});
  const start = async (place, more) => {
    hold = undefined;
    const s = twoPlaces(); s.place = place; const { launch } = s.adapter;
    s.adapter.launch = async (input) => { await wait(input.packet); return launch(input); };
    const work = s.approve(await s.to('spec'), more); await until(() => hold);
    return { s, end: async (next) => { s.place = next; hold(); return work; } };
  };
  // Approved for Docker, and by a page that does not know of places.
  for (const more of [{}, { gatePlace: undefined }]) {
    const { s, end } = await start('docker', more), asked = await end('host');
    assert.deepEqual([asked.status, asked.stage, s.ran()], ['approval_required', 'gate', null], JSON.stringify(asked));
    // A page like that cannot approve the gate either: it says Docker.
    const old = await s.approve(asked, { gatePlace: undefined });
    assert.equal(old.error, 'gate_place_changed'); assert.match(old.help, /tải lại trang/i); assert.equal(s.ran(), null);
    assert.equal((await s.approve(asked)).status, 'completed'); assert.equal(s.ran(), 'host');
  }
  const { s, end } = await start('host');
  assert.equal((await end('docker')).status, 'completed'); assert.equal(s.ran(), 'docker');
});

test('AC-GATE-02 G6 approving one gate on this computer is about that run: after "Cần sửa" the new code is asked about again', async () => {
  for (const [first, asks] of [['docker', true], ['host', false]]) {
    let coded = 0, hold;
    const seen = notes(), s = onHost({ 'check.test.mjs': suite(seen, "note('đã chạy'); assert.match(fs.readFileSync('result.txt', 'utf8'), /lần 2/);") });
    s.place = first;
    const { launch } = s.adapter;
    s.adapter.launch = async (input) => { if (input.packet.role === 'coder') coded++; if (input.packet.role === 'qa' && !hold) await new Promise((resolve) => { hold = resolve; }); return launch(input); };
    const work = s.approve(await s.to('spec')); await until(() => hold);
    s.place = 'host'; hold();
    let now = await work;
    if (asks) { assert.deepEqual([now.status, now.stage], ['approval_required', 'gate'], JSON.stringify(now)); now = await s.approve(now); }
    assert.equal(now.error, 'gate_failed', JSON.stringify(now));
    now = await s.revise(await s.status());
    assert.equal(coded, 2);
    if (asks) { assert.deepEqual([now.status, now.stage], ['approval_required', 'gate'], JSON.stringify(now)); now = await s.approve(now); }
    assert.equal(now.status, 'completed', JSON.stringify(now));
  }
});

test('AC-GATE-02 a job stopped at its gate asks again before it runs in the new place, also one saved by an older Studio', async () => {
  const s = twoPlaces({ gate: undefined }); s.place = 'docker';
  const missing = await s.approve(await s.to('spec'));
  assert.match(missing.help, /Docker[\s\S]*Chạy trên máy/);
  s.reopen(() => { const file = s.file('lock'), saved = JSON.parse(readFileSync(file, 'utf8')); delete saved.gatePlace; writeFileSync(file, JSON.stringify(saved)); });
  s.place = 'host';
  const asked = await s.command({ action: 'resume', runId: (await s.status()).runId });
  assert.deepEqual([asked.status, (await s.status()).stage, s.ran()], ['approval_required', 'gate', null], JSON.stringify(asked));
  assert.equal((await s.approve(await s.status())).status, 'completed'); assert.equal(s.ran(), 'host');
});

test('AC-AUTO-01 R1 approving only the gate does not make the next round run by itself', async () => {
  const seen = notes(), s = onHost({ 'check.test.mjs': suite(seen, "assert.match(fs.readFileSync('result.txt', 'utf8'), /lần 2/);") });
  s.mode = 'step';
  let now = await s.to('gate');
  s.mode = 'once';
  assert.equal((await s.approve(now)).error, 'gate_failed');
  now = await s.revise(await s.status());
  assert.deepEqual([now.status, now.stage], ['approval_required', 'gate'], JSON.stringify(now));
  assert.equal((await s.approve(now)).status, 'completed');
});

test('AC-AUTO-02 R5 the reminder to read the changes follows how the work was approved, not the level of today', async () => {
  const passed = (s) => until(() => s.chat('status').find((m) => m.gate === 'PASS'));
  for (const once of [true, false]) {
    let s;
    s = onHost({ 'check.test.mjs': suite(notes(), 's') .replace('{ s }', '{ }') });
    if (!once) s.mode = 'step';
    const now = await s.to(once ? 'spec' : 'gate'), { launch } = s.adapter;
    s.adapter.launch = async (input) => { const answer = await launch(input); if (input.packet.role === 'qa' && once) s.late = true; return answer; };
    const work = s.approve(now);
    await until(() => (!once || s.late) && s.has('lock') && JSON.parse(readFileSync(s.file('lock'), 'utf8')).gateAt === 'host');
    s.mode = once ? 'step' : 'once'; // Changed while the gate runs.
    assert.equal((await work).status, 'completed');
    assert.equal(/xem diff trước khi dùng/.test((await passed(s)).text), once);
  }
});

test('AC-GATE-01 Trưởng phòng is told which shell will run the command', async () => {
  for (const [place, words] of [['host', /cmd\.exe/], ['docker', /Linux container/]]) {
    const s = host(() => ({}), { place });
    await s.to('spec');
    const text = s.launches[0].constraints.join(' ');
    assert.match(text, words); assert.match(text, /works in both cmd\.exe and sh/);
  }
});

test('AC-GATE-01 the choice of the place is kept, read on its own and falls back to Docker', async (t) => {
  const log = withLog(t), { createSettings } = await import('../../tools/studio/settings.mjs'), file = join(temp('studio-place-'), 'settings.json');
  const open = () => createSettings({ file, approval: 'once' }), put = (value) => writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  assert.deepEqual([open().gate, open().unread], ['docker', []]);
  // A file from before knows nothing of it, and that is no mistake.
  put({ approval: 'step', chains: {} });
  assert.deepEqual([open().gate, open().unread, open().approval], ['docker', [], 'step']); assert.equal(log(), '');
  const settings = open();
  for (const bad of ['Host', null, true, ['host'], '']) assert.equal(settings.set({ gate: bad }), false);
  assert.equal(settings.set({ gate: 'host', approval: 'once' }), false);
  assert.equal(settings.set({ gate: 'host' }), true);
  assert.deepEqual([open().gate, open().approval], ['host', 'step']);
  assert.equal(open().set({ reset: true }), true); assert.equal(open().gate, 'host');
  // One part that is wrong costs only that part.
  put({ approval: 'never', chains: {}, gate: 'host' }); assert.deepEqual([open().gate, open().approval, open().unread], ['host', 'step', ['approval']]);
  put({ approval: 'once', chains: {}, gate: 'máy' }); assert.deepEqual([open().gate, open().approval, open().unread], ['docker', 'once', ['gate']]);
  put('{'); assert.equal(open().gate, 'docker');
});
