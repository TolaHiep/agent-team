// Asks an installed Codex to run a command the way a job starts it, without a model: a stand-in API on loopback calls the
// tools itself and writes down which ones Codex offers and what it answers. No account, no key and no token is used.
import { createServer } from 'node:http';

const command = 'node probe.mjs';
const calls = { exec_command: { type: 'function_call', arguments: JSON.stringify({ cmd: command }) }, shell_command: { type: 'function_call', arguments: JSON.stringify({ command }) },
  exec: { type: 'custom_tool_call', namespace: 'functions', input: `text(await tools.exec_command({ cmd: ${JSON.stringify(command)} }))` } };
const names = (list, prefix = '') => (list ?? []).flatMap((tool) => (tool.tools ? names(tool.tools, prefix + tool.name + '/') : [prefix + (tool.name ?? tool.type)]));

export async function askForShell({ launch, config, cwd, model, signal }) {
  const asked = Object.entries(calls), answers = {}; let tools, turn = 0;
  const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    let body; try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end(); }
    const input = Array.isArray(body.input) ? body.input : [];
    tools ??= [...names(body.tools), ...input.filter(({ type }) => type === 'additional_tools').flatMap((item) => names(item.tools))].map((name) => name.slice(0, 80));
    for (const { type, call_id, output } of input) if (/_output$/.test(type)) answers[call_id] = (typeof output === 'string' ? output : JSON.stringify(output)).slice(0, 200);
    const [name, call] = asked[turn++] ?? [], id = 'r' + turn;
    const item = call ? { call_id: name, name, ...call } : { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: '{"verdict":"pass","edits":[]}' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(event('response.created', { response: { id } }) + event('response.output_item.done', { item }) +
      event('response.completed', { response: { id, usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } }));
  });
  await new Promise((done, failed) => { server.once('error', failed); server.listen(0, '127.0.0.1', done); });
  try {
    const own = Object.fromEntries(Object.entries(config.authEnv ?? {}).filter(([name]) => !name.startsWith('STUDIO_')));
    const settings = ['model_provider="studio"', 'model_providers.studio.name="Studio"', `model_providers.studio.base_url="http://127.0.0.1:${server.address().port}/v1"`, 'model_providers.studio.wire_api="responses"', 'model_providers.studio.env_key="STUDIO_PROVIDER_KEY"'];
    const { error } = await launch({ runtime: 'codex', executable: config.executable, cliScript: config.cliScript, authDir: config.authDir, authEnv: { ...own, STUDIO_PROVIDER_KEY: 'live-run' }, providerArgs: settings.flatMap((value) => ['-c', value]),
      cwd, model, signal, timeoutMs: 120000, packet: { role: 'sandbox-check', goal: 'connection check' } });
    return { model, tools, answers, ...(error ? { error } : {}) };
  } finally { server.closeAllConnections(); server.close(); }
}
