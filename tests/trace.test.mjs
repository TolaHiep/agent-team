import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAcs, parseJunit, parseAcceptance, coverage } from '../tools/lib/trace.mjs';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

test('parseAcs lấy mọi AC đúng định dạng', () => {
  const md = '# Spec\n- AC-01 [P0]: đăng nhập\n  - AC-02 [P1]: đăng xuất\n- AC-10 [P2] : báo cáo\n- AC-9 [P0]: sai\n- AC-03 [P4]: sai\n';
  assert.deepEqual(parseAcs(md), [
    { id: 'AC-01', priority: 'P0', text: 'đăng nhập' },
    { id: 'AC-02', priority: 'P1', text: 'đăng xuất' },
    { id: 'AC-10', priority: 'P2', text: 'báo cáo' },
  ]);
});

test('parseJunit đọc định dạng Node', () => {
  const r = parseJunit(fx('junit-node.xml'));
  assert.deepEqual(r.map((x) => x.status), ['pass', 'fail', 'skip']);
  assert.equal(r[0].name, 'test a b');
  assert.equal(r[1].name, 'test f & <x>');
});

test('parseJunit đọc định dạng Playwright, thiếu classname', () => {
  const r = parseJunit(fx('junit-playwright.xml'));
  assert.deepEqual(r.map((x) => x.status), ['pass', 'fail', 'skip']);
  assert.equal(r[0].name, 'login.spec.ts AC-01 đăng nhập "ok"');
  assert.equal(parseJunit('<testcase name="x"/>')[0].name, 'x');
  assert.deepEqual(parseJunit('<testcase name="e"><error/></testcase>'), [{ name: 'e', status: 'fail' }]);
});

test('parseAcceptance', () => {
  const r = parseAcceptance('[{"ac":"AC-01","pass":true},{"ac":"AC-02","pass":false},{"ac":"AC-03","skipped":true,"pass":true}]');
  assert.deepEqual(r.map((x) => x.status), ['pass', 'fail', 'skip']);
  assert.equal(r[0].name, 'AC-01');
  assert.throws(() => parseAcceptance('{oops'), /JSON/);
  assert.throws(() => parseAcceptance('{}'), /mảng/);
});

const acs = [{ id: 'AC-01', priority: 'P0', text: '' }, { id: 'AC-02', priority: 'P1', text: '' }];
const st = (res, i = 0) => coverage(acs, res).byAc[i].status;

test('coverage', () => {
  assert.equal(st([{ name: 'AC-01 đăng nhập', status: 'pass' }]), 'FULL');
  assert.equal(st([{ name: 'AC-01 a', status: 'pass' }, { name: 'AC-01 b', status: 'fail' }]), 'NONE');
  assert.equal(st([{ name: 'AC-01 a', status: 'pass' }, { name: 'AC-01 b', status: 'skip' }]), 'NONE');
  assert.equal(st([{ name: 'AC-010 x', status: 'pass' }]), 'NONE');
  assert.equal(st([{ name: 'XAC-01 x', status: 'pass' }]), 'NONE');
  assert.equal(st([{ name: 'test/AC-01', status: 'pass' }]), 'FULL');
  const c = coverage(acs, [{ name: 'AC-01 a', status: 'pass' }]);
  assert.deepEqual([c.p0, c.p1, c.total], [1, 0, 0.5]);
  assert.deepEqual(coverage([], []), { byAc: [], p0: 1, p1: 1, total: 1 });
});

test('parseJunit cắt cụt thì throw, không được pass', () => {
  assert.throws(() => parseJunit('<testcase name="AC-01"><failure/>'), /cắt cụt/);
});

test('parseJunit bỏ qua comment XML', () => {
  const r = parseJunit('<!-- <testcase name="ma"/> --><testcase name="that"/>');
  assert.deepEqual(r, [{ name: 'that', status: 'pass' }]);
});

test('parseJunit giữ nguyên cách đọc ở các dạng khó', () => {
  const read = (xml) => parseJunit(xml).map(({ name, status }) => name + ':' + status);
  assert.deepEqual(read('<testcase name="a > b" classname="c/"/><testcase name="d"\n time="1"\n></testcase>'), ['c/ a > b:pass', 'd:pass']);
  // Trạng thái chỉ lấy trong thân của đúng testcase đó; skipped đứng trước failure.
  assert.deepEqual(read('<testcase name="a"></testcase><skipped/><testcase name="b"><failure/><skipped/></testcase><failure/><testcase name="c"><errors/></testcase>'), ['a:pass', 'b:skip', 'c:pass']);
  // Thẻ mở không có '>' ngoài ngoặc kép thì bỏ qua, thẻ sau vẫn được đọc.
  assert.deepEqual(read('<testcase name="a" x="<testcase name="b"><error/></testcase>'), ['b:fail']);
  assert.deepEqual(read('<testcase name="a"'), []);
  assert.deepEqual(read('<testc<!-- x -->ase name="a"/><!-- <testcase name="b"/>'), ['a:pass', 'b:pass']);
});

test('parseAcceptance chặt chẽ', () => {
  for (const p of ['"false"', '"no"', '1']) {
    assert.equal(parseAcceptance(`[{"ac":"AC-01","pass":${p}}]`)[0].status, 'fail');
  }
  assert.equal(parseAcceptance('[{"ac":"AC-01","skipped":"true","pass":true}]')[0].status, 'pass');
  for (const bad of ['[null]', '[{"pass":true}]', '[{"ac":"","pass":true}]', '[{"ac":5}]', '[1]']) {
    assert.throws(() => parseAcceptance(bad), /acceptance\.json/, bad);
  }
});

test('coverage: token id có hậu tố -tên', () => {
  assert.equal(st([{ name: 'AC-01-login', status: 'pass' }]), 'FULL');
  assert.equal(st([{ name: 'AC-01-login.spec.ts x', status: 'pass' }]), 'FULL');
  assert.equal(st([{ name: 'AC-01-2 x', status: 'pass' }]), 'NONE');
});

test('mẫu spec không có AC thật, mẫu plan không tự gắn (giả định)', () => {
  assert.deepEqual(parseAcs(readFileSync(new URL('../templates/spec.md', import.meta.url), 'utf8')), []);
  assert.doesNotMatch(readFileSync(new URL('../templates/plan.md', import.meta.url), 'utf8'), /\(giả định\)/);
});

test('AC-PZERO-05 tách AC theo phạm vi, giữ AC cũ và hậu tố tên test', () => {
  const spec = parseAcs('- AC-01 [P0]: cũ\n- AC-SEO-01 [P0]: mới\n- AC-SEO2-01 [P1]: khác');
  assert.deepEqual(spec.map(a=>a.id),['AC-01','AC-SEO-01','AC-SEO2-01']);
  const junit = parseJunit('<testcase name="AC-SEO-01-login"/><testcase name="AC-SEO2-010"/>');
  assert.deepEqual(coverage(spec,junit).byAc.map(r=>r.status),['NONE','FULL','NONE']);
  const accepted = parseAcceptance('[{"ac":"AC-01","pass":true}]');
  assert.deepEqual(coverage(spec,accepted).byAc.map(r=>r.status),['FULL','NONE','NONE']);
});

test('AC-PZERO-05 chặn khai báo trùng mã kể cả khi khác ưu tiên', () => {
  for (const id of ['AC-01','AC-SEO-01']) {
    assert.throws(()=>parseAcs('- '+id+' [P0]: a\n- '+id+' [P1]: b'), /trùng/i);
  }
});
