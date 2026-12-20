import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

function run(data) {
  const dir=mkdtempSync(join(tmpdir(),'seo-analysis-'));
  try {
    const file=join(dir,'export.json');
    writeFileSync(file,JSON.stringify(data));
    const run=spawnSync(process.execPath,['.agents/skills/seo-geo/scripts/seo-analysis.mjs',file],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    return JSON.parse(run.stdout);
  } finally { rmSync(dir,{recursive:true}); }
}

const site='https://shop.example/';
const a=site+'a', b=site+'b', c=site+'c';
test('AC-SEO-03 dùng cùng kỳ, ngưỡng và nguồn để tìm truy vấn cạnh tranh, gap và biến động',()=>{
  const queries={source:'gsc.csv',period:'2026-09',rows:[
    {query:'tea',page:a,impressions:40},{query:'tea',page:b,impressions:20},{query:'tea',page:c,impressions:2}]};
  const competitors={source:'peer.csv',period:'2026-09',rows:[{query:'coffee',page:'https://peer.example/coffee',impressions:30}]};
  const traffic={dataset:'GA4',metric:'sessions',segment:'organic',source:'ga4.csv',period:'2026-09',value:120};
  const input={queries,competitors,traffic:[{...traffic,period:'2026-08',value:100},traffic], thresholds:{impressions:10,changePercent:15}};
  const out=run(input);
  assert.deepEqual(out.competition[0].pages.map(p=>p.page),[a,b]);
  assert.equal(out.competition[0].source,'gsc.csv');
  assert.equal(out.gaps[0].query,'coffee');
  assert.equal(out.traffic[0].changePercent,20);
  assert.deepEqual(run({...input,competitors:{...competitors,period:'2026-07'}}).gaps,[]);
  assert.deepEqual(run({...input,traffic:[input.traffic[0],{...traffic,segment:'all'}]}).traffic,[]);
  const missing=run({...input,queries:{...queries,source:''}});
  assert.deepEqual(missing.competition,[]);
  assert.ok(missing.limits.length);
});

test('AC-SEO-04 kiểm bảng chuyển URL và bằng chứng sau chuyển',()=>{
  const migration={source:'map.csv',rows:[{old:a,new:b},{old:b,new:c},{old:c,new:b},{old:site+'missing'},{old:site+'ok',new:site+'new'}],
    after:{source:'post.csv',rows:[{url:a,status:301,location:c},{url:b,status:404},{url:site+'ok',status:301,location:site+'new'},{url:site+'new',status:200,canonical:a}]}};
  const result=run({migration}).migration;
  for(const code of ['missing-target','chain','cycle','target-http','redirect-mismatch','canonical-mismatch','unmeasured'])
    assert.ok(result.issues.some(i=>i.code===code),code);
  assert.equal(result.afterSource,'post.csv');
  assert.equal(run({migration:{...migration,after:undefined}}).migration.afterSource,null);
});

test('AC-SEO-03 tách website khi so traffic và ghi rõ số nền 0, kỳ trùng, kỳ gián đoạn',()=>{
  const prev={dataset:'GSC',metric:'clicks',segment:'organic',period:'2026-07',source:'one.csv',value:10};
  const curr={...prev,period:'2026-08',value:20};
  assert.deepEqual(run({traffic:[prev,{...curr,source:'two.csv'}]}).traffic,[]);
  const group=run({traffic:[{...prev,property:'shop'},{...curr,source:'two.csv',property:'shop'}]}).traffic;
  assert.equal(group[0].before.value,10);
  for (const rows of [[{...prev,value:0},curr],[prev,prev,curr],[prev,{...curr,period:'2026-09'}]])
    assert.deepEqual(run({traffic:rows}).traffic,[]);
});

test('AC-SEO-03 ghi thiếu mẫu khi bảng truy vấn site rỗng',()=>{
  const queries={period:'2026-09',source:'site.csv',rows:[]};
  const competitors={...queries,source:'peer.csv',rows:[{page:'https://peer.example/tea',query:'tea',impressions:30}]};
  const out=run({queries,competitors});
  assert.deepEqual(out.gaps,[]);
  assert.ok(out.limits.some(note=>/thiếu mẫu/i.test(note)));
});

test('AC-SEO-04 đối chiếu đồ thị redirect thực tế cả khi kế hoạch chỉ có một bước',()=>{
  const planned={source:'map.csv',rows:[{old:a,new:b}]};
  const report=rows=>run({migration:{...planned,after:{source:'after.csv',rows}}}).migration;
  const route=(url,location)=>({url,location,status:301});
  const cycle=report([route(a,b),route(b,a)]);
  assert.ok(cycle.issues.some(i=>i.code==='cycle' && i.phase==='after'));
  const chain=report([route(a,c),route(c,b),{url:b,status:200,canonical:b}]);
  assert.ok(chain.issues.some(i=>i.code==='chain' && i.old===a && i.phase==='after'));
  assert.ok(!chain.issues.some(i=>i.code==='cycle'));
});
