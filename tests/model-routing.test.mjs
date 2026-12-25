import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

test('AC-DESK-02 configured model with exact [1m] suffix remains selectable', async () => {
  const { chooseModel } = await import('../tools/lib/model-selection.mjs');
  const id = 'cx/gpt-6.3-astra[1m]';
  const selected = chooseModel({ adapter: 'codex', task: { id: 'desk', role: 'reviewer', difficulty: 'high', risk: 'high', context: 'short' }, catalog: [{ id, description: 'flagship coding', efforts: ['high'] }], allowedModels: [id] }, []);
  assert.equal(selected.spawn.model, id);
});

const cli = fileURLToPath(new URL('../tools/select-model.mjs', import.meta.url));
const task = { id: 'T1', role: 'coder', difficulty: 'low', risk: 'low', context: 'short' };
const light = { id: 'unfamiliar-z', description: 'Fast and affordable model for easier tasks.', efforts: ['low', 'medium'] };
const balanced = { id: 'unfamiliar-x', description: 'Go-to for coding and everyday work.', efforts: ['medium', 'high'] };
const strong = { id: 'unfamiliar-a', description: 'Most capable for complex reasoning and coding.', efforts: ['low', 'high', 'ultra'] };
const catalog = [light, balanced, strong];
const retry = {
  attempt: 2, capabilityGap: true, sideEffectsReviewed: true, remainingOnly: true,
  previous: { model: 'unfamiliar-x' },
};

function testWorkspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'agent-routing-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function select(overrides = {}, options = {}) {
  const { log, cwd, session = 'routing-test' } = options;
  const args = log ? [cli, '--log'] : [cli];
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', env: { ...process.env, AGENT_TEAM_SESSION: session },
    input: JSON.stringify({ adapter: 'codex', task, catalog, ...overrides }),
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

