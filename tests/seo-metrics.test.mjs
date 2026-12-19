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
