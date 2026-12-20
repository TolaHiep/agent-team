import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runGate } from '../tools/gate.mjs';
import { setState } from '../tools/set-state.mjs';

const audit = 'audit-2026-12-19.md';
const article = 'content/tra.md';
const brief = 'briefs/tra.md';
const source = '## Nguồn\nhttps://shop.test/data';
const outputs = {
  A: { [audit]: '## URL\nhttps://shop.test/tra\n## Bằng chứng\ncrawl trả về noindex\n## Ưu tiên\nCao\n## Cách xử lý\nGỡ noindex sau khi duyệt.' },
  B: { [audit]: source + '\n## Mẫu\n4\n## Nhắc\n2/4\n## Trích\n1/4\n## Đề xuất\n0/4' },
  C: {
    'keywords.md': '| Cụm từ khoá | Ý định | Trang đích |\n|---|---|---|\n| trà xanh | mua | /tra |',
    [brief]: '## Brief\nGiúp khách chọn trà theo hương vị. Liên kết tới /tra.',
  },
  D: { [article]: '## Title\nTrà xanh\n## Description\nHướng dẫn chọn trà\n## Slug\ntra\n## Liên kết\n/tra-xanh\n## Bài viết\nKhách chọn trà xanh tăng 20%.\n' + source },
};
const checked = {status:'PASS', evidence:'Đã đối chiếu kết quả với dữ liệu đầu vào.'};

test('AC-HANDOFF-01 CLI và gate cùng tính digest theo tệp B, kỳ và lượt đã kiểm', async t => {
  const {root, handoff, files, check, write} = fixture(t, 'B');
  files[audit] += '\n## Kỳ GEO\n2026-10\n## Chi tiết GEO và GA4\nĐã đối chiếu ga4.csv';
  const doc = '<!-- seo:B:launch -->\n' + files[audit];
  const digest = createHash('sha256').update(doc).digest('hex');
  const cmd = (period, id) => spawnSync(process.execPath, ['tools/lib/seo-gate.mjs', 'digest',
    path.join(root, '.team/seo', audit), id, period], {encoding:'utf8'});
  handoff.technical = true;
  for (const role of ['qa','reviewer']) handoff[role] = {...checked,digests:{[audit]:digest}};
  await check('PASS');
  for (const raw of [doc, '\uFEFF' + doc.replaceAll('\n','\r\n') + '  \r\n']) {
    write(audit,raw);
    const run = cmd('2026-10','launch');
    assert.equal(run.status,0,run.stderr);
    assert.equal(run.stdout.trim(),digest);
    assert.equal((await runGate(root,{phase:6,phaseId:'launch',route:'seo',seo_mode:'B'})).decision,'PASS');
    assert.equal(fs.readFileSync(path.join(root,'.team/seo',audit),'utf8'),raw);
  }
  assert.notEqual(cmd('2026-11','launch').status,0);
  assert.notEqual(cmd('2026-10','old').status,0);
  for (const role of ['qa','reviewer']) {
    const ok = handoff[role];
    delete handoff[role];
    await check('FAIL');
    handoff[role] = ok;
  }
  files[audit] = files[audit].replace('2026-10','2026-11');
  await check('FAIL');
});

