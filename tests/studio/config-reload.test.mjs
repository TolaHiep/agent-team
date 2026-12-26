// Sếp changes ~/.claude/settings.json or ~/.codex/config.toml while Studio is running. The real desktop server is used, with a
// home folder of its own and stand-ins for the two tools; nothing here goes over the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveDesktop } from '../../tools/studio/desktop.mjs';
import { configureOperationLog } from '../../tools/studio/events.mjs';
import { context, liveSetup, toGate } from './jobs-kit.mjs';
import { sessionOf } from './session.mjs';

const windows = { skip: process.platform !== 'win32' };
const python = ['Python314', 'Python313', 'Python312', 'Python311'].map((name) => join(homedir(), 'AppData/Local/Programs/Python', name)).find((dir) => existsSync(join(dir, 'python.exe')));
const sampleCli = new URL('../fixtures/studio/cli.mjs', import.meta.url).href;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, label = String(read)) {
  for (let i = 0; i < 600; i++) { const value = await read(); if (value) return value; await pause(30); }
  assert.fail('timeout: ' + label);
}
const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));

async function desktop(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'studio-reload-')), home = join(root, 'home'), bin = join(root, 'bin'), project = join(root, 'project'), log = join(root, 'calls.jsonl');
  const settings = join(home, '.claude', 'settings.json'), toml = join(home, '.codex', 'config.toml'), during = join(root, 'during.json');
  const scripts = ['@anthropic-ai/claude-code/cli.js', '@openai/codex/bin/codex.js'].map((path) => join(bin, 'node_modules', path));
  for (const path of [join(home, '.claude'), join(home, '.codex'), project, join(root, 'workshop'), ...scripts.map((script) => join(script, '..'))]) mkdirSync(path, { recursive: true });
  if (python) { mkdirSync(join(home, 'AppData/Local/Programs/Python'), { recursive: true }); symlinkSync(python, join(home, 'AppData/Local/Programs/Python/Python314'), 'junction'); }
  // Writes down what it was started with. `during` holds a file to write while a tool is being checked.
  for (const script of scripts) writeFileSync(script, `const fs = require('node:fs'), args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ tool: ${JSON.stringify(script.includes('codex') ? 'codex' : 'claude')}, args, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => /ANTHROPIC|STUDIO/.test(name))) }) + '\\n');
    if (args[0] === '--version' && fs.existsSync(${JSON.stringify(during)})) { const { file, text } = JSON.parse(fs.readFileSync(${JSON.stringify(during)}, 'utf8')); fs.writeFileSync(file, text); fs.unlinkSync(${JSON.stringify(during)}); }
    import(${JSON.stringify(sampleCli)});`);
  const text = { claude: (n) => JSON.stringify({ model: 'claude-model-' + n, env: { ANTHROPIC_BASE_URL: `https://claude-${n}.test/v1`, ANTHROPIC_AUTH_TOKEN: 'fixture-secret-claude-' + n } }),
    codex: (n) => `model = "codex-model-${n}"\nmodel_provider = "mine"\n[model_providers.mine]\nbase_url = "https://codex-${n}.test/v1"\nexperimental_bearer_token = "fixture-secret-codex-${n}"\n` };
  const file = { claude: settings, codex: toml };
  const write = (tool, n) => writeFileSync(file[tool], typeof n === 'number' ? text[tool](n) : n);
  write('claude', 1); write('codex', 1);
  const saved = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, PATH: process.env.PATH };
  Object.assign(process.env, { USERPROFILE: home, HOME: home, PATH: [bin, join(process.env.SystemRoot ?? '', 'System32')].join(';') });
  let written = ''; t.mock.method(process.stderr, 'write', (line) => { written += line; return true; });
  const stateDir = join(root, 'state');
  const host = await serveDesktop({ stateDir, port: 0, rateLimit: 5000, findGate: async () => ({}), workshopRoot: join(root, 'workshop'), picker: async ({ nonce }) => ({ nonce, path: project }), ...options });
  t.after(async () => { await host.close(); configureOperationLog(null); Object.assign(process.env, saved); });
  const headers = { origin: host.app.origin, 'content-type': 'application/json' }, answers = [];
  const ask = async (path, body) => { const response = await fetch(host.app.origin + path, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }); if (!headers.Cookie) Object.assign(headers, await sessionOf(response)); const answer = await response.text(); answers.push(answer);
    return JSON.parse(answer); };
  await ask('/api/bootstrap', host.app.bootstrap);
  const { project: { id } } = await ask('/api/projects/select', { mode: 'open' });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
  return { ask, calls, write, id,
    during: (tool, n) => writeFileSync(during, JSON.stringify({ file: file[tool], text: text[tool](n) })),
    check: (runtime) => ask('/api/commands', { action: 'check-connection', runtime, requestId: randomUUID() }),
    page: async (runtime) => (await ask('/api/connections')).connections.find((item) => item.runtime === runtime),
    // One question to Reviewer, who asks Claude Code and, when its quota is spent, Codex. The answer, and what the tools were started with.
    async turn(words = 'Xem giúp em') {
      const before = calls().length, message = await ask('/api/chat', { projectId: id, clientMessageId: randomUUID(), text: '@reviewer ' + words });
      const reply = await until(async () => (await ask('/api/chat?projectId=' + id)).messages.find((m) => m.replyTo === message.messageId && ['done', 'failed'].includes(m.state)), 'reply');
      return { reply, runs: calls().slice(before).filter(({ args }) => args.includes('--model')) };
    },
    // What was written down anywhere but in the environment of the tools.
    traces: () => [...answers, written, ...calls().map(({ args }) => args.join(' ')), ...[stateDir, project, join(root, 'workshop')].flatMap(walk).map((path) => readFileSync(path, 'utf8'))] };
}
// Which configuration a run was started with, one number for each of address, key and model.
function used({ tool, args, env }) {
  const model = args[args.indexOf('--model') + 1];
  const [address, key] = tool === 'claude' ? [env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN] : [args.find((arg) => arg.startsWith('model_providers.studio.base_url=')), env.STUDIO_PROVIDER_KEY];
  return [tool, ...[address, key, model].map((value) => /-(\d)(?:\.test|$)/.exec(value ?? '')?.[1])];
}

