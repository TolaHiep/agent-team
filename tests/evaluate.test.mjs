import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../tools/lib/evaluate.mjs';

const pass = (name) => ({ name, status: 'pass' });
const base = { phase: 5, route: 'feature', results: [pass('AC-01 ok')], acs: [{ id: 'AC-01', priority: 'P0', text: 'x' }] };
const ev = (o) => evaluate({ ...base, ...o });
const keys = (r) => r.issues.map((i) => i.key);
const finding = (o) => ({ tool: 'semgrep', rule: 'r', file: 'a.js', line: 3, severity: 'high', confidence: 'medium', key: 'sec:semgrep:r:a.js:3', ...o });
const sec = (o = {}) => ({ findings: [], errors: [], threatModelAssumed: false, ...o });

test('baseline xanh', () => assert.equal(ev({ security: sec() }).decision, 'PASS'));

test('AC-COMPAT-02 đối chiếu trước lọc, tách số lượt, khóa duy nhất, trùng và giữ nguyên quyết định', () => {
  const baseline = Object.freeze(['sec:old','sec:old','sec:still']);
  const findings = ['sec:still','sec:still','sec:new','sec:new'].map(key => finding({key}));
  const baselineScope = {phase:5,route:'feature'};
  const r = ev({baseline,baselineScope,security:sec({findings})});
  assert.equal(r.decision,'FAIL');
  assert.deepEqual(keys(r),['sec:new','sec:new']);
  assert.deepEqual(r.baselineComparison, {
    baseline:{total:3,unique:2,duplicates:1}, current:{total:4,unique:2,duplicates:2},
    retained:['sec:still'], added:['sec:new'], absent:['sec:old'], unknown:[]
  });
  assert.deepEqual(ev({baseline:[], baselineScope, security:sec({findings})}).baselineComparison.added,['sec:still','sec:new']);
});

test('AC-COMPAT-02 thiếu quét một phía không suy ra bảo mật đã sạch hoặc phát sinh mới', () => {
  for (const security of [undefined,sec({errors:[{tool:'semgrep',msg:'lỗi'}]})]) {
    const r = ev({baseline:['sec:old','test-fail:fixed'],baselineScope:{phase:5,route:'feature'},security});
    assert.equal(r.decision,'FAIL');
    assert.deepEqual(r.baselineComparison.unknown,['sec:old']);
    assert.deepEqual(r.baselineComparison.absent,['test-fail:fixed']);
  }
  const r = ev({baseline:['tool:semgrep'],baselineScope:{phase:5,route:'feature'},security:sec({findings:[finding({key:'sec:now'})]})});
  assert.deepEqual(r.baselineComparison.unknown,['sec:now']);
  assert.deepEqual(r.baselineComparison.added,[]);
});

test('AC-COMPAT-02 thiếu một công cụ vẫn đối chiếu được công cụ khác', () => {
  const r = ev({baseline:['sec:llm:a','sec:semgrep:b'],baselineScope:{phase:5,route:'feature'},security:sec({errors:[{tool:'llm',msg:'thiếu'}]})});
  assert.deepEqual(r.baselineComparison.unknown,['sec:llm:a']);
  assert.deepEqual(r.baselineComparison.absent,['sec:semgrep:b']);
  assert.match(r.notes.join(),/chưa xác định/i);
});

test('pha 4: test skip -> FAIL', () => {
  const r = ev({ phase: 4, results: [{ name: 't1', status: 'skip' }] });
  assert.equal(r.decision, 'FAIL');
  assert.equal(r.issues[0].key, 'test-skip:t1');
});
test('test fail -> test-fail', () =>
  assert.deepEqual(keys(ev({ phase: 4, results: [{ name: 't1', status: 'fail' }] })), ['test-fail:t1']));