async function selectConcurrently(cwd) {
  const child = spawn(process.execPath, [cli], { cwd, env: { ...process.env, AGENT_TEAM_SESSION: 'routing-test' } });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  child.stdin.end(JSON.stringify({ adapter: 'codex', task, catalog, retry }));
  const [status] = await once(child, 'close');
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

test('AC-OPT-01 sáu cấu hình giữ lựa chọn khi đổi mã và thứ tự catalog', () => {
  const a = { ...strong, id: 'alpha' }, b = { ...strong, id: 'beta' };
  for (const difficulty of ['low', 'medium', 'high']) for (const context of ['short', 'long']) {
    for (const id of ['one', 'two', 'three', 'four']) {
      const result = select({ task: { ...task, difficulty, context, id }, catalog: id.length % 2 ? [a,b] : [b,a] });
      assert.equal(result.spawn.model, 'alpha');
      assert.equal(result.spawn.reasoning_effort, difficulty === 'low' ? 'low' : 'high');
      assert.ok(result.benchmarkReason);
    }
  }
  assert.equal(select({ catalog: [a,b], allowedModels: ['beta'] }).spawn.model, 'beta');
  assert.equal(select({ catalog: [a,{ ...b, description: 'Fast' }] }).spawn.model, 'beta');
});

test('feature AC-01 chọn theo độ khó cho hai việc cùng vai trò', () => {
  assert.deepEqual(select().spawn, {
    model: 'unfamiliar-z', reasoning_effort: 'low', fork_turns: 'none',
  });
  assert.deepEqual(select({ task: { ...task, difficulty: 'high' } }).spawn, {
    model: 'unfamiliar-a', reasoning_effort: 'high', fork_turns: 'none',
  });
});

test('feature AC-01 xét rủi ro và ưu tiên mô tả ngữ cảnh dài', () => {
  const longContext = {
    id: 'unfamiliar-b', description: 'Capable for complex coding and long-context analysis.', efforts: ['high'],
  };
  assert.equal(select({ task: { ...task, risk: 'high' } }).spawn.model, 'unfamiliar-a');
  assert.equal(select({ catalog: [...catalog, longContext], task: { ...task, context: 'long' } }).spawn.model, 'unfamiliar-b');
});

test('feature AC-02 đọc lại ID và mô tả thay đổi qua mỗi lần gọi', () => {
  const small = { id: 'new-runtime-model', description: light.description, efforts: ['medium'] };
  const updated = { ...light, description: 'Suitable for complex coding.' };
  assert.equal(select({ catalog: [updated, small] }).spawn.model, 'new-runtime-model');
  const afterRemoval = select({ catalog: [updated, balanced] });
  assert.equal(afterRemoval.spawn.model, 'unfamiliar-x');
  assert.equal(afterRemoval.spawn.reasoning_effort, 'medium');
});

test('feature AC-02 kế thừa khi thiếu danh mục, quyền hoặc mô tả phù hợp', () => {
  const missing = select({ catalog: null });
  assert.equal(missing.reason, 'catalog-unavailable');
  assert.deepEqual(missing.spawn, { fork_turns: 'none' });
  const denied = select({ allowedModels: [], catalog: [{ ...strong, description: 'Most capable. Enable permissions.' }] });
  assert.equal(denied.reason, 'no-permitted-model');
  assert.deepEqual(denied.spawn, { fork_turns: 'none' });
  assert.equal(select({ catalog: [{ id: 'most-powerful-fast', description: '', efforts: ['high'] }] }).reason, 'no-suitable-model');
  assert.equal(select({ task: { ...task, risk: 'high' }, catalog: [light] }).reason, 'no-suitable-model');
});

test('feature AC-02 quyền adapter và effort kế thừa từng phần', () => {
  assert.deepEqual(select({ capabilities: { model: false, fork_turns: false } }).spawn, {});
  assert.deepEqual(select({ adapter: 'claude', capabilities: { model: true, catalog: true, reasoning_effort: true } }).spawn, {});
  assert.equal(select({ adapter: 'claude' }).reason, 'adapter-unsupported');
  const result = select({ catalog: [{ ...light, efforts: ['invalid', 'high; override'] }] });
  assert.deepEqual(result.spawn, { model: 'unfamiliar-z', fork_turns: 'none' });
  assert.equal(result.effortReason, 'effort-unavailable');
  assert.deepEqual(select({ capabilities: { reasoning_effort: false } }).spawn, { model: 'unfamiliar-z', fork_turns: 'none' });
});

test('feature AC-01 ưu tiên mức suy luận phù hợp khi hai model cùng hạng', () => {
  const first = { ...light, efforts: ['high'] };
  const second = { ...light, id: 'unfamiliar-new', efforts: ['minimal', 'high'] };
  const result = select({ catalog: [first, second] });
  assert.equal(result.spawn.model, 'unfamiliar-new');
  assert.equal(result.spawn.reasoning_effort, 'minimal');
});

test('feature AC-09 nhận nguyên văn danh mục Codex và đọc annotation default', () => {
  const listing = 'Available model overrides (optional; inherited parent model is preferred):\r\n'
    + '- `runtime-econ`: Fast and affordable model for easier tasks. Reasoning efforts: low, medium (default), high.\r\n'
    + '- `runtime-expert`: Our most capable and intuitive model. Reasoning efforts: low (default), high, ultra.\r\n';
  assert.equal(select({ catalog: listing }).spawn.model, 'runtime-econ');
  const result = select({ catalog: listing, task: { ...task, difficulty: 'high' } });
  assert.equal(result.spawn.model, 'runtime-expert');
  assert.equal(result.spawn.reasoning_effort, 'high');
});

test('feature AC-03 chỉ giao phần còn lại sau khi rà tác dụng phụ và có model mạnh hơn', (t) => {
  const cwd = testWorkspace(t);
  for (const denied of [{ attempt: 3 }, { capabilityGap: false }, { sideEffectsReviewed: false }, { remainingOnly: false }]) {
    assert.equal(select({ retry: { ...retry, ...denied } }, { cwd }).spawn, null);
  }
  assert.equal(select({ retry: { ...retry, previous: { model: 'unfamiliar-a' } } }, { cwd }).spawn, null);
  const result = select({ retry }, { cwd });
  assert.equal(result.attempt, 2);
  assert.equal(result.reason, 'capability-escalation');
  assert.deepEqual(result.spawn, { model: 'unfamiliar-a', reasoning_effort: 'high', fork_turns: 'none' });
});

test('feature AC-03 ghi nhật ký cục bộ chỉ với trường cho phép và usage số', (t) => {
  const cwd = testWorkspace(t);
  select({
    task: { ...task, prompt: 'private-prompt' },
    catalog: [{ ...light, description: 'Fast and affordable. private-description' }],
    usage: { input_tokens: 120, output_tokens: 'private-key', total_tokens: -1, cached_tokens: 0, savings: 900 },
    secret: 'private-secret',
  }, { cwd, log: true });
  const path = join(cwd, '.state', 'model-routing', 'routing-test.jsonl');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    taskId: 'T1', role: 'coder', model: 'unfamiliar-z', effort: 'low',
    reason: 'economy-fit', attempt: 1, usage: { input_tokens: 120, cached_tokens: 0 },
  });
});

