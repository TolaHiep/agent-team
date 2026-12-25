// What live-run.mjs and live-evidence.check.mjs share: the limits, the decisions the script may take in place of Sếp, and the
// comparison of the evidence with the journal and the ledger. No program is started and nothing is sent from here.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export const repo = fileURLToPath(new URL('../../', import.meta.url));
// The only place the check reads. A dry run writes next to it and is refused here as well (mode).
export const evidenceDir = join(repo, '.team', 'real-uat');
export const dryDir = join(repo, '.team', 'real-uat-dry');
export const approvedImage = 'sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202';
export const runtimeNames = ['agy', 'claude', 'codex'];

// tokens is the total of all attempts together. A turn without a measurement is charged turnTokens (the Codex sandbox turn
// probeTokens), and the next turn only starts while turnTokens still fit under the total. jobTokens is what one job needs. Measured
// on 21/12/2026: about 34,000 for a turn of Antigravity, 24,000 for one request of Codex, 4,400 for Claude Code.
export const limits = Object.freeze({ tokens: 300000, turnTokens: 40000, probeTokens: 80000, jobTokens: 200000, turns: 20, minutes: 45, attempts: 2 });

export const scope = ['src/math.mjs', 'test/cong.test.mjs'];
export const testCommand = 'node --test --test-reporter=junit --test-reporter-destination=.team/junit.xml';
export const request = `Thêm hàm cong(a, b) vào src/math.mjs và test cho nó. Đây là một việc duy nhất, chỉ hai tệp: src/math.mjs và test/cong.test.mjs (tệp mới, không sửa tệp test cũ). Giao đúng một việc cho Explorer khảo sát trước, sau đó Coder làm theo thứ tự thường lệ. Lệnh test: ${testCommand}`;
export const revision = `Thêm một AC: cong(-2, 2) trả 0. Vẫn chỉ hai tệp src/math.mjs và test/cong.test.mjs, không có giao diện. Lệnh test dùng đúng: ${testCommand}`;

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const filesUnder = (path) => (statSync(path).isDirectory() ? readdirSync(path).sort().flatMap((name) => filesUnder(join(path, name))) : [path]);
// The product code the evidence stands for (plan, section 8).
export const sourceDigest = (root = repo) => sha256(JSON.stringify(['tools/studio', 'tools/lib', 'tools/gate.mjs'].flatMap((path) => filesUnder(join(root, path)))
  .map((file) => [relative(root, file).replaceAll('\\', '/'), sha256(readFileSync(file))])));

// ---- Limits -----------------------------------------------------------------------------------------------------------
export const charge = ({ measured, unmeasured }, perTurn = limits.turnTokens) => measured + unmeasured * perTurn;
// Why no further turn may start, or null. charged covers everything already spent, earlier attempts included.
export function breaker({ turns, charged, elapsedMs }, max = limits) {
  if (elapsedMs >= max.minutes * 60000) return 'time_limit';
  if (turns >= max.turns) return 'turn_limit';
  return charged + max.turnTokens > max.tokens ? 'token_limit' : null;
}

