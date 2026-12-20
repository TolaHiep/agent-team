import { createHash } from 'node:crypto';

const text = value => typeof value === 'string' && value.trim() !== '';
export const signals = ['mentions','citations','recommendations'];

export const geoLimit = 'Vượt 10.000 tổ hợp thương hiệu theo nhóm GEO và prompt. Hãy giảm số nhóm, thương hiệu hoặc prompt.';
export function checkCombinations(buckets, catalog, brands) {
  let count = 0;
  for (const {version} of buckets) {
    // One summary per brand, plus every declared prompt even with zero samples.
    count += brands.length * (1 + (catalog?.get(version).prompts.size ?? 0));
    if (count > 10000) throw new RangeError(geoLimit);
  }
}

export function brandRates(rows, brands) {
  const denominator = rows.length;
  return brands.map(brand => {
    const stats = {brand};
    for (const field of signals) {
      const numerator = rows.filter(row => row[field].includes(brand)).length;
      stats[field] = {numerator,denominator,rate:denominator ? numerator/denominator : null};
    }
    return stats;
  });
}

export function promptCatalog(sets, invalid) {
  const catalog = new Map();
  if (!Array.isArray(sets) || !sets.length) {
    invalid.push({type:'promptSets',reason:'Thiếu bộ prompt'});
    return catalog;
  }
  const versions = new Set();
  for (const [i, set] of sets.entries()) {
    const {industry, version, minimum = 3, prompts} = set ?? {};
    const duplicate = versions.has(version);
    versions.add(version);
    const valid = text(version) && !duplicate && text(industry) && Number.isSafeInteger(minimum) && minimum > 0
      && Array.isArray(prompts) && prompts.every(p => text(p?.prompt) && text(p.intent)
        && Number.isFinite(p.weight) && p.weight >= 0);
    const definitions = new Map();
    let total = 0;
    if (valid) for (const {prompt,intent,weight} of prompts) {
      definitions.set(prompt,{prompt,intent,weight});
      total += weight;
    }
    if (!valid || definitions.size !== prompts.length || !Number.isFinite(total) || !total) {
      catalog.delete(version);
      invalid.push({type:'promptSets',row:i+1,reason:'Trùng hoặc sai phiên bản, ngành, ngưỡng, prompt, mục đích hoặc trọng số'});
      continue;
    }
    catalog.set(version,{industry,minimum,prompts:definitions,total});
  }
  return catalog;
}

function uncertainty({denominator:n,rate:p}) {
  if (!n) return {stdDev:null,wilson95:null};
  const z = 1.959963984540054;
  const variance = p*(1-p);
  const center = p + z*z/(2*n);
  const half = z*Math.sqrt(variance/n + z*z/(4*n*n));
  const scale = 1 + z*z/n;
  return {stdDev:Math.sqrt(variance), wilson95:[p ? (center-half)/scale : 0, p === 1 ? 1 : (center+half)/scale]};
}

function hasSource(value) {
  if (!text(value)) return false;
  const url = URL.parse(value);
  if (url) return ['http:','https:'].includes(url.protocol) && !url.username && !url.password;
  return /^[^:/\\\x00-\x1f]+\.(?:jsonl?|csv|tsv|xlsx|pdf|txt|html?|md|xml|log)$/i.test(value);
}

function evidence(rows, data, invalid) {
  const urls = new Map(), domains = new Map(), claims = [];
  const facts = Array.isArray(data.facts) ? data.facts.filter(f=>hasSource(f?.source) && text(f.value)) : [];
  const increment = (bucket,key) => bucket.set(key,(bucket.get(key) ?? 0)+1);
  for (const row of rows) {
    const reject = reason => invalid.push({type:'geo',row:row.rowNumber,reason});
    const links = new Set(), hosts = new Set();
    if (row.urls !== undefined && !Array.isArray(row.urls)) reject('Cần mảng URL');
    for (const value of Array.isArray(row.urls) ? row.urls : []) {
      const url = text(value) && URL.parse(value);
      if (!url || !['http:','https:'].includes(url.protocol) || url.username || url.password) {
        reject('URL trích dẫn không hợp lệ');
        continue;
      }
      links.add(url.href);
      hosts.add(url.hostname);
    }
    for (const link of links) increment(urls,link);
    for (const host of hosts) increment(domains,host);
    if (row.claims !== undefined && !Array.isArray(row.claims)) reject('Cần mảng phát biểu');
    for (const claim of Array.isArray(row.claims) ? row.claims : []) {
      const {brand,field,value} = claim ?? {};
      if (!data.brands.includes(brand) || !text(field) || !text(value)) {
        reject('Phát biểu thiếu thương hiệu, trường hoặc giá trị');
        continue;
      }
      const matches = facts.filter(f => f.brand === brand && f.field === field)
        .map(({source,value}) => ({source,value}));
      const known = new Set(matches.map(f=>f.value));
      const verdict = known.size !== 1 ? 'chưa xác minh' : known.has(value) ? 'đúng' : 'sai';
      claims.push({id:row.id,source:row.source,brand,field,value,evidence:matches,verdict});
    }
  }
  return {urls:Object.fromEntries(urls),domains:Object.fromEntries(domains),claims};
}

