import { createHash } from 'node:crypto';
import { existsSync, realpathSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { resolve } from 'node:path';
import { setState } from '../set-state.mjs';
import { findOwner, readState, stateFile, writeState } from '../lib/state.mjs';
import { logOperationError } from './events.mjs';
import { boss } from './public/roster.mjs';

const pathKey = (path) => (process.platform === 'win32' ? resolve(String(path)).toLowerCase() : resolve(String(path)));
const real = (path) => { try { return realpathSync(path); } catch { return resolve(String(path)); } };
const samePath = (a, b) => pathKey(real(a)) === pathKey(real(b));

// The state the workshop keeps for the projects of one Studio. Every project has its own, so the gate one of them waits for
// never holds up another; towards other sessions of the workshop each still counts as one session holding that project.
export const workshopSession = (root, sessionId) => `${sessionId}-${createHash('sha256').update(pathKey(real(root))).digest('hex').slice(0, 16)}`;

export function createWorkshopState(workshopRoot) {
  // Until 24/12/2026 one state served all projects. It goes to the project it is about, as soon as that one is used.
  function own(root, sessionId) {
    const sid = workshopSession(root, sessionId);
    let old = null;
    try { old = readState(workshopRoot, sessionId); } catch (error) { logOperationError(error); } // Unreadable: no project can claim it.
    if (typeof old?.project_path === 'string' && samePath(old.project_path, root)) {
      if (existsSync(stateFile(workshopRoot, sid))) rmSync(stateFile(workshopRoot, sessionId));
      else renameSync(stateFile(workshopRoot, sessionId), stateFile(workshopRoot, sid));
    }
    return sid;
  }
  function free(root, sid) {
    if (findOwner(workshopRoot, root, sid)) throw Object.assign(new Error('project_busy'), { help: `Một phiên khác của xưởng đang giữ dự án này. ${boss} kết thúc phiên đó rồi thử lại.` });
    return sid;
  }
  return {
    assertFree: (root, sessionId) => free(root, own(root, sessionId)),
    // `approved` is the state a job recorded when its request was approved. Another project may have taken the shared state
    // away since; then the job puts back its own, with the very phaseId that was approved, unless another session holds the project.
    read(root, sessionId, approved, phaseId) {
      const sid = own(root, sessionId), state = readState(workshopRoot, sid);
      if (state || !approved?.phaseId || approved.phaseId !== phaseId || !samePath(approved.project_path, root)) return state;
      free(root, sid);
      const { pid, ...restored } = approved;
      writeState(workshopRoot, restored, sid);
      return readState(workshopRoot, sid);
    },
    // Every approved request is a run of its own: a PASS of the job before it must not count for this one.
    begin: (root, sessionId) => setState(workshopRoot, [`project_path=${root}`, 'route=feature', 'phase=4', 'waiting_user=false', 'reset_rounds=true'], free(root, own(root, sessionId))),
    waiting: (root, sessionId, value) => setState(workshopRoot, [`project_path=${root}`, `waiting_user=${value}`], own(root, sessionId)),
    // The job is over: the state stays as the record of its run, but as old as a session nobody continued, which is what lets
    // another session of the workshop take the project at once.
    end(root, sessionId) {
      try {
        const sid = own(root, sessionId), state = readState(workshopRoot, sid);
        if (!state) return;
        const { pid, ...record } = state;
        writeState(workshopRoot, record, sid, {});
        utimesSync(stateFile(workshopRoot, sid), 0, 0);
      } catch (error) { logOperationError(error); }
    },
  };
}
