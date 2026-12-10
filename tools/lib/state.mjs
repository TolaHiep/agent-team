import fs from 'node:fs';
import path from 'node:path';

export const GATED_ROUTES = ['feature', 'bugfix', 'ui-major', 'ui-minor', 'refactor', 'docs'];
export const ROUTES = ['explore', 'feature', 'bugfix', 'ui-major', 'ui-minor', 'refactor', 'review', 'docs'];

export class StateError extends Error {
  constructor(msg) { super(msg); this.name = 'StateError'; }
}

const file = (root) => path.join(root, '.state', 'active.json');

export function readState(root) {
  let raw;
  try { raw = fs.readFileSync(file(root), 'utf8'); }
  catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new StateError(`Không đọc được file trạng thái: ${e.message}`);
  }
  try { return JSON.parse(raw); }
  catch (e) { throw new StateError(`File trạng thái bị hỏng (JSON không hợp lệ): ${e.message}`); }
}

export function writeState(root, s) {
  const f = file(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

export function bumpRound(root, phase) {
  const s = readState(root);
  if (!s) throw new StateError('Không có dự án đang chạy để tăng số vòng.');
  s.rounds ??= {};
  const cur = s.rounds[phase];
  s.rounds[phase] = (Number.isInteger(cur) && cur > 0 ? cur : 0) + 1;
  writeState(root, s);
  return s.rounds[phase];
}
