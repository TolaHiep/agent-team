// /api/job is asked after every event, so showing the state of a job may not read the whole project each time.
import test from 'node:test';
import assert from 'node:assert/strict';
import files from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkflow } from '../../tools/studio/workflow.mjs';
import { context, setup } from './jobs-kit.mjs';

test('AC-STU-02 AC-STU-04 the state of a job reads only the files that changed since it was last shown, and approving still reads them all', async (t) => {
  const options = setup(), ctx = context(), flow = createWorkflow(options), src = join(options.root, 'src');
  mkdirSync(src);
  for (let i = 0; i < 20; i++) writeFileSync(join(src, i + '.txt'), 'nội dung ' + i);
  const { open } = files, opened = [];
  files.open = (path, ...rest) => { if (String(path).startsWith(options.root)) opened.push(path); return open(path, ...rest); };
  syncBuiltinESMExports();
  t.after(() => { files.open = open; syncBuiltinESMExports(); });
  const first = await flow.command({ action: 'dispatch', projectId: 'p', goal: 'hello' }, ctx);
  const shown = async () => { opened.length = 0; const { projectChanged } = await flow.command({ action: 'status', projectId: 'p' }, ctx); return [projectChanged, opened.length]; };
  assert.deepEqual(await shown(), [false, 20]);
  assert.deepEqual(await shown(), [false, 0]);
  const write = (name, text) => writeFileSync(join(src, name), text);
  write('3.txt', 'nội dung X'); assert.deepEqual(await shown(), [true, 1], 'the same size, another time');
  write('3.txt', 'nội dung 3'); assert.deepEqual(await shown(), [false, 1]);
  write('new.txt', ''); assert.deepEqual(await shown(), [true, 1]);
  assert.equal((await flow.command({ action: 'approve', projectId: 'p', approvalId: first.approvalId, decision: 'approve' }, ctx)).error, 'project_changed');
});