test('AC-GEO-04 báo cáo kỳ B qua CLI cần reviewer và QA xác nhận đúng bản, nguồn và kỳ', async t => {
  const {files, handoff, root, check} = fixture(t,'B');
  const input = path.join(root,'responses.json');
  const row = {source:'bot.json',period:'2026-10',at:'2026-10-01T12:00Z',version:'v1',prompt:'tea',
    platform:'bot',model:'m1',searchMode:'on',group:'tea',market:'VN',mentions:['A'],citations:[],recommendations:[]};
  fs.writeFileSync(input, JSON.stringify({brands:['A'],
    promptSets:[{version:'v1',industry:'Retail',prompts:[{prompt:'tea',intent:'buy',weight:1}]}],
    geo:[1,2,3].map(repeat=>({...row,id:String(repeat),repeat})),
    ga4:[{source:'ga4.csv',period:'2026-10',referral:'bot',sessions:2,conversions:1}]}));
  const proc = spawnSync(process.execPath,['.agents/skills/seo-geo/scripts/metrics.mjs',input,'--audit','launch','0'],{encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr);
  const {markdown,digest} = JSON.parse(proc.stdout);
  assert.equal(digest, createHash('sha256').update(markdown).digest('hex'));
  assert.match(markdown,/^<!-- seo:B:launch -->\n/);
  assert.match(markdown,/## Nhắc\n3\/3/);
  assert.match(markdown,/ga4\.csv/);
  const body = markdown.slice(markdown.indexOf('\n')+1);
  files[audit] = body;
  await check('FAIL');
  handoff.technical = true;
  handoff.reviewer = {...checked,digests:{[audit]:digest}};
  await check('FAIL');
  handoff.qa = checked;
  await check('FAIL');
  handoff.qa = {...checked,digests:{[audit]:digest}};
  await check('PASS');
  for (const token of ['2026-10','bot.json','3/3','ga4.csv']) {
    files[audit] = body.replace(token,'2026-11');
    assert.notEqual(files[audit],body);
    await check('FAIL');
  }
  files[audit] = body;
  handoff.reviewer = checked;
  await check('FAIL');
});

function fixture(t, mode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-seo-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const dir = path.join(root, '.team', 'seo');
  const state = {phase:6, route:'seo', seo_mode:mode, phaseId:'launch', project_path:root};
  const files = {'context.md':'Cửa hàng trà phục vụ khách Việt.', ...outputs[mode]};
  const handoff = {mode, phaseId:'launch', outputs:Object.keys(outputs[mode]), reviewer:checked, technical:mode === 'A'};
  if (handoff.technical) handoff.qa = checked;
  const write = (file, body) => {
    const p = path.join(dir, file);
    fs.mkdirSync(path.dirname(p), {recursive:true});
    fs.writeFileSync(p, body);
  };
  function save() {
    write('handoff.json', JSON.stringify(handoff));
    for (const [file, body] of Object.entries(files)) write(file, '<!-- seo:' + mode + ':' + handoff.phaseId + ' -->\n' + body);
  }
  const check = async (want) => {
    save();
    const report = await runGate(root, state);
    assert.equal(report.decision, want, JSON.stringify(report));
    return report;
  };
  return {root, state, files, handoff, save, check, write};
}

for (const mode of ['A','B','C','D']) {
  test('feature AC-04 AC-HANDOFF-01 kiểm từng đầu ra của chế độ ' + mode + ' và chặn tệp cũ, rỗng hoặc chưa viết', async t => {
    const {check, files, state, handoff} = fixture(t, mode);
    await check('PASS');
    for (const file of Object.keys(files)) {
      const body = files[file];
      for (const value of [' ', 'TODO', '…']) {
        files[file] = value;
        await check('FAIL');
      }
      files[file] = body;
    }
    state.phaseId = 'new';
    await check('FAIL');
    state.phaseId = 'launch';
    handoff.outputs = [];
    await check('FAIL');
  });
}

test('feature AC-04 context.md phải có nguồn riêng cho số liệu dù báo cáo đã dẫn nguồn', async t => {
  const {files, check} = fixture(t, 'B');
  files['context.md'] += '\nLượt tìm kiếm tăng 20%.';
  const report = await check('FAIL');
  assert.ok(report.issues.some(i => i.key === 'seo:context.md' && /Nguồn/.test(i.msg)));
  files['context.md'] += '\n## Nguồn\ngsc.csv';
  await check('PASS');
});

test('feature AC-04 audit cần URL, bằng chứng, ưu tiên, xử lý, reviewer và QA kỹ thuật', async t => {
  const {check, files, handoff} = fixture(t, 'A');
  for (const v of ['https://shop.test/tra', 'crawl trả về noindex', 'Cao', 'Gỡ noindex sau khi duyệt.']) {
    files[audit] = outputs.A[audit].replace(v, 'TODO');
    await check('FAIL');
  }
  files[audit] = outputs.A[audit].replace('crawl trả về noindex', 'Chưa đo vì lỗi mạng');
  await check('FAIL');
  files[audit] = outputs.A[audit];
  delete handoff.qa;
  handoff.technical = false;
  await check('FAIL');
  handoff.qa = checked;
  handoff.reviewer = {status:'FAIL', evidence:'Chưa khớp nguồn'};
  await check('FAIL');
});

test('feature AC-04 GEO tách ba chỉ số, cần nguồn và mẫu đúng, chưa đo phải có lý do', async t => {
  const {check, files} = fixture(t, 'B');
  for (const v of [source, '2/4', '1/4', '0/4', '## Mẫu\n4']) {
    files[audit] = outputs.B[audit].replace(v, '');
    await check('FAIL');
  }
  for (const v of ['1/2', '5/4', 'Đạt', 'Chưa đo', 'Chưa đo vì TODO']) {
    files[audit] = outputs.B[audit].replace('2/4', v);
    await check('FAIL');
  }
  files[audit] = outputs.B[audit].replace('2/4','Chưa đo vì dữ liệu nhắc chưa được gắn nhãn');
  const result = await check('PASS');
  assert.match(result.notes.join(' '), /chưa đo/iu);
  files[audit] = ['Nguồn', 'Mẫu', 'Nhắc', 'Trích', 'Đề xuất'].map(k => '## ' + k + '\nChưa đo vì chưa có dữ liệu').join('\n');
  assert.ok((await check('PASS')).notes.length);
});

test('feature AC-04 C cần hàng dữ liệu, brief riêng và nguồn nếu có số liệu', async t => {
  const {check, files, handoff} = fixture(t, 'C');
  handoff.outputs = [brief];
  await check('FAIL');
  handoff.outputs = ['keywords.md', brief];
  files['keywords.md'] = files['keywords.md'].replace('mua','');
  await check('FAIL');
  files['keywords.md'] = outputs.C['keywords.md'];
  files[brief] += '\nTăng 20%';
  await check('FAIL');
  files[brief] += '\n' + source;
  await check('PASS');
});

test('feature AC-04 GEO chưa đo không cho phép tóm tắt chứa số liệu thiếu nguồn', async t => {
  const {check, files} = fixture(t, 'B');
  const missing = ['Nguồn','Mẫu','Nhắc','Trích','Đề xuất'].map(k => '## ' + k + '\nChưa đo vì chưa có mẫu').join('\n');
  files[audit] = '## Tóm tắt\nTỷ lệ nhắc tăng 20%\n' + missing;
  await check('FAIL');
  files[audit] = '## Tóm tắt\nChưa đủ dữ liệu để kết luận.\n' + missing;
  await check('PASS');
});

test('feature AC-04 bài viết không thể chỉ có tiêu đề hoặc chú thích', async t => {
  const {check, files} = fixture(t, 'D');
  for (const empty of ['### Cách pha trà', '<!-- Sẽ bổ sung\nsau khi duyệt -->', '### Trà\n<!-- Nháp -->']) {
    files[article] = outputs.D[article].replace('Khách chọn trà xanh tăng 20%.', empty);
    await check('FAIL');
  }
});

test('feature AC-08 lập brief theo checklist thật, chuyển kết quả kỹ thuật qua reviewer, QA và ghi việc cho coder', async t => {
  const skill = fs.readFileSync('.agents/skills/seo-geo/SKILL.md', 'utf8');
  const rows = skill.split(/\r?\n/).filter(l => l.startsWith('|')).map(l => l.split('|').map(x => x.trim()));
  const {check, files, handoff} = fixture(t, 'C');
  const examples = Array.from(skill.matchAll(/```json\s*([\s\S]*?)```/g), block => JSON.parse(block[1]));
  const handoffs = examples.filter(item => item.phaseId && Array.isArray(item.outputs));
  assert.equal(handoffs.length, 1, "Cần đúng một mẫu handoff có phaseId và outputs");
  const [example] = handoffs;
  const selected = [/entity/i, /local/i, /ecommerce/i, /chủ đề/i].map(site => {
    const row = rows.find(([, name, checks, sample]) => site.test(name + ' ' + checks) && checks && sample);
    assert.ok(row, String(site));
    return row;
  });
  assert.ok(selected.some(row => /schema/i.test(row[2])));
  assert.ok(selected.some(row => /internal link/i.test(row[2])));
  files[brief] = '## Brief\nH1 Chọn trà xanh\nH2/H3 Chọn theo hương vị\n' +
    selected.map(row => row[3]).join('\n') + '\n## Việc cho coder\nKiểm tra canonical của /tra.';
  handoff.technical = true;
  delete handoff.reviewer;
  assert.ok((await check('FAIL')).issues.some(i => i.key === 'seo:reviewer'));
  handoff.reviewer = example.reviewer;
  assert.ok((await check('FAIL')).issues.some(i => i.key === 'seo:qa'));
  handoff.qa = example.qa;
  await check('PASS');
  files[brief] += '\nTỷ lệ tăng 20%';
  await check('FAIL');
});

test('feature AC-04 D kiểm từng bài, metadata, liên kết và nguồn ngay trong bài có số liệu', async t => {
  const {check, files, handoff} = fixture(t, 'D');
  handoff.outputs.push('content/them.md');
  for (const v of ['Trà xanh', 'Hướng dẫn chọn trà', '/tra-xanh', source, 'Khách chọn trà xanh tăng 20%.']) {
    files['content/them.md'] = outputs.D[article].replace(v, '');
    await check('FAIL');
  }
  files['content/them.md'] = outputs.D[article].replace(source,'## Nguồn\nChưa đo vì thiếu file');
  await check('FAIL');
  files['content/them.md'] = outputs.D[article].replace(source,'').replace('tăng 20%', 'theo hương vị');
  await check('PASS');
  handoff.technical = true;
  await check('FAIL');
});

test('feature AC-04 CLI và Stop cùng chặn hồ sơ cũ, cho qua đúng lượt và chế độ', async t => {
  const {root, save, handoff, write} = fixture(t, 'D');
  const args = ['project_path=' + root, 'route=seo', 'phase=6', 'seo_mode=D'];
  const env = {...process.env, AGENT_TEAM_ROOT:root, AGENT_TEAM_SESSION:'demo'};
  const call = (file, ...params) => spawnSync(process.execPath, ['tools/' + file + '.mjs', ...params], {env, encoding:'utf8', input:'{}'});
  const init = call('set-state', ...args);
  assert.equal(init.status, 0, init.stderr);
  const read = p => JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
  const {phaseId} = read('.state/sessions/demo.json');
  assert.ok(phaseId);
  save();
  assert.equal(call('gate', root).status, 1);
  assert.equal(JSON.parse(call('hooks/stop').stdout).decision, 'block');
  handoff.phaseId = phaseId;
  save();
  write(article, '<!-- seo:D:launch -->\n' + outputs.D[article]);
  assert.equal(call('gate', root).status, 1);
  save();
  assert.equal(call('gate', root).status, 0);
  assert.equal(call('hooks/stop').stdout, '');
  const rep = read('.team/gate-report.json');
  assert.equal(rep.seo_mode, 'D');
  assert.equal(rep.phaseId, phaseId);
  assert.throws(() => setState(root, args, 'other'), /phiên/);
  fs.writeFileSync(path.join(root,'.team/gate-report.json'), JSON.stringify({...rep,seo_mode:'A'}));
  assert.throws(() => setState(root, ['phase=7'], 'demo'), /PASS/);
  assert.equal(call('gate', root).status, 0);
  const next = setState(root, ['phase=6', 'seo_mode=A'], 'demo');
  assert.notEqual(next.phaseId, phaseId);
  assert.equal(call('gate', root).status, 1);
});

test('feature AC-09 AC-HANDOFF-01 AC-COMPAT-02 tư vấn miễn, thiếu mode chính thức bị chặn, đổi tuyến không mang theo mode', async t => {
  const {root, state, check} = fixture(t, 'A');
  delete state.seo_mode;
  await check('FAIL');
  assert.throws(() => setState(root, ['project_path=' + root, 'route=seo', 'phase=6']), /seo_mode/);
  setState(root, ['project_path=' + root, 'route=seo', 'phase=6', 'seo_mode=A']);
  const advice = setState(root, ['phase=0']);
  assert.equal(advice.seo_mode, undefined);
  assert.equal((await runGate(root, advice)).decision, 'PASS');
  assert.equal((await runGate(root, advice)).baselineComparison, undefined);
  await assert.rejects(runGate(root, {...advice, baseline:true}), /SEO không dùng baseline/);
  assert.equal((await runGate(root, {route:'docs',phase:6})).decision, 'FAIL');
});
