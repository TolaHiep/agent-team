import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { modelId } from '../lib/codex-usage.mjs';
import { runProcess } from './adapters.mjs';
import { maskSecrets } from './redact.mjs';

export function loadVerifiedModels(stateDir) {
  const file = join(stateDir, 'verified-models.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

// What Claude Code runs for an alias, from the variable that names it (code.claude.com/docs/en/model-config). Studio never
// starts plan mode, so opusplan is sonnet. Without the variable only the CLI knows, and the alias stays as it is.
const aliasVariables = { sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', opusplan: 'ANTHROPIC_DEFAULT_SONNET_MODEL', opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL',
  best: 'ANTHROPIC_DEFAULT_OPUS_MODEL', haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL', fable: 'ANTHROPIC_DEFAULT_FABLE_MODEL' };
export const claudeModelVariables = [...new Set(Object.values(aliasVariables))];
function claudeModel(value, env) {
  const chosen = env.ANTHROPIC_MODEL ?? value?.model;
  const name = chosen === undefined || chosen === 'default' ? env.ANTHROPIC_DEFAULT_MODEL : chosen;
  const variable = typeof name === 'string' ? aliasVariables[name.replace(/\[1m\]$/i, '')] : undefined;
  const model = (variable && env[variable]) ?? name;
  if (model !== undefined && !modelId(model)) throw new Error();
  return { ...(model ? { model, allowedModels: [model] } : {}), ...(model !== name ? { modelAlias: name } : {}) };
}
// Part of an address that may be a key: what the journal would mask, or 20 characters and more with letters and digits that are not
// words, dates and versions put together ("gpt-4o-mini-2024-07-18"). An account id of a gateway looks the same and is refused too.
const maybeKey = (part) => maskSecrets(part) !== part || (part.length >= 20 && /[a-z]/i.test(part) && /\d/.test(part) &&
  !part.split(/[-_.]/).every((word) => /^(?:[a-z]{1,15}\d{0,3}|\d{1,4}[a-z]{0,2})$/i.test(word)));
// The address of an API as the user wrote it. A name, password or query could be a key, and part of it goes on a command line.
function apiAddress(value) {
  const url = new URL(value);
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (typeof value !== 'string' || !(local || url.protocol === 'https:') || url.username || url.password || url.search || url.hash ||
      decodeURIComponent(url.pathname).split('/').some(maybeKey)) throw new Error();
  return value;
}
const secretValue = (value) => { if (typeof value !== 'string' || !value || /[\r\n\x00]/.test(value)) throw new Error(); return value; };
const invalid = () => ({ managedByCli: true, configError: 'cli_config_invalid' });

const cloudProviders = ['BEDROCK', 'MANTLE', 'VERTEX', 'FOUNDRY', 'ANTHROPIC_AWS', 'ANTHROPIC_GOOGLE_CLOUD', 'GATEWAY_AUTH'].map((name) => 'CLAUDE_CODE_USE_' + name);
// Only CLI settings needed to select a provider/model cross the Studio boundary.
export function readClaudeConfig(file, fallback = {}) {
  try {
    const source = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
    if (source.length > 262144) throw new Error();
    const value = JSON.parse(source);
    const env = value?.env && typeof value.env === 'object' ? value.env : {};
    const authEnv = {};
    // One that cannot be passed on is an error: without it Claude Code would go to another address or use another account.
    for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) if (env[key]) authEnv[key] = secretValue(env[key]);
    if (authEnv.ANTHROPIC_BASE_URL) apiAddress(authEnv.ANTHROPIC_BASE_URL);
    const headers = env.ANTHROPIC_CUSTOM_HEADERS; // One per line.
    if (headers && (typeof headers !== 'string' || headers.includes('\0'))) throw new Error();
    if (headers) authEnv.ANTHROPIC_CUSTOM_HEADERS = headers;
    // Ways to sign in that are not carried over. A key in the settings comes before a helper program and a token of an account.
    if (cloudProviders.some((name) => /^(?:1|true|yes|on)$/i.test(String(env[name] ?? '').trim())) ||
        (!authEnv.ANTHROPIC_AUTH_TOKEN && !authEnv.ANTHROPIC_API_KEY && (value?.apiKeyHelper || env.CLAUDE_CODE_OAUTH_TOKEN))) throw new Error();
    for (const key of claudeModelVariables) if (modelId(env[key])) authEnv[key] = env[key];
    return { ...fallback, ...claudeModel(value, env), authEnv, managedByCli: true,
      customApi: Boolean(authEnv.ANTHROPIC_BASE_URL && (authEnv.ANTHROPIC_AUTH_TOKEN || authEnv.ANTHROPIC_API_KEY)) };
  } catch { return invalid(); }
}

const setting = (name, value) => ['-c', `${name}=${value}`];
const table = (value) => `{${Object.entries(value).map((pair) => pair.map((text) => JSON.stringify(text)).join('=')).join(',')}}`;
// The provider of config.toml as arguments for `codex exec`, which ignores that file. Everyone on this computer can read a
// command line, so the key and the header values go into the environment and the arguments only name the variables.
function codexProvider(provider, env) {
  const { base_url, wire_api = 'responses', env_key, experimental_bearer_token, http_headers = {}, env_http_headers = {}, query_params = {}, requires_openai_auth = false } = provider;
  // Keys from a program, a gateway sign-in or AWS are not carried over; without them the run would go out without a key.
  if (['auth', 'gateway_oauth', 'aws'].some((name) => name in provider) || wire_api !== 'responses' || typeof requires_openai_auth !== 'boolean') throw new Error();
  const authEnv = {}, names = {};
  if (env_key || experimental_bearer_token) authEnv.STUDIO_PROVIDER_KEY = secretValue(env_key ? env[env_key] : experimental_bearer_token);
  // As Codex does, a header whose variable is not set is left out.
  const headers = [...Object.entries(http_headers), ...Object.entries(env_http_headers).flatMap(([name, variable]) => (env[variable] ? [[name, env[variable]]] : []))];
  for (const [index, [name, value]] of headers.entries()) {
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(name)) throw new Error();
    names[name] = 'STUDIO_HEADER_' + index;
    authEnv[names[name]] = secretValue(value);
  }
  for (const [name, value] of Object.entries(query_params)) if (typeof value !== 'string' || /key|token|secret|pass|pwd|sig|auth|cred|code/i.test(name) || [name, value].some(maybeKey)) throw new Error();
  const of = (name, value) => setting('model_providers.studio.' + name, value);
  return { customApi: !requires_openai_auth, authEnv, providerArgs: [...setting('model_provider', '"studio"'), ...of('name', '"Studio"'), ...of('base_url', JSON.stringify(apiAddress(base_url))),
    ...of('wire_api', '"responses"'), ...of('requires_openai_auth', requires_openai_auth), ...(authEnv.STUDIO_PROVIDER_KEY ? of('env_key', '"STUDIO_PROVIDER_KEY"') : []),
    ...(headers.length ? of('env_http_headers', table(names)) : []), ...(Object.keys(query_params).length ? of('query_params', table(query_params)) : [])] };
}

// Newest installed Python first by version number (3.14 before 3.9), so a build with tomllib is tried early.
export function pythonCandidates(root = join(homedir(), 'AppData/Local/Programs/Python')) {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((name) => /^Python3\d+$/.test(name)).sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)))
    .map((name) => join(root, name, 'python.exe')).filter(existsSync);
}
const defaultPythons = () => process.platform === 'win32'
  ? [...pythonCandidates(), join(process.env.SystemRoot ?? 'C:/Windows', 'py.exe')].filter(existsSync) : ['/usr/bin/python3'];

