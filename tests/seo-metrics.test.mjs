import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'seo-metrics-'));
after(() => rmSync(dir, {recursive:true}));
function run(name, input, type) {
  const path = join(dir, name);
  writeFileSync(path, type ? input : JSON.stringify(input));
  const args = type ? [type, path, '2026-10', 'demo'] : [path];
  const proc = spawnSync(process.execPath, ['.agents/skills/seo-geo/scripts/metrics.mjs', ...args], { encoding:'utf8' });
  assert.equal(proc.status, 0, proc.stderr);
  return JSON.parse(proc.stdout);
}

const brands = ['A', 'B'];
const sample = {
  source:'file1', id:'1', at:'2026-10-20T14:35:00+07:00', period:'2026-10',
  platform:'bot', market:'VN', group:'shoes', prompt:'best',
  mentions:['A','B'], citations:['A'], recommendations:[],
};

function series(a, b, minimum) {
  const prompts = [
    {prompt:'best',intent:'buy',weight:3}, {prompt:'compare',intent:'compare',weight:1},
  ];
  const rows = (period, n) => Array.from({length:a+b}, (_,i) => ({
    ...sample, source:'responses.json', version:'v1', model:'m1', searchMode:'web',
    id:period+'-'+i, at:period+'-01T09:00Z', period,
    prompt:i<n?'best':'compare', repeat:i<n?i+1:i-n+1,
    mentions:i<n?['A','A','B']:['B'], citations:i<n?[]:['A'], recommendations:i<n?['A']:[],
  }));
  return {brands, promptSets:[{industry:'Retail',version:'v1',minimum,prompts}],
    geo:[...rows('2026-10',a), ...rows('2026-11',b)]};
}

test('AC-GEO-02 từ chối tổng tổ hợp nhiều kỳ kể cả prompt chưa có mẫu', () => {
  const data = series(1,1,1);
  data.brands = [...brands,...Array.from({length:98},(_,i)=>'B'+i)];
  for (let i=0;i<49;i++) data.promptSets[0].prompts.push({prompt:'Q'+i,intent:'buy',weight:1});
  const file = join(dir,'excess.json');
  writeFileSync(file,JSON.stringify(data));
  const result = spawnSync(process.execPath,['.agents/skills/seo-geo/scripts/metrics.mjs',file],{encoding:'utf8',maxBuffer:16*1024*1024});
  assert.equal(result.status,1);
  assert.match(result.stderr,/10[.]?000 tổ hợp/);
  assert.equal(result.stdout,'');
});

test('AC-GEO-01 bỏ sai kỳ, nguồn, lần lặp, trùng phản hồi và khai báo không hợp lệ', () => {
  const data = series(1,1,1);
  const row = data.geo[0];
  data.geo.push(row, {...row,id:'copy'}, ...[
    {at:'2026-09-30T23:00Z'}, {at:'2026-10-32T00:00Z'}, {source:''}, {repeat:0},
    {model:''}, {searchMode:''}, {version:'other'}, {prompt:'unknown'},
  ].map((fields,i)=>({...row,id:'bad'+i,repeat:i+2,...fields})));
  const out = run('dates.json',data);
  assert.equal(out.duplicates,2);
  assert.deepEqual(out.invalid.map(x=>x.row),[7,8,9,10,11,12,13,14]);
  assert.deepEqual(out.geo.map(x=>x.size),[2,2]);
  assert.equal(out.geo[0].samples[0].repeat,1);
  for (const change of [{minimum:0},{industry:' '},{prompts:[{prompt:'best',intent:'buy',weight:-1}]}]) {
    const bad = run('invalid.json',{...data,promptSets:[{...data.promptSets[0],...change}]});
    assert.deepEqual(bad.geo,[]);
    assert.ok(bad.invalid.length);
  }
});

test('AC-GEO-01 AC-GEO-02 báo đổi điều kiện và ngừng cả hai phép so', () => {
  const data = series(3,3);
  data.promptSets.push({...data.promptSets[0],version:'v2'});
  for (const change of [{version:'v2'}, {model:'m2'}, {searchMode:'off'}, {market:'US'}, {platform:'bot2'}]) {
    const geo = data.geo.map(r=>r.period==='2026-10'?r:{...r,...change});
    const out = run('change.json',{...data,geo});
    assert.deepEqual(out.comparisons,[]);
    assert.deepEqual(out.standardizedComparisons,[]);
    assert.match(out.geo[1].comparisonSkipped,/điều kiện/i);
  }
});

