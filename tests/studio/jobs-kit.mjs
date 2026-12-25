// Shared by the test files that start with the same name.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { createIntake } from '../../tools/studio/intake.mjs';

export const context = () => ({ sessionId: 's', store: { appendEvent() {} } });
export const setup = () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-jobs-test-'));
  const root = join(directory, 'project'); mkdirSync(root);
  return { root, stateDir: join(directory, 'state'), projects: [{ id: 'p', path: root, files: ['result.txt'] }], fixture: true };
};
export const proposal = { title: 'test', summary: 'result', ac: ['AC-DESK-04: result'], files: ['result.txt'], hasUI: false, testCommand: 'node test.mjs' };
export function liveSetup() {
  const options = setup(); options.fixture = false;
  options.workshopRoot = join(options.root, '..', 'workshop');
  mkdirSync(join(options.root, '.team'));
  mkdirSync(join(options.workshopRoot, '.state/sessions'), { recursive: true });
  const docs = { '.team/spec.md': '- AC-DESK-04 [P0]: result', '.team/gate.config.json': JSON.stringify({ profile: 'node', test_cmd: 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml check.test.mjs', results: { format: 'junit', path: '.team/junit.xml' } }) };
  for (const [path, content] of Object.entries(docs)) writeFileSync(join(options.root, path), content);
  writeFileSync(join(options.root, 'check.test.mjs'), "import test from 'node:test';test('AC-DESK-04 result',()=>{});");
  writeFileSync(join(options.workshopRoot, '.state/sessions/s.json'), JSON.stringify({ phase: 4, route: 'feature', phaseId: 'approved', project_path: options.root }));
  options.projects[0].approved = { phaseId: 'approved', files: Object.fromEntries(Object.entries(docs).map(([path, content]) => [path, createHash('sha256').update(content).digest('hex')])) };
  options.gate = { executable: process.execPath, cliScript: fileURLToPath(new URL('../fixtures/studio/gate-cli.mjs', import.meta.url)), image: 'sha256:' + 'a'.repeat(64) };
  options.runtimeAdapter = {
    inspectRuntime: async () => ({ available: true, authenticated: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] }),
    launch: async ({ packet, onSpawn }) => {
      onSpawn(process.pid);
      return { stopped: true, tokens: 5, result: { verdict: 'pass', edits: packet.role === 'coder' ? [{ path: 'result.txt', content: 'live result' }] : [], ...(packet.role === 'lead' ? { plan: [{ role: 'coder', difficulty: 'high', goal: 'build' }] } : {}) } };
    },
  };
  return options;
}
// Đợt A (review 22/12): khoá và phục hồi job.
export const fakeDocker = (dir, runCode) => {
  const down = join(dir, 'docker-down'), log = join(dir, 'docker-calls.txt'), cli = join(dir, 'docker-fake.mjs');
  writeFileSync(cli, `import {existsSync,appendFileSync} from 'node:fs';
const [command, sub] = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, command + ' ' + sub + '\\n');
if (existsSync(${JSON.stringify(down)})) { console.error('error during connect: daemon not running'); process.exit(command === 'run' ? 125 : 1); }
if (command === 'container' && sub === 'ls') { console.log(''); process.exit(0); }
if (command === 'container' && sub === 'rm') { console.error('Error response from daemon: No such container'); process.exit(1); }
process.exit(${runCode});`);
  return { cli, down, log };
};
export const toGate = async (flow, ctx) => {
  let step = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'build' }, ctx);
  step = await flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
  assert.equal(step.stage, 'gate', JSON.stringify(step));
  return step;
};
export const lockOf = (options) => join(options.stateDir, readdirSync(options.stateDir).find((name) => name.endsWith('.lock')));
// Đợt A, vòng review 2.
export const withTestCommand = (options, command) => {
  const text = JSON.stringify({ profile: 'node', test_cmd: command, results: { format: 'junit', path: '.team/junit.xml' } });
  writeFileSync(join(options.root, '.team/gate.config.json'), text);
  options.projects[0].approved.files['.team/gate.config.json'] = createHash('sha256').update(text).digest('hex');
};
// Docker giả chạy đúng chương trình bọc của Studio, chỉ thay /bin/sh và /project bằng shell và bản sao trên máy.
export const containerDocker = (dir) => {
  const cli = join(dir, 'docker-container.mjs');
  writeFileSync(cli, `import {spawnSync} from 'node:child_process';import {join} from 'node:path';
const args = process.argv.slice(2);
if (args[0] !== 'run') { console.log(''); process.exit(0); }
const root = args.find((a) => a.startsWith('type=bind,source=')).slice('type=bind,source='.length, -',target=/project'.length);
let program = args[args.indexOf('-e') + 1];
const shell = process.platform === 'win32' ? "spawnSync(" + JSON.stringify(join(process.env.SystemRoot, 'System32', 'cmd.exe')) + ",['/d','/s','/c'," : "spawnSync('/bin/sh',['-c',";
const replaced = program.replace("spawnSync('/bin/sh',['-c',", shell).replace("cwd:'/project'", 'cwd:' + JSON.stringify(root));
if (replaced === program || !replaced.includes(JSON.stringify(root))) process.exit(200);
const r = spawnSync(process.execPath, ['--input-type=module', '-e', replaced], { stdio: 'inherit', env: process.env });
process.exit(r.status ?? 200);`);
  return cli;
};
// Đợt D (review pha 5, 22/12): khoá mồ côi, PID tái sử dụng, ngắt sau QA, phiên chủ cũ.
export const { spawn } = await import('node:child_process');
export const { configureOperationLog } = await import('../../tools/studio/events.mjs');
export const { processIdentity } = await import('../../tools/studio/process-identity.mjs');
export const lockPath = (stateDir, root) => join(stateDir, createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex') + '.lock');
export const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
export const unrelatedProcess = (t) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  return child;
};
export const withLog = (t) => {
  const file = join(mkdtempSync(join(tmpdir(), 'studio-d-log-')), 'studio.log');
  configureOperationLog(file);
  t.mock.method(process.stderr, 'write', () => true);
  t.after(() => configureOperationLog(null));
  return () => (existsSync(file) ? readFileSync(file, 'utf8') : '');
};
// Đợt 22/12: Codex không cô lập được công cụ chỉ rời chuỗi dự phòng, không chặn dispatch, duyệt hay lập đề xuất.
export const isolationFailure = (options) => {
  const authDir = join(options.root, '..', 'codex-auth', 'codex'); mkdirSync(authDir, { recursive: true });
  writeFileSync(join(authDir, 'fixture-no-features'), '');
  options.runtimes = { codex: { executable: process.execPath, cliScript: fileURLToPath(new URL('../fixtures/studio/cli.mjs', import.meta.url)), authDir } };
};
export async function pendingHandoff() {
  const options = setup(), ctx = context();
  const stateDir = join(options.root, '..', 'intake');
  let launches = 0;
  const open = (id) => {
    const projects = [{ id, path: options.root }];
    const workflow = createWorkflow({ ...options, projects, runtimeAdapter: { launch: async () => { launches++; throw Error('unexpected launch'); } } });
    const intake = createIntake({ projects, workflow, stateDir, fixture: true, propose: async () => proposal });
    return (body) => intake.command({ ...body, projectId: id }, ctx);
  };
  const first = open('p');
  const spec = await first({ action: 'dispatch', goal: 'start' });
  const ready = await first({ action: 'approve', decision: 'approve', approvalId: spec.approvalId, revision: spec.revision });
  assert.equal(ready.status, 'approval_required');
  const lock = lockOf(options), saved = JSON.parse(readFileSync(lock, 'utf8'));
  const file = join(stateDir, readdirSync(stateDir).find((f) => f.endsWith('.intake')));
  return { open, ready, lock, saved, file, root: options.root, launches: () => launches };
}
