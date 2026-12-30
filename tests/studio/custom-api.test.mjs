// Claude Code and Codex with an address and a key of their own, as the configuration on this computer sets them. The tools
// are stand-ins that write down what they were started with; nothing here goes over the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyFailure, inspectRuntime, launch } from '../../tools/studio/adapters.mjs';
import { readClaudeConfig, readCodexConfig } from '../../tools/studio/local-config.mjs';
import { createStudioServer } from '../../tools/studio/server.mjs';
import { sessionOf } from './session.mjs';

const sampleCli = pathToFileURL(fileURLToPath(new URL('../fixtures/studio/cli.mjs', import.meta.url))).href;
const secrets = ['fixture-secret-claude', 'fixture-secret-header', 'fixture-secret-codex', 'fixture-secret-team'];
const addresses = { claude: 'https://claude-gateway.test/anthropic/v1', codex: 'http://127.0.0.1:9/v1' };

// Both tools configured as a user would, `signedIn` false: `auth status` and `login status` say no.
async function tools({ signedIn = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-custom-api-')), calls = join(dir, 'calls.jsonl'), cliScript = join(dir, 'cli.mjs');
  writeFileSync(cliScript, `import { appendFileSync } from 'node:fs';
    const args = process.argv.slice(2), env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /ANTHROPIC|OPENAI|STUDIO/.test(name)));
    appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, env }) + '\\n');
    if (${!signedIn} && !args.includes('--help') && ['auth', 'login'].includes(args[0])) process.exit(1);
    await import(${JSON.stringify(sampleCli)});`);
  const settings = join(dir, 'settings.json'), toml = join(dir, 'config.toml');
  writeFileSync(settings, JSON.stringify({ model: 'sample', env: { ANTHROPIC_BASE_URL: addresses.claude, ANTHROPIC_AUTH_TOKEN: secrets[0], ANTHROPIC_CUSTOM_HEADERS: 'X-Key: ' + secrets[1] } }));
  writeFileSync(toml, `model = "sample"\nmodel_provider = "mine"\n[model_providers.mine]\nbase_url = "${addresses.codex}"\nexperimental_bearer_token = "${secrets[2]}"\nhttp_headers = { "X-Team" = "${secrets[3]}" }\n`);
  const runtimes = { claude: readClaudeConfig(settings), codex: await readCodexConfig(toml), agy: {} };
  for (const runtime of Object.keys(runtimes)) { const authDir = join(dir, 'auth', runtime); mkdirSync(authDir, { recursive: true }); Object.assign(runtimes[runtime], { executable: process.execPath, cliScript, authDir }); }
  Object.assign(runtimes.agy, { cliScript: fileURLToPath(sampleCli) });
  return { dir, runtimes, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []) };
}
const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));

test('AC-STU-06 AC-DESK-02 each tool runs at its own address with its own key, which is in its environment and nowhere on the command line', async () => {
  const { runtimes, calls } = await tools();
  for (const runtime of ['claude', 'codex']) {
    const done = await launch({ runtime, ...runtimes[runtime], cwd: runtimes[runtime].authDir, model: 'sample', packet: { goal: 'hello', role: 'reviewer' } });
    assert.equal(done.result?.verdict, 'pass', JSON.stringify(done));
  }
  const runs = calls().filter(({ args }) => args.includes('--model')), [claude, codex] = runs; assert.equal(runs.length, 2);
  assert.deepEqual(claude.env, { ANTHROPIC_BASE_URL: addresses.claude, ANTHROPIC_AUTH_TOKEN: secrets[0], ANTHROPIC_CUSTOM_HEADERS: 'X-Key: ' + secrets[1] });
  assert.deepEqual(codex.env, { STUDIO_PROVIDER_KEY: secrets[2], STUDIO_HEADER_0: secrets[3] });
  for (const setting of ['model_provider="studio"', `model_providers.studio.base_url="${addresses.codex}"`, 'model_providers.studio.env_key="STUDIO_PROVIDER_KEY"', 'model_providers.studio.env_http_headers={"X-Team"="STUDIO_HEADER_0"}'])
    assert.equal(codex.args[codex.args.indexOf(setting) - 1], '-c', setting);
  assert.ok(codex.args.includes('--ignore-user-config'));
  // A command the model runs would inherit the key otherwise (seen with codex-cli 0.177.4).
  assert.equal(codex.args[codex.args.indexOf('shell_environment_policy.exclude=["STUDIO_*"]') - 1], '-c');
  for (const { args } of calls()) assert.doesNotMatch(args.join(' '), /fixture-secret/);
});