test('AC-GEO-02 đảo tỷ trọng 9:1 và 27:3 chỉ so chuẩn hoá theo trọng số 3:1', () => {
  for (const data of [series(9,1,1),series(27,3)]) {
    const out = run('reweight.json',data);
    assert.deepEqual(out.comparisons,[]);
    assert.deepEqual(out.geo.map(g=>g.brands[0].mentions.rate),[0.9,0.1]);
    assert.deepEqual(out.geo[0].brands[0].standardized,{mentions:0.75,citations:0.25,recommendations:0.75});
    assert.deepEqual(out.standardizedComparisons[0].brands[0],{brand:'A',mentions:0,citations:0,recommendations:0});
    assert.match(out.geo[1].comparisonSkipped,/tỷ trọng/i);
  }
  for (const data of [series(9,1),series(3,0)]) {
    const out = run('insufficient.json',data);
    assert.deepEqual(out.standardizedComparisons,[]);
    assert.deepEqual(out.comparisons,[]);
    assert.match(out.geo[1].comparisonSkipped,/mẫu/i);
  }
});

test('AC-GEO-02 ba tỷ lệ theo prompt, độ lệch chuẩn và Wilson 95%, bỏ prompt trọng số 0 khi chuẩn hoá', () => {
  const data = series(3,3);
  data.promptSets[0].prompts.push({prompt:'optional',intent:'find',weight:0});
  data.geo[0].mentions = [];
  const out = run('uncertainty.json',data);
  const first = out.geo[0].byPrompt[0].brands[0];
  assert.equal(first.mentions.numerator,2);
  assert.equal(first.mentions.denominator,3);
  assert.equal(first.citations.rate,0);
  assert.equal(first.recommendations.rate,1);
  assert.ok(Math.abs(first.mentions.stdDev-0.4714)<0.0001);
  assert.deepEqual(first.mentions.wilson95.map(v=>v.toFixed(3)),['0.208','0.939']);
  assert.match(out.geo[0].method,/Wilson/);
  assert.equal(out.geo[0].byPrompt[2].brands[0].mentions.rate,null);
  assert.equal(out.standardizedComparisons[0].brands[0].mentions,0.25);
  assert.equal(out.comparisons.length,1);
});

test('AC-GEO-03 đếm mỗi thương hiệu và URL, miền một lần mỗi phản hồi, kiểm phát biểu theo nguồn', () => {
  const data = series(1,1,1);
  data.facts = [{brand:'A',field:'city',value:'Huế',source:'profile.pdf'},
    {brand:'B',field:'city',value:'Huế',source:''}];
  data.geo[0].claims = [{brand:'A',field:'city',value:'Huế'}, {brand:'A',field:'city',value:'Hà Nội'},
    {brand:'B',field:'city',value:'Huế'}];
  data.geo[1].urls = ['https://Site.test/a','https://site.test/a','https://site.test/b','javascript:bad'];
  const out = run('evidence.json',data);
  const g = out.geo[0];
  assert.deepEqual(g.brands.map(b=>b.shareOfVoice),[
    {numerator:1,denominator:3,rate:1/3},{numerator:2,denominator:3,rate:2/3}]);
  assert.deepEqual(g.urls,{'https://site.test/a':1,'https://site.test/b':1});
  assert.deepEqual(g.domains,{'site.test':1});
  assert.deepEqual(g.claims.map(c=>c.verdict),['đúng','sai','chưa xác minh']);
  assert.equal(g.claims[1].evidence[0].source,'profile.pdf');
  assert.ok(out.invalid.length);
  for (const row of data.geo) row.mentions = [];
  assert.equal(run('no-mentions.json',data).geo[0].brands[0].shareOfVoice.rate,null);
});