test('pha 4 không xét AC', () => assert.equal(ev({ phase: 4, results: [pass('khác')] }).decision, 'PASS'));
test('pha 4: runErrors -> FAIL', () =>
  assert.deepEqual(keys(ev({ phase: 4, runErrors: [{ key: 'run:test-timeout', msg: 'quá giờ' }] })), ['run:test-timeout']));
test('results rỗng, bugfix -> run:no-results', () =>
  assert.deepEqual(keys(evaluate({ phase: 4, route: 'bugfix', results: [], acs: [] })), ['run:no-results']));
test('pha < 4 -> PASS kèm ghi chú', () => {
  const r = evaluate({ phase: 3, route: 'feature', results: [], acs: [] });
  assert.equal(r.decision, 'PASS');
  assert.match(r.notes.join(), /chưa tới pha chấm/);
});

test('pha 5: P0 thiếu -> ac:AC-01', () => assert.ok(keys(ev({ results: [pass('khác')], security: sec() })).includes('ac:AC-01')));
test('pha 5: P1 = 0.75 -> FAIL ac-p1', () => {
  const acs = [{ id: 'AC-01', priority: 'P0', text: '' }, ...[2, 3, 4, 5].map((n) => ({ id: `AC-0${n}`, priority: 'P1', text: '' }))];
  const results = ['AC-01', 'AC-02', 'AC-03', 'AC-04'].map(pass);
  const r = ev({ acs, results, security: sec() });
  assert.equal(r.decision, 'FAIL');
  assert.ok(keys(r).includes('ac-p1'));
  assert.match(r.issues.find((i) => i.key === 'ac-p1').msg, /75%/);
});
test('P1 = 0.8 -> PASS', () => {
  const acs = [...Array(5)].map((_, n) => ({ id: `AC-0${n + 1}`, priority: 'P1', text: '' }));
  const results = ['AC-01', 'AC-02', 'AC-03', 'AC-04'].map(pass);
  assert.equal(ev({ acs, results, security: sec() }).decision, 'PASS');
});
test('bugfix + acs rỗng -> PASS', () =>
  assert.equal(evaluate({ phase: 5, route: 'bugfix', results: [pass('t')], acs: [], security: sec() }).decision, 'PASS'));
test('feature + acs rỗng -> ac-missing', () => assert.deepEqual(keys(ev({ acs: [], security: sec() })), ['ac-missing']));

test('C8 fail -> PASS, notes có C8', () => {
  const r = ev({ security: sec(), ui: [{ check: 'C8', page: '/', viewport: '1x1', theme: 'light', pass: false, detail: 'x' }] });
  assert.equal(r.decision, 'PASS');
  assert.match(r.notes.join(), /C8/);
});
test('C12 chỉ vào notes', () =>
  assert.equal(ev({ security: sec(), ui: [{ check: 'C12', page: '/', viewport: '1x1', theme: 'light', pass: false }] }).decision, 'PASS'));
test('C3 fail -> ui:C3:...', () =>
  assert.deepEqual(keys(ev({ security: sec(), ui: [{ check: 'C3', page: '/a', viewport: '320x640', theme: 'dark', pass: false }] })), ['ui:C3:/a:320x640:dark']));
test('check lạ (C99) -> chặn', () =>
  assert.equal(ev({ security: sec(), ui: [{ check: 'C99', page: '/', viewport: '1x1', theme: 'light', pass: false }] }).decision, 'FAIL'));
test('ui pass:true -> bỏ qua', () =>
  assert.equal(ev({ security: sec(), ui: [{ check: 'C1', page: '/', viewport: '1x1', theme: 'light', pass: true }] }).decision, 'PASS'));

