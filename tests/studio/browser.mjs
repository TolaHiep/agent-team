// One browser per test file instead of one per test: starting it is a large part of a short browser test. launchBrowser()
// answers like chromium.launch(), but close() only ends what this test opened, so the tests stay apart from each other.
import { after } from "node:test";
import { chromium } from "playwright";

const running = new Map();
after(() => Promise.all([...running.values()].map(async (browser) => (await browser).close())));

export async function launchBrowser(options = {}) {
  const key = JSON.stringify(options);
  let shared = await running.get(key);
  // The program itself can end with a crash; the next test gets a new one.
  if (!shared?.isConnected()) { running.set(key, chromium.launch(options)); shared = await running.get(key); }
  const contexts = new Set();
  const newContext = async (settings) => { const context = await shared.newContext(settings); contexts.add(context); return context; };
  return {
    newContext,
    newPage: async (settings) => (await newContext(settings)).newPage(),
    close: async () => { await Promise.all([...contexts].map((context) => context.close())); contexts.clear(); },
  };
}
