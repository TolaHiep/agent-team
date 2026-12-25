import test from 'node:test';
test('AC-DESK-02 AC-STU-05 startup checks AGY login status and keeps the verified model list', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const authDir = join(mkdtempSync(join(tmpdir(), 'studio-agy-status-')), 'agy');
  mkdirSync(authDir);
  const catalog = [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }];
  const result = await inspectRuntime('agy', { executable: process.execPath, cliScript: fixture, authDir, verified: true, catalog });
  assert.equal(result.available, true);
  assert.equal(result.authenticated, true);
  assert.equal(result.quota, null);
  assert.equal(result.catalog[0].id, 'sample');
});
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
const fixture = fileURLToPath(
  new URL('../fixtures/studio/cli.mjs', import.meta.url),
);
test('AC-STU-03 AC-STU-09 three adapters pass stdin, never shell, normalize result', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  for (const runtime of ['agy', 'claude', 'codex']) {
    const result = await launch({
      runtime,
      fixture: true,
      executable: process.execPath,
      fixtureScript: fixture,
      cwd: tmpdir(),
      model: 'sample',
      packet: { goal: 'hello' },
    });
    assert.equal(result.result.verdict, 'pass');
    assert.deepEqual(result.result.edits, []);
  }
});
test('AC-STU-04 errors and timeout are safe; missing isolation fails closed', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  assert.equal(
    (await launch({ runtime: 'agy', cwd: tmpdir(), model: 'x', packet: {} }))
      .error,
    'permission_denied',
  );
  for (const [goal, error] of [
    ['quota', 'quota_exhausted'],
    ['login', 'login_required'],
    ['bad', 'stream_error'],
    ['slow', 'timeout'],
  ]) {
    const result = await launch({
      runtime: 'codex',
      fixture: true,
      executable: process.execPath,
      fixtureScript: fixture,
      cwd: tmpdir(),
      model: 'sample',
      packet: { goal },
      timeoutMs: goal === 'slow' ? 100 : 3000,
    });
    assert.equal(result.error, error);
  }
});

test('AC-STU-03 AC-STU-09 live argument path reads AGY help on stderr and supports each CLI entrypoint', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'studio-cli-help-'));
  for (const runtime of ['agy', 'claude', 'codex']) {
    const cwd = join(directory, runtime);
    mkdirSync(cwd);
    const result = await launch({
      runtime,
      executable: process.execPath,
      cliScript: fixture,
      cwd,
      model: 'sample',
      packet: { goal: 'hello', role: 'reviewer' },
    });
    assert.equal(result.result?.verdict, 'pass', JSON.stringify(result));
  }
});

test('AC-STU-02 AC-STU-08 only validated CLI envelopes supply evidence', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  for (const [runtime, expected] of [['agy', 'sample-agy'], ['claude', 'sample-claude'], ['codex', 'sample-codex']]) {
    const run = (goal) => launch({
      runtime,
      executable: process.execPath,
      cliScript: fixture,
      cwd: tmpdir(),
      model: 'requested-only',
      packet: { goal },
    });
    const measured = await run('reported-metadata');
    assert.equal(measured.tokens, 17);
    assert.equal(measured.actualModel, expected);
    for (const goal of ['invalid-metadata', 'invented-metadata']) {
      const result = await run(goal);
      assert.equal(result.result?.verdict, 'pass');
      assert.equal(result.tokens, undefined);
      assert.equal(result.actualModel, undefined);
    }
  }
});

test('AC-STU-05 AC-DESK-02 AGY lists authenticated TSV IDs and names within configured permission', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const authDir = join(mkdtempSync(join(tmpdir(), 'studio-agy-models-')), 'agy');
  mkdirSync(authDir);
  const result = await inspectRuntime('agy', { executable: process.execPath, cliScript: fixture, authDir, allowedModels: ['sample-light'] });
  assert.equal(result.authenticated, true);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.models, [{ id: 'sample-light', name: 'AGY Fast' }]);
  assert.equal(result.catalog[0].description, undefined);
  assert.equal(result.catalog[0].efforts, undefined);
});