test('AC-STU-06 AC-BUD-01 a run asks for the pinned model only, and Codex may not start helper agents, which would choose another one', async () => {
  const { runtimes, calls } = await tools();
  for (const runtime of ['claude', 'codex']) await launch({ runtime, ...runtimes[runtime], cwd: runtimes[runtime].authDir, model: 'pinned-model', packet: { goal: 'hello', role: 'reviewer' } });
  const [claude, codex] = calls().filter(({ args }) => args.includes('--model')).map(({ args }) => args);
  for (const args of [claude, codex]) assert.deepEqual(args.filter((arg, i) => args[i - 1] === '--model'), ['pinned-model']);
  assert.equal(claude.includes('--fallback-model'), false);
  // Seen with codex-cli 0.177.4: only this setting takes spawn_agent away, --disable multi_agent does not.
  for (const setting of ['agents.enabled=false', 'tools.experimental_request_user_input.enabled=false']) assert.equal(codex[codex.indexOf(setting) - 1], '-c', setting);
  // The check before the run is made with the same settings, so a Codex that does not know them is left out.
  assert.ok(calls().some(({ args }) => args[0] === 'features' && args.includes('agents.enabled=false')));
});

test('AC-DESK-02 a tool with an address and a key of its own needs no sign-in; without them the sign-in decides', async () => {
  const { runtimes } = await tools();
  for (const runtime of ['claude', 'codex']) {
    const found = await inspectRuntime(runtime, runtimes[runtime]);
    assert.deepEqual([found.error, found.available, found.authenticated, found.customApi, found.models], [undefined, true, true, true, [{ id: 'sample' }]], runtime);
    const account = await inspectRuntime(runtime, { ...runtimes[runtime], customApi: false });
    assert.deepEqual([account.error, account.authenticated, account.customApi], ['login_required', false, false], runtime);
  }
  const broken = await inspectRuntime('claude', { ...runtimes.claude, configError: 'cli_config_invalid' });
  assert.deepEqual([broken.error, broken.available], ['cli_config_invalid', false]);
});

