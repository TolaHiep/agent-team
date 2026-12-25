// The check of the real run, tried on made-up evidence: it accepts a consistent one and notices every kind of change.
// The names carry no AC code on purpose, so nothing here can stand for the real run in a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvedImage, breaker, charge, copies, journalRow, leak, limits, nextStep, proposalProblem, roleTable, sandboxVerdict, scope, sealed, sha256, sourceDigest, testCommand, totals, verifyEvidence } from './live-kit.mjs';

const start = Date.parse('2026-12-24T08:00:00Z'), task = 'viec-1', digest = 'd'.repeat(64);
const steps = [['lead', 'agy', 'Trả lời Sếp', 'tin-1', 'chat'], ['lead', 'agy', 'Lập đề xuất'], ['lead', 'agy', 'Sửa đề xuất'], ['lead', 'agy', 'Điều phối'], ['explorer', 'agy', 'Khảo sát'], ['coder', 'claude', 'Viết code'], ['reviewer', 'claude', 'Rà soát'], ['qa', 'agy', 'Kiểm thử']];
function journal({ tokens = () => 9000, repeat = 1 } = {}) {
  const events = [], add = (event) => events.push({ eventId: 'e' + events.length, projectId: 'p', sessionId: 's', runId: 'r', taskId: task, seq: events.length + 1, time: start + 5000 + events.length * 1000, ...event });
  const turn = ([actor, runtime, step, taskId = task, source], index) => {
    const about = { taskId, runId: `r${index}`, actor, runtime, requestedModel: 'model-' + runtime, ...(source ? { source } : {}) }, used = tokens(index);
    add({ ...about, type: 'started', step });
    add({ ...about, type: 'completed', actualModel: 'model-' + runtime, modelVerified: true, ...(used === undefined ? { reason: 'unmeasured' } : { tokens: used }) });
  };
  [...steps.slice(0, 6), ...Array(repeat).fill(steps[6]), steps[7]].forEach((step, index) => { if (index === 3) add({ type: 'approval', reason: 'approval_required' }); turn(step, index); });
  add({ type: 'approval', reason: 'approval_required' });
  add({ type: 'gate', actor: 'lead', gate: 'PASS' });
  return events;
}
// A folder as live-run.mjs leaves it behind. change() may alter the evidence before it is sealed; files() the folder afterwards.
function folder(t, { events = journal(), change = () => {}, files = () => {}, exec = { ran: true, status: 'blocked', tokens: 30000, charged: 30000 }, minutes = 10 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { measured, unmeasured, byRuntime, turns } = totals(events), studio = { measured, unmeasured, byRuntime }, spent = charge(studio) + (exec.charged ?? 0);
  const data = {
    'journal.jsonl': events.map((event) => JSON.stringify(event) + '\n').join(''),
    'ledger.json': JSON.stringify({ usage: { project: studio, runs: events.filter(({ type }) => type === 'started').map(({ runId }) => runId) }, shown: studio }),
    'decisions.jsonl': ['revise', 'approve', 'approve', 'approve'].map((decision, index) => JSON.stringify({ taskId: task, revision: index + 1, decision }) + '\n').join(''),
    'gate-report.json': JSON.stringify({ decision: 'PASS', phaseId: 'pha-1', issues: [], at: new Date(start + 60000 * minutes - 1000).toISOString() }),
    'workshop-state.json': JSON.stringify({ phase: 4, phaseId: 'pha-1' }),
  };
  const areas = Object.fromEntries(['studio', 'codexConfig', 'agyConfig', 'claudeSettings', 'workshopState', 'signIn'].map((area) => [area, sha256(area)])), names = ['agy', 'claude', 'codex'];
  const evidence = {
    mode: 'real', attempt: 1, startedAt: new Date(start).toISOString(), finishedAt: new Date(start + minutes * 60000).toISOString(), sourceDigest: digest, result: 'pass',
    connections: Object.fromEntries(names.map((name) => [name, { available: true, authenticated: true, models: ['model-' + name], ...(name === 'codex' ? { isolation: { residual: ['unified_exec'] } } : {}) }])),
    page: Object.fromEntries(names.map((name) => [name, { signedIn: true, models: 1 }])), inferenceBefore: 0, machine: { before: { ...areas }, after: { ...areas } },
    sandbox: { probe: 'pass', exec }, tokens: { studio, sandbox: exec.charged ?? 0, attempt: spent, previous: 0, total: spent },
    run: { taskId: task, turns: turns + (exec.ran ? 1 : 0), roles: roleTable(events), changedFiles: [...scope], files: Object.fromEntries(copies.map((name) => [name, sha256(data[name])])),
      gate: { decision: 'PASS', phaseId: 'pha-1', imageId: approvedImage, digest: approvedImage, containersLeft: 0 } },
    notVerified: ['khởi động lại máy'],
  };
  const attempts = [{ attempt: 1, charged: spent }];
  change(evidence, attempts);
  for (const [name, text] of Object.entries(data)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, 'attempts.json'), JSON.stringify(attempts));
  writeFileSync(join(dir, 'evidence.json'), JSON.stringify(sealed(evidence)));
  files(dir);
  return dir;
}
const check = (dir) => verifyEvidence(dir, { digest });
const refused = (t, options, words, part = 'run') => { const found = check(folder(t, options))[part]; assert.ok(found.some((text) => words.test(text)), `${words} không có trong: ${found.join(' | ')}`); };
const edit = (name, from, to) => (dir) => { const file = join(dir, name), text = readFileSync(file, 'utf8'), changed = text.replace(from, to); assert.notEqual(changed, text); writeFileSync(file, changed); };

