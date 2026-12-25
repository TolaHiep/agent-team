import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectRuntime, launch } from '../../tools/studio/adapters.mjs';

function cliFixture(loggedIn = true) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-cli-review-'));
  const home = join(dir, 'user'); mkdirSync(home);
  const authDir = join(dir, 'isolated'); mkdirSync(authDir);
  const cliScript = join(dir, 'cli.mjs');
  writeFileSync(cliScript, `
    import { writeFileSync, readFileSync } from 'node:fs';
    import { join } from 'node:path';
    const args = process.argv.slice(2);
    if (args.includes('--help')) console.log('--tools --no-session-persistence --strict-mcp-config --setting-sources --settings --disable-slash-commands auth status --json --list-models');
    else if (args.includes('--version')) console.log('fixture 1');
    else if (args[0] === 'auth') console.log(JSON.stringify({loggedIn:${loggedIn}, authMethod:'claude.ai', apiProvider:'firstParty'}));
    else if (args.includes('--list-models')) console.log('[{"id":"sample","description":"flagship coding","efforts":["high"]}]');
    else {
      writeFileSync(join(process.cwd(), 'observed.json'), JSON.stringify({args, env:process.env}));
      readFileSync(0, 'utf8');
      console.log(JSON.stringify({ result: '\u0060\u0060\u0060json\\n{"verdict":"pass","edits":[]}\\n\u0060\u0060\u0060' }));
    }
  `);
  return { dir, home, config: { executable: process.execPath, cliScript, authDir,
    authEnv: { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), NODE_OPTIONS: '--bad', ANTHROPIC_AUTH_TOKEN: 'fixture-token' },
    allowedModels: ['sample'] } };
}

test('AC-DESK-02 Claude false loggedIn JSON cannot become an authenticated connection', async () => {
  const { config } = cliFixture(false);
  const result = await inspectRuntime('claude', config);
  assert.equal(result.authenticated, false);
  assert.equal(result.error, 'login_required');
});

test('AC-STU-03 AC-STU-07 Claude reuses user auth location with tools and hooks disabled and accepts fenced JSON', async () => {
  const { config, home } = cliFixture();
  const checked = await inspectRuntime('claude', config);
  assert.equal(checked.authenticated, true);
  const result = await launch({ runtime: 'claude', ...config, cwd: config.authDir, model: 'sample', packet: { goal: 'fixture' } });
  const observed = JSON.parse(readFileSync(join(config.authDir, 'observed.json'), 'utf8'));
  assert.equal(observed.env.HOME, home);
  assert.equal(observed.env.CLAUDE_CONFIG_DIR, join(home, '.claude'));
  assert.equal(observed.env.ANTHROPIC_AUTH_TOKEN, 'fixture-token');
  assert.equal(observed.env.NODE_OPTIONS, undefined);
  assert.equal(observed.args[observed.args.indexOf('--setting-sources') + 1], '');
  assert.equal(observed.args[observed.args.indexOf('--tools') + 1], '');
  assert.ok(observed.args.includes('--no-session-persistence'));
  // AC-FAIL-05: ten built-in retries would outlast the run timeout and hide a 429 behind "timeout".
  assert.equal(observed.env.CLAUDE_CODE_MAX_RETRIES, '2');
  assert.deepEqual(JSON.parse(observed.args[observed.args.indexOf('--settings') + 1]), { disableAllHooks: true });
  assert.equal(result.result?.verdict, 'pass');
});

test('AC-DESK-02 Claude reads only approved user settings environment and keeps the source intact', async () => {
  const { readClaudeConfig } = await import('../../tools/studio/local-config.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'studio-claude-config-'));
  const file = join(dir, 'settings.json');
  const source = JSON.stringify({ model: 'sample', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:3456', ANTHROPIC_AUTH_TOKEN: 'fixture-token', NODE_OPTIONS: '--bad' }, hooks: { Stop: ['untrusted'] }, apiKeyHelper: 'untrusted' });
  writeFileSync(file, source);
  const config = readClaudeConfig(file, {});
  assert.equal(config.customApi, true);
  assert.equal(config.model, 'sample');
  assert.deepEqual(config.authEnv, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:3456', ANTHROPIC_AUTH_TOKEN: 'fixture-token' });
  for (const key of ['hooks', 'apiKeyHelper']) assert.equal(key in config, false);
  assert.equal(config.managedByCli, true);
  assert.equal(readFileSync(file, 'utf8'), source);
});

test('AC-STU-06 AC-FAIL-02 a Claude configuration that cannot be read stops Claude Code instead of using another account', async () => {
  const { readClaudeConfig } = await import('../../tools/studio/local-config.mjs');
  const file = join(mkdtempSync(join(tmpdir(), 'studio-config-invalid-')), 'settings.json');
  writeFileSync(file, '{broken');
  assert.equal(readClaudeConfig(file).configError, 'cli_config_invalid');
});

test('AC-STU-06 CLI configured model stays pinned after permission filtering', async () => {
  const { selectRoute } = await import('../../tools/studio/routing.mjs');
  const config = { verified: true, managedByCli: true, model: 'pinned', catalog: [{ id: 'pinned' }, { id: 'other', description: 'flagship coding', efforts: ['high'] }], allowedModels: ['pinned', 'other'] };
  const task = { id: 'T', role: 'coder', difficulty: 'high', risk: 'high', context: 'short' };
  const selection = await selectRoute({ runtime: 'claude', config, task });
  assert.equal(selection.model, 'pinned');
  await assert.rejects(selectRoute({ runtime: 'claude', config: { ...config, allowedModels: ['other'] }, task }));
});
