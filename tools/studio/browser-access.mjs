// Lets a browser on this computer in without the shortcut: Windows asks, and only the connection that asked gets the answer.
import { randomUUID } from 'node:crypto';
import { logOperationError } from './events.mjs';
import { windowsDialog } from './projects.mjs';

// Words of the request itself never reach the question. Brave says who it is only in the hint, not in the User-Agent.
const names = [[/"Brave"/, 'Brave'], [/\bEdg\//, 'Microsoft Edge'], [/\bOPR\//, 'Opera'], [/\bVivaldi\//, 'Vivaldi'], [/\bFirefox\//, 'Firefox'], [/"Google Chrome"/, 'Google Chrome'],
  [/\bChrome\//, 'Một trình duyệt họ Chrome (Chrome, Brave…)']];
export const browserName = (headers) => names.find(([mark]) => mark.test(`${headers['sec-ch-ua']} ${headers['user-agent']}`))?.[1] ?? 'Một trình duyệt hoặc chương trình lạ';
// The page makes up a code, shows it and sends it along; the question shows the same one, so the user sees whose question
// it is. Only this form reaches the question: four characters that cannot be mistaken for each other.
export const codeForm = /^[A-HJKMNP-Z2-9]{4}$/;
export const nativeAsk = ({ nonce, browser, code, address, signal }) => windowsDialog('browser', ['-Action', 'ask', '-Nonce', nonce, '-Browser', browser, '-PageCode', code, '-StudioAddress', address], { signal, timeoutMs: 60000 });

// After Không comes a pause, each one longer up to a minute. Whoever only leaves or lets the time run out has decided nothing:
// a short pause that never grows, so nobody can lock the button for the user.
const pause = 15000, longest = 60000, short = 5000;
// taken(): another dialog of Studio is open.
export function createBrowserAccess({ ask = nativeAsk, now = Date.now, taken = () => false }) {
  let asking = null, refusals = 0, rested = 0;
  const stopping = new AbortController();
  return {
    busy: () => Boolean(asking),
    async close() {
      stopping.abort();
      let timer;
      await Promise.race([asking?.catch(() => {}), new Promise((done) => { timer = setTimeout(done, 3000); })]);
      clearTimeout(timer);
    },
    // headers: already checked, so the host is exactly the address of this Studio.
    // signal: aborted when the connection that asks is gone. Answers { allowed: true } or { error }.
    async request({ headers, code, signal }) {
      const gone = AbortSignal.any([signal, stopping.signal]), nonce = randomUUID();
      if (gone.aborted) return { error: 'interrupted' };
      if (asking) return { error: 'browser_ask_open' };
      if (taken()) return { error: 'picker_open' };
      const left = rested - now();
      if (left > 0) return { error: 'browser_resting', seconds: Math.ceil(left / 1000) };
      try {
        const answer = await (asking = ask({ nonce, browser: browserName(headers), code, address: headers.host, signal: gone }));
        if (gone.aborted) throw new Error('interrupted');
        if (answer?.nonce === nonce && answer.allow === true) { refusals = 0; return { allowed: true }; }
        rested = now() + Math.min(pause * 2 ** refusals++, longest);
        return { error: 'browser_denied' };
      } catch (error) {
        rested = now() + short;
        if (gone.aborted) return { error: 'interrupted' };
        return { error: error.message === 'browser_timeout' ? error.message : logOperationError(error) };
      } finally { asking = null; }
    },
  };
}
