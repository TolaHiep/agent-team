import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser.mjs";
import { sceneBrowser } from "./office-page.mjs";

// mode: "valid-cookie" = cookie still valid, "bad-gateway" = proxy answers 502 with an HTML body.
async function boot(t, hash, mode) {
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.route("http://studio.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const path = new URL("../../tools/studio/public" + (pathname === "/" ? "/index.html" : pathname), import.meta.url);
    return route.fulfill({ path: fileURLToPath(path) });
  });
  await page.addInitScript((mode) => {
    window.calls = [];
    window.EventSource = class { static CLOSED = 2; close() {} };
    window.fetch = async (path, init = {}) => {
      const url = new URL(path, location.href);
      window.calls.push({ path: url.pathname, method: init.method ?? "GET", hash: location.hash });
      if (mode === "live-expired") return url.pathname === "/health"
        ? { ok: true, status: 200, json: async () => ({ application: "agent-studio", version: 1, fixture: false }) }
        : { ok: false, status: 401, json: async () => ({ error: "session_required" }) };
      if (mode === "bad-gateway") return { ok: false, status: 502, json: async () => JSON.parse("<html>Bad gateway</html>") };
      const data = { sessionId: "live", fixture: true, projects: [] };
      return { ok: true, status: 200, json: async () => data };
    };
  }, mode);
  await page.goto("http://studio.test/" + hash);
  await page.waitForFunction(() => document.querySelector("#notice").textContent);
  return page;
}

test("AC-STU-07 S7 bootstrap code leaves the URL before any request even with a valid cookie", async (t) => {
  const page = await boot(t, "#sessionId=live&code=" + "a".repeat(64), "valid-cookie");
  assert.equal(await page.evaluate(() => location.hash), "");
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls[0], { path: "/api/bootstrap", method: "POST", hash: "" });
  assert.equal(calls.some((call) => call.path === "/api/projects"), false);
});

test("AC-STU-04 3.4 non-JSON error responses show the HTTP status instead of a parser error", async (t) => {
  const page = await boot(t, "", "bad-gateway");
  const notice = await page.locator("#notice").textContent();
  assert.match(notice, /502/);
  assert.doesNotMatch(notice, /JSON|Syntax|token/i);
});

test("AC-STU-04 live Studio with expired cookie and code asks to reopen from Desktop without the fixture endpoint", async (t) => {
  const page = await boot(t, "#sessionId=live&code=" + "b".repeat(64), "live-expired");
  assert.equal(await page.locator("#notice").textContent(), "Phiên hết hạn. Mở lại Agent Studio từ Desktop.");
  const calls = await page.evaluate(() => window.calls.map((call) => call.path));
  assert.equal(calls.includes("/api/fixture-bootstrap"), false);
});
