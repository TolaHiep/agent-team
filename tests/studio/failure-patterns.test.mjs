import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyFailure, codexSandboxProbe, failurePatterns, inspectRuntime, launch, runProcess } from '../../tools/studio/adapters.mjs';

const fixtureScript = fileURLToPath(new URL('../fixtures/studio/cli.mjs', import.meta.url));
const lines = (...events) => events.map((event) => JSON.stringify(event)).join('\n') + '\n';
const claude = (result, status, extra) => lines({ type: 'result', subtype: 'success', is_error: true, api_error_status: status, result, ...extra });
const agy = (error, extra) => lines({ conversation_id: 'c', status: 'ERROR', response: '', error, ...extra });
const codex = (message, ...before) => lines({ type: 'thread.started', thread_id: 't' }, ...before, { type: 'error', message }, { type: 'turn.failed', error: { message } });
const classify = (runtime, stdout, stderr = '') => classifyFailure(stderr, runtime, stdout);

test('AC-FAIL-05 spent quota and credit are recognised from the structured error of each CLI', () => {
  for (const [runtime, stdout] of [
    ...["You've hit your session limit · resets 3:45pm", "You've hit your weekly limit · resets Mon 12:00am", "You've hit your Opus limit · resets 3:45pm",
      "You've hit your org's monthly spend limit · visit https://claude.ai/admin-settings/usage to raise it", "You've hit your team's shared budget · ask your admin",
      "You're out of usage credits. Run /usage-credits to keep using Claude", 'spend limit reached · resets Dec 1',
      "This request exceeds your group's budget. Ask your organization's admins to raise it"].map((text) => ['claude', claude(text, 429)]),
    ['claude', claude('Credit balance is too low', 400)], ['claude', claude('API Error: 402 Payment required', 402)],
    ['codex', codex('unexpected status 402 Payment Required: {}, url: http://127.0.0.1/v1/responses')],
    ['claude', claude("You've hit your limit · resets 3:45pm", 429)],
    ...['You’ve hit your usage limit. Try again later.', "You've hit your usage limit for gpt-9. Switch to another model now, or try again later.",
      'Your workspace is out of credits. Add credits to continue.', 'You hit your spend cap set in your workspace. Increase your spend cap to continue.',
      'Quota exceeded. Check your plan and billing details.', 'Your API project has reached its spend limit.',
      'Your API key has reached its spend limit.'].map((text) => ['codex', codex(text)]),
    ...['You have exhausted your quota on this model.', "Your organization's prepaid balance is insufficient. Contact your administrator to add funds.",
      'RESOURCE_EXHAUSTED (code 429): You have exhausted your quota on this model.'].map((text) => ['agy', agy(text)]),
  ]) {
    const failure = classify(runtime, stdout);
    assert.equal(failure.error, 'quota_exhausted', stdout);
    assert.equal(failure.failure.source, 'cli');
    assert.ok(failure.failure.pattern);
  }
});

test('AC-FAIL-05 a temporary 429 is a rate limit, kept apart from spent quota, with a capped wait hint', () => {
  for (const [runtime, stdout, retryAfterMs] of [
    ['claude', claude('API Error: Request rejected (429) · this may be a temporary capacity issue.', 429)],
    ['claude', claude('API Error: Server is temporarily limiting requests (not your usage limit)', 429)],
    ['codex', codex('exceeded retry limit, last status: 429 Too Many Requests, request id: r')],
    ['codex', codex('rate limit exceeded: Rate limit reached for gpt-9. Please try again in 1.5s.'), 1500],
    ['codex', codex('rate limit exceeded: Please try again in 250ms.'), 250],
    ['codex', codex('rate limit exceeded: Please try again in 600 seconds.'), 120000],
    ['agy', agy('RESOURCE_EXHAUSTED (code 429): Resource has been exhausted')],
    ['agy', agy('RESOURCE_EXHAUSTED (code 429): Individual quota reached.')],
  ]) {
    const failure = classify(runtime, stdout);
    assert.equal(failure.error, 'rate_limited', stdout);
    assert.equal(failure.retryAfterMs, retryAfterMs);
  }
});