test('semgrep high/medium -> FAIL; false_positive -> PASS', () => {
  assert.deepEqual(keys(ev({ security: sec({ findings: [finding()] }) })), ['sec:semgrep:r:a.js:3']);
  assert.equal(ev({ security: sec({ findings: [finding({ verdict: 'false_positive' })] }) }).decision, 'PASS');
});
test('finding thiếu key -> sinh từ tool:rule:file:line', () => {
  const { key, ...f } = finding();
  assert.deepEqual(keys(ev({ security: sec({ findings: [f] }) })), ['sec:semgrep:r:a.js:3']);
});
test('finding low/low không chặn', () =>
  assert.equal(ev({ security: sec({ findings: [finding({ severity: 'low' }), finding({ confidence: 'low' })] }) }).decision, 'PASS'));
test('llm khi threatModelAssumed -> notes; scanner vẫn chặn', () => {
  const llm = finding({ tool: 'llm', key: 'sec:llm:r:a.js:3' });
  const r = ev({ security: sec({ threatModelAssumed: true, findings: [llm] }) });
  assert.equal(r.decision, 'PASS');
  assert.ok(r.notes.length > 0);
  assert.equal(ev({ security: sec({ threatModelAssumed: true, findings: [finding()] }) }).decision, 'FAIL');
  assert.equal(ev({ security: sec({ findings: [llm] }) }).decision, 'FAIL');
});
test('security.errors -> tool:<tool>', () => {
  const r = ev({ security: sec({ errors: [{ tool: 'semgrep', msg: 'không chạy' }] }) });
  assert.equal(r.decision, 'FAIL');
  assert.equal(r.issues[0].key, 'tool:semgrep');
  assert.match(r.issues[0].msg, /không chạy/);
  assert.deepEqual(keys(ev({ security: sec({ errors: ['chuỗi trần'] }) })), ['tool:unknown']);
});
test('security undefined ở pha 5 -> tool:security-missing; docs thì không', () => {
  assert.deepEqual(keys(ev({})), ['tool:security-missing']);
  assert.equal(evaluate({ phase: 5, route: 'docs', results: [], acs: [] }).decision, 'PASS');
});

test('pha 6: docsMissing -> docs:<path>', () => {
  assert.deepEqual(keys(ev({ phase: 6, security: sec(), docsMissing: ['README.md'] })), ['docs:README.md']);
  assert.equal(ev({ phase: 5, security: sec(), docsMissing: ['README.md'] }).decision, 'PASS');
});
test('route docs: chỉ luật docs', () => {
  const r = evaluate({ phase: 6, route: 'docs', results: [{ name: 't', status: 'fail' }], acs: [], docsMissing: ['a.md'] });
  assert.deepEqual(keys(r), ['docs:a.md']);
});

test('baseline lọc issue và ghi notes', () => {
  const r = ev({ phase: 4, results: [{ name: 't', status: 'fail' }], baseline: ['test-fail:t'] });
  assert.equal(r.decision, 'PASS');
  assert.match(r.notes.join(), /bỏ qua 1 lỗi có sẵn từ trước/);
});

test('explore/review/seo -> PASS dù results rỗng', () => {
  for (const route of ['explore', 'review', 'seo']) assert.equal(evaluate({ phase: 5, route, results: [], acs: [] }).decision, 'PASS');
});
test('route lạ -> FAIL route:unknown', () =>
  assert.deepEqual(keys(evaluate({ phase: 5, route: 'xyz', results: [], acs: [] })), ['route:unknown']));

