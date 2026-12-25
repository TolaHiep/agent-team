import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('AC-DESK-02 a catalog verified before is read back for its own runtime only', async () => {
  const { loadVerifiedModels } = await import('../../tools/studio/local-config.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'studio-models-'));
  assert.deepEqual(loadVerifiedModels(dir), {});
  const agy = { verified: true, catalog: [{ id: 'sample', description: 'flagship coding', efforts: ['high'] }], allowedModels: ['sample'] };
  writeFileSync(join(dir, 'verified-models.json'), JSON.stringify({ agy }));
  assert.deepEqual(loadVerifiedModels(dir), { agy });
});

const codexFile = (text) => { const file = join(mkdtempSync(join(tmpdir(), 'studio-config-')), 'config.toml'); writeFileSync(file, text); return file; };
const provider = (name, fields) => `model = "cx/demo[1m]"\nmodel_provider = "${name}"\n[model_providers."${name}"]\nname = "Any"\n${fields}\n`;
test('AC-DESK-02 AC-STU-06 the Codex provider in use is carried over whatever its name, its key and header values only in the environment', async () => {
  const { readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  const source = provider('my.gateway', `base_url = "https://gateway.test/v1"
wire_api = "responses"
env_key = "MY_KEY"
query_params = { "api-version" = "2026-01-01" }
http_headers = { "X-API-Key" = "fixture-secret-1", "Authorization" = "Bearer fixture-secret-2" }
env_http_headers = { "X-Team" = "MY_TEAM", "X-None" = "MY_NOTHING" }`) + '[model_providers.other]\nbase_url = "https://other.test/v1"\n[mcp_servers.x]\ncommand = "bad"\n';
  const file = codexFile(source), config = await readCodexConfig(file, { env: { MY_KEY: 'fixture-secret-3', MY_TEAM: 'fixture-secret-4' } });
  assert.deepEqual([config.model, config.allowedModels, config.customApi, config.managedByCli], ['cx/demo[1m]', ['cx/demo[1m]'], true, true]);
  assert.deepEqual(config.authEnv, { STUDIO_PROVIDER_KEY: 'fixture-secret-3', STUDIO_HEADER_0: 'fixture-secret-1', STUDIO_HEADER_1: 'Bearer fixture-secret-2', STUDIO_HEADER_2: 'fixture-secret-4' });
  assert.deepEqual(config.providerArgs.filter((_, i) => i % 2 === 0), Array(8).fill('-c'));
  assert.deepEqual(config.providerArgs.filter((_, i) => i % 2), ['model_provider="studio"', 'model_providers.studio.name="Studio"', 'model_providers.studio.base_url="https://gateway.test/v1"', 'model_providers.studio.wire_api="responses"',
    'model_providers.studio.requires_openai_auth=false', 'model_providers.studio.env_key="STUDIO_PROVIDER_KEY"',
    'model_providers.studio.env_http_headers={"X-API-Key"="STUDIO_HEADER_0","Authorization"="STUDIO_HEADER_1","X-Team"="STUDIO_HEADER_2"}', 'model_providers.studio.query_params={"api-version"="2026-01-01"}']);
  assert.doesNotMatch(JSON.stringify(config.providerArgs), /secret|MY_|other|mcp/);
  assert.equal(readFileSync(file, 'utf8'), source);
  // A key written into the file itself is a key like any other.
  const token = await readCodexConfig(codexFile(provider('p', 'base_url = "http://localhost:9/v1"\nexperimental_bearer_token = "fixture-secret-5"')), { env: {} });
  assert.deepEqual([token.customApi, token.authEnv], [true, { STUDIO_PROVIDER_KEY: 'fixture-secret-5' }]); assert.doesNotMatch(JSON.stringify(token.providerArgs), /secret/);
  // This provider uses the sign-in of Codex at an address of its own.
  const signedIn = await readCodexConfig(codexFile(provider('p', 'base_url = "https://gateway.test/v1"\nrequires_openai_auth = true')), { env: {} });
  assert.equal(signedIn.customApi, false); assert.ok(signedIn.providerArgs.includes('model_providers.studio.requires_openai_auth=true'));
});

test('AC-DESK-02 Codex without a provider of its own runs on its sign-in, at the address set for it', async () => {
  const { readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  for (const [text, args] of [['model = "sample"\n', []], ['model = "sample"\nmodel_provider = "openai"\n', []],
    ['model = "sample"\nopenai_base_url = "https://eu.test/v1"\n', ['-c', 'openai_base_url="https://eu.test/v1"']]]) {
    const config = await readCodexConfig(codexFile(text));
    assert.deepEqual([config.configError, config.model, config.customApi, config.providerArgs, config.authEnv], [undefined, 'sample', false, args, {}]);
  }
});

test('AC-STU-06 a Codex provider that cannot be carried over safely is refused, never run without its key or at another address', async () => {
  const { readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  const base = 'base_url = "https://gateway.test/v1"\n';
  for (const text of ['model = [', 'model_provider = "openai"\n', 'model = "m"\nmodel_provider = "missing"\n', 'model = "m"\nprofile = "x"\n[profiles.x]\nmodel = "other"\n', 'model = "m"\nopenai_base_url = "http://eu.test/v1"\n',
    ...['', 'base_url = "http://gateway.test/v1"', 'base_url = "https://user:fixture-secret@gateway.test/v1"', 'base_url = "https://gateway.test/v1?key=fixture-secret"', 'base_url = "ftp://127.0.0.1/v1"',
      base + 'env_key = "NOT_SET"', base + 'wire_api = "chat"', base + 'http_headers = { "Bad Name" = "x" }', base + 'http_headers = { "X" = "a\\nb" }', base + 'http_headers = { "X" = 7 }',
      // Values here would stand on the command line.
      base + 'query_params = { "subscription-key" = "fixture-secret" }', base + 'query_params = { "code" = "fixture-secret" }', base + 'query_params = { "v" = 7 }',
      base + 'query_params = { "team" = "sk-fixture1234567890" }', base + 'query_params = { "v" = "a1b2c3d4e5f6g7h8i9j0" }', base + 'query_params = { "a1b2c3d4e5f6g7h8i9j0" = "1" }',
      // A key that comes from a program or from AWS is not carried over.
      base + '[model_providers.p.auth]\ncommand = "x"', base + '[model_providers.p.aws]\nprofile = "x"'].map((fields) => provider('p', fields))])
    assert.deepEqual(await readCodexConfig(codexFile(text), { env: {} }), { managedByCli: true, configError: 'cli_config_invalid' }, text);
  assert.equal((await readCodexConfig(join(tmpdir(), 'studio-no-such', 'config.toml'))).configError, 'cli_config_invalid');
});

test('AC-DESK-02 AC-STU-06 Claude keeps any https address, and http only on this computer, exactly as it is written', async () => {
  const { readClaudeConfig } = await import('../../tools/studio/local-config.mjs');
  const read = (env) => { const file = join(mkdtempSync(join(tmpdir(), 'studio-claude-url-')), 'settings.json'); writeFileSync(file, JSON.stringify({ model: 'sample', env })); return readClaudeConfig(file); };
  for (const url of ['https://gateway.test', 'https://gateway.test:8443/anthropic/v1', 'http://localhost:20128/v1', 'http://127.0.0.1:3456/', 'http://[::1]:3456/v1/']) {
    const config = read({ ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'fixture-secret' });
    assert.deepEqual([config.configError, config.customApi, config.authEnv.ANTHROPIC_BASE_URL], [undefined, true, url], url);
  }
  for (const url of ['http://gateway.test/v1', 'http://192.168.1.5:3456', 'http://localhost.gateway.test', 'https://user:pass@gateway.test', 'http://localhost@gateway.test', 'https://user@gateway.test', 'https://gateway.test/?key=x', 'file:///c:/x', 'gateway.test', 'https://gateway.test\nx', 7])
    assert.deepEqual(read({ ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'fixture-secret' }), { managedByCli: true, configError: 'cli_config_invalid' }, String(url));
  // Another way to sign in, or another provider, is not carried over: the run would go out with the wrong account.
  const settings = (value) => { const file = join(mkdtempSync(join(tmpdir(), 'studio-claude-other-')), 'settings.json'); writeFileSync(file, JSON.stringify({ model: 'sample', ...value })); return readClaudeConfig(file); };
  for (const value of [{ apiKeyHelper: 'x' }, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fixture-secret' } }, { env: { CLAUDE_CODE_USE_BEDROCK: true, ANTHROPIC_BASE_URL: 'https://gateway.test', ANTHROPIC_AUTH_TOKEN: 'fixture-secret' } }, ...['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_GATEWAY_AUTH'].map((name) => ({ env: { [name]: '1' } }))])
    assert.equal(settings(value).configError, 'cli_config_invalid', JSON.stringify(value));
  for (const value of [{ apiKeyHelper: '' }, { apiKeyHelper: 'x', env: { ANTHROPIC_API_KEY: 'fixture-secret' } }, { env: { CLAUDE_CODE_USE_BEDROCK: '0' } }, { env: { CLAUDE_CODE_USE_VERTEX: 'false' } }, { env: { CLAUDE_CODE_USE_FOUNDRY: '' } }]) assert.equal(settings(value).configError, undefined, JSON.stringify(value));
  for (const headers of ['X-A: a\0b', 7, ['X: y'], { X: 'y' }]) assert.equal(read({ ANTHROPIC_CUSTOM_HEADERS: headers }).configError, 'cli_config_invalid', JSON.stringify(headers));
  // A key that cannot be passed on is no reason to go out with another one.
  assert.equal(read({ ANTHROPIC_BASE_URL: 'https://gateway.test', ANTHROPIC_API_KEY: 'a\nb' }).configError, 'cli_config_invalid');
  // Without an address and a key of its own the account decides.
  for (const env of [{}, { ANTHROPIC_API_KEY: 'fixture-secret' }, { ANTHROPIC_BASE_URL: 'https://gateway.test' }]) assert.equal(read(env).customApi, false);
});

// The shape of a real ~/.claude/settings.json with an API of its own; every value is made up.
const claudeSettings = (model, env = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), 'studio-claude-alias-')), 'settings.json');
  writeFileSync(file, JSON.stringify({ ...(model ? { model } : {}), env: { ANTHROPIC_BASE_URL: 'http://localhost:20128/v1', ANTHROPIC_AUTH_TOKEN: 'fixture-token',
    ANTHROPIC_DEFAULT_FABLE_MODEL: 'cc/claude-fable-9[1m]', ANTHROPIC_DEFAULT_OPUS_MODEL: 'cc/claude-opus-9[1m]', ANTHROPIC_DEFAULT_SONNET_MODEL: 'gpt-6.9-demo[1m]',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'cc/claude-haiku-9', ...env }, permissions: {}, hooks: {} }));
  return file;
};
test('AC-STU-06 a key inside the path of an address is refused for both tools, ordinary paths are not', async () => {
  const { readClaudeConfig, readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  const errors = async (path) => {
    const url = 'https://gateway.test' + path, settings = join(mkdtempSync(join(tmpdir(), 'studio-url-key-')), 'settings.json');
    writeFileSync(settings, JSON.stringify({ model: 'sample', env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'fixture-secret' } }));
    return [readClaudeConfig(settings).configError, (await readCodexConfig(codexFile(provider('p', `base_url = "${url}"`)))).configError, (await readCodexConfig(codexFile(`model = "m"\nopenai_base_url = "${url}"\n`))).configError];
  };
  for (const path of ['', '/', '/v1', '/v1/', '/api/v1', '/openai/v1', '/anthropic', '/compatible-mode/v1', '/api/paas/v4', '/v1beta/openai', '/openai/deployments/gpt-4o-mini-2024-07-18', '/v1/projects/my-team-gateway-prod-2026/openai', '/v1/accounts/123456789012/openai'])
    assert.deepEqual(await errors(path), [undefined, undefined, undefined], path);
  for (const path of ['/sk-fixture1234567890/v1', '/v1/ghp_a1B2c3D4e5F6g7H8i9J0', '/a1b2c3d4e5f6g7h8i9j0/v1', '/proxy/Zx9Kq2Lm8Np4Rt6Vw1Ys/v1', '/550e8400-e29b-41d4-a716-446655440000/v1', '/api_key=fixture12/v1', '/x%2Fa1b2c3d4e5f6g7h8i9j0', '/%73k-fixture1234567890', '/%zz',
    // The account of a gateway looks the same as a key.
    '/v1/0123456789abcdef0123456789abcdef/gateway/openai'])
    assert.deepEqual(await errors(path), Array(3).fill('cli_config_invalid'), path);
});

test('AC-DESK-02 AC-STU-06 a Claude model alias is resolved through its own variable and both names are kept', async () => {
  const { readClaudeConfig } = await import('../../tools/studio/local-config.mjs');
  for (const [model, env, expected, alias] of [
    ['sonnet', {}, 'gpt-6.9-demo[1m]', 'sonnet'], ['sonnet[1m]', {}, 'gpt-6.9-demo[1m]', 'sonnet[1m]'], ['opus', {}, 'cc/claude-opus-9[1m]', 'opus'], ['best', {}, 'cc/claude-opus-9[1m]', 'best'],
    ['haiku', {}, 'cc/claude-haiku-9', 'haiku'], ['fable', {}, 'cc/claude-fable-9[1m]', 'fable'], ['opusplan', {}, 'gpt-6.9-demo[1m]', 'opusplan'],
    ['cc/claude-opus-9', {}, 'cc/claude-opus-9', undefined], ['sonnet', { ANTHROPIC_MODEL: 'haiku' }, 'cc/claude-haiku-9', 'haiku'],
    // No variable for the alias: only the CLI knows what it means.
    ['sonnet', { ANTHROPIC_DEFAULT_SONNET_MODEL: undefined }, 'sonnet', undefined],
    ['default', { ANTHROPIC_DEFAULT_MODEL: 'opus' }, 'cc/claude-opus-9[1m]', 'opus'], [undefined, { ANTHROPIC_DEFAULT_MODEL: 'cx/one' }, 'cx/one', undefined], [undefined, {}, undefined, undefined],
  ]) {
    const config = readClaudeConfig(claudeSettings(model, env));
    assert.equal(config.model, expected, String(model)); assert.equal(config.modelAlias, alias, String(model));
    assert.deepEqual(config.allowedModels, expected && [expected]);
  }
  for (const env of [{ ANTHROPIC_DEFAULT_SONNET_MODEL: 'bad model\n' }, { ANTHROPIC_DEFAULT_SONNET_MODEL: 7 }]) assert.equal(readClaudeConfig(claudeSettings('sonnet', env)).configError, 'cli_config_invalid');
  // An unused variable that makes no sense is left out instead of blocking the one in use.
  const partly = readClaudeConfig(claudeSettings('sonnet', { ANTHROPIC_DEFAULT_OPUS_MODEL: 'bad model' }));
  assert.equal(partly.model, 'gpt-6.9-demo[1m]'); assert.equal(partly.authEnv.ANTHROPIC_DEFAULT_OPUS_MODEL, undefined);
});

test('AC-STU-06 AC-DESK-02 only the model variables and the headers join the sign-in in the environment of Claude', async () => {
  const { readClaudeConfig } = await import('../../tools/studio/local-config.mjs');
  const { runtimeEnvironment } = await import('../../tools/studio/adapters.mjs');
  const { authEnv } = readClaudeConfig(claudeSettings('sonnet', { NODE_OPTIONS: '--bad', ANTHROPIC_CUSTOM_HEADERS: 'X-One: a\nX-Two: b' }));
  const env = runtimeEnvironment('claude', { authEnv });
  assert.deepEqual(Object.keys(env).filter((key) => /ANTHROPIC|NODE/.test(key)).sort(), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_DEFAULT_FABLE_MODEL',
    'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL']);
  assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'gpt-6.9-demo[1m]'); assert.equal(env.ANTHROPIC_CUSTOM_HEADERS, 'X-One: a\nX-Two: b');
  for (const runtime of ['codex', 'agy']) assert.equal(Object.keys(runtimeEnvironment(runtime, { authEnv })).some((key) => key.startsWith('ANTHROPIC')), false);
});

test('AC-DESK-02 AC-STU-06 an unchanged config.toml is not parsed again, a changed one is, and an error is never kept', async () => {
  const { readCodexConfig } = await import('../../tools/studio/local-config.mjs');
  const last = {}, one = provider('p', 'base_url = "https://one.test/v1"'), file = codexFile(one);
  // Without a Python only a text that is known already can be answered.
  const again = () => readCodexConfig(file, { last, python: [] });
  assert.equal((await again()).configError, 'cli_config_invalid');
  const first = await readCodexConfig(file, { last }); assert.equal(first.configError, undefined);
  assert.equal(await again(), first);
  writeFileSync(file, one.replace('one.test', 'two.test'));
  assert.equal((await again()).configError, 'cli_config_invalid');
  assert.ok((await readCodexConfig(file, { last })).providerArgs.includes('model_providers.studio.base_url="https://two.test/v1"'));
});
