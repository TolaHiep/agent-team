// Truy vết AC trong spec.md sang kết quả test (JUnit XML hoặc acceptance.json).

export function parseAcs(specMd, selected) {
  const re = /^[ \t]*-[ \t]*(AC-(?:[A-Z][A-Z0-9]*-)?\d{2,})[ \t]*\[(P[0-3])\][ \t]*:[ \t]*(\S.*)$/gm;
  const seen = new Set();
  return [...specMd.matchAll(re)].filter(([, id]) => !selected || selected.includes(id)).map(([, id, priority, text]) => {
    if (seen.has(id)) throw new Error('Trùng mã tiêu chí ' + id);
    seen.add(id);
    return { id, priority, text: text.trim() };
  });
}

const unesc = (s) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]);

function withoutComments(xml) {
  let out = '', from = 0;
  for (let at; (at = xml.indexOf('<!--', from)) >= 0;) {
    const end = xml.indexOf('-->', at + 4);
    if (end < 0) break; // Chú thích không đóng thì giữ nguyên.
    out += xml.slice(from, at);
    from = end + 3;
  }
  return out + xml.slice(from);
}

// Vị trí '>' đầu tiên ngoài ngoặc kép: giá trị thuộc tính của Node có thể chứa '>' thô.
function tagEnd(xml, from) {
  const mark = /[">]/g;
  for (;;) {
    mark.lastIndex = from;
    const m = mark.exec(xml);
    if (!m || m[0] === '>') return m ? m.index : -1;
    from = xml.indexOf('"', m.index + 1) + 1;
    if (!from) return -1;
  }
}

// ponytail: không phải parser XML; testcase lồng nhau không được hỗ trợ (JUnit thật không có).
// Mã được kiểm tự ghi tệp này, nên mỗi đoạn chỉ được quét một số lần cố định dù nội dung thế nào.
export function parseJunit(xml) {
  xml = withoutComments(xml);
  // Vị trí khớp đầu tiên kể từ `from`, nhớ lại giữa các lần hỏi; `from` không được lùi.
  const finder = (re) => {
    let at = -1;
    return (from) => {
      if (at < from) { re.lastIndex = from; at = re.exec(xml)?.index ?? Infinity; }
      return at;
    };
  };
  const quote = finder(/"/g), closing = finder(/<\/testcase>/g), skipped = finder(/<skipped\b/g), failed = finder(/<(?:failure|error)\b/g);
  const open = /<testcase\b/g, out = [];
  // Thẻ mở có đóng được hay không chỉ phụ thuộc số dấu ngoặc kép phía trước là chẵn hay lẻ: một thẻ không đóng được
  // thì mọi thẻ sau cùng tính chẵn lẻ cũng vậy, khỏi quét lại.
  const unclosed = [false, false];
  let counted = 0, odd = 0;
  while (open.exec(xml)) {
    const start = open.lastIndex;
    while (quote(counted) < start) { counted = quote(counted) + 1; odd ^= 1; }
    const end = unclosed[odd] ? -1 : tagEnd(xml, start);
    if (end < 0) { unclosed[odd] = true; continue; }
    counted = open.lastIndex = end + 1;
    const attrs = xml.slice(start, end);
    const attr = (k) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(attrs)?.[1];
    const name = unesc(attr('name') ?? '');
    const cls = attr('classname');
    let status = 'pass';
    if (!attrs.endsWith('/')) {
      const close = closing(counted);
      if (close === Infinity) throw new Error('JUnit XML bị cắt cụt: thiếu </testcase>');
      status = skipped(counted) < close ? 'skip' : failed(counted) < close ? 'fail' : 'pass';
    }
    out.push({ name: cls ? `${unesc(cls)} ${name}` : name, status });
  }
  return out;
}

export function parseAcceptance(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch (e) {
    throw new Error(`acceptance.json không phải JSON hợp lệ: ${e.message}`);
  }
  if (!Array.isArray(data)) throw new Error('acceptance.json phải là một mảng [{ac, pass, skipped}]');
  return data.map((r) => {
    if (r === null || typeof r !== 'object' || typeof r.ac !== 'string' || !r.ac.trim())
      throw new Error('acceptance.json: mỗi phần tử phải là object có trường ac (chuỗi không rỗng)');
    return { name: r.ac, status: r.skipped === true ? 'skip' : r.pass === true ? 'pass' : 'fail' };
  });
}

export function coverage(acs, results) {
  const byAc = acs.map(({ id, priority }) => {
    const re = new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w|-\\d)`);
    const hit = results.filter((r) => re.test(r.name));
    const full = hit.some((r) => r.status === 'pass') && hit.every((r) => r.status === 'pass');
    return { id, priority, status: full ? 'FULL' : 'NONE' };
  });
  const ratio = (xs) => (xs.length ? xs.filter((a) => a.status === 'FULL').length / xs.length : 1);
  return {
    byAc,
    p0: ratio(byAc.filter((a) => a.priority === 'P0')),
    p1: ratio(byAc.filter((a) => a.priority === 'P1')),
    total: ratio(byAc),
  };
}
