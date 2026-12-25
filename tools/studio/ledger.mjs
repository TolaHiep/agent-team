import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { logOperationError } from './events.mjs';

// Windows briefly locks a destination while antivirus or an indexer reads it; retry about half a second.
export function writeAtomic(file, data) {
  writeFileSync(file + ".tmp", data);
  for (let attempt = 0; ; attempt++) {
    try { return renameSync(file + ".tmp", file); } catch (error) {
      if (attempt >= 10 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

// Checkpoints of jobs: every write and removal goes through here. A step may come back from an await long after its job was
// cancelled, finished or taken over by another Studio; it must neither bring the file back nor touch the one of the next job.
// save returns what was written, null when the job does not own the file any more.
export function createCheckpoints({ file, content, owns = () => true }) {
  const removed = new WeakSet();
  return {
    save(job) {
      if (removed.has(job) || !owns(job)) return null;
      const text = content(job);
      writeAtomic(file(job), text);
      return text;
    },
    remove(job) {
      if (removed.has(job)) return false;
      const owned = owns(job);
      if (owned) unlinkSync(file(job));
      removed.add(job);
      return owned;
    },
  };
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const limitOf = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
const total = () => ({ measured: 0, unmeasured: 0, byRuntime: {} });
// Marks a limits file that replaced an unreadable one. Project ids never start with "$".
const lostKey = '$lost';
const valid = (entry) => count(entry?.measured) && count(entry.unmeasured) && entry.byRuntime && Object.values(entry.byRuntime).every((r) => count(r?.measured) && count(r.unmeasured));

// Measured tokens per project folder and the optional limits Sếp set. Turns without a measurement are only
// counted, never estimated. One Studio process owns these files, so memory is authoritative after loading:
// a CLI that edits them on disk cannot raise its own limit.
export function createLedger({ stateDir, limitsFile = join(stateDir, 'budgets.json') }) {
  const usageDir = join(stateDir, 'usage');
  const books = new Map();
  let queue = Promise.resolve();

  // An unreadable file is set aside and replaced by `marker`, so later restarts still know that data is missing.
  function load(file, check, marker) {
    if (!existsSync(file)) return null;
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (check(value)) return value;
      throw new Error('operation_failed');
    } catch (error) {
      logOperationError(error);
      try { renameSync(file, `${file}.corrupt-${randomUUID()}`); save(file, marker); } catch (failure) { logOperationError(failure); }
      return marker;
    }
  }
  const save = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeAtomic(file, JSON.stringify(value)); };

  // Older files hold {task, project} per project; only the project limit is still meaningful.
  const { [lostKey]: limitsLost = false, ...saved } = load(limitsFile, (value) => value && typeof value === 'object' && !Array.isArray(value), { [lostKey]: true }) ?? {};
  const limits = new Map(Object.entries(saved).map(([id, entry]) => [id, {
    project: limitOf(entry?.project),
    tasks: Object.fromEntries(Object.entries(entry?.tasks ?? {}).filter(([, tokens]) => limitOf(tokens))),
    ...(entry?.lost ? { lost: true } : {}),
  }]));
  // After a loss a project is known again only once its own project limit has been set or cleared.
  const limitLost = (projectId) => (limits.has(projectId) ? limits.get(projectId).lost === true : limitsLost);

  function book(root) {
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    if (!books.has(key)) {
      const file = join(usageDir, createHash('sha256').update(key).digest('hex') + '.json');
      const empty = { project: total(), tasks: {} };
      const data = load(file, (found) => valid(found?.project) && found.tasks && Object.values(found.tasks).every(valid), { ...empty, lost: true });
      books.set(key, { file, data: data ?? empty });
    }
    return books.get(key);
  }
  function limitsFor(projectId, taskId) {
    const entry = limits.get(projectId);
    return { project: entry?.project ?? null, task: (taskId && entry && Object.hasOwn(entry.tasks, taskId) ? entry.tasks[taskId] : null) };
  }
  function usage({ root }, taskId) {
    const data = root ? book(root).data : { project: total(), tasks: {} };
    return structuredClone({ project: data.project, task: taskId ? (Object.hasOwn(data.tasks, taskId) ? data.tasks[taskId] : total()) : null });
  }

  return {
    usage,
    limits: limitsFor,
    // null clears a limit; without taskId the limit applies to the whole project.
    setLimit({ projectId, taskId, tokens }) {
      if (tokens !== null && !(limitOf(tokens) && tokens <= 1000000000)) throw new Error('permission_denied');
      const entry = structuredClone(limits.get(projectId) ?? { project: null, tasks: {}, ...(limitsLost ? { lost: true } : {}) });
      if (!taskId) { entry.project = tokens; delete entry.lost; }
      else if (tokens === null) delete entry.tasks[taskId];
      else entry.tasks[taskId] = tokens;
      save(limitsFile, { ...(limitsLost ? { [lostKey]: true } : {}), ...Object.fromEntries([...limits, [projectId, entry]]) });
      limits.set(projectId, entry);
    },
    // Runs before every turn: a reached limit stops the next turn, never the current one.
    check(project, taskId) {
      const limit = limitsFor(project.id, taskId), used = usage(project, taskId);
      if (['project', 'task'].some((level) => limit[level] !== null && used[level].measured >= limit[level])) throw new Error('budget_exhausted');
      return { unverifiable: limitLost(project.id) || ['project', 'task'].some((level) => limit[level] !== null && (used[level].unmeasured > 0 || book(project.root).data.lost === true)) };
    },
    // A run id is counted once, so a turn settled after a crash is not added again.
    record(project, taskId, runtime, tokens, runId) {
      const written = queue.then(() => {
        const { file, data } = book(project.root);
        if (runId && data.runs?.includes(runId)) return;
        if (runId) data.runs = [...(data.runs ?? []), runId].slice(-200);
        for (const entry of [data.project, data.tasks[taskId] ??= total()])
          for (const line of [entry, entry.byRuntime[runtime] ??= { measured: 0, unmeasured: 0 }])
            if (count(tokens)) line.measured += tokens; else line.unmeasured++;
        save(file, data);
      });
      // A failed write stops its own caller only; later turns still record.
      queue = written.catch(() => {});
      return written;
    },
  };
}