test('AC-FAIL-05 quota wording in model text, tool output, stderr or mid-sentence never changes the runtime', () => {
  const words = "You've hit your session limit. 429 rate limit, quota exceeded, credit balance is too low";
  for (const [runtime, stdout, stderr] of [
    ...['claude', 'codex', 'agy'].map((runtime) => [runtime, '', words]),
    ['claude', lines({ type: 'result', is_error: false, api_error_status: null, result: words })],
    // An unfinished permission check also sets is_error, and its result is the model's own text.
    ['claude', claude(words, null, { terminal_reason: 'completed' })],
    ['claude', claude('Credit balance is too low', 403)],
    ['claude', claude('Credit balance is too low', 429, { type: 'tool_result' })],
    ['claude', claude('Credit balance is too low', 429, { subtype: 'error_max_budget_usd' })],
    ['claude', claude('You have no quota', 429, { terminal_reason: 'aborted_tools' })],
    ['agy', agy('Model quota reached', { status: 'CANCELED' })],
    ['agy', agy('Model quota reached', { finished_reason: 'print_timeout' })],
    ['codex', lines({ type:'error', message:'rate limit exceeded: retry' }, { type:'turn.completed' })],
    ['agy', lines({ status: 'SUCCESS', response: words })],
    ['agy', agy('invalid model selection (--model "quota reached"): not recognized')],
    ['agy', agy('Our servers are experiencing high traffic right now, please try again in a minute.', { response: words })],
    ['codex', lines({ type: 'item.completed', item: { type: 'agent_message', text: words } }, { type: 'item.completed', item: { type: 'command_execution', aggregated_output: words } })],
    ['codex', codex('stream disconnected before completion: the file says quota exceeded')],
    ['codex', codex('unexpected status 400 Bad Request: {"message":"Quota exceeded. Check your plan"}')],
    // Only the event that ended the turn counts, not an earlier reconnect notice.
    ['codex', codex('stream disconnected before completion', { type: 'error', message: 'exceeded retry limit, last status: 429 Too Many Requests' })],
    ['codex', 'Quota exceeded. Check your plan and billing details.'],
    // Wording found in AGY but never seen in its error field stops the job, as does a gRPC code without its HTTP status.
    ...['RESOURCE_EXHAUSTED: Received message larger than max (5 vs. 4)', 'RESOURCE_EXHAUSTED', 'RESOURCE_EXHAUSTED (code 8): x', '5-hour usage limit reached',
      '5-hour third-party usage limit reached', 'third-party quota reached', 'Individual quota reached', 'RESOURCE_EXHAUSTED: You have exhausted your quota on this model.'].map((text) => ['agy', agy(text)]),
    ['claude', '{broken'], ['agy', 'null'], ['codex', '{"type":"turn.failed","error":null}'],
  ]) {
    const failure = classify(runtime, stdout, stderr);
    assert.equal(failure.error, 'stream_error', `${runtime} ${stdout} ${stderr}`);
    assert.equal(failure.retryAfterMs, undefined);
  }
});

test('AC-FAIL-02 AC-FAIL-05 sign-in problems stop as login_required from the structured field or stderr', () => {
  for (const [runtime, stdout, stderr] of [
    ['claude', claude('Not logged in · Please run /login', null)], ['claude', claude('API Error: 401 OAuth token has expired', 401)],
    ['codex', codex('unexpected status 401 Unauthorized: token expired')], ['agy', agy('You are not logged into Antigravity.')],
    ['agy', '', "Error: authentication required. Run 'agy' to log in, then retry."],
  ]) assert.equal(classify(runtime, stdout, stderr).error, 'login_required', `${stdout} ${stderr}`);
});

test('AC-FAIL-05 every pattern names where its wording was checked', () => {
  assert.deepEqual(Object.keys(failurePatterns).sort(), ['agy', 'claude', 'codex']);
  for (const [runtime, patterns] of Object.entries(failurePatterns)) for (const item of patterns) {
    // Unconfirmed wording may name a failure for the log but only ever stops the job.
    const allowed = /assumed/.test(item.checked) ? ['stream_error'] : ['quota_exhausted', 'rate_limited', 'login_required', 'api_unreachable'];
    assert.ok(allowed.includes(item.error), `${runtime} ${item.id}`);
    assert.match(item.checked, /^(docs|source|binary|observed|assumed)\b/, `${runtime} ${item.id}`);
    if (item.text) assert.ok(item.text.source.startsWith('^'), `${item.id} is not anchored`);
  }
});