test('AC-STU-06 AC-DESK-02 a changed address, key and model of Claude Code hold from the next run on, without opening Studio again', windows, async (t) => {
  const s = await desktop(t);
  assert.deepEqual((await s.page('claude')).models, [{ id: 'claude-model-1' }]);
  assert.deepEqual((await s.turn()).runs.map(used), [['claude', '1', '1', '1']]);
  s.write('claude', 2);
  // The page was read a moment ago, but that answer is about the old configuration.
  assert.deepEqual((await s.page('claude')).models, [{ id: 'claude-model-2' }]);
  s.write('claude', 3);
  assert.deepEqual((await s.turn()).runs.map(used), [['claude', '3', '3', '3']]);
  s.write('claude', 4);
  assert.deepEqual((await s.check('claude')).models, [{ id: 'claude-model-4' }]);
  for (const text of s.traces()) assert.doesNotMatch(text, /fixture-secret|claude-\d\.test/);
});

test('AC-STU-06 AC-FAIL-01 Codex taking over uses the configuration of now, although it was checked seconds ago with the old one', windows, async (t) => {
  const s = await desktop(t);
  assert.equal((await s.check('codex')).error, undefined);
  s.write('codex', 2);
  const { reply, runs } = await s.turn('fail:quota:claude');
  assert.equal(reply.state, 'done', JSON.stringify(reply));
  assert.deepEqual(runs.map(used), [['claude', '1', '1', '1'], ['codex', '2', '2', '2']]);
  for (const text of s.traces()) assert.doesNotMatch(text, /fixture-secret/);
});

test('AC-STU-06 a run keeps the configuration it was checked with when the file changes in between', windows, async (t) => {
  const s = await desktop(t);
  await s.page('claude');
  s.during('claude', 2);
  assert.deepEqual((await s.turn()).runs.map(used), [['claude', '1', '1', '1']]);
  assert.deepEqual((await s.turn()).runs.map(used), [['claude', '2', '2', '2']]);
});