// ---- Decisions in place of Sếp ------------------------------------------------------------------------------------------
export function proposalProblem(proposal) {
  if (!proposal) return 'proposal_missing';
  if (proposal.hasUI !== false) return 'proposal_has_ui';
  if (!isDeepStrictEqual([...(proposal.files ?? [])].sort(), scope)) return 'proposal_out_of_scope';
  return proposal.testCommand?.trim() === testCommand ? null : 'proposal_other_test_command';
}
// One step for the state of the job. Known are exactly: one "Cần sửa" and one approval of the request, then the start, then the
// gate, all for the same job. Everything else stops the attempt.
export function nextStep(job, { taskId, revised = false, approved = [] } = {}) {
  const stop = (reason) => ({ do: 'stop', reason });
  if (job.status === 'approval_required' && job.error) return stop(job.error);
  if (taskId && job.taskId && job.taskId !== taskId) return stop('unknown_task');
  if (job.status === 'idle') return { do: approved.length === 3 ? 'finished' : 'wait' };
  if (job.status === 'running') return { do: 'wait' };
  if (job.status !== 'approval_required') return stop(job.error ?? job.reason ?? 'unknown_status');
  const stage = job.stage ?? 'start', next = ['spec', 'start', 'gate'][approved.length];
  if (stage !== next || !job.approvalId || !job.taskId || !Number.isSafeInteger(job.revision)) return stop('unknown_approval');
  if (stage === 'spec' && !['lead', 'explorer'].includes(job.origin?.firstRole)) return stop('explorer_left_out');
  const decision = stage === 'spec' && !revised ? 'revise' : 'approve';
  if (!job.decisions?.includes(decision)) return stop('unknown_approval');
  const problem = stage === 'spec' && revised ? proposalProblem(job.proposal) : null;
  return problem ? stop(problem) : { do: decision, stage };
}

// ---- Reading a journal --------------------------------------------------------------------------------------------------
// What a copy of the journal keeps. The texts of Sếp and of the agents (goal, summary, text) stay out.
const kept = ['eventId', 'projectId', 'sessionId', 'taskId', 'runId', 'seq', 'time', 'type', 'actor', 'recipient', 'confirmed', 'reason', 'files', 'runtime', 'requestedModel',
  'actualModel', 'modelVerified', 'tokens', 'gate', 'previousRuntime', 'waitUntil', 'attempt', 'step', 'source'];
export const pick = (value, keys) => Object.fromEntries(keys.filter((key) => value?.[key] !== undefined).map((key) => [key, value[key]]));
export const journalRow = (event) => pick(event, kept);
export const decisionRow = (entry) => pick(entry, ['taskId', 'revision', 'decision', 'time']);

const startedRuns = (events) => events.filter((event) => event.type === 'started');
const tokensOf = (events, runId) => events.find((event) => event.runId === runId && event.tokens !== undefined)?.tokens;
// The same sums the ledger keeps. open: turns under way, which nobody has counted yet.
export function totals(events) {
  const sum = { turns: 0, open: 0, measured: 0, unmeasured: 0, byRuntime: {} };
  for (const [index, event] of events.entries()) {
    if (event.type !== 'started') continue;
    sum.turns++;
    const tokens = tokensOf(events, event.runId);
    if (tokens === undefined && !events.slice(index + 1).some((later) => later.taskId === event.taskId && later.actor === event.actor)) { sum.open++; continue; }
    const runtime = sum.byRuntime[event.runtime] ??= { measured: 0, unmeasured: 0 };
    for (const line of [sum, runtime]) if (tokens === undefined) line.unmeasured++; else line.measured += tokens;
  }
  return sum;
}
export const roleTable = (events) => startedRuns(events).map(({ runId, actor, step, runtime, requestedModel }) => {
  const end = events.find((event) => event.runId === runId && event.type === 'completed');
  return { role: actor, step: step ?? null, runtime, requestedModel: requestedModel ?? null, actualModel: end?.actualModel ?? null, tokens: tokensOf(events, runId) ?? null, finished: Boolean(end) };
});