test('feature AC-03 chỉ một tiến trình được giao lại trước khi có usage', async (t) => {
  const cwd = testWorkspace(t);
  const results = await Promise.all([selectConcurrently(cwd), selectConcurrently(cwd)]);
  assert.deepEqual(results.map(({ spawn }) => spawn?.model ?? null).sort(), ['unfamiliar-a', null].sort());
  assert.equal(select({ retry }, { cwd }).reason, 'retry-blocked');
  assert.equal(select({ task: { ...task, id: 'T2' }, retry }, { cwd }).spawn.model, 'unfamiliar-a');
  assert.equal(select({ retry }, { cwd, session: 'other-session' }).spawn.model, 'unfamiliar-a');
});

test('feature AC-03 bổ sung usage cho lựa chọn đã giữ chỗ khi danh mục thay đổi', (t) => {
  const cwd = testWorkspace(t);
  assert.equal(select({ retry }, { cwd, log: true }).spawn, null);
  assert.equal(select({ retry }, { cwd }).spawn.model, 'unfamiliar-a');
  const update = select({ retry, catalog: [], usage: { input_tokens: 42, output_tokens: 'private' } }, { cwd, log: true });
  assert.equal(update.spawn, null);
  assert.equal(update.reason, 'retry-logged');
  const path = join(cwd, '.state', 'model-routing', 'routing-test.jsonl');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    taskId: 'T1', role: 'coder', model: 'unfamiliar-a', effort: 'high',
    reason: 'capability-escalation', attempt: 2, usage: { input_tokens: 42 },
  });
});

test('AC-PZERO-01 ngữ cảnh dài không thay thế năng lực chuyên môn hoặc tự tăng effort', () => {
  const long = { ...light, description: 'Fast, long-context model', efforts: ['low', 'high'] };
  const input = { task: { ...task, context: 'long' }, catalog: [strong, long] };
  assert.equal(select({ ...input, task: { ...input.task, risk: 'high' } }).spawn.model, strong.id);
  assert.equal(select(input).spawn.model, long.id);
  assert.equal(select(input).spawn.reasoning_effort, 'low');
  assert.equal(select({ ...input, catalog: [{ id: 'opaque', description: 'long-context' }] }).reason, 'no-suitable-model');
});

test('AC-PZERO-01 giao lại vẫn giữ ngưỡng năng lực cao với ngữ cảnh dài', (t) => {
  const input = { task: { ...task, context: 'long' }, catalog: [light, { ...balanced, description: 'Coding long context' }],
    retry: { ...retry, previous: { model: light.id } } };
  assert.equal(select(input, { cwd: testWorkspace(t) }).spawn, null);
});

test('AC-ROUTE-01 dùng chuyên môn sau ngưỡng chất lượng, quyền, ngữ cảnh, không đoán theo giá thiếu hay tên mới', () => {
  const descriptions = { code: 'coding', vision: 'visual understanding', content: 'writing',
    data: 'data analysis', reasoning: 'reasoning', browser: 'computer use' };
  for (const [specialty, description] of Object.entries(descriptions)) {
    const expert = { ...strong, id: 'expert', description: 'Flagship for ' + description, contextWindow: 50000 };
    const neutral = { ...expert, id: 'new-v99', description: 'Flagship for professional tasks', price: 0 };
    const run = (catalog, options) => select({ catalog, task: { ...task, specialty, contextTokens: 20000 }, ...options }).spawn.model;
    assert.equal(run([neutral, expert]), expert.id);
    assert.equal(run([expert, neutral]), expert.id);
    assert.equal(run([neutral]), neutral.id);
    assert.equal(run([expert, neutral], { allowedModels: [neutral.id] }), neutral.id);
    assert.equal(run([{ ...expert, contextWindow: 1000 }, neutral]), neutral.id);
    assert.equal(run([{ ...expert, description: 'Fast for ' + description }, neutral],
      { task: { ...task, risk: 'high', specialty } }), neutral.id);
    assert.equal(run([neutral, { ...expert, description: 'Flagship' }]),
      run([{ ...expert, description: 'Flagship' }, neutral]));
  }
});