test('AC-STU-04 AC-DESK-02 a file that is broken or half written stops the tool with cli_config_invalid, and a repaired one works after a check', windows, async (t) => {
  const s = await desktop(t);
  for (const [tool, half] of [['claude', '{"model": "claude-model-1", "env": {'], ['codex', 'model = "codex-model-1"\nmodel_provider = "mine"\n[model_prov']]) {
    assert.equal((await s.check(tool)).error, undefined, tool);
    for (const text of ['', half]) { s.write(tool, text); assert.equal((await s.check(tool)).error, 'cli_config_invalid', tool); }
    if (tool === 'claude') { const { reply, runs } = await s.turn(); assert.deepEqual([reply.state, reply.reason, runs], ['failed', 'cli_config_invalid', []]); }
    s.write(tool, 2);
    const repaired = await s.check(tool);
    assert.deepEqual([repaired.error, repaired.models], [undefined, [{ id: tool + '-model-2' }]]);
  }
  assert.deepEqual((await s.turn()).runs.map(used), [['claude', '2', '2', '2']]);
});

test('AC-STU-04 AC-FAIL-02 an answer that stopped because the API cannot be reached says whose address it was', windows, async (t) => {
  const { reply } = await (await desktop(t)).turn('fail:unavailable:claude');
  assert.deepEqual([reply.state, reply.reason, reply.runtime], ['failed', 'api_unreachable', 'claude']);
});

test('AC-DESK-02 AC-FAIL-04 the sandbox of Codex is tried again for a new configuration and not for an unchanged one', windows, async (t) => {
  const s = await desktop(t), tried = () => s.calls().filter(({ args }) => args[0] === 'sandbox').length;
  await s.check('codex');
  const first = tried(); assert.ok(first > 0);
  await s.check('codex'); assert.equal(tried(), first);
  s.write('codex', 2);
  assert.equal((await s.check('codex')).error, undefined); assert.equal(tried(), first + 1);
});

test('AC-DESK-01 AC-DESK-02 a load that failed when Studio opened is made up for by the next check', windows, async (t) => {
  let ready = false;
  const s = await desktop(t, { load: async () => { if (!ready) throw new Error('config_unavailable'); return { runtimes: { claude: { configError: 'cli_config_invalid' }, codex: {}, agy: {} } }; } });
  assert.equal((await s.page('claude')).error, 'config_unavailable');
  ready = true;
  assert.equal((await s.check('claude')).error, 'cli_config_invalid');
  assert.equal((await s.check('codex')).error, 'missing_cli');
});

test('AC-UAT-01 Docker is looked for again by a check', windows, async (t) => {
  let looked = 0;
  const s = await desktop(t, { findGate: async () => { looked++; return {}; } });
  await s.page('claude');
  const before = looked; assert.ok(before > 0);
  await s.check('claude');
  await until(() => looked > before, 'Docker was looked for');
});

test('AC-UAT-01 AC-STU-04 Docker that was missing when Studio opened is found when the gate is approved', async () => {
  const options = liveSetup(), found = options.gate, gate = {}, asked = [];
  const flow = (await import('../../tools/studio/workflow.mjs')).createWorkflow({ ...options, gate, reload: { runtimes() {}, gate() { asked.push('gate'); if (asked.length > 1) Object.assign(gate, found); } } });
  const ctx = context(), approve = (step) => flow.command({ action: 'approve', projectId: 'p', approvalId: step.approvalId, decision: 'approve' }, ctx);
  const missing = await approve(await toGate(flow, ctx));
  assert.deepEqual([missing.error, asked.length], ['permission_denied', 1]);
  assert.match(missing.help, /Docker Desktop/); assert.doesNotMatch(missing.help, /mở lại Studio/);
  const again = await flow.command({ action: 'resume', projectId: 'p', runId: (await flow.command({ action: 'status', projectId: 'p' }, ctx)).runId }, ctx);
  const done = await approve(again);
  assert.notEqual(done.error, 'permission_denied', JSON.stringify(done)); assert.equal(asked.length, 2);
});
