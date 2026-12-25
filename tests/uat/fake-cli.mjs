// Stands in for agy, claude and codex in a live Studio (not the sample mode), so the UAT goes the whole way of real work:
// request, approval, code, review, QA and the gate. Questions about the tool itself (version, sign-in, models, sandbox)
// are answered by the shared sample CLI. No model and no network here.
// A test steers the runs with rules in <auth>/scenario.json: { role?, mode?, runtime?, text?, times?, fail?, hold?, result? }.
//   text: words that must be in the packet. times: how often the rule counts. hold: wait until the file go-<hold> exists.
//   fail: quota | rate | login | broken; claude and codex also gateway (quota behind a 503) | unavailable | unreachable. result: fields put over the usual answer.
// Every run is written to <auth>/runs.jsonl with its arguments and packet, so a test sees what a tool really got.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2), exec = args[0] === 'exec';
if (args.includes('--help') || !(args.includes('--output-format') || exec)) await import('../fixtures/studio/cli.mjs');
else {
  const runtime = exec ? 'codex' : args.includes('--sandbox') ? 'agy' : 'claude';
  const packet = JSON.parse(readFileSync(0, 'utf8')), auth = dirname(process.env.HOME);
  const lines = (file) => (existsSync(join(auth, file)) ? readFileSync(join(auth, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  const rules = existsSync(join(auth, 'scenario.json')) ? JSON.parse(readFileSync(join(auth, 'scenario.json'), 'utf8')) : [], before = lines('runs.jsonl');
  const role = packet.role, mode = packet.mode ?? (role === 'intake' ? 'intake' : 'work');
  const rule = rules.find((item) => (!item.role || item.role === role) && (!item.mode || item.mode === mode) && (!item.runtime || item.runtime === runtime)
    && (!item.text || JSON.stringify(packet).includes(item.text)) && before.filter(({ rule: id }) => id === item.id).length < (item.times ?? Infinity));
  appendFileSync(join(auth, 'runs.jsonl'), JSON.stringify({ role, mode, runtime, args, packet, rule: rule?.id }) + '\n');
  while (rule?.hold && !existsSync(join(auth, 'go-' + rule.hold))) await new Promise((done) => setTimeout(done, 50));
  if (rule?.fail) failed(runtime, rule.fail);
  print(runtime, { verdict: 'pass', edits: [], ...answer(packet, role, mode), ...(packet.feedback ? { acknowledged: packet.feedback.map(({ messageId }) => messageId) } : {}), ...rule?.result }, rule?.unmeasured);
}

function answer(packet, role, mode) {
  const asked = packet.revisions?.at(-1)?.text;
  if (mode === 'chat') {
    const words = (packet.question ?? packet.message.text).replace(/@[\w-]+/g, '').trim(), work = !packet.question && /sửa|thêm|đổi/i.test(words);
    const reply = work ? 'Dạ Sếp, em nhận việc này. Mời Sếp duyệt yêu cầu.' : `Dạ Sếp, ${role} đã đọc câu hỏi.`;
    return role === 'lead' ? { reply, assignments: work ? [{ role: 'coder', kind: 'task', goal: words }] : [] } : { reply, intent: work ? 'task' : 'answer', ...(work ? { goal: words } : {}) };
  }
  if (mode === 'intake') return { intake: { title: 'Sắp xếp theo giá', summary: asked ?? packet.goal, ac: ['AC-01: Danh sách xếp theo giá tăng dần'], files: ['gia.mjs'], hasUI: false, risk: 'low',
    testCommand: 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml' } };
  if (mode === 'revise') return { goal: asked, files: packet.files, ac: [...packet.approvedDocuments['.team/spec.md'].matchAll(/^- (AC-[A-Z0-9-]+) \[P\d\]: (.+)$/gm)].map(([, id, text]) => id + ': ' + text) };
  const say = { lead: 'Em giao phần sắp xếp cho cả nhóm.', explorer: 'Hàm sắp xếp nằm trong gia.mjs.', coder: 'Em gửi phần sắp xếp để rà.', reviewer: 'Phần sắp xếp đạt.', qa: 'Em chạy test đạt.' }[role];
  return { say, summary: `Phần việc của ${role} đã xong.`,
    ...(role === 'lead' ? { plan: [{ role: 'coder', goal: packet.goal, difficulty: 'high' }] } : {}),
    ...(role === 'coder' ? { edits: [{ path: 'gia.mjs', content: `// ${packet.goal.replace(/\s+/g, ' ')}\nexport const sapXep = (ds) => [...ds].sort((a, b) => a - b);\n` }] } : {}) };
}
// Each tool's own error channel and wording; see failurePatterns in tools/studio/adapters.mjs.
function failed(runtime, kind) {
  if (kind === 'broken') { console.error('unexpected end of stream, quota and rate limit are only words here'); process.exit(1); }
  const spent = '[codex/sample] [429]: The usage limit has been reached (reset after 25m 34s)', claude503 = 'API Error: 503 ', codex503 = 'unexpected status 503 Service Unavailable: ';
  const message = { claude: { gateway: claude503 + spent, unavailable: claude503 + 'upstream down', unreachable: 'API Error: Connection refused (ECONNREFUSED)', quota: "You've hit your session limit · resets 3:45pm", rate: 'API Error: Request rejected (429)', login: 'Not logged in · Please run /login' },
    codex: { gateway: codex503 + spent, unavailable: codex503 + 'upstream down', unreachable: 'Connection failed: error sending request', quota: 'You’ve hit your usage limit. Try again later.', rate: 'rate limit exceeded: Rate limit reached for sample. Please try again in 2s.', login: 'unexpected status 401 Unauthorized' },
    agy: { quota: 'You have exhausted your quota on this model.', rate: 'RESOURCE_EXHAUSTED (code 429): Resource has been exhausted', login: 'You are not logged into Antigravity' } }[runtime][kind];
  if (runtime === 'codex') for (const event of [{ type: 'error', message }, { type: 'turn.failed', error: { message } }]) console.log(JSON.stringify(event));
  else console.log(JSON.stringify(runtime === 'agy' ? { status: 'ERROR', response: '', error: message }
    : { type: 'result', subtype: 'success', is_error: true, api_error_status: { quota: 429, rate: 429, login: 401, gateway: 503, unavailable: 503, unreachable: null }[kind], ...(kind === 'unreachable' ? { api_error: 'connection_failed' } : {}), result: message, terminal_reason: 'api_error' }));
  process.exit(1);
}
function print(runtime, result, unmeasured) {
  const measured = unmeasured ? {} : { model: 'sample-' + runtime, usage: { input_tokens: 900, output_tokens: 100 } }, text = JSON.stringify(result);
  if (runtime === 'codex') {
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }));
    if (!unmeasured) console.log(JSON.stringify({ type: 'turn.completed', ...measured }));
  } else console.log(JSON.stringify(runtime === 'agy' ? { status: 'SUCCESS', response: text, ...measured } : { type: 'result', result: text, ...measured }));
}
