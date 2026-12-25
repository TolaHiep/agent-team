// Before and after the real run. No AC code in the names, so nothing here can stand for the real run in a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeFolder, profile } from './machine-kit.mjs';
import { machine, machineChange, walk } from './machine.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-machine-')), home = join(root, 'nha'), auth = profile(home);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(join(home, path, '..'), { recursive: true }); writeFileSync(join(home, path), text); };
  for (const path of ['.codex/config.toml', '.claude/settings.json', '.agent-studio/owner.json', '.agent-studio/control/auth/agy/.gemini/config/config.json', '.state/sessions/a.json']) put(path, '{"a":1}');
  const agy = '.agent-studio/control/auth/agy/';
  return { root, home, auth, put, agy, after(change) { const before = machine(home, home); change(); return machineChange(before, machine(home, home)); } };
}
const moved = ({ before, after }) => Object.keys(before).filter((area) => before[area] !== after[area]);

test('liên kết cũ của Windows trong hồ sơ agy không làm hỏng việc đọc, và hai lần đọc liền nhau ra như nhau', (t) => {
  const s = setup(t), first = machine(s.home, s.home);
  assert.deepEqual(machine(s.home, s.home), first);
  assert.deepEqual(Object.keys(first.files).filter((name) => name.includes('Content.IE5')), ['agy/AppData/Local/Microsoft/Windows/INetCache/Content.IE5']);
  assert.match(first.files['agy/AppData/Local/Microsoft/Windows/INetCache/Content.IE5'], /liên kết tới .*IE/);
});

test('thư mục không đọc được thì được nêu tên, phần còn lại vẫn được đọc', (t) => {
  const s = setup(t), dir = join(s.home, '.agent-studio/khoa');
  s.put('.agent-studio/khoa/x', '1');
  const open = closeFolder(dir);
  try {
    const { unreadable } = machineChange(machine(s.home, s.home), machine(s.home, s.home));
    assert.equal(unreadable.length, 1); assert.match(unreadable[0], /^\.agent-studio\/khoa không đọc được: E[A-Z]+$/);
    assert.deepEqual(moved(s.after(() => s.put('.agent-studio/owner.json', '{"a":2}'))), ['studio']);
  } finally { open(); }
});

test('đích của liên kết trong trạng thái Studio đổi thì dấu băm đổi, nội dung sau liên kết không được đọc', (t) => {
  const s = setup(t), link = join(s.home, '.agent-studio/noi'), to = (name) => { rmSync(link, { force: true, recursive: true }); mkdirSync(join(s.root, name), { recursive: true }); symlinkSync(join(s.root, name), link, 'junction'); };
  to('mot');
  assert.deepEqual(moved(s.after(() => writeFileSync(join(s.root, 'mot', 'x'), '1'))), []);
  assert.equal(walk(join(s.home, '.agent-studio')).filter(([path]) => path.startsWith(link)).length, 1);
  assert.deepEqual(moved(s.after(() => to('hai'))), ['studio']);
});

test('bộ đệm của Windows và nhật ký của agy chỉ được đếm', (t) => {
  const s = setup(t), found = s.after(() => { for (const path of ['AppData/Local/Microsoft/Windows/INetCache/IE/moi.dat', 'AppData/Local/NVIDIA/DXCache/a.bin', '.gemini/antigravity-cli/log/cli-1.log']) s.put(s.agy + path, 'x'); });
  assert.deepEqual([moved(found), found.signInFilesChanged, found.cacheFilesChanged], [[], [], 3]);
});

test('tệp đăng nhập đổi thì được nêu tên, mất thì trượt; cấu hình đổi thì trượt', (t) => {
  const s = setup(t), session = s.agy + '.gemini/antigravity-unified-session';
  const renewed = s.after(() => s.put(session, 'khoá mới dài hơn'));
  assert.deepEqual([moved(renewed), renewed.signInFilesChanged], [[], ['agy/.gemini/antigravity-unified-session']]);
  assert.doesNotMatch(JSON.stringify(renewed), /khoá mới/);
  assert.deepEqual(moved(s.after(() => rmSync(join(s.home, session)))), ['signIn']);
  assert.deepEqual(s.after(() => s.put(s.agy + 'AppData/Roaming/la.json', 'x')).signInFilesChanged, ['agy/AppData/Roaming/la.json']);
  for (const [path, area] of [[s.agy + '.gemini/config/config.json', 'agyConfig'], ['.codex/config.toml', 'codexConfig'], ['.claude/settings.json', 'claudeSettings'], ['.state/sessions/a.json', 'workshopState']])
    assert.deepEqual(moved(s.after(() => s.put(path, '{"a":22}'))), [area]);
  assert.deepEqual(moved(s.after(() => s.put('.state/sessions/a.json', '{"a":22,"rounds":3}'))), []);
});