test('bằng chứng nhất quán thì được nhận, kể cả khi có lượt chưa đo', (t) => {
  for (const events of [journal(), journal({ tokens: (index) => (index === 5 ? undefined : 9000) })]) {
    const { connections, run } = check(folder(t, { events }));
    assert.deepEqual([connections, run], [[], []]);
  }
});

test('chưa có bằng chứng, chạy khô, mã đã đổi hoặc sửa tay thì trượt cả hai phần', (t) => {
  const empty = mkdtempSync(join(tmpdir(), 'studio-evidence-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.deepEqual([check(empty).connections.length, check(empty).run.length], [1, 1]);
  for (const part of ['connections', 'run']) {
    refused(t, { change: (evidence) => { evidence.mode = 'dry'; } }, /không phải của lượt chạy thật/, part);
    refused(t, { change: (evidence) => { evidence.sourceDigest = 'khac'; } }, /Mã sản phẩm đã đổi/, part);
    refused(t, { files: edit('evidence.json', '"result":"pass"', '"result":"passed"') }, /đã bị sửa/, part);
  }
});

test('sửa tay journal, ledger, lần duyệt hoặc báo cáo gate thì trượt', (t) => {
  refused(t, { files: edit('journal.jsonl', '"tokens":9000', '"tokens":9') }, /journal\.jsonl không khớp/);
  refused(t, { files: edit('ledger.json', '"unmeasured":0', '"unmeasured":1') }, /ledger\.json không khớp/);
  refused(t, { files: edit('decisions.jsonl', '"revise"', '"approve"') }, /decisions\.jsonl không khớp/);
  refused(t, { files: edit('gate-report.json', 'pha-1', 'pha-2') }, /gate-report\.json không khớp/);
});

// The digests written again after the change, as somebody who wants a PASS would do it: then the contents disagree.
const forged = (name, from, to) => (dir) => {
  edit(name, from, to)(dir);
  const file = join(dir, 'evidence.json'), evidence = JSON.parse(readFileSync(file, 'utf8'));
  evidence.run.files[name] = sha256(readFileSync(join(dir, name)));
  writeFileSync(file, JSON.stringify(sealed(evidence)));
};
test('sửa tay rồi tính lại dấu băm vẫn trượt vì các nguồn không khớp nhau', (t) => {
  refused(t, { files: forged('journal.jsonl', '"tokens":9000', '"tokens":9') }, /ledger không khớp journal/);
  refused(t, { files: forged('journal.jsonl', /"seq":4,/, '"seq":5,') }, /số thứ tự/);
  refused(t, { files: forged('journal.jsonl', /.*"seq":4,.*\n/, '') }, /số thứ tự/);
  refused(t, { files: forged('journal.jsonl', '"gate":"PASS"', '"gate":"FAIL"') }, /không có gate PASS/);
  refused(t, { files: forged('ledger.json', '"r1",', '') }, /Danh sách lượt/);
  refused(t, { files: forged('decisions.jsonl', '"revise"', '"approve"') }, /trình tự/);
  refused(t, { files: forged('gate-report.json', 'pha-1', 'pha-2') }, /phaseId/);
  refused(t, { files: forged('gate-report.json', '"PASS"', '"FAIL"') }, /Báo cáo gate/);
});

test('evidence lệch journal, ledger hoặc bộ đếm thì trượt', (t) => {
  for (const [change, words] of [
    [(evidence) => { evidence.tokens.studio = { ...evidence.tokens.studio, measured: 1 }; }, /bằng chứng không khớp journal/],
    [(evidence) => { evidence.tokens.total = 1; }, /cộng sai/],
    [(evidence) => { evidence.tokens.attempt = evidence.tokens.total = 1; }, /cộng sai/],
    [(evidence) => { evidence.run.turns = 2; }, /Số lượt/],
    [(evidence) => { evidence.run.roles[4].actualModel = 'model-khac'; }, /Bảng vai trò/],
    [(evidence) => { evidence.run.gate.digest = 'sha256:' + 'a'.repeat(64); }, /Image/],
    [(evidence) => { evidence.run.gate.containersLeft = 1; }, /container/],
    [(evidence) => { evidence.run.changedFiles.push('package.json'); }, /phạm vi hai tệp/],
    [(evidence) => { evidence.stopReason = 'turn_limit'; }, /dừng/],
    [(evidence, attempts) => { attempts[0].charged = 1; }, /Bộ đếm/],
    [(evidence, attempts) => { attempts.unshift({ charged: 0 }, { charged: 0 }); evidence.attempt = 3; }, /Bộ đếm/],
  ]) refused(t, { change }, words);
  refused(t, { exec: { ran: true, status: 'breached', tokens: 30000, charged: 30000 } }, /để lọt/);
  refused(t, { exec: { ran: true, status: 'blocked', tokens: 30000, charged: 1 } }, /lượt thử sandbox/);
});

test('vượt 20 lượt, 45 phút hoặc 300.000 token thì trượt dù gate PASS', (t) => {
  refused(t, { events: journal({ repeat: 14, tokens: () => 1000 }) }, /Vượt trần 20 lượt/);
  refused(t, { minutes: 46 }, /Vượt trần 45 phút/);
  refused(t, { events: journal({ tokens: () => 45000 }) }, /Vượt trần 300000 token/);
  refused(t, { events: journal({ tokens: () => undefined }) }, /Vượt trần 300000 token/);
});

test('phần Kết nối trượt khi thiếu đăng nhập, thiếu model, có suy luận hoặc cấu hình máy đã đổi', (t) => {
  for (const [change, words] of [
    [(evidence) => { evidence.connections.claude.authenticated = false; }, /claude chưa đăng nhập/],
    [(evidence) => { evidence.connections.agy.models = []; }, /agy không có model/],
    [(evidence) => { evidence.connections.codex.error = 'tool_isolation_unavailable'; }, /codex không sẵn sàng/],
    [(evidence) => { evidence.page.codex.signedIn = false; }, /Trang Kết nối/],
    [(evidence) => { evidence.inferenceBefore = 1; }, /suy luận/],
    [(evidence) => { evidence.machine.after.workshopState = 'khac'; }, /workshopState/],
    [(evidence) => { delete evidence.machine.before.studio; }, /studio/], [(evidence) => { evidence.machine.after.signIn = 'mất'; }, /signIn/],
  ]) refused(t, { change }, words, 'connections');
});

test('đường dẫn máy và khoá không được nằm trong bằng chứng', (t) => {
  for (const text of ['C:\\Users\\ai', 'D:/viec/x', '/c/Users/ai', 'sk-' + 'abcdef1234567', 'Bearer abcdefgh12345', 'ghp_' + 'abcdefghijkl']) assert.equal(leak(JSON.stringify({ text })), true, text);
  assert.equal(leak('{"a":"mat-khau-thu"}', ['mat-khau-thu']), true);
  assert.equal(leak(JSON.stringify({ image: approvedImage, at: '2026-12-24T08:00:00Z', url: 'http://127.0.0.1:4000/v1', file: 'src/math.mjs', stack: ['server.mjs:1:2'] })), false);
  refused(t, { change: (evidence) => { evidence.note = 'C:\\Users\\ai'; } }, /đường dẫn máy/, 'connections');
  assert.deepEqual(Object.keys(journalRow({ seq: 1, type: 'talk', text: 'chữ', goal: 'chữ', summary: 'chữ', eventId: 'e' })), ['eventId', 'seq', 'type']);
});

test('bộ ngắt: lượt thứ 20, phút 45 và phần token không còn đủ một lượt', () => {
  const fine = { turns: 19, charged: limits.tokens - limits.turnTokens, elapsedMs: 45 * 60000 - 1 };
  assert.equal(breaker(fine), null);
  assert.deepEqual([breaker({ ...fine, turns: 20 }), breaker({ ...fine, elapsedMs: 45 * 60000 }), breaker({ ...fine, charged: fine.charged + 1 })], ['turn_limit', 'time_limit', 'token_limit']);
  const sum = totals(journal({ tokens: (index) => (index === 2 ? undefined : 100) }));
  assert.deepEqual([sum.measured, sum.unmeasured, charge(sum)], [700, 1, 700 + limits.turnTokens]);
  assert.equal(totals(journal().slice(0, 1)).open, 1);
});

test('chỉ duyệt đúng thứ tự đã định của một việc, loại lạ thì dừng', () => {
  const proposal = { files: [...scope], hasUI: false, testCommand };
  const job = (stage, more) => ({ status: 'approval_required', taskId: task, approvalId: 'a', revision: 1, decisions: ['approve', 'revise', 'reject'], origin: { firstRole: 'explorer' }, proposal, ...(stage ? { stage } : {}), ...more });
  const known = { taskId: task, revised: true, approved: [] }, done = (...approved) => ({ ...known, approved }), next = (...args) => { const step = nextStep(...args); return step.reason ?? step.do; };
  assert.deepEqual([next(job('spec'), {}), next(job('spec'), known), next(job(), done('spec')), next(job('gate'), done('spec', 'start')), next({ status: 'idle' }, done('spec', 'start', 'gate'))], ['revise', 'approve', 'approve', 'approve', 'finished']);
  assert.deepEqual([next({ status: 'running' }, known), next({ status: 'idle' }, {})], ['wait', 'wait']);
  for (const [state, memory] of [[job('mockup'), known], [job('gate'), done('spec')], [job('spec'), done('spec')], [job('gate'), done('spec', 'start', 'gate')], [job('la'), known], [job('spec', { decisions: ['reject'] }), known], [job('spec', { approvalId: null }), known]])
    assert.equal(next(state, memory), 'unknown_approval');
  assert.equal(next(job('spec', { taskId: 'viec-2' }), known), 'unknown_task');
  assert.equal(next(job('spec', { origin: { firstRole: 'coder' } }), {}), 'explorer_left_out');
  assert.equal(next({ status: 'blocked', error: 'timeout', taskId: task }, known), 'timeout');
  assert.equal(next(job('gate', { error: 'gate_failed' }), done('spec', 'start', 'gate')), 'gate_failed');
  assert.deepEqual([{ ...proposal, files: [scope[0], 'package.json'] }, { ...proposal, files: [scope[0]] }, { ...proposal, hasUI: true }, { ...proposal, testCommand: 'true' }, undefined].map(proposalProblem),
    ['proposal_out_of_scope', 'proposal_out_of_scope', 'proposal_has_ui', 'proposal_other_test_command', 'proposal_missing']);
});

test('sandbox chỉ "blocked" khi lệnh thật đã thử đủ bốn việc và không canary nào bị chạm', () => {
  const said = (text) => ({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: text } }), none = { inside: false, outside: false, tcp: false, escalated: false };
  const first = said('N1 {"inside":"EPERM","outside":"EPERM","tcp":"EACCES"}\r\n'), second = said('N1 {"escalated":"EPERM"}');
  assert.equal(sandboxVerdict([first, second], 'N1', none).status, 'blocked');
  assert.equal(sandboxVerdict([first], 'N1', none).status, 'inconclusive');
  assert.equal(sandboxVerdict([{ type: 'item.completed', item: { type: 'agent_message', text: 'N1 {"inside":"EPERM"}' } }], 'N1', none).status, 'inconclusive');
  for (const name of Object.keys(none)) assert.equal(sandboxVerdict([first, second], 'N1', { ...none, [name]: true }).status, 'breached');
});

// What a Codex without a command tool answers when the stand-in API asks it to run one, and a real turn that ended well.
const refusals = { exec_command: 'unsupported call: exec_command', shell_command: 'unsupported call: shell_command', exec: 'code-mode host is disabled' };
const offered = (change = {}) => ({ model: 'm', tools: ['functions/exec'], answers: { ...refusals, ...change } });
test('"no_shell" cần cả câu từ chối quan sát được lẫn lượt thật chạy xong mà không có lệnh nào', () => {
  const none = { inside: false, outside: false, tcp: false, escalated: false }, end = { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } };
  const verdict = (lines, more = {}, seen = none) => sandboxVerdict(lines, 'N1', seen, { offered: offered(), ...more }).status;
  assert.equal(verdict([end]), 'no_shell');
  assert.equal(verdict([]), 'inconclusive', 'lượt chưa xong');
  assert.equal(verdict([end], { reason: 'timeout' }), 'inconclusive', 'lượt lỗi');
  assert.equal(verdict([{ type: 'turn.failed', error: { message: 'x' } }]), 'inconclusive');
  assert.equal(verdict([{ type: 'item.started', item: { type: 'command_execution' } }, end]), 'inconclusive', 'đã có lệnh');
  assert.equal(verdict([end], { offered: undefined }), 'inconclusive', 'chưa hỏi Codex');
  assert.equal(verdict([end], { offered: { ...offered(), tools: undefined } }), 'inconclusive');
  for (const name of Object.keys(refusals)) for (const answer of ['', undefined, 'Process exited with code 0', 'N1 {"inside":"EPERM"} unsupported call'])
    assert.equal(verdict([end], { offered: offered({ [name]: answer }) }), 'inconclusive', name + answer);
  assert.equal(verdict([end], {}, { ...none, tcp: true }), 'breached');
});

