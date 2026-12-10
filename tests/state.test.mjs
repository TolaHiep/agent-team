import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readState, writeState, bumpRound, StateError, GATED_ROUTES } from '../tools/lib/state.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'state-'));

test('ghi rồi đọc lại bằng nhau (đường dẫn có dấu)', () => {
  const root = tmp();
  const s = { project_path: 'C:\\Users\\An Nguyen\\Desktop\\Công ty\\Kế toán mới', route: 'feature', phase: 3, waiting_user: false, rounds: {}, max_rounds: 5 };
  writeState(root, s);
  assert.deepEqual(readState(root), s);
  assert.ok(!fs.existsSync(path.join(root, '.state', 'active.json.tmp')));
});

test('thư mục trống trả null', () => {
  assert.equal(readState(tmp()), null);
});

test('JSON hỏng ném StateError', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.state'));
  fs.writeFileSync(path.join(root, '.state', 'active.json'), '{hỏng');
  assert.throws(() => readState(root), StateError);
});

test('bumpRound tăng và lưu', () => {
  const root = tmp();
  writeState(root, { project_path: 'x', route: 'bugfix', phase: 4, waiting_user: false, rounds: {}, max_rounds: 5 });
  bumpRound(root, 4);
  assert.equal(bumpRound(root, 4), 2);
  const s = readState(root);
  assert.equal(s.rounds['4'], 2);
  assert.equal(s.rounds['5'] ?? 0, 0);
});

test('bumpRound không có state thì ném StateError', () => {
  assert.throws(() => bumpRound(tmp(), 1), StateError);
});

test('GATED_ROUTES', () => {
  assert.deepEqual(GATED_ROUTES, ['feature', 'bugfix', 'ui-major', 'ui-minor', 'refactor', 'docs']);
});

test('bumpRound: giá trị cũ không phải số nguyên coi như 0', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'br-'));
  writeState(root, { rounds: { 4: 'x' } });
  assert.equal(bumpRound(root, 4), 1);
});