// --- fix round 1
test('C1 phase hỏng -> run:bad-phase; phase < 4 nguyên vẫn PASS', () => {
  for (const phase of [undefined, 'abc', NaN, 4.5, null])
    assert.deepEqual(keys(evaluate({ phase, route: 'feature', results: [], acs: [] })), ['run:bad-phase'], String(phase));
  assert.equal(evaluate({ phase: 3, route: 'feature', results: [], acs: [] }).decision, 'PASS');
});
test('C2 ui.pass khác true -> chặn', () => {
  for (const pass of [undefined, null, 'false', 0])
    assert.equal(ev({ security: sec(), ui: [{ check: 'C1', page: '/', viewport: '1x1', theme: 'light', pass }] }).decision, 'FAIL', String(pass));
});
test('C3 finding sai severity/confidence -> tool:bad-finding', () => {
  assert.ok(keys(ev({ security: sec({ findings: [finding({ severity: 'HIGH' })] }) })).includes('tool:bad-finding'));
  assert.ok(keys(ev({ security: sec({ findings: [finding({ confidence: undefined })] }) })).includes('tool:bad-finding'));
  assert.ok(keys(ev({ security: sec({ findings: [null] }) })).includes('tool:bad-finding'));
});
test('C4 security hỏng -> tool:security-missing; threatModelAssumed phải === true', () => {
  for (const security of [{}, { findings: [] }, { errors: [] }, { findings: 'x', errors: [] }, 'x'])
    assert.deepEqual(keys(ev({ security })), ['tool:security-missing']);
  const llm = finding({ tool: 'llm' });
  assert.equal(ev({ security: sec({ threatModelAssumed: 'true', findings: [llm] }) }).decision, 'FAIL');
});
test('C5 baseline không lọc run:/tool:/route:; baseline hỏng bị bỏ qua', () => {
  const r = ev({ security: undefined, baseline: ['tool:security-missing'] });
  assert.deepEqual(keys(r), ['tool:security-missing']);
  const r2 = ev({ phase: 4, results: [{ name: 't', status: 'fail' }], baseline: 'test-fail:t' });
  assert.deepEqual(keys(r2), ['test-fail:t']);
  assert.match(r2.notes.join(), /baseline/);
  assert.deepEqual(keys(evaluate({ phase: 4, route: 'bugfix', results: [], acs: [], baseline: ['run:no-results'] })), ['run:no-results']);
});
test('C6 pha 6 docsMissing không phải mảng -> tool:docs-missing', () => {
  assert.deepEqual(keys(ev({ phase: 6, security: sec(), docsMissing: 'x' })), ['tool:docs-missing']);
  assert.deepEqual(keys(ev({ phase: 6, security: sec() })), ['tool:docs-missing']);
});
test('I2 acs/results không phải mảng -> run:bad-input', () => {
  assert.deepEqual(keys(evaluate({ phase: 5, route: 'bugfix', results: 'x', acs: [] })), ['run:bad-input']);
  assert.deepEqual(keys(evaluate({ phase: 5, route: 'bugfix', results: [], acs: null })), ['run:bad-input']);
  assert.match(evaluate({ phase: 5, route: 'bugfix', results: [] }).issues[0].msg, /acs/);
});
test('ui-major/minor thiếu ui -> tool:ui-missing; ui không phải mảng -> run:bad-input', () => {
  for (const route of ['ui-major', 'ui-minor'])
    assert.deepEqual(keys(evaluate({ phase: 5, route, results: [pass('t')], acs: [], security: sec() })), ['tool:ui-missing']);
  assert.deepEqual(keys(ev({ security: sec(), ui: 'x' })), ['run:bad-input']);
});
test('key finding dự phòng chuẩn hóa \\ thành /', () => {
  const { key, ...f } = finding({ file: 'src\\a.js' });
  assert.deepEqual(keys(ev({ security: sec({ findings: [f] }) })), ['sec:semgrep:r:src/a.js:3']);
});
test('baseline không lọc lỗi AC (ac:, ac-missing, ac-p1, ac-total)', () => {
  const r = ev({ security: sec(), results: [pass('khác')], acs: [{ id: 'AC-01', priority: 'P0', text: 'x' }, { id: 'AC-02', priority: 'P1', text: 'y' }], baseline: ['ac:AC-01', 'ac-p1', 'ac-total'] });
  assert.deepEqual(keys(r).sort(), ['ac-p1', 'ac-total', 'ac:AC-01']);
  assert.deepEqual(keys(ev({ security: sec(), acs: [], baseline: ['ac-missing'] })), ['ac-missing']);
});