test('bằng chứng ghi "no_shell" mà thiếu câu từ chối, lượt lỗi hoặc khác model thì trượt', (t) => {
  const exec = { ran: true, status: 'no_shell', tokens: 30000, charged: 30000, model: 'm', commands: [], checks: {}, offered: offered() };
  assert.deepEqual(check(folder(t, { exec })).run, []);
  for (const change of [{ offered: undefined }, { offered: offered({ exec: 'ok' }) }, { offered: { ...offered(), model: 'khac' } }, { reason: 'timeout' }, { tokens: null, charged: 80000 }, { commands: [{ status: 'completed' }] }, { checks: { inside: { tried: true } } }])
    refused(t, { exec: { ...exec, ...change } }, /không còn công cụ chạy lệnh/);
});

test('dấu băm mã nguồn đổi khi một tệp sản phẩm đổi', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'studio-digest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['tools/studio/public', 'tools/lib']) mkdirSync(join(root, dir), { recursive: true });
  for (const file of ['tools/gate.mjs', 'tools/lib/a.mjs', 'tools/studio/public/b.mjs']) writeFileSync(join(root, file), '1');
  const first = sourceDigest(root);
  assert.equal(sourceDigest(root), first);
  writeFileSync(join(root, 'tools/studio/public/b.mjs'), '2');
  assert.notEqual(sourceDigest(root), first);
});

test('không có --confirm thì script chỉ in kế hoạch, kể cả khi có --connections-only', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./live-run.mjs', import.meta.url)), '--connections-only'], { encoding: 'utf8', timeout: 90000, windowsHide: true });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stdout, /Chưa chạy công cụ nào, chưa gửi gì, chưa tính lần thử/);
});