test('AC-STU-06 AC-DESK-05 no key or header value reaches an API answer, an event, a checkpoint or a log, while work runs and when it fails', async (t) => {
  let written = ''; t.mock.method(process.stderr, 'write', (text) => { written += text; return true; });
  const { dir, runtimes, calls } = await tools(), project = join(dir, 'project'), stateDir = join(dir, 'state'), workshopRoot = join(dir, 'workshop');
  for (const path of [project, workshopRoot]) mkdirSync(path);
  const app = createStudioServer({ desktop: true, approval: 'step', stateDir, workshopRoot, runtimes, picker: async ({ nonce }) => ({ nonce, path: project }) });
  await app.listen(0); t.after(() => app.close());
  const headers = { origin: app.origin, 'content-type': 'application/json' }, answers = [];
  const ask = async (path, body) => { const response = await fetch(app.origin + path, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }); if (!headers.Cookie) Object.assign(headers, await sessionOf(response)); const text = await response.text(); answers.push(text); return JSON.parse(text); };
  await ask('/api/bootstrap', app.bootstrap);
  const { project: { id } } = await ask('/api/projects/select', { mode: 'open' });
  const command = (body) => ask('/api/commands', { projectId: id, requestId: crypto.randomUUID(), ...body });
  assert.deepEqual((await ask('/api/connections')).connections.map(({ customApi, error }) => [customApi, error]), [[false, undefined], [true, undefined], [true, undefined]]);
  for (const goal of ['Thêm kết quả', 'fail:unavailable:claude']) {
    let job = await command({ action: 'dispatch', goal });
    for (const stage of ['spec', undefined]) { assert.deepEqual([job.status, job.stage], ['approval_required', stage], JSON.stringify(job)); job = await command({ action: 'approve', decision: 'approve', taskId: job.taskId, approvalId: job.approvalId, revision: job.revision }); }
    await ask('/api/job?projectId=' + id); await ask('/api/snapshot?projectId=' + id); await ask('/api/chat?projectId=' + id);
    if (goal.startsWith('fail')) assert.equal(job.error, 'api_unreachable', JSON.stringify(job));
    else { assert.equal(job.stage, 'gate', JSON.stringify(job)); assert.equal((await command({ action: 'approve', decision: 'reject', taskId: job.taskId, approvalId: job.approvalId, revision: job.revision })).status, 'rejected'); }
  }
  assert.ok(calls().some(({ env }) => env.ANTHROPIC_AUTH_TOKEN === secrets[0]), 'the tools did get the key');
  const files = [stateDir, workshopRoot, project].flatMap(walk); assert.ok(files.some((file) => file.endsWith('.lock')) && files.some((file) => file.endsWith('studio.log')) && files.some((file) => file.endsWith('.jsonl')));
  for (const text of [...answers, written, ...files.map((file) => readFileSync(file, 'utf8'))]) assert.doesNotMatch(text, /fixture-secret|gateway\.test/);
});

test('AC-FAIL-02 a key the API refuses is a matter of the configuration, not of signing in', async () => {
  const { runtimes } = await tools();
  for (const runtime of ['claude', 'codex']) {
    const run = (config) => launch({ runtime, ...config, cwd: config.authDir, model: 'sample', packet: { goal: 'fail:refused:' + runtime, role: 'reviewer' } });
    assert.equal((await run(runtimes[runtime])).error, 'cli_config_invalid', runtime);
    assert.equal((await run({ ...runtimes[runtime], customApi: false })).error, 'login_required', runtime);
  }
});

const lines = (...events) => events.map((event) => JSON.stringify(event)).join('\n') + '\n';
const claude = (result, status, extra) => lines({ type: 'result', subtype: 'success', is_error: true, api_error_status: status, terminal_reason: 'api_error', result, ...extra });
const codex = (message) => lines({ type: 'error', message }, { type: 'turn.failed', error: { message } });
const tail = '. This is a server-side issue, usually temporary — try again in a moment. If it persists, check your inference gateway (localhost:20128).';
const spent = '[codex/gpt-6.3-astra] [429]: The usage limit has been reached (reset after 25m 34s)', resting = (wait) => `[a/b/c:free] [429]: Too many requests${wait}`;
const codexUrl = ', url: http://localhost:20128/v1/responses', unavailable = 'unexpected status 503 Service Unavailable: ';

test('AC-FAIL-01 AC-FAIL-05 a limit a gateway hides in a 503 is recognised from the error field of Claude Code and Codex', () => {
  for (const [runtime, stdout, error, retryAfterMs] of [
    ['claude', claude('API Error: 503 ' + spent + tail, 503), 'quota_exhausted'], ['codex', codex(unavailable + spent + codexUrl), 'quota_exhausted'],
    ...[[' (reset after 45s)', 45000], [' (reset after 1m 5s)', 65000], [' (reset after 1h 2s)', 120000], [' (reset after 25m 34s)', 120000], ['', undefined], [' (reset after soon)', undefined]].flatMap(([wait, ms]) =>
      [['claude', claude('API Error: 503 ' + resting(wait) + tail, 503), 'rate_limited', ms], ['codex', codex(unavailable + resting(wait) + codexUrl), 'rate_limited', ms]]),
  ]) {
    const found = classifyFailure('', runtime, stdout);
    assert.deepEqual([found.error, found.retryAfterMs, found.failure.source], [error, retryAfterMs, 'cli'], stdout);
  }
});