export function describePeriod(current, rows, set, data, result) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.prompt)) groups.set(row.prompt,[]);
    groups.get(row.prompt).push(row);
  }
  const byPrompt = [...set.prompts.values()].map(definition => {
    const samples = groups.get(definition.prompt) ?? [];
    const brands = brandRates(samples,data.brands);
    for (const brand of brands) for (const field of signals) Object.assign(brand[field],uncertainty(brand[field]));
    return {...definition,size:samples.length,brands};
  });
  const active = byPrompt.filter(p=>p.weight>0);
  const insufficient = active.filter(p=>p.size<set.minimum).map(p=>p.prompt);
  const denominator = current.brands.reduce((total,b)=>total+b.mentions.numerator,0);
  for (const [i,brand] of current.brands.entries()) {
    const {numerator} = brand.mentions;
    brand.shareOfVoice = {numerator,denominator,rate:denominator ? numerator/denominator : null};
    brand.standardized = active.some(p=>!p.size) ? null : {};
    if (brand.standardized) for (const field of signals) {
      brand.standardized[field] = active.reduce((total,p)=>total+(p.weight/set.total)*p.brands[i][field].rate,0);
    }
  }
  const ga4 = result.ga4.filter(row=>row.period===current.period);
  Object.assign(current,{
    industry:set.industry,minimum:set.minimum,byPrompt,insufficient,ga4,
    samples:rows.map(({source,id,at,prompt,repeat})=>({source,id,at,prompt,repeat})),
    ...evidence(rows,data,result.invalid),
    method:'Độ lệch chuẩn tổng thể trên các lần lặp nhị phân. Wilson 95% cho từng tỷ lệ thô theo prompt, giả định các lần lặp độc lập. Chuẩn hoá bằng trung bình tỷ lệ theo trọng số cố định. Share of Voice chia số phản hồi nhắc thương hiệu cho tổng số lượt nhắc các thương hiệu, tối đa một lần mỗi thương hiệu mỗi phản hồi.',
    limitations:(ga4.length ? '' : 'GA4 chưa đo vì thiếu dữ liệu hợp lệ cùng kỳ. ') +
      'Referral có thể mất nguồn, chuyển đổi cùng kỳ không chứng minh nhân quả. Mẫu nhỏ hoặc phụ thuộc nhau có thể gây sai lệch. Ngưỡng không bảo đảm ý nghĩa thống kê.',
  });
}

const digest = input => createHash('sha256').update(input).digest('hex');

// Chỉ chèn dữ liệu ngoài dưới dạng JSON thụt lề để không sinh tiêu đề Markdown hay HTML.
function quoted(value) {
  return JSON.stringify(value,null,2).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replace(/^/gm,'    ');
}

export function auditReport(result,phaseId,index,filename,input) {
  const current = result.geo[index];
  if (!/^[\w-]+$/.test(phaseId) || !/^(0|[1-9]\d*)$/.test(index) || !current?.byPrompt || !/\.json$/i.test(filename)) {
    throw new Error('Cần mã lượt và chỉ số nhóm GEO theo kỳ');
  }
  const target = current.brands[0];
  const ratio = ({numerator,denominator}) => numerator+'/'+denominator;
  const matches = pair => pair.to === current.period &&
    ['version','market','group','model','platform','searchMode'].every(k=>pair[k]===current[k]);
  const details = {current,comparisons:result.comparisons.filter(matches),
    standardizedComparisons:result.standardizedComparisons.filter(matches),
    invalidRows:result.invalid,duplicates:result.duplicates};
  const markdown = [
    '<!-- seo:B:'+phaseId+' -->','## Kỳ GEO',current.period,
    '## Nguồn',quoted({filename,sha256:digest(input)}),
    '## Thương hiệu',quoted(target.brand),'## Mẫu',String(current.size),
    '## Nhắc',ratio(target.mentions),'## Trích',ratio(target.citations),'## Đề xuất',ratio(target.recommendations),
    '## Phương pháp',current.method,'## Giới hạn',current.limitations,
    '## Chi tiết GEO và GA4','',quoted(details),
  ].join('\n');
  if (Buffer.byteLength(markdown)>4*1024*1024) throw new Error('Báo cáo vượt 4 MiB');
  return {markdown,digest:digest(markdown)};
}

