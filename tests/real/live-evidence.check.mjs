// The evidence of the one real run (AC-UAT-02, AC-UAT-03), read by every gate. Nothing is started here: .team/real-uat is
// compared with its own copies of the journal and the ledger, and with the product code of today. The evidence is written by
// `node tests/real/live-run.mjs --confirm` only; whoever leads the work runs that by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceDir, verifyEvidence } from './live-kit.mjs';

const { connections, run, evidence } = verifyEvidence(evidenceDir);
const list = (problems) => problems.map((text) => '- ' + text).join('\n') +
  '\nTrưởng nhóm chạy lại: node tests/real/live-run.mjs --confirm (tối đa 2 lần thử, lần thứ 3 phải hỏi anh Hiệp).';

test('AC-UAT-02 ba công cụ thật đã đăng nhập, có model, không suy luận, không đổi cấu hình', () => {
  assert.deepEqual(connections, [], list(connections));
});

test('AC-UAT-03 một việc nhỏ qua chat chạy bằng tài khoản thật tới gate Docker PASS, trong trần', (t) => {
  assert.deepEqual(run, [], list(run));
  const { studio, total } = evidence.tokens, { exec } = evidence.sandbox;
  t.diagnostic(`Token tính vào trần ${total}, Studio đo được ${studio.measured}, chưa đo ${studio.unmeasured} lượt.`);
  if (exec.status === 'no_shell') t.diagnostic(`Codex không còn công cụ chạy lệnh. Được cấp: ${exec.offered.tools.join(', ') || 'không có'}.`);
  else if (exec.status !== 'blocked') t.diagnostic(`CHƯA KIỂM được sandbox Codex bằng lượt thật: ${exec.status}${exec.reason ? ', ' + exec.reason : ''}.`);
  t.diagnostic('Chưa kiểm: ' + evidence.notVerified.join(', ') + '.');
});
