import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { logOperationError } from './events.mjs';
import { writeAtomic } from './ledger.mjs';
import { chainEntry, roleChains } from './runner.mjs';

const modes = ['once', 'step'], tools = ['agy', 'claude', 'codex'];
const only = (value, keys) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
const order = (value) => Array.isArray(value) && value.length > 0 && value.every((name) => tools.includes(name)) && new Set(value).size === value.length;

// What Sếp chose on the Kết nối page: how often Studio asks (`once` or `step`) and which tools each role tries. The file holds
// only the orders he changed: { approval, chains: { coder: { chain, low } } }, `low` being the order for easy work.
export function createSettings({ file, approval = 'step', chains: defaults = roleChains }) {
  const rowOf = (role) => defaults.find((item) => item.role === role);
  // A role with a second order for easy work is the only one that may change it.
  const fits = (role, chosen) => Boolean(rowOf(role)) && only(chosen, ['chain', 'low']) && Object.keys(chosen).length > 0 && Object.values(chosen).every(order) && (!Object.hasOwn(chosen, 'low') || Boolean(rowOf(role)?.lowDifficultyChain));
  const valid = ({ approval: mode, chains }) => (mode === undefined || modes.includes(mode)) &&
    only(chains, defaults.map(({ role }) => role)) && Object.entries(chains).every(([role, chosen]) => fits(role, chosen));
  // `approval` is left out while the level in the file cannot be read: then Studio asks at every step, the safe mistake, until
  // Sếp chooses again. Of the orders only the ones that are wrong are lost.
  let saved = { approval, chains: {} }, lostOrder = false;
  try {
    const read = JSON.parse(readFileSync(file, 'utf8')), chains = Object(read?.chains);
    const kept = Object.fromEntries(Object.entries(chains).filter(([role, chosen]) => fits(role, chosen)));
    saved = { ...(modes.includes(read?.approval) ? { approval: read.approval } : {}), chains: kept };
    lostOrder = !only(read?.chains, Object.keys(kept));
    if (!saved.approval || lostOrder || !only(read, ['approval', 'chains'])) logOperationError(new Error('config_unavailable'));
  } catch (error) {
    if (error.code !== 'ENOENT') { logOperationError(error); saved = { chains: {} }; lostOrder = true; }
  }
  function next(change) {
    if (only(change, ['approval']) && change.approval) return { ...saved, ...change };
    if (only(change, ['reset']) && change.reset === true) return { ...saved, chains: {} };
    if (!only(change, ['role', 'low', 'chain']) || !rowOf(change.role) || ![undefined, true].includes(change.low)) return null;
    return { ...saved, chains: { ...saved.chains, [change.role]: { ...saved.chains[change.role], [change.low ? 'low' : 'chain']: change.chain } } };
  }
  return {
    get approval() { return saved.approval ?? 'step'; },
    // What the file held and could not be used.
    get unread() { return [...(saved.approval ? [] : ['approval']), ...(lostOrder ? ['order'] : [])]; },
    get custom() { return !isDeepStrictEqual(this.chains, defaults); },
    get chains() {
      return defaults.map((item) => {
        const { chain, low } = saved.chains[item.role] ?? {};
        return chain || low ? chainEntry(item.role, chain ?? item.chain, low ?? item.lowDifficultyChain) : item;
      });
    },
    // False for anything that is not a choice of this page; then nothing has changed.
    set(change) {
      const value = next(change);
      if (!value || !valid(value)) return false;
      writeAtomic(file, JSON.stringify(value));
      saved = value;
      if (!change.approval) lostOrder = false;
      return true;
    },
  };
}