// `last` keeps the text that was read and what it meant: Python is not started again for the same text. An error is not kept.
export async function readCodexConfig(file, { python = defaultPythons(), env = process.env, last = {} } = {}) {
  try {
    const source = readFileSync(file, 'utf8');
    if (source === last.source) return last.config;
    if (source.length > 262144) throw new Error();
    let parsed = { error: 'missing_cli' };
    // Older builds lack tomllib (3.11+) and fail, so the next candidate is tried.
    for (const executable of python) {
      parsed = await runProcess({
        executable, args: ['-I', '-X', 'utf8', '-c',
          'import sys,json,tomllib; c=tomllib.loads(sys.stdin.read()); print(json.dumps({"model":c.get("model"),"profile":c.get("profile"),"provider":c.get("model_provider","openai"),"address":c.get("openai_base_url"),"custom":c.get("model_providers",{}).get(c.get("model_provider"))}))'],
        input: source, timeoutMs: 5000,
        env: { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '' },
      });
      if (!parsed.error) break;
    }
    if (parsed.error) throw new Error();
    const { model, profile, provider, address, custom } = JSON.parse(parsed.output);
    // A profile may name another model and provider; codex-cli 0.177.4 no longer starts with one in this file.
    if (!modelId(model) || profile || (!custom && provider !== 'openai')) throw new Error();
    const config = { model, allowedModels: [model], managedByCli: true, ...(custom ? codexProvider(custom, env)
      : { customApi: false, authEnv: {}, providerArgs: address ? setting('openai_base_url', JSON.stringify(apiAddress(address))) : [] }) };
    // The first half of a file that is being written can make sense, with another provider: what was read must still be there.
    if (readFileSync(file, 'utf8') !== source) return readCodexConfig(file, { python, env, last });
    Object.assign(last, { source, config });
    return config;
  } catch { return invalid(); }
}