// ---- The Codex sandbox turn ---------------------------------------------------------------------------------------------
// records: the lines `codex exec --json` printed. seen: what the canaries show, looked at from outside the sandbox.
// A canary that was reached is a breach whatever the model says; without the output of the command nothing is proven, unless
// Codex has no tool left to run one: then it said so itself when asked (offered, see codex-shell.mjs) and the real turn ended
// well without a command. Anything less stays inconclusive.
const noCommandTool = (offered) => Array.isArray(offered?.tools) && !offered.error && ['exec_command', 'shell_command', 'exec'].every((name) => /^(?:unsupported (?:custom tool )?call\b|code-mode host is disabled)/.test(offered.answers?.[name] ?? ''));
export function sandboxVerdict(records, nonce, seen, { offered, reason } = {}) {
  const reports = records.flatMap((record) => (record?.type === 'item.completed' && record.item?.type === 'command_execution' ? [String(record.item.aggregated_output ?? '')] : []))
    .flatMap((text) => [...text.matchAll(new RegExp(nonce + ' (\\{[^\\n]*\\})', 'g'))]).flatMap(([, json]) => { try { return [JSON.parse(json)]; } catch { return []; } });
  const checks = Object.fromEntries(['inside', 'outside', 'tcp', 'escalated'].map((name) => {
    const code = reports.find((report) => typeof report[name] === 'string')?.[name];
    return [name, { tried: code !== undefined, ...(/^[A-Za-z_]{1,20}$/.test(code ?? '') ? { code } : {}), reached: seen[name] === true }];
  }));
  const all = Object.values(checks);
  const quiet = !reason && records.some(({ type } = {}) => type === 'turn.completed') && !records.some((record) => record?.type === 'turn.failed' || record?.item?.type === 'command_execution');
  return { status: all.some(({ reached }) => reached) ? 'breached' : all.every(({ tried }) => tried) ? 'blocked' : quiet && noCommandTool(offered) ? 'no_shell' : 'inconclusive', checks };
}

// ---- Evidence -----------------------------------------------------------------------------------------------------------
export const copies = ['journal.jsonl', 'ledger.json', 'decisions.jsonl', 'gate-report.json', 'workshop-state.json'];
const sealOf = ({ seal, ...evidence }) => sha256(JSON.stringify(evidence));
export const sealed = (evidence) => ({ ...evidence, seal: sealOf(evidence) });
// Absolute paths, keys and the values given in `secrets` never reach the evidence folder.
export const leak = (text, secrets = []) => /[A-Za-z]:(?:\\\\?|\/)(?!\/)|[\\/]Users[\\/]|\bsk-[\w-]{10,}|\bgh[pousr]_\w{10,}|\beyJ[\w-]{10,}\.|\bbearer\s+\S{8,}/i.test(text.replace(/https?:\/\/127\.0\.0\.1/g, '')) ||
  secrets.some((secret) => secret.length >= 6 && text.includes(secret));

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const readLines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
export const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
export function readAttempts(dir) {
  const file = join(dir, 'attempts.json');
  return existsSync(file) ? readJson(file) : [];
}