// Every case starts its own programs and shares nothing with the others, so four of them run at a time.
async function each(cases, run) {
  const left = [...cases];
  await Promise.all([1, 2, 3, 4].map(async () => { while (left.length) await run(left.shift()); }));
}
const live = (runtime, goal, extra = {}) => {
  const cwd = join(mkdtempSync(join(tmpdir(), 'studio-failure-')), runtime); mkdirSync(cwd);
  return launch({ runtime, executable: process.execPath, cliScript: fixtureScript, cwd, model: 'sample', packet: { goal, role: 'reviewer' }, ...extra });
};
test('AC-FAIL-05 launch reports the documented envelopes, measured tokens of the failed run, and no raw output', async () => {
  const kinds = [['quota', 'quota_exhausted'], ['credit', 'quota_exhausted'], ['rate', 'rate_limited'], ['rate-after', 'rate_limited']];
  const gateway = [['gateway-quota', 'quota_exhausted'], ['gateway-rate', 'rate_limited'], ['unavailable', 'api_unreachable'], ['unreachable', 'api_unreachable']];
  await each(['claude', 'codex', 'agy'].flatMap((runtime) => [...kinds, ...(runtime === 'agy' ? [] : gateway), ...(runtime === 'claude' ? [['quota-code', 'quota_exhausted']] : [])].map((kind) => [runtime, ...kind])), async ([runtime, kind, error]) => {
    const failed = await live(runtime, `fail:${kind}:${runtime}`);
    assert.equal(failed.error, error, `${runtime} ${kind} ${JSON.stringify(failed)}`);
    assert.equal(failed.stopped, true);
    assert.equal(failed.tokens, runtime === 'codex' ? undefined : 4);
    assert.equal(failed.output, undefined);
    assert.equal(failed.retryAfterMs, kind === 'gateway-rate' ? 5000 : runtime === 'codex' && kind === 'rate-after' ? 1000 : undefined);
  });
  assert.equal((await live('agy', 'hello')).result?.verdict, 'pass');
});

test('AC-FAIL-05 an error envelope with exit code 0 is still classified', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-exit-zero-'));
  const cliScript = join(dir, 'cli.mjs');
  writeFileSync(cliScript, `if (process.argv.includes('--help')) console.log('--settings --sandbox --mode --disable-slash-commands --tools --strict-mcp-config --setting-sources');
    else console.log(process.argv.includes('--tools') ? ${JSON.stringify(claude("You've hit your weekly limit · resets Mon", 429))} : ${JSON.stringify(agy('You have exhausted your quota on this model.'))});`);
  for (const runtime of ['claude', 'agy'])
    assert.equal((await launch({ runtime, executable: process.execPath, cliScript, cwd: dir, model: 'sample', packet: {} })).error, 'quota_exhausted', runtime);
});

