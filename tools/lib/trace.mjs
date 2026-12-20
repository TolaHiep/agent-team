// Truy vết AC trong spec.md sang kết quả test (JUnit XML hoặc acceptance.json).

export function parseAcs(specMd) {
  const re = /^[ \t]*-[ \t]*(AC-(?:[A-Z][A-Z0-9]*-)?\d{2,})[ \t]*\[(P[0-3])\][ \t]*:[ \t]*(\S.*)$/gm;
  const seen = new Set();
  return [...specMd.matchAll(re)].map(([, id, priority, text]) => {
    if (seen.has(id)) throw new Error('Trùng mã tiêu chí ' + id);
    seen.add(id);
    return { id, priority, text: text.trim() };
  });
}

const unesc = (s) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]);

// ponytail: regex, không phải parser XML; testcase lồng nhau không được hỗ trợ (JUnit thật không có).
export function parseJunit(xml) {
  xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  // Giá trị thuộc tính của Node có thể chứa '>' thô nên phải bỏ qua nội dung trong ngoặc kép.
  const re = /<testcase\b((?:[^>"]|"[^"]*")*?)(\/?)>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attr = (k) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(m[1])?.[1];
    const name = unesc(attr('name') ?? '');
    const cls = attr('classname');
    let body = '';
    if (!m[2]) {
      const end = xml.indexOf('</testcase>', re.lastIndex);
      if (end < 0) throw new Error('JUnit XML bị cắt cụt: thiếu </testcase>');
      body = xml.slice(re.lastIndex, end);
    }
    const status = /<skipped\b/.test(body) ? 'skip' : /<(failure|error)\b/.test(body) ? 'fail' : 'pass';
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
