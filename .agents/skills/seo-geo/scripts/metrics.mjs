// node metrics.mjs file.json | node metrics.mjs gsc|ga4 file.csv period source
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { signals, brandRates, promptCatalog, describePeriod, auditReport, checkCombinations, geoLimit } from './geo-report.mjs';

const text = value => typeof value === 'string' && value.trim() !== '';
const count = value => Number.isSafeInteger(value) && value >= 0;
const key = (...values) => JSON.stringify(values);

function timestamp(value) {
  if (!text(value) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number(value.slice(11,13)) < 24 && Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

function aggregate(data, type, result, catalog) {
  const buckets = new Map();
  const rows = data[type];
  if (!Array.isArray(rows)) {
    if (rows !== undefined) result.invalid.push({type, reason:'Cần mảng dữ liệu'});
    return [];
  }
  const { brands } = data;
  const validBrands = Array.isArray(brands) && brands.length && brands.every(text) && brands.length === new Set(brands).size;
  const seen = new Set();
  const repeats = new Set();
  for (const [index, row] of rows.entries()) {
    const reject = reason => result.invalid.push({ type, row:index + 1, reason });
    if (!text(row?.source) || !text(row.period)) {
      reject('Thiếu nguồn hoặc kỳ');
      continue;
    }
    const {source, clicks, impressions, referral, sessions, conversions} = row;
    const period = row.period.trim().replace(/^(\d{4})-(\d)$/, '$1-0$2');
    if (/^\d{4}-\d+$/.test(period) && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      reject('Tháng không hợp lệ');
      continue;
    }
    if (type === 'geo') {
      const {id, at, platform, market, group, prompt} = row;
      if (!validBrands || !timestamp(at) || ![id, platform, market, group, prompt].every(text)
        || !signals.every(field => Array.isArray(row[field]) && row[field].every(name => brands.includes(name)))) {
        reject('Sai thương hiệu, thời điểm, điều kiện hoặc chỉ số GEO');
        continue;
      }
      const conditions = {platform, market, group, period};
      if (catalog) {
        const {version, model, searchMode, repeat} = row;
        const day = at.slice(0,7);
        const quarter = 'Q' + Math.ceil(Number(day.slice(5))/3) + ' ' + day.slice(0,4);
        if (period !== day && period !== quarter) {
          reject('Ngày phản hồi ngoài kỳ');
          continue;
        }
        if (!catalog.get(version)?.prompts.has(prompt) || ![model,searchMode].every(text) || !count(repeat) || !repeat) {
          reject('Sai bộ prompt, model, chế độ tìm kiếm hoặc lần lặp');
          continue;
        }
        Object.assign(conditions,{version,model,searchMode});
      }
      const sample = key(source.trim(),id.trim());
      const trial = key(conditions,prompt,row.repeat);
      if (seen.has(sample) || (catalog && repeats.has(trial))) {
        result.duplicates++;
        continue;
      }
      seen.add(sample);
      if (catalog) repeats.add(trial);
      const k = key(conditions);
      if (!buckets.has(k)) buckets.set(k, {...conditions, rows:[]});
      buckets.get(k).rows.push({...row, rowNumber:index+1});
    } else if (type === 'gsc') {
      if (!count(clicks) || !count(impressions) || clicks > impressions) {
        reject('Sai lượt nhấp hoặc hiển thị');
        continue;
      }
      const k = key(source,period);
      const total = buckets.get(k) ?? {source, period, clicks:0, impressions:0};
      total.clicks += clicks;
      total.impressions += impressions;
      total.ctr = total.impressions ? total.clicks / total.impressions : null;
      buckets.set(k, total);
    } else {
      if (!text(referral) || !count(sessions) || !Number.isFinite(conversions) || conversions < 0) {
        reject('Sai nguồn truy cập, phiên hoặc chuyển đổi');
        continue;
      }
      const k = key(source,period,referral);
      const total = buckets.get(k) ?? {source, period, referral, sessions:0, conversions:0};
      total.sessions += sessions;
      total.conversions += conversions;
      buckets.set(k, total);
    }
  }
  return [...buckets.values()];
}

function measure({rows, ...dimensions}, brands) {
  const samples = rows.map(({source,id,at}) => ({source,id,at}));
  const counts = new Map();
  for (const {prompt} of rows) counts.set(prompt, (counts.get(prompt) ?? 0) + 1);
  const prompts = [...counts.keys()].sort();
  const promptCounts = Object.fromEntries(counts);
  return {...dimensions, samples, prompts, promptCounts, size:rows.length, brands:brandRates(rows,brands)};
}

function periodOrder(period) {
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (month) return {unit:'month', order:Number(month[1]) * 12 + Number(month[2])};
  const quarter = /^Q([1-4]) (\d{4})$/.exec(period);
  if (quarter) return {unit:'quarter', order:Number(quarter[2]) * 12 + Number(quarter[1]) * 3};
  return {order:Infinity};
}

export function metrics(data) {
  const result = { invalid:[], duplicates:0, comparisons:[], unmeasured:{} };
  const catalog = data.promptSets === undefined ? null : promptCatalog(data.promptSets, result.invalid);
  if (catalog) result.standardizedComparisons = [];
  for (const type of ['geo','gsc','ga4']) {
    result[type] = aggregate(data, type, result, catalog);
    if (!result[type].length) result.unmeasured[type] = 'Chưa đo vì thiếu mẫu hợp lệ có nguồn và kỳ.';
  }
  checkCombinations(result.geo, catalog, data.brands);
  const previous = new Map();
  const ordered = result.geo.map(bucket => {
    const current = measure(bucket, data.brands);
    if (catalog) describePeriod(current, bucket.rows, catalog.get(bucket.version), data, result);
    return {current, ...periodOrder(bucket.period)};
  }).sort((a,b) => a.order - b.order);
  result.geo = ordered.map(entry => entry.current);
  const firstPeriod = new Map();
  for (const {current,unit} of ordered) {
    if (!unit) {
      current.comparisonSkipped = 'Không xác định được thứ tự kỳ. Hãy dùng YYYY-MM hoặc Q1 đến Q4 kèm năm, ví dụ Q4 2025.';
      continue;
    }
    const {platform,market,group,prompts} = current;
    const {version,model,searchMode} = current;
    const extra = catalog ? {version,model,searchMode} : {};
    const k = key(unit,platform,market,group,catalog ? extra : prompts);
    const prev = previous.get(k);
    previous.set(k, current);
    if (!firstPeriod.has(unit)) firstPeriod.set(unit,current.period);
    if (catalog && (current.insufficient.length || prev?.insufficient.length)) {
      current.comparisonSkipped = 'Thiếu mẫu theo ngưỡng của bộ prompt ở kỳ này hoặc kỳ trước.';
      continue;
    }
    if (!prev) {
      if (catalog && firstPeriod.get(unit) !== current.period) current.comparisonSkipped = 'Thay đổi điều kiện hoặc bộ prompt, chưa có kỳ tương thích.';
      continue;
    }
    const pair = {platform,market,group,...extra,prompts,from:prev.period,to:current.period,sizeDifference:current.size - prev.size};
    const difference = standardized => current.brands.map((row,i) => {
      const delta = {brand:row.brand};
      for (const field of signals) {
        const prior = prev.brands[i];
        delta[field] = standardized ? row.standardized[field] - prior.standardized[field] : row[field].rate - prior[field].rate;
      }
      return delta;
    });
    if (catalog) result.standardizedComparisons.push({...pair, brands:difference(true)});
    if (prompts.length !== prev.prompts.length || prompts.some(p => prev.promptCounts[p] * current.size !== current.promptCounts[p] * prev.size)) {
      current.comparisonSkipped = 'Tỷ trọng lượt theo prompt thay đổi so với kỳ ' + prev.period + '. Không so sánh KPI thô.';
      continue;
    }
    result.comparisons.push({...pair, brands:difference(false)});
  }
  return result;
}

// CSV tiếng Anh, mỗi bản ghi một dòng. Trường số được phép có dấu phân tách hàng nghìn.
function fields(line) {
  const values = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
  while (cell.lastIndex < line.length) {
    const part = cell.exec(line);
    if (!part) return [];
    values.push((part[1]?.replaceAll('""', '"') ?? part[2]).trim());
  }
  if (line.endsWith(',')) values.push('');
  return values;
}

function csv(type, input, period, source) {
  const lines = input.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  const header = fields(lines.shift() || '').map(x => x.toLowerCase());
  return {[type]:lines.map(line => {
    const row = fields(line);
    if (row.length !== header.length) return null;
    const get = name => row[header.indexOf(name)];
    const number = value => /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value) ? Number(value.replaceAll(',','')) : NaN;
    return type === 'gsc'
      ? {source,period,clicks:number(get('clicks')),impressions:number(get('impressions'))}
      : {source,period,referral:get('session source / medium') ?? get('session source'),
        sessions:number(get('sessions')), conversions:number(get('key events') ?? get('conversions'))};
  })};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const args = process.argv.slice(2);
    const [type, file, period, source] = args;
    const audit = file === '--audit' && args.length === 4;
    if (!audit && args.length !== 1 && (args.length !== 4 || !['gsc','ga4'].includes(type))) throw new Error();
    const path = resolve(audit ? type : file ?? type);
    if (/^[\\/]{2}/.test(path) || !statSync(path).isFile() || statSync(path).size > 16 * 1024 * 1024) throw new Error();
    const input = readFileSync(path,'utf8').replace(/^\uFEFF/, '');
    const data = file && !audit ? csv(type,input,period,source) : JSON.parse(input);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    const result = metrics(data);
    console.log(JSON.stringify(audit ? auditReport(result, period, source, basename(path), input) : result, null, 2));
  } catch (error) {
    console.error(error.message === geoLimit ? geoLimit :
      'Cần file cục bộ hợp lệ tối đa 16 MiB. Dùng node metrics.mjs data.json [--audit phaseId chỉ-số-kỳ] hoặc node metrics.mjs gsc|ga4 export.csv kỳ nguồn');
    process.exitCode = 1;
  }
}
