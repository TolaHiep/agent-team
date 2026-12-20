// node seo-analysis.mjs export.json
import {readFileSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {localUrl} from './public-http.mjs';

const text = value=>typeof value==='string' && value.trim().length>0;
const month = value=>typeof value==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const monthNumber = value=>Number(value.slice(0,4))*12+Number(value.slice(5));
const number = value=>Number.isFinite(value) && value>=0;
const url = value=>typeof value==='string' ? localUrl(value)?.href ?? null : null;
const normalized = query=>query.trim().toLowerCase().replace(/\s+/g,' ');
const metrics=new Map([['GSC',['clicks','impressions']],['GA4',['sessions','conversions']]]);

function queryRows(data,label,limits) {
  if (!text(data?.source) || !month(data.period) || !Array.isArray(data.rows)) {
    limits.push(label+' thiếu nguồn, kỳ tháng hoặc danh sách dòng.');
    return null;
  }
  if (!data.rows.length) {
    limits.push(label+' thiếu mẫu truy vấn.');
    return null;
  }
  const queries=new Map();
  const invalid=new Set();
  let rejected=0;
  for (const row of data.rows) {
    const page=url(row?.page);
    if (!text(row?.query) || !page || !Number.isSafeInteger(row.impressions) || row.impressions<0) {
      rejected++;
      continue;
    }
    const query=normalized(row.query);
    const pages=queries.get(query) ?? new Map();
    if (pages.has(page)) invalid.add(query);
    pages.set(page,{page,impressions:row.impressions});
    queries.set(query,pages);
  }
  if (rejected) limits.push(label+' có '+rejected+' dòng không hợp lệ.');
  for (const query of invalid) queries.delete(query);
  if (invalid.size) limits.push(label+' có truy vấn trùng trang, đã loại khỏi kết quả.');
  return {queries,complete:!rejected && !invalid.size};
}

function trafficChanges(rows,threshold,limits) {
  if (!Array.isArray(rows) || !rows.length) {
    limits.push('Thiếu bảng traffic theo kỳ.');
    return [];
  }
  const series=new Map();
  for (const row of rows) {
    if (!text(row?.source) || !month(row.period) || !text(row.segment) || !number(row.value) ||
        !metrics.get(row.dataset)?.includes(row.metric)) {
      limits.push('Dòng traffic thiếu điều kiện so sánh hoặc sai số liệu.');
      continue;
    }
    const key=JSON.stringify([row.dataset,row.metric,row.segment,
      text(row.property) ? ['property',row.property] : ['source',row.source]]);
    const months=series.get(key) ?? new Map();
    months.set(row.period,months.has(row.period) ? null : row);
    series.set(key,months);
  }
  const changes=[];
  for (const months of series.values()) {
    const entries=[...months].sort(([a],[b])=>a.localeCompare(b));
    if (entries.length<2) limits.push('Chưa đủ hai kỳ cùng nguồn đo, chỉ số và phân khúc.');
    for (let i=1;i<entries.length;i++) {
      const prev=entries[i-1][1], curr=entries[i][1];
      if (!prev || !curr || monthNumber(curr.period)-monthNumber(prev.period)!==1 || prev.value===0) {
        limits.push('Kỳ trùng, gián đoạn hoặc số nền bằng 0, chưa tính được biến động.');
        continue;
      }
      const changePercent=100*(curr.value-prev.value)/prev.value;
      if (Math.abs(changePercent)>=threshold) changes.push({dataset:curr.dataset,metric:curr.metric,segment:curr.segment,
        property:curr.property ?? null,before:{source:prev.source,period:prev.period,value:prev.value},
        after:{source:curr.source,period:curr.period,value:curr.value},changePercent,threshold});
    }
  }
  return changes;
}

function inspectPaths(edges,phase,issues) {
  const checked=new Set();
  for (const [old,target] of edges) {
    if (!target) continue;
    if (edges.get(target)) issues.push({old,target,code:'chain',phase});
    const path=new Set();
    let next=old;
    while (edges.has(next) && !checked.has(next)) {
      if (path.has(next)) { issues.push({old:next,code:'cycle',phase}); break; }
      path.add(next);
      next=edges.get(next);
    }
    for (const visited of path) checked.add(visited);
  }
}

function checkMigration(data,limits) {
  if (!text(data?.source) || !Array.isArray(data.rows)) {
    limits.push('Thiếu bảng chuyển URL có nguồn.');
    return null;
  }
  const issues=[], mapping=new Map(), observed=new Map();
  const afterSource=text(data.after?.source) && Array.isArray(data.after.rows) ? data.after.source : null;
  if (afterSource) for (const row of data.after.rows) {
    const key=url(row?.url);
    if (key) observed.set(key,observed.has(key) ? null : row);
  }
  for (const row of data.rows) {
    const old=url(row?.old), target=url(row?.new);
    if (!old || !target) { issues.push({old,code:old ? 'missing-target' : 'invalid-old'}); continue; }
    if (mapping.has(old)) { issues.push({old,code:'duplicate-old'}); mapping.set(old,null); }
    else mapping.set(old,target);
  }
  inspectPaths(mapping,'plan',issues);
  const redirects=new Map();
  for (const [from,row] of observed) {
    if ([301,302,303,307,308].includes(row?.status) && url(row.location)) redirects.set(from,url(row.location));
  }
  inspectPaths(redirects,'after',issues);
  for (const [old,target] of mapping) {
    if (!target) continue;
    const source=observed.get(old), dest=observed.get(target);
    if (!source || !dest) issues.push({old,target,code:'unmeasured'});
    if (source && (![301,308].includes(source.status) || url(source.location)!==target))
      issues.push({old,target,code:'redirect-mismatch',status:source.status ?? null});
    if (dest && dest.status!==200) issues.push({old,target,code:'target-http',status:dest.status ?? null});
    if (dest?.status===200 && url(dest.canonical)!==target)
      issues.push({old,target,code:'canonical-mismatch',canonical:url(dest.canonical)});
  }
  return {source:data.source,afterSource,mapped:mapping.size,issues};
}

export function analyze(data) {
  if (!data || Array.isArray(data) || typeof data!=='object') throw new Error('Cần đối tượng JSON.');
  const thresholds={impressions:10,changePercent:20,...data.thresholds};
  if (!Number.isSafeInteger(thresholds.impressions) || thresholds.impressions<1 || !number(thresholds.changePercent))
    throw new Error('Ngưỡng lượt hiển thị và phần trăm phải hợp lệ.');
  const limits=['Các phát hiện chỉ áp dụng cho mẫu export. Biến động chưa xác định nguyên nhân.'];
  const competition=[], gaps=[];
  const own=queryRows(data.queries,'Truy vấn site',limits);
  const peer=queryRows(data.competitors,'Đối thủ',limits);
  for (const [query,rows] of own?.queries ?? []) {
    const pages=[...rows.values()].filter(p=>p.impressions>=thresholds.impressions);
    if (pages.length>=2) competition.push({query,pages,period:data.queries.period,source:data.queries.source});
  }
  if (own?.complete && peer && data.queries.period===data.competitors.period) {
    for (const [query,rows] of peer.queries) {
      const pages=[...rows.values()].filter(p=>p.impressions>=thresholds.impressions);
      if (pages.length && !own.queries.has(query)) gaps.push({query,pages,period:data.queries.period,
        sources:[data.queries.source,data.competitors.source]});
    }
  } else if (own && peer) limits.push('Kỳ đối thủ khác hoặc dữ liệu site chưa đủ để đối chiếu.');
  const traffic=trafficChanges(data.traffic,thresholds.changePercent,limits);
  const migration=checkMigration(data.migration,limits);
  return {thresholds,competition,gaps,traffic,migration,limits:[...new Set(limits)]};
}

if (import.meta.url===pathToFileURL(process.argv[1] || '').href) {
  try {
    const file=process.argv[2];
    if (!file || !statSync(file).isFile() || statSync(file).size>8*1024*1024) throw new Error();
    console.log(JSON.stringify(analyze(JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))),null,2));
  } catch {
    console.error('Kiểm tra tệp JSON cục bộ (tối đa 8 MiB), cấu trúc export và ngưỡng.');
    process.exitCode=1;
  }
}