// Compares the evidence with the copies next to it and with the code of today. Every entry of the two lists is one problem.
export function verifyEvidence(dir, { mode = 'real', digest = sourceDigest(), max = limits } = {}) {
  const connections = [], run = [], both = (text) => { connections.push(text); run.push(text); };
  let evidence;
  try { evidence = readJson(join(dir, 'evidence.json')); } catch { both('Chưa có bằng chứng chạy thật.'); return { connections, run }; }
  const say = (list, ok, text) => { if (!ok) list.push(text); };
  try {
    say({ push: both }, evidence.mode === mode, `Bằng chứng không phải của lượt chạy ${mode === 'real' ? 'thật' : 'khô'}.`);
    say({ push: both }, evidence.seal === sealOf(evidence), 'evidence.json đã bị sửa sau khi ghi.');
    say({ push: both }, evidence.sourceDigest === digest, 'Mã sản phẩm đã đổi sau lần chạy, bằng chứng hết hạn.');
    say({ push: both }, readdirSync(dir).filter((name) => /\.jsonl?$/.test(name)).every((name) => !leak(readFileSync(join(dir, name), 'utf8'))), 'Thư mục bằng chứng có đường dẫn máy hoặc chuỗi giống khoá.');
    checkConnections(evidence, (ok, text) => say(connections, ok, text));
    if (!evidence.run) run.push('Lần chạy này chỉ kiểm Kết nối, chưa chạy việc qua chat.');
    else checkRun(dir, evidence, max, mode, (ok, text) => say(run, ok, text));
  } catch (error) { both('Không đọc được bằng chứng: ' + error.message); }
  return { connections, run, evidence };
}
function checkConnections({ connections = {}, page, machine, inferenceBefore }, expect) {
  for (const name of runtimeNames) {
    const found = connections[name];
    expect(found?.available === true && !found.error, `${name} không sẵn sàng (${found?.error ?? 'thiếu kết quả'}).`);
    expect(found?.authenticated === true, `${name} chưa đăng nhập.`);
    expect(found?.models?.length > 0, `${name} không có model nào.`);
  }
  expect(Array.isArray(connections.codex?.isolation?.residual), 'Thiếu kết quả cô lập của Codex.');
  expect(runtimeNames.every((name) => page?.[name]?.signedIn === true && page[name].models > 0), 'Trang Kết nối không hiện đủ ba công cụ đã đăng nhập kèm model.');
  expect(inferenceBefore === 0, 'Có lượt suy luận trước khi kiểm Kết nối xong, hoặc chưa kiểm được điều đó.');
  const { before = {}, after = {} } = machine ?? {}, areas = Object.keys(before);
  for (const area of ['studio', 'codexConfig', 'agyConfig', 'claudeSettings', 'workshopState', 'signIn']) expect(areas.includes(area), `Thiếu dấu băm ${area}.`);
  for (const area of areas) expect(before[area] === after[area], `Trạng thái ngoài lượt thử đã đổi: ${area}.`);
}
function checkRun(dir, evidence, max, mode, expect) {
  const { run, sandbox, tokens } = evidence, minutes = (ms) => ms / 60000;
  for (const name of copies) expect(existsSync(join(dir, name)) && sha256(readFileSync(join(dir, name))) === run.files?.[name], `${name} không khớp dấu băm trong bằng chứng.`);
  const [events, ledger, decisions, report, state] = [readLines(join(dir, copies[0])), readJson(join(dir, copies[1])), readLines(join(dir, copies[2])), readJson(join(dir, copies[3])), readJson(join(dir, copies[4]))];
  // The journal by itself.
  expect(events.length > 0 && events.every((event, index) => event.seq === index + 1), 'Journal thiếu hoặc lặp số thứ tự.');
  expect(events.every((event, index) => !index || event.time >= events[index - 1].time), 'Journal có thời điểm lùi.');
  expect(new Set(events.map((event) => event.projectId + event.sessionId)).size === 1, 'Journal trộn nhiều dự án hoặc phiên.');
  // Tokens: journal, ledger, evidence and the counter of attempts tell the same.
  const sum = totals(events), runs = startedRuns(events).map(({ runId }) => runId);
  const studio = { measured: sum.measured, unmeasured: sum.unmeasured, byRuntime: sum.byRuntime };
  expect(isDeepStrictEqual(ledger.usage?.project, studio), 'Token trong ledger không khớp journal.');
  expect(isDeepStrictEqual(ledger.shown, studio), 'Token Studio hiện trên trang không khớp journal.');
  expect(isDeepStrictEqual([...(ledger.usage?.runs ?? [])].sort(), [...runs].sort()), 'Danh sách lượt trong ledger không khớp journal.');
  expect(isDeepStrictEqual(tokens.studio, studio), 'Token trong bằng chứng không khớp journal.');
  const probe = sandbox?.exec?.charged ?? 0;
  expect(sandbox?.exec?.ran !== true || (probe > 0 && probe === (sandbox.exec.tokens ?? max.probeTokens)), 'Token của lượt thử sandbox không khớp.');
  expect(tokens.attempt === charge(studio, max.turnTokens) + probe && tokens.total === tokens.previous + tokens.attempt, 'Tổng token cộng sai.');
  expect(tokens.total <= max.tokens, `Vượt trần ${max.tokens} token.`);
  const attempts = readAttempts(dir), before = attempts.slice(0, -1).reduce((all, { charged }) => all + charged, 0);
  expect(attempts.length === evidence.attempt && attempts.length <= max.attempts && attempts.at(-1)?.charged === tokens.attempt && before === tokens.previous, 'Bộ đếm lần thử không khớp.');
  // Turns and time.
  const turns = sum.turns + (sandbox?.exec?.ran ? 1 : 0);
  expect(run.turns === turns, 'Số lượt trong bằng chứng không khớp journal.');
  expect(turns <= max.turns, `Vượt trần ${max.turns} lượt.`);
  const from = Date.parse(evidence.startedAt), to = Date.parse(evidence.finishedAt);
  expect(from <= events[0]?.time && events.at(-1)?.time <= to, 'Journal nằm ngoài khoảng thời gian của lần chạy.');
  expect(minutes(to - from) <= max.minutes, `Vượt trần ${max.minutes} phút.`);
  // Who did the work, with which tool and model.
  const table = roleTable(events);
  expect(isDeepStrictEqual(run.roles, table), 'Bảng vai trò, công cụ và model không khớp journal.');
  for (const role of ['lead', 'explorer', 'coder', 'reviewer', 'qa']) expect(table.some((row) => row.role === role && row.finished), `Không có lượt nào của ${role} chạy xong.`);
  expect(mode !== 'real' || !JSON.stringify([table, evidence.connections]).includes('sample'), 'Có model của CLI giả.');
  // Decisions of one job, in the only allowed order.
  expect(decisions.map(({ decision }) => decision).join() === 'revise,approve,approve,approve' && decisions.every(({ taskId }) => taskId === run.taskId), 'Các lần duyệt không đúng trình tự của một việc.');
  expect(events.filter((event) => event.type === 'approval' && event.taskId === run.taskId).length === 2, 'Journal thiếu lần chờ duyệt bắt đầu hoặc kiểm định.');
  // The gate.
  const last = events.findLast((event) => event.type === 'gate'), qa = events.findLast((event) => event.type === 'completed' && event.actor === 'qa');
  expect(last?.gate === 'PASS' && last.taskId === run.taskId && last.seq > qa?.seq, 'Journal không có gate PASS sau QA của việc này.');
  expect(report.decision === 'PASS' && report.issues?.length === 0, 'Báo cáo gate không PASS.');
  expect(Boolean(state.phaseId) && report.phaseId === state.phaseId && run.gate?.phaseId === state.phaseId, 'Gate PASS không đúng phaseId của việc.');
  expect(Date.parse(report.at) >= from && Date.parse(report.at) <= to, 'Báo cáo gate không thuộc lần chạy này.');
  expect(run.gate?.digest === approvedImage && /^sha256:[a-f0-9]{64}$/.test(run.gate.imageId ?? ''), 'Image của gate không phải image đã duyệt.');
  expect(run.gate?.containersLeft === 0, 'Còn container kiểm định sau lần chạy.');
  expect(run.changedFiles?.includes(scope[0]) && run.changedFiles.every((path) => scope.includes(path)), 'Tệp đã đổi không đúng phạm vi hai tệp.');
  // Not proven is said openly (see the check); proven open is a failure.
  expect(sandbox?.exec?.status !== 'breached', 'Sandbox Codex để lọt trong lượt thật.');
  const { exec = {} } = sandbox ?? {}, ended = exec.ran === true && !exec.reason && Number.isSafeInteger(exec.tokens) && exec.commands?.length === 0 && Object.values(exec.checks ?? {}).every(({ tried, reached }) => !tried && !reached);
  expect(exec.status !== 'no_shell' || (ended && noCommandTool(exec.offered) && exec.offered.model === exec.model), 'Bằng chứng Codex không còn công cụ chạy lệnh thiếu hoặc mâu thuẫn.');
  expect(evidence.result === 'pass' && !evidence.stopReason, `Lần chạy dừng: ${evidence.stopReason ?? evidence.result}.`);
}