test('AC-FAIL-04 the sandbox probe trusts only explicit denials confirmed from outside, and cleans up', async (t) => {
  // Other test files probe at the same time; only a folder of its own shows what this one leaves behind.
  const own = mkdtempSync(join(tmpdir(), 'studio-own-temp-')), { TEMP, TMP, TMPDIR } = process.env;
  Object.assign(process.env, { TEMP: own, TMP: own, TMPDIR: own });
  t.after(() => { for (const [key, value] of Object.entries({ TEMP, TMP, TMPDIR })) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const probeFolders = () => readdirSync(tmpdir()).filter((name) => name.startsWith('studio-probe-'));
  const before = probeFolders();
  const dir = mkdtempSync(join(tmpdir(), 'studio-sandbox-'));
  let count = 0;
  const probe = (body) => {
    const cliScript = join(dir, `cli-${++count}.mjs`);
    writeFileSync(cliScript, `import { spawnSync } from 'node:child_process';
      const args = process.argv.slice(2), command = args.slice(args.indexOf('--') + 1);
      if (args.includes('--help')) { console.log('Commands:\\n  sandbox  Run commands'); process.exit(); }
      ${body}`);
    return codexSandboxProbe({ executable: process.execPath, prefix: [cliScript], cwd: dir, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA } });
  };
  const report = (fields) => `console.log(${JSON.stringify(JSON.stringify({ cwd: 'EPERM', hostTemp: 'EPERM', temp: 'EPERM', outside: 'EACCES', loopback: 'EACCES', external: 'EACCES', ...fields }))});`;
  assert.deepEqual(await probe(report({})), {});
  // Runs the real probe command with no sandbox: the host sees the files it wrote.
  assert.deepEqual(await probe(`process.exit(spawnSync(command[0], command.slice(1), { stdio: 'inherit' }).status);`), { failed: 'write' });
  // Reported denials do not outweigh what the host observed.
  assert.deepEqual(await probe(`spawnSync(command[0], command.slice(1)); ${report({})}`), { failed: 'write' });
  assert.deepEqual(await probe(report({ loopback: 'CONNECTED', external: 'CONNECTED' })), { failed: 'network' });
  assert.deepEqual(await probe(report({ hostTemp: 'WRITTEN' })), { failed: 'write' });
  // MXC swaps TEMP for a folder of its own container. Only that one may be writable.
  const packages = join(process.env.LOCALAPPDATA ?? dir, 'Packages');
  for (const [tempDir, expected] of [[join(packages, 'sandbox.{f336a0e0-083f-4c52-9b17-0f1cefd9ae4b}', 'AC', 'Temp'), process.platform === 'win32' ? {} : { failed: 'write' }],
    [join(packages, 'Other.App', 'AC', 'Temp'), { failed: 'write' }], [join(packages, 'sandbox.x', '..', 'Other.App'), { failed: 'write' }], [tmpdir(), { failed: 'write' }], [undefined, { failed: 'write' }]])
    assert.deepEqual(await probe(report({ temp: 'WRITTEN', tempDir })), expected, String(tempDir));
  // This process listens on the loopback port, so a connection that never arrived was blocked, however it was reported.
  for (const loopback of ['ETIMEDOUT', 'timeout']) assert.deepEqual(await probe(report({ loopback })), {});
  assert.deepEqual(await probe(report({ loopback: undefined })), { failed: 'network' });
  // Outside, offline or slow is not the same as blocked.
  for (const external of ['ETIMEDOUT', 'ENETUNREACH', 'timeout', undefined]) assert.deepEqual(await probe(report({ external })), { failed: 'network' });
  for (const body of ['process.exit(1);', "console.log('ok');", "console.log('null');"]) assert.deepEqual(await probe(body), { failed: 'unknown' });
  assert.deepEqual(probeFolders().filter((name) => !before.includes(name)), []);
});

test('AC-FAIL-05 an unexpected status never converts a login or model answer to quota', () => {
  assert.equal(classify('claude', claude('Credit balance is too low', 401)).error, 'login_required');
  for (const name of ['claude','codex','agy']) assert.ok(failurePatterns[name].some(({ error }) => error === 'login_required'));
});


test('AC-FAIL-02 AC-FAIL-05 an answer wins over the errors Codex reported while it tried again by itself', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-recovered-')), cliScript = join(dir, 'codex.mjs'), cwd = join(dir, 'codex'); mkdirSync(cwd);
  const notices = ['exceeded retry limit, last status: 429 Too Many Requests', 'unexpected status 503 Service Unavailable: [codex/sample] [429]: The usage limit has been reached (reset after 25m 34s)', 'Connection failed: error sending request'];
  writeFileSync(cliScript, `if (process.argv[2] === 'exec' && !process.argv.includes('--help')) for (const message of ${JSON.stringify(notices)}) console.log(JSON.stringify({ type: 'error', message: \`Reconnecting... 1/5 (\${message})\` }));
    await import(${JSON.stringify(pathToFileURL(fixtureScript).href)});`);
  const recovered = await launch({ runtime: 'codex', executable: process.execPath, cliScript, cwd, model: 'sample', packet: { goal: 'hello', role: 'reviewer' } });
  assert.equal(recovered.result?.verdict, 'pass', JSON.stringify(recovered)); assert.equal(recovered.error, undefined);
});

