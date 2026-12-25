import assert from 'node:assert/strict';
import test from 'node:test';
import { boss, parseMentions, roles, zones } from '../../tools/studio/public/roster.mjs';

const none = { valid: [], invalid: [], inactive: [] };
const mentions = (text, expected) => assert.deepEqual(parseMentions(text), { ...none, ...expected }, JSON.stringify(text));

test('AC-UX-03 AC-OFF-05 roster names the user Sếp and the coordinator Trưởng phòng', () => {
  assert.equal(boss, 'Sếp');
  const lead = roles.find((role) => role.id === 'lead');
  assert.equal(lead.tag, 'truong-phong');
  assert.equal(lead.label, 'Trưởng phòng');
  assert.equal(lead.zone, 'director');
});

test('AC-CHAT-03 roster gives every role a unique ASCII tag, a Vietnamese name and its Studio status', () => {
  assert.equal(new Set(roles.map((role) => role.tag)).size, roles.length);
  for (const role of roles) {
    assert.match(role.tag, /^[a-z0-9-]+$/);
    assert.ok(role.label && role.vi && role.short, role.id);
  }
  const tags = (active) => roles.filter((role) => role.active === active).map((role) => role.tag).sort();
  assert.deepEqual(tags(true), ['coder', 'explorer', 'qa', 'reviewer', 'truong-phong', 'ui-designer']);
  assert.deepEqual(tags(false), ['architect', 'ba', 'security', 'seo', 'writer']);
});

test('AC-OFF-03 zones follow the approved floor plan, have unique names and hold every role exactly once', () => {
  assert.deepEqual(zones.map(({ id, label, members }) => [id, label, members]), [
    ['analysis', 'Phân tích', ['explorer', 'ba']],
    ['director', 'Phòng Trưởng phòng', ['lead']],
    ['product', 'Sản phẩm', ['architect', 'ui-designer']],
    ['quality', 'Kiểm định', ['qa', 'security']],
    ['engineering', 'Kỹ thuật', ['coder', 'reviewer']],
    ['content', 'Nội dung', ['writer', 'seo']],
  ]);
  assert.equal(new Set(zones.map((zone) => zone.label)).size, zones.length);
  assert.deepEqual(zones.flatMap((zone) => zone.members).sort(), roles.map((role) => role.id).sort());
  for (const role of roles) assert.ok(zones.find((zone) => zone.id === role.zone).members.includes(role.id), role.id);
});

test('AC-CHAT-03 tags match at the start or after whitespace, ignore case and count each role once', () => {
  mentions('@coder làm phần lọc', { valid: ['coder'] });
  mentions('Nhờ @Truong-Phong\n@UI-DESIGNER\t@qa', { valid: ['lead', 'ui-designer', 'qa'] });
  mentions('@coder rồi @CODER và @coder', { valid: ['coder'] });
  mentions('không có tag', none);
});

test('AC-CHAT-03 unknown tags and roles not used in Studio are reported separately, once each', () => {
  mentions('@lead @codr @Codr @qa', { valid: ['qa'], invalid: ['lead', 'codr'] });
  mentions('@seo @BA @seo @coder', { valid: ['coder'], inactive: ['seo', 'ba'] });
  mentions('@coder- xem', { invalid: ['coder-'] });
});

test('AC-CHAT-03 a tag typed with Vietnamese marks is reported as typed in lower case, never dropped or matched by its prefix', () => {
  for (const form of ['NFC', 'NFD']) {
    const typed = (text) => text.normalize(form);
    mentions(typed('@trưởng-phòng ơi'), { invalid: [typed('trưởng-phòng')] });
    mentions(typed('nhờ @Kỹ, @KỸ xem'), { invalid: [typed('kỹ')] });
    mentions(typed('@qa, @qaế'), { valid: ['qa'], invalid: [typed('qaế')] });
    mentions(typed('@Điều_phối @coder_x'), { invalid: [typed('điều_phối'), 'coder_x'] });
    mentions(typed('lê@kỹ.vn x@trưởng `@kỹ` (@kỹ) @kỹ@qa\n> @trưởng-phòng\n```\n@kỹ\n```'), none);
  }
});

test('AC-CHAT-03 a tag may touch punctuation', () => {
  for (const mark of [',', '.', ';', ':', '!', '?', ')', ']', '"', '”', '…', '...', '.)'])
    mentions(`@coder${mark}`, { valid: ['coder'] });
  mentions('@coder, @qa. Làm nhé', { valid: ['coder', 'qa'] });
});

test('AC-CHAT-03 emails, file names, joined words and @ inside a word are not tags', () => {
  for (const text of ['a@coder.vn', 'gửi lead@qa', 'x@coder', '(@coder)', '@coder@qa', '@coder.js', '@coder.đổi', '@ coder', '@'])
    mentions(text, none);
});

test('AC-CHAT-03 tags in fenced code, inline code and quotes are ignored, text around them is not', () => {
  mentions('```\n@coder\n```\n@qa', { valid: ['qa'] });
  mentions('```js\n@coder\n', none);
  mentions('````\n```\n@coder\n```\n@reviewer\n````\n@qa', { valid: ['qa'] });
  mentions('dùng `@coder` rồi @qa', { valid: ['qa'] });
  mentions('dùng `` ` @coder `` rồi @qa', { valid: ['qa'] });
  mentions('```a``` @qa ```b```', { valid: ['qa'] });
  mentions('một dấu ` lẻ rồi @qa', { valid: ['qa'] });
  mentions('`mã`@coder', none);
  mentions('> @coder sửa\r\n  > @reviewer xem\r\n@qa', { valid: ['qa'] });
  mentions('> ```\n> @coder\n@qa', { valid: ['qa'] });
  mentions('a > @coder', { valid: ['coder'] });
});

test('AC-CHAT-03 an unclosed ``` hides the rest only when it starts a line', () => {
  mentions('gõ ``` để mở khối rồi @qa', { valid: ['qa'] });
  mentions('gõ ````` rồi @qa xem ```', { valid: ['qa'] });
  mentions('xem\n  ```js\n@coder', none);
  mentions('xem ```js\n@coder\n```\n@qa', { valid: ['qa'] });
  mentions('gõ `` ``` `` nhé @qa\n```\n@coder\n```', { valid: ['qa'] });
});

test('AC-CHAT-03 inline code spanning lines hides its tags, a stray backtick does not expose code on later lines', () => {
  mentions('dùng `một\n@coder\nhai` rồi @qa', { valid: ['qa'] });
  mentions('dùng ``một `\r\n@coder`` rồi @qa', { valid: ['qa'] });
  mentions('một dấu ` lẻ @qa\ndùng `x @coder y` nhé', { valid: ['qa'] });
});

test('AC-CHAT-03 every line break kind starts a new line for quotes', () => {
  for (const newline of ['\n', '\r', '\r\n', '\u2028', '\u2029'])
    mentions(`xem${newline}> @coder${newline}@qa`, { valid: ['qa'] });
});

test('AC-CHAT-03 roster avoids regex lookbehind, which stops the module loading before Safari 16.4', async () => {
  const { readFileSync } = await import('node:fs');
  assert.doesNotMatch(readFileSync(new URL('../../tools/studio/public/roster.mjs', import.meta.url), 'utf8'), /\(\?<[!=]/);
});