test('AC-GEO-04 chỉ ghép GA4 đúng kỳ và nêu giới hạn quy kết', () => {
  const data = series(3,3);
  const traffic = {source:'ga4.csv',period:'2026-10',referral:'bot / referral',sessions:7,conversions:2};
  data.ga4 = [traffic,{...traffic,period:'2025-10'}];
  const [oct,nov] = run('join.json',data).geo;
  assert.deepEqual(oct.ga4,[traffic]);
  assert.deepEqual(nov.ga4,[]);
  assert.match(nov.limitations,/chưa đo/i);
  assert.match(oct.limitations,/nhân quả/i);
});

test('AC-GEO-03 hồ sơ mâu thuẫn hoặc thiếu tham chiếu kiểm được để lại phát biểu chưa xác minh', () => {
  const data = series(1,1,1);
  const claim = {brand:'A',field:'city',value:'Huế'};
  data.geo[0].claims = [claim];
  for (const facts of [
    [{...claim,source:'chưa đo'}],
    [{...claim,source:'https://bad source.pdf'}],
    [{...claim,source:'profile.json'},{...claim,value:'Hà Nội',source:'https://example.test/about'}],
  ]) {
    const out = run('facts.json',{...data,facts});
    assert.equal(out.geo[0].claims[0].verdict,'chưa xác minh');
  }
});

test('feature AC-06 đếm từng phản hồi hợp lệ trên cùng mẫu cho cả hai thương hiệu', () => {
  const report = run('geo.json', { brands, geo:[
    sample, sample, { ...sample, source:'file2', mentions:['A'], citations:[], recommendations:['A'] },
    null, { ...sample, id:'2', at:'2026-02-31T12:00Z' }, { ...sample, id:'3', citations:['C'] },
    { ...sample, id:'4', recommendations:false }, { ...sample, id:'5', source:'  ' },
  ] });
  assert.equal(report.duplicates, 1);
  assert.deepEqual(report.invalid.map(x => x.row), [4,5,6,7,8]);
  assert.equal(report.geo.length, 1);
  const group = report.geo[0];
  assert.equal(group.size, 2);
  assert.deepEqual(group.samples, ['file1','file2'].map(source => ({ source, id:'1', at:sample.at })));
  assert.deepEqual(group.brands[0], {
    brand:'A', mentions:{ numerator:2, denominator:2, rate:1 },
    citations:{ numerator:1, denominator:2, rate:0.5 },
    recommendations:{ numerator:1, denominator:2, rate:0.5 },
  });
  assert.equal(group.brands[1].mentions.rate, 0.5);
  assert.equal(group.brands[1].citations.rate, 0);
});

test('feature AC-06 chỉ đối chiếu cùng bộ prompt, thị trường, nền tảng và nhóm, nêu chênh cỡ mẫu', () => {
  const geo = [sample, ...[{}, {}, {prompt:'other',period:'2026-12'}, {market:'US'}, {platform:'bot2'}, {group:'hats'}]
    .map((fields,i) => ({...sample, period:'2026-11', id:String(i+2), mentions:[], ...fields}))];
  const result = run('compare.json', {brands, geo});
  assert.equal(result.geo.length, 6);
  assert.equal(result.comparisons.length, 1);
  const pair = result.comparisons[0];
  assert.equal(pair.from, '2026-10');
  assert.equal(pair.to, '2026-11');
  assert.equal(pair.sizeDifference, 1);
  assert.equal(pair.brands[0].mentions, -1);
});

test('feature AC-06 chuẩn hoá tháng một chữ số để giữ đúng chiều chênh lệch', () => {
  const geo = [sample,{...sample,id:'2',period:'2026-9',mentions:[]},{...sample,id:'3',period:'2026-13'}];
  const result = run('months.json',{brands,geo});
  assert.equal(result.comparisons[0].from,'2026-09');
  assert.equal(result.comparisons[0].to,'2026-10');
  assert.equal(result.comparisons[0].brands[0].mentions,1);
  assert.equal(result.invalid[0].row,3);
});

