import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isSeoGate } from './state.mjs';

const audit = /^audit-\d{4}-\d\d-\d\d\.md$/;
const periodHeading = /^## Kỳ GEO\n(\d{4}-(?:0[1-9]|1[0-2])|Q[1-4] \d{4})$/m;
const required = {
  A: [audit], B: [audit],
  C: [/^keywords\.md$/, /^briefs\/[a-z0-9_-]+\.md$/],
  D: [/^content\/[a-z0-9_-]+\.md$/],
};
const substantive = s => typeof s === 'string' && /\p{L}/u.test(s.replace(/^[ \t]*#{1,6}[ \t]+.*$/gm, '')) &&
  !/\b(?:TODO|TBD|FIXME|placeholder|N\/A)\b|\[CẦN |^\s*(?:đạt|pass|chưa đo|không rõ)\s*$/iu.test(s);
const approved = r => r?.status === 'PASS' && substantive(r.evidence);
const missing = s => /^chưa đo vì /iu.test(s) && substantive(s.slice('Chưa đo vì '.length));
const link = s => /(?:https?:\/\/[^\s/]+|(?:^|\]\()\/[^\s/]+)/iu.test(s);
const source = s => substantive(s) && !/chưa đo/iu.test(s) &&
  /https?:\/\/[^\s/]+|[^\s/]+\.(?:jsonl?|csv|tsv|xlsx|pdf|txt|html?|md|xml|log)\b/iu.test(s);

// Chỉ đọc các tên đã khớp danh sách theo mode. Không theo liên kết ngoài hồ sơ.
function read(dir, file) {
  try {
    const p = path.join(dir, file);
    if (fs.realpathSync(p) !== fs.realpathSync.native(dir) + path.sep + path.normalize(file)) return '';
    const stat = fs.statSync(p);
    if (stat.isFile() && stat.size <= 4 * 1024 * 1024) return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  } catch { /* Tệp bắt buộc thiếu hoặc không đọc được. */ }
  return '';
}

function report(dir, file) {
  const markdown = read(dir, file).replaceAll('\r\n', '\n');
  const [first, ...lines] = markdown.split('\n');
  const body = lines.join('\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '').trim();
  return { first, body, digest: () => createHash('sha256').update(markdown.trimEnd()).digest('hex') };
}

function geo(parts, fail, note) {
  const sample = parts.get('Mẫu') ?? '';
  const src = parts.get('Nguồn') ?? '';
  const n = Number(sample);
  if (missing(sample)) note('Mẫu');
  else if (!/^[1-9]\d*$/.test(sample) || !Number.isSafeInteger(n)) fail('Mẫu');
  if (!source(src)) {
    if (missing(sample) && missing(src)) note('Nguồn');
    else fail('Nguồn');
  }
  for (const name of ['Nhắc', 'Trích', 'Đề xuất']) {
    const value = parts.get(name) ?? '';
    if (missing(value)) { note(name); continue; }
    const ratio = /^(\d+)\/(\d+)$/.exec(value);
    if (!ratio || Number(ratio[2]) !== n || Number(ratio[1]) > n) fail(name);
  }
}

function keywords(body) {
  const rows = body.split('\n').map(l => l.trim()).filter(l => l.startsWith('|'))
    .map(l => l.replace(/^\||\|$/g, '').split('|').map(s => s.trim()));
  const [header, divider, ...data] = rows;
  return ['Cụm từ khoá','Ý định','Trang đích'].every((s,i) => header?.[i] === s && /^:?-{3,}:?$/.test(divider?.[i])) &&
    data.length && data.every(row => substantive(row[0]) && substantive(row[1]) && link(row[2]));
}

function validate(mode, file, body, fail, note) {
  const parts = new Map();
  for (const block of body.split(/^##[ \t]+/m).slice(1)) {
    const [key, ...lines] = block.split(/\r?\n/);
    if (parts.has(key.trim())) fail('mục trùng ' + key);
    parts.set(key.trim(), lines.join('\n').trim());
  }
  const claims = body.replace(/https?:\/\/\S+|(?:^|[\s|(])\/\S+|^\s*\d+\.\s+|\bH[1-6]\b/gim, '');
  if (/\d/.test(claims) && !source(parts.get('Nguồn'))) fail('Nguồn cho số liệu');
  if (file === 'context.md') return;
  if (mode === 'B') return geo(parts, fail, note);
  const need = name => {
    const value = parts.get(name);
    if (!substantive(value) || /chưa đo/iu.test(value)) fail(name);
  };
  if (mode === 'A') {
    if (!/^https?:\/\/[^\s/]+\S*$/iu.test(parts.get('URL') ?? '')) fail('URL');
    for (const k of ['Bằng chứng', 'Ưu tiên', 'Cách xử lý']) need(k);
  } else if (mode === 'C') {
    if (file === 'keywords.md') {
      if (!keywords(body)) fail('bảng cụm từ khoá, ý định và trang đích');
    } else need('Brief');
  } else {
    for (const k of ['Title', 'Description', 'Slug', 'Bài viết']) need(k);
    if (!link(parts.get('Liên kết'))) fail('Liên kết');
  }
}

export function checkSeo(dir, phase, phaseId, mode) {
  const issues = [], notes = [];
  const fail = (key, msg) => issues.push({key:'seo:' + key, msg});
  const result = () => ({decision:issues.length ? 'FAIL' : 'PASS', issues, notes});
  if (!isSeoGate('seo', phase) || typeof phaseId !== 'string' || !phaseId.trim()) fail('phase', 'Cần pha 6 và phaseId của lượt SEO.');
  if (typeof mode !== 'string' || !Object.hasOwn(required, mode)) fail('mode', 'Chưa chọn seo_mode=A/B/C/D.');
  if (issues.length) return result();

  let record;
  try { record = JSON.parse(read(dir, 'handoff.json')); } catch { /* Kiểm bên dưới. */ }
  if (record?.mode !== mode || record.phaseId !== phaseId || !Array.isArray(record.outputs)) {
    fail('handoff', 'Cần handoff.json đúng phaseId, mode và danh sách outputs.');
    return result();
  }
  if (!approved(record.reviewer)) fail('reviewer', 'Cần reviewer xác nhận nội dung và nguồn.');
  if ((mode === 'A' || record.technical !== false || record.qa !== undefined) && !approved(record.qa)) {
    fail('qa', 'Cần QA xác nhận phần kỹ thuật.');
  }
  const patterns = required[mode];
  const outputs = new Set(record.outputs);
  if (!patterns.every(re => [...outputs].some(file => typeof file === 'string' && re.test(file)))) {
    fail('outputs', 'Thiếu đầu ra cho chế độ ' + mode);
  }
  const marker = '<!-- seo:' + mode + ':' + phaseId + ' -->';
  for (const file of ['context.md', ...outputs]) {
    if (file !== 'context.md' && !patterns.some(re => typeof file === 'string' && re.test(file))) {
      fail('outputs', 'Tên tệp không thuộc chế độ ' + mode);
      continue;
    }
    const {first, body, digest} = report(dir, file);
    if (first !== marker || !substantive(body)) {
      fail(file, file + ' thiếu nội dung hoặc sai mã lượt.');
      continue;
    }
    if (mode === 'B' && file !== 'context.md' && (/^##[ \t]+(?:Kỳ GEO|Chi tiết GEO và GA4)\s*$/imu.test(body)
      || record.reviewer?.digests?.[file] !== undefined || record.qa?.digests?.[file] !== undefined)) {
      if (!periodHeading.test(body)
        || !/^## Chi tiết GEO và GA4$/m.test(body) || record.technical !== true) {
        fail(file,'Báo cáo kỳ cần kỳ GEO, chi tiết GEO và GA4 và kiểm kỹ thuật.');
      }
      const expected = digest();
      for (const role of ['reviewer','qa']) {
        if (!approved(record[role]) || record[role].digests?.[file] !== expected) {
          fail(role,'Cần xác nhận đúng nội dung, nguồn và kỳ của ' + file);
        }
      }
    }
    validate(mode, file, body,
      key => fail(file, file + ' thiếu hoặc sai ' + key),
      key => notes.push(file + ' — ' + key + ' chưa đo.'));
  }
  return result();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, file, phaseId, period] = process.argv.slice(2);
  if (cmd !== 'digest' || !file || !audit.test(path.basename(file)) || !phaseId?.trim() || !period) {
    console.error('Dùng node tools/lib/seo-gate.mjs digest <audit-YYYY-MM-DD.md> <phaseId> <kỳ>');
    process.exitCode = 2;
  } else {
    const {first, body, digest} = report(path.dirname(file), path.basename(file));
    if (first !== '<!-- seo:B:' + phaseId + ' -->' || periodHeading.exec(body)?.[1] !== period) {
      console.error('Không đọc được báo cáo B hoặc sai mã lượt, kỳ GEO.');
      process.exitCode = 1;
    } else console.log(digest());
  }
}
