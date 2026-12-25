// Single source for names, tags, zones and @tag parsing. Runs in the browser and in Node, so no DOM here.
export const boss = 'Sếp';

export const roles = [
  { id: 'lead', tag: 'truong-phong', label: 'Trưởng phòng', vi: 'Điều phối và chia việc', short: 'TP', zone: 'director', active: true },
  { id: 'explorer', tag: 'explorer', label: 'Explorer', vi: 'Khảo sát mã nguồn', short: 'Ex', zone: 'analysis', active: true },
  { id: 'ba', tag: 'ba', label: 'BA', vi: 'Phân tích nghiệp vụ', short: 'BA', zone: 'analysis', active: false },
  { id: 'architect', tag: 'architect', label: 'Architect', vi: 'Kiến trúc', short: 'Ar', zone: 'product', active: false },
  { id: 'ui-designer', tag: 'ui-designer', label: 'UI Designer', vi: 'Thiết kế giao diện', short: 'UI', zone: 'product', active: true },
  { id: 'coder', tag: 'coder', label: 'Coder', vi: 'Lập trình', short: 'Co', zone: 'engineering', active: true },
  { id: 'reviewer', tag: 'reviewer', label: 'Reviewer', vi: 'Rà soát code', short: 'Rv', zone: 'engineering', active: true },
  { id: 'qa', tag: 'qa', label: 'QA', vi: 'Kiểm thử', short: 'QA', zone: 'quality', active: true },
  { id: 'security', tag: 'security', label: 'Security', vi: 'Bảo mật', short: 'Se', zone: 'quality', active: false },
  { id: 'writer', tag: 'writer', label: 'Writer', vi: 'Viết tài liệu', short: 'Wr', zone: 'content', active: false },
  { id: 'seo', tag: 'seo', label: 'SEO', vi: 'Tối ưu tìm kiếm', short: 'SEO', zone: 'content', active: false },
];

// Floor plan order: top row left to right, then bottom row.
export const zones = [
  { id: 'analysis', label: 'Phân tích' },
  { id: 'director', label: 'Phòng Trưởng phòng' },
  { id: 'product', label: 'Sản phẩm' },
  { id: 'quality', label: 'Kiểm định' },
  { id: 'engineering', label: 'Kỹ thuật' },
  { id: 'content', label: 'Nội dung' },
].map((zone) => ({ ...zone, members: roles.filter((role) => role.zone === zone.id).map((role) => role.id) }));

const codeMark = '\uFFFC'; // Not a space, so "`x`@coder" does not become a tag after whitespace.
const lineBreak = /\r\n?|[\u2028\u2029]/g;
const quoteLine = /(^|\n)[^\S\n]*>[^\n]*/g;
// An unclosed ``` hides the rest only at the start of a line; the last branch skips other backtick runs whole.
const fence = /(?:^|\n)[^\S\n]*(`{3,})[\s\S]*?(?:\1`*|$)|(`{3,})(?!`)[\s\S]*?\2`*|`+/g;
// Any letter is captured, so a tag typed with Vietnamese marks is reported as invalid instead of being ignored.
const tagPattern = /(?:^|\s)@([\p{L}\p{N}\p{M}_-]+)(?![\p{L}\p{N}\p{M}_@-]|\.[\p{L}\p{N}])/gu;

function dropInlineCode(text, sameLine) {
  const parts = text.split(/(`+)/); // Odd items are backtick runs.
  for (let i = 1; i < parts.length; i += 2) {
    for (let j = i + 2; j < parts.length && !(sameLine && parts[j - 1].includes('\n')); j += 2) {
      if (parts[j] !== parts[i]) continue;
      parts.fill('', i, j + 1);
      parts[i] = codeMark;
      i = j;
      break;
    }
  }
  return parts.join('');
}

export function parseMentions(text) {
  let prose = text.replace(lineBreak, '\n').replace(quoteLine, '$1');
  // Same-line code goes first, so a stray backtick cannot pair with one that opens code on a later line.
  prose = dropInlineCode(prose, true).replace(fence, (match, line, middle) => (line || middle ? codeMark : match));
  prose = dropInlineCode(prose, false);
  const valid = new Set(), invalid = new Set(), inactive = new Set();
  for (const [, name] of prose.matchAll(tagPattern)) {
    const tag = name.toLowerCase();
    const role = roles.find((item) => item.tag === tag);
    if (!role) invalid.add(tag);
    else (role.active ? valid : inactive).add(role.id);
  }
  return { valid: [...valid], invalid: [...invalid], inactive: [...inactive] };
}
