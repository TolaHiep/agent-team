import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createProject, attachRepo } from '../tools/new-project.mjs';
import { readState } from '../tools/lib/state.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'np-'));

test('createProject: tên có dấu cách, đủ file, state đúng', () => {
  const personal = tmp(), workshop = tmp();
  const p = createProject({ name: 'Kế toán 1', kind: 'personal', route: 'feature', roots: { personal, company: tmp() }, workshop });
  assert.equal(p, path.join(personal, 'Kế toán 1'));
  assert.ok(fs.existsSync(path.join(p, '.git')));
  assert.ok(fs.existsSync(path.join(p, '.team', 'spec.md')));
  assert.ok(fs.existsSync(path.join(p, '.team', 'gate.config.json')));
  assert.ok(fs.readFileSync(path.join(p, 'CLAUDE.md'), 'utf8').startsWith('## TRẠNG THÁI'));
  const s = readState(workshop);
  assert.equal(s.project_path, p);
  assert.equal(s.phase, 0);
  assert.equal(s.route, 'feature');
});

test('createProject: thư mục có sẵn và không rỗng thì ném lỗi', () => {
  const personal = tmp();
  fs.mkdirSync(path.join(personal, 'x'));
  fs.writeFileSync(path.join(personal, 'x', 'a.txt'), 'giữ');
  assert.throws(() => createProject({ name: 'x', kind: 'personal', route: 'feature', roots: { personal, company: tmp() }, workshop: tmp() }), /không rỗng/);
  assert.equal(fs.readFileSync(path.join(personal, 'x', 'a.txt'), 'utf8'), 'giữ');
});

test('createProject: kind/route sai thì ném lỗi', () => {
  const roots = { personal: tmp(), company: tmp() };
  assert.throws(() => createProject({ name: 'a', kind: 'zzz', route: 'feature', roots, workshop: tmp() }), /kind/);
  assert.throws(() => createProject({ name: 'a', kind: 'personal', route: 'zzz', roots, workshop: tmp() }), /Tuyến/);
});

test('attachRepo: giữ CLAUDE.md cũ, chèn STATUS một lần, exclude .team/', () => {
  const repo = tmp(), workshop = tmp();
  execFileSync('git', ['init'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# Cũ\nnội dung');
  attachRepo({ path: repo, route: 'bugfix', workshop });
  const c1 = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
  assert.ok(c1.startsWith('## TRẠNG THÁI'));
  assert.ok(c1.includes('# Cũ\nnội dung'));
  fs.writeFileSync(path.join(repo, '.team', 'spec.md'), 'đã sửa');
  attachRepo({ path: repo, route: 'bugfix', workshop });
  const c2 = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
  assert.equal(c2.split('## TRẠNG THÁI').length, 2);
  assert.equal(fs.readFileSync(path.join(repo, '.team', 'spec.md'), 'utf8'), 'đã sửa');
  const ex = fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(ex.split('\n').filter((l) => l.trim() === '.team/').length, 1);
  assert.equal(readState(workshop).project_path, repo);
});

test('attachRepo: không phải git thì ném lỗi tiếng Việt', () => {
  assert.throws(() => attachRepo({ path: tmp(), route: 'bugfix', workshop: tmp() }), /không phải repo git/);
});

test('route explore, review và seo được chấp nhận', () => {
  const roots = { personal: tmp(), company: tmp() };
  createProject({ name: 'a', kind: 'personal', route: 'explore', roots, workshop: tmp() });
  createProject({ name: 'b', kind: 'personal', route: 'review', roots, workshop: tmp() });
  createProject({ name: 'c', kind: 'personal', route: 'seo', roots, workshop: tmp() });
});

test('tên dự án chứa / \\ .. thì bị từ chối', () => {
  const roots = { personal: tmp(), company: tmp() };
  for (const name of ['a/b', 'a\\b', '..', 'x..y']) {
    assert.throws(() => createProject({ name, kind: 'personal', route: 'feature', roots, workshop: tmp() }), /Tên dự án/);
  }
});

test('attachRepo: .git hỏng thì lỗi tiếng Việt và không ghi gì', () => {
  const repo = tmp();
  fs.writeFileSync(path.join(repo, '.git'), 'rác');
  assert.throws(() => attachRepo({ path: repo, route: 'bugfix', workshop: tmp() }), /git bị hỏng/);
  assert.ok(!fs.existsSync(path.join(repo, '.team')));
  assert.ok(!fs.existsSync(path.join(repo, 'CLAUDE.md')));
});