// Đợt D: N5 phân loại stderr, bảo mật #6 khoá công cụ Codex.
test('AC-STU-04 N5 stderr paths and unrelated words never classify a crash as login or quota', async () => {
  const { runProcess } = await import('../../tools/studio/adapters.mjs');
  const fail = (message, runtime) => runProcess({ executable: process.execPath, args: ['-e', `console.error(${JSON.stringify(message)});process.exit(1)`],
    env: { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '' }, runtime });
  for (const message of ['Error: Cannot find module C:\\Users\\me\\.agent-studio\\control\\auth\\claude\\cli.js',
    'TypeError: x is undefined\n    at file:///home/me/.agent-studio/control/auth/codex/login.mjs:3:1',
    'OAuth helper crashed: unexpected token', 'author field missing in package.json', 'Error at C:\\quota\\rate-limit\\run.js:1']) {
    assert.equal((await fail(message, 'claude')).error, 'stream_error', message);
  }
  for (const [message, runtime] of [['Not logged in · Please run /login', 'claude'], ['Invalid API key · Please run /login', 'claude'],
    ['Error: not logged in. Run `codex login`.', 'codex'], ['401 Unauthorized: token expired', 'agy']]) {
    assert.equal((await fail(message, runtime)).error, 'login_required', message);
  }
  // AC-FAIL-05: stderr is not a structured field, so quota wording there never lets Studio change the runtime.
  for (const message of ['429 Too Many Requests', 'You exceeded your current quota', 'rate limit reached'])
    assert.equal((await fail(message, 'codex')).error, 'stream_error', message);
});

test('AC-STU-09 security #6 Codex runs only with every tool feature verified off, otherwise fails closed', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  const { writeFileSync } = await import('node:fs');
  const run = (cwd) => launch({ runtime: 'codex', executable: process.execPath, cliScript: fixture, cwd, model: 'sample', packet: { goal: 'hello', role: 'reviewer' } });
  const ok = join(mkdtempSync(join(tmpdir(), 'studio-codex-tools-')), 'codex'); mkdirSync(ok);
  // The fixture CLI refuses to answer unless shell_tool, unified_exec, view_image, apps and web search are disabled.
  assert.equal((await run(ok)).result?.verdict, 'pass');
  // AC-FAIL-04: unified_exec is the only leftover accepted, because the read-only sandbox contains it.
  for (const [marker, error] of [['fixture-forced-unified-exec', undefined], ['fixture-forced-shell-tool', 'tool_isolation_unavailable'],
    ['fixture-forced-guardian', 'tool_isolation_unavailable'], ['fixture-no-agents-setting', 'tool_isolation_unavailable'],
    ['fixture-no-features', 'tool_isolation_unavailable'], ['fixture-no-sandbox', 'tool_isolation_unavailable'],
    ['fixture-sandbox-open', 'tool_isolation_unavailable'],
    ...(process.platform === 'win32' ? [['fixture-no-mxc', 'tool_isolation_unavailable']] : []), ['fixture-sandbox-network', 'tool_isolation_unavailable']]) {
    const cwd = join(mkdtempSync(join(tmpdir(), 'studio-codex-tools-')), 'codex'); mkdirSync(cwd);
    writeFileSync(join(cwd, marker), '');
    assert.equal((await run(cwd)).error, error, marker);
  }
});

test('AC-DESK-02 security #6 connection check reports a Codex whose tools cannot all be disabled', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const { writeFileSync } = await import('node:fs');
  const catalog = [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }];
  const check = (authDir) => inspectRuntime('codex', { executable: process.execPath, cliScript: fixture, authDir, verified: true, catalog });
  const marked = (marker) => {
    const dir = join(mkdtempSync(join(tmpdir(), 'studio-codex-inspect-')), 'codex'); mkdirSync(dir);
    writeFileSync(join(dir, marker), '');
    return check(dir);
  };
  // AC-FAIL-04: a leftover unified_exec keeps Codex usable and is published as a warning.
  const residual = await marked('fixture-forced-unified-exec');
  assert.equal(residual.error, undefined, JSON.stringify(residual));
  assert.equal(residual.available, true);
  assert.deepEqual(residual.isolation, { residual: ['unified_exec'] });
  assert.equal(residual.warning, 'codex_unified_exec');
  for (const [marker, reason] of [['fixture-forced-shell-tool', /shell_tool/], ['fixture-sandbox-open', /ghi tệp/], ['fixture-sandbox-network', /mạng/], ['fixture-no-sandbox', /Không kiểm được/]]) {
    const refused = await marked(marker);
    assert.equal(refused.error, 'tool_isolation_unavailable', marker);
    assert.equal(refused.available, false);
    assert.match(refused.help, reason);
    for (const scope of ['ổ khác', '~/.claude', 'AppData', 'vùng trạng thái Studio']) assert.ok(refused.help.includes(scope), scope);
  }
  // The default fixture stays isolatable so UAT keeps running the full flow.
  const isolated = join(mkdtempSync(join(tmpdir(), 'studio-codex-inspect-')), 'codex'); mkdirSync(isolated);
  const ok = await check(isolated);
  assert.equal(ok.error, undefined, JSON.stringify(ok));
  assert.equal(ok.available, true);
  assert.deepEqual(ok.isolation, { residual: [] });
  assert.equal(ok.warning, undefined);
});