test('AC-FAIL-01 AC-FAIL-05 a 429 of Claude Code is spent quota only when the API gave it such a code, else a limit that passes', () => {
  const text = 'API Error: Request rejected (429) · You exceeded your current quota';
  for (const type of ['insufficient_quota', 'usage_limit_reached']) assert.equal(classifyFailure('', 'claude', claude(text, 429, { api_error_type: type })).error, 'quota_exhausted', type);
  for (const type of ['rate_limit_error', 'rate_limit_exceeded', 'quota', undefined]) assert.equal(classifyFailure('', 'claude', claude(text, 429, { api_error_type: type })).error, 'rate_limited', String(type));
  // The code means nothing next to another status.
  assert.equal(classifyFailure('', 'claude', claude('API Error: 403 x', 403, { api_error_type: 'insufficient_quota' })).error, 'stream_error');
});

test('AC-FAIL-05 the same words anywhere but in the 503 error of the API never wait or change the tool', () => {
  for (const [runtime, stdout] of [
    // The answer of the model, also when the CLI ended with an error for another reason.
    ['claude', lines({ type: 'result', is_error: false, api_error_status: null, result: 'API Error: 503 ' + spent })],
    ['claude', claude('API Error: 503 ' + spent, null, { terminal_reason: 'completed' })], ['claude', claude('API Error: 503 ' + spent, 503, { terminal_reason: 'aborted_tools' })],
    ['codex', lines({ type: 'item.completed', item: { type: 'agent_message', text: unavailable + spent } })],
    ['codex', lines({ type: 'item.completed', item: { type: 'agent_message', text: unavailable + spent } }, { type: 'turn.failed', error: { message: 'stream disconnected before completion' } })],
    // Another status, or the words in the middle of something else.
    ...[400, 403, 500, 502].flatMap((status) => [['claude', claude(`API Error: ${status} ${spent}`, status)], ['claude', claude('API Error: 503 ' + spent, status)], ['codex', codex(`unexpected status ${status} X: ${spent}`)]]),
    ['claude', claude('API Error: 500 upstream says: Credit balance is too low', 500)], ['claude', claude('Credit balance is too low', 503)], ['claude', claude("You've hit your session limit", 529)],
    ['claude', claude('API Error: 503 The file says ' + spent, 503)], ['codex', codex(unavailable + 'The file says ' + spent)], ['codex', codex('The file says ' + unavailable + spent)],
    ['claude', claude('API Error: 503 ' + spent.replace('[429]', '[500]'), 503)],
  ]) assert.ok(['stream_error', 'api_unreachable'].includes(classifyFailure('', runtime, stdout).error), stdout);
  assert.equal(classifyFailure(unavailable + spent, 'codex', '').error, 'stream_error');
});

test('AC-FAIL-02 an API that cannot be reached or answers with a server error has a name of its own and stops', () => {
  for (const [runtime, stdout] of [
    ['claude', claude("API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)", null, { api_error: 'connection_failed' })],
    ['claude', claude("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", null, { api_error: 'connection_failed' })],
    ...[500, 502, 503, 504, 529].flatMap((status) => [['claude', claude(`API Error: ${status} upstream down` + tail, status)], ['codex', codex(`unexpected status ${status} X: upstream down${codexUrl}`)]]),
    ['codex', codex('Connection failed: error sending request')], ['codex', codex('exceeded retry limit, last status: 503 Service Unavailable')],
  ]) assert.equal(classifyFailure('', runtime, stdout).error, 'api_unreachable', stdout);
});