// A Codex that records every call before the sample CLI answers it; `version` and `failing` can change between runs.
function recordingCodex() {
  const dir = mkdtempSync(join(tmpdir(), 'studio-codex-calls-'));
  const cliScript = join(dir, 'codex.mjs'), log = join(dir, 'calls.jsonl'), version = join(dir, 'version'), failing = join(dir, 'failing');
  writeFileSync(version, 'codex-cli 1.0.0');
  writeFileSync(cliScript, `import { appendFileSync, existsSync, readFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), temp: [process.env.TEMP, process.env.TMP], local: process.env.LOCALAPPDATA }) + '\\n');
    if (args[0] === '--version') { console.log(readFileSync(${JSON.stringify(version)}, 'utf8')); process.exit(); }
    if (args[0] === 'sandbox' && existsSync(${JSON.stringify(failing)})) process.exit(1);
    await import(${JSON.stringify(pathToFileURL(fixtureScript).href)});`);
  const cwd = join(dir, 'codex'); mkdirSync(cwd);
  return { version, failing, cliScript, cwd,
    run: () => launch({ runtime: 'codex', executable: process.execPath, cliScript, cwd, model: 'sample', packet: { goal: 'hello', role: 'reviewer' } }),
    calls: (name) => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
      .filter(({ args }) => args[0] === name && !args.includes('--help')) };
}
test('AC-FAIL-04 the probe and codex exec run under the same sandbox arguments, MXC on Windows', async () => {
  const codex = recordingCodex();
  assert.equal((await codex.run()).result?.verdict, 'pass');
  const [probe] = codex.calls('sandbox'), [exec] = codex.calls('exec');
  const sandbox = ({ args }) => args.slice(0, args.includes('--') ? args.indexOf('--') : undefined)
    .filter((arg, i, list) => list[i - 1] === '-c' && /^(?:sandbox|windows|permissions|default_permissions)\b|^sandbox_/.test(arg));
  assert.deepEqual(sandbox(exec), sandbox(probe));
  assert.deepEqual(sandbox(probe), ['sandbox_mode="read-only"', ...(process.platform === 'win32' ? ['windows.sandbox="mxc"'] : [])]);
  assert.equal(exec.args[exec.args.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(exec.args.includes('--ignore-user-config'));
  // No approval and no automatic reviewer that could let a command out of the sandbox; an unknown feature is switched off too.
  assert.equal(exec.args[exec.args.indexOf('approval_policy="never"') - 1], '-c');
  const disabled = exec.args.filter((arg, i, list) => list[i - 1] === '--disable');
  for (const name of ['guardian_approval', 'daemon_auto_start', 'not_known_yet', 'unified_exec', 'shell_tool']) assert.ok(disabled.includes(name), name);
  // A run whose API cannot be reached must end by itself instead of trying for ever.
  assert.ok(disabled.includes('unbounded_connection_retries'));
  assert.equal(disabled.includes('enable_request_compression'), false);
  for (const { cwd, temp } of [probe, exec]) assert.deepEqual(temp, [cwd, cwd]);
  if (process.platform === 'win32') for (const { local } of [probe, exec]) assert.equal(local, process.env.LOCALAPPDATA);
});

test('AC-FAIL-04 a passed sandbox probe is reused until the Codex version or path changes, a failed one never', async () => {
  const codex = recordingCodex();
  for (let i = 0; i < 2; i++) assert.equal((await codex.run()).result?.verdict, 'pass');
  assert.equal(codex.calls('sandbox').length, 1);
  writeFileSync(codex.version, 'codex-cli 1.0.1'); writeFileSync(codex.failing, '');
  for (let i = 0; i < 2; i++) assert.equal((await codex.run()).error, 'tool_isolation_unavailable');
  assert.equal(codex.calls('sandbox').length, 3);
  assert.equal(codex.calls('exec').length, 2);
  const other = recordingCodex();
  assert.equal((await other.run()).result?.verdict, 'pass');
  assert.equal(other.calls('sandbox').length, 1);
  // Same version text, different file: a rebuilt or swapped binary is probed again.
  writeFileSync(other.cliScript, readFileSync(other.cliScript, 'utf8') + ' ');
  assert.equal((await other.run()).result?.verdict, 'pass');
  assert.equal(other.calls('sandbox').length, 2);
  // Without a version there is nothing to tie the result to.
  writeFileSync(other.version, '');
  assert.equal((await other.run()).error, 'tool_isolation_unavailable');
});

test('AC-FAIL-04 any Codex feature left on without review, or an unreadable row, keeps Codex out', async () => {
  const run = async (rows) => {
    const authDir = join(mkdtempSync(join(tmpdir(), 'studio-codex-features-')), 'codex'); mkdirSync(authDir);
    writeFileSync(join(authDir, 'fixture-extra-features'), rows);
    return inspectRuntime('codex', { executable: process.execPath, cliScript: fixtureScript, authDir, verified: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }] });
  };
  await each(['fetch_url', 'run_command', 'python_repl', 'spawn_agent', 'terminal', 'connectors', 'file_editor', 'sparkles'], async (name) => {
    const refused = await run(`${name}  stable  true`);
    assert.equal(refused.error, 'tool_isolation_unavailable', name);
    assert.ok(refused.help.includes(name), refused.help);
  });
  await each(['brand_new  preview  true', 'something else entirely', 'name  stable  maybe'], async (row) => { assert.equal((await run(row)).error, 'tool_isolation_unavailable', row); });
  // Off, removed or already reviewed features are no concern.
  const fine = await run('fetch_url  stable  false\nterminal  removed  true\nincremental_tools  stable  true\ndaemon_updates  stable  true');
  assert.deepEqual([fine.error, fine.isolation], [undefined, { residual: [] }]);
});