test('AC-STU-04 R2 failed CLIs are classified from their JSON stdout error, never from paths', async () => {
  const { runProcess } = await import('../../tools/studio/adapters.mjs');
  const fail = (stdout, runtime) => runProcess({ executable: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(stdout)});process.exit(1)`],
    env: { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '' }, runtime });
  const claude = (result, status = 429) => JSON.stringify({ type: 'result', is_error: true, api_error_status: status, result });
  const codex = (message) => JSON.stringify({ type: 'thread.started' }) + '\n' + JSON.stringify({ type: 'error', message }) + '\n';
  for (const [stdout, runtime, expected] of [
    [claude('Invalid API key · Please run /login', 401), 'claude', 'login_required'],
    [claude("You've hit your weekly limit · resets Mon 12:00am"), 'claude', 'quota_exhausted'],
    [claude('Failed to read C:\\Users\\me\\.agent-studio\\control\\auth\\claude\\x.json', null), 'claude', 'stream_error'],
    [JSON.stringify({ type: 'result', is_error: false, result: 'not logged in is the topic of this answer' }), 'claude', 'stream_error'],
    [codex('unexpected status 401 Unauthorized: token expired'), 'codex', 'login_required'],
    [codex('Quota exceeded. Check your plan and billing details.'), 'codex', 'quota_exhausted'],
    [codex('stream disconnected: /home/me/.codex/auth/login.json'), 'codex', 'stream_error'],
    [JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'please run codex login' } }), 'codex', 'stream_error'],
  ]) assert.equal((await fail(stdout, runtime)).error, expected, stdout);
});

test('AC-DESK-02 the connection names the alias next to the real model', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const authDir = join(mkdtempSync(join(tmpdir(), 'studio-alias-')), 'claude'); mkdirSync(authDir);
  const inspect = (allowedModels) => inspectRuntime('claude', { executable: process.execPath, cliScript: fixture, authDir, managedByCli: true, model: 'gpt-6.9-demo[1m]', modelAlias: 'sonnet', allowedModels });
  const found = await inspect(['gpt-6.9-demo[1m]']);
  assert.deepEqual([found.error, found.available, found.authenticated, found.models], [undefined, true, true, [{ id: 'gpt-6.9-demo[1m]', name: 'sonnet' }]]);
  assert.equal((await inspect(['other'])).error, 'model_catalog_required');
});

test('AC-STU-03 AGY gets its packet on stdin, without a --print that would take the next flag as the prompt', async () => {
  const { launch } = await import('../../tools/studio/adapters.mjs');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'studio-agy-args-')), cliScript = join(dir, 'agy.mjs');
  writeFileSync(cliScript, `import { readFileSync, writeFileSync } from 'node:fs';
    if (process.argv.includes('--help')) { console.error('--settings --sandbox --mode --disable-slash-commands'); process.exit(); }
    writeFileSync('seen.json', JSON.stringify({ args: process.argv.slice(2), stdin: readFileSync(0, 'utf8') }));
    console.log(JSON.stringify({ status: 'SUCCESS', response: '{"verdict":"pass","edits":[]}' }));`);
  assert.equal((await launch({ runtime: 'agy', executable: process.execPath, cliScript, cwd: dir, model: 'sample', packet: { goal: 'hello' } })).result?.verdict, 'pass');
  const { args, stdin } = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8'));
  assert.deepEqual(args.filter((arg) => ['--print', '-p', '--prompt'].includes(arg.split('=')[0])), []);
  assert.equal(JSON.parse(stdin).goal, 'hello');
  assert.ok(args.includes('--sandbox') && args.includes('--disable-slash-commands'));
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]).permissions.deny.length, 6);
});

test('AC-FAIL-04 Antigravity is reported with a warning about its web search, also before signing in, and not when it is missing', async () => {
  const { inspectRuntime } = await import('../../tools/studio/adapters.mjs');
  const authDir = join(mkdtempSync(join(tmpdir(), 'studio-agy-web-')), 'agy'); mkdirSync(authDir);
  const inspect = (runtime, more) => inspectRuntime(runtime, { executable: process.execPath, cliScript: fixture, authDir, ...more });
  const found = await inspect('agy'); assert.deepEqual([found.available, found.warning], [true, 'agy_web_search']);
  assert.equal((await inspect('claude')).warning, undefined);
  assert.equal((await inspect('agy', { executable: 'agy.cmd' })).warning, undefined);
});