test('feature AC-06 quý xuyên năm so đúng chiều kể cả khi nhập quý mới trước', () => {
  const geo = [
    {...sample,period:'Q1 2026',at:'2026-02-02T10:00Z'},
    {...sample,id:'2',period:'Q4 2025',at:'2025-12-20T10:00Z',mentions:[]},
  ];
  const {comparisons} = run('quarters.json',{brands,geo});
  assert.equal(comparisons.length,1);
  assert.equal(comparisons[0].from,'Q4 2025');
  assert.equal(comparisons[0].to,'Q1 2026');
  assert.equal(comparisons[0].brands[0].mentions,1);
});

test('feature AC-06 giữ mẫu kỳ lạ, báo lý do và không so lẫn tháng với quý', () => {
  const geo = [sample, ...['Q4 2026','kỳ sau','kỳ trước'].map((period,i) => ({...sample,id:String(i+2),period}))];
  const report = run('periods.json',{brands,geo});
  assert.deepEqual(report.comparisons,[]);
  assert.equal(report.geo.length,4);
  for (const row of report.geo.filter(item => item.period.startsWith('kỳ'))) {
    assert.equal(row.size,1);
    assert.match(row.comparisonSkipped,/không xác định.*kỳ/i);
  }
});

test('feature AC-07 tổng hợp theo kỳ, nguồn, referral, loại dòng thiếu nguồn hay số sai', () => {
  const row = {source:'site', period:'2026-10', clicks:1, impressions:4};
  const traffic = {source:'property', period:'2026-10', referral:'demo / referral', sessions:2, conversions:1};
  const result = run('web.json', {
    gsc:[row, row, {...row, source:'site2'}, {...row, period:'2026-11'}, {...row, source:''}, {...row, clicks:-1}],
    ga4:[traffic, traffic, {...traffic, referral:'site2'}, {...traffic, sessions:null}, {...traffic, source:''}],
  });
  assert.equal(result.invalid.length, 4);
  assert.equal(result.gsc.length, 3);
  assert.deepEqual(result.gsc[0], {...row, clicks:2, impressions:8, ctr:0.25});
  assert.deepEqual(result.ga4, [{...traffic, sessions:4, conversions:2},{...traffic, referral:'site2'}]);
});

test('feature AC-07 đọc CSV GSC và GA4 có BOM, trích dẫn, header tiếng Anh và chú thích', () => {
  const a = run('site.csv', '\uFEFFTop pages,Clicks,Impressions,CTR\r\n"https://demo/a,b",10,"1,000",1%\r\n', 'gsc');
  assert.deepEqual(a.gsc, [{source:'demo',period:'2026-10', clicks:10, impressions:1000, ctr:0.01}]);
  const b = run('analytics.csv', '# Property\nSession source / medium,Sessions,Key events\n"demo / referral",3,1\nfoo,,0\n', 'ga4');
  assert.deepEqual(b.ga4, [{source:'demo', period:'2026-10', referral:'demo / referral', sessions:3, conversions:1}]);
  assert.equal(b.invalid.length, 1);
});

test('feature AC-06 mẫu rỗng, thiếu nguồn hoặc dữ liệu sai chỉ báo chưa đo', () => {
  const result = run('empty.json', { brands, geo:[], ga4:[{source:''}] });
  assert.deepEqual(result.comparisons, []);
  for (const type of ['geo', 'ga4', 'gsc']) {
    assert.deepEqual(result[type], []);
    assert.match(result.unmeasured[type], /chưa đo.+/i);
  }
});

test('AC-PZERO-03 đổi tỷ trọng prompt từ 9:1 sang 1:9 chỉ báo thống kê, giữ so sánh 1:9 với 2:18', () => {
  const periodRows = (period, a, b) => Array.from({length:a+b}, (_,i) => ({
    ...sample, id:period+'-'+i, period, prompt:i<a?'A':'B', mentions:i<a?['A']:[],
  }));
  const geo = [...periodRows('2026-10',9,1), ...periodRows('2026-11',1,9), ...periodRows('2026-12',2,18)];
  const result = run('weights.json',{brands,geo});
  assert.deepEqual(result.geo.map(r=>r.brands[0].mentions.rate), [0.9,0.1,0.1]);
  assert.deepEqual(result.comparisons.map(c=>[c.from,c.to]), [['2026-11','2026-12']]);
  assert.match(result.geo[1].comparisonSkipped,/tỷ trọng.*prompt.*2026-10/i);
});
