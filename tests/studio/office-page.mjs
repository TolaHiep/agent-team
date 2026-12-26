// Opens the real office page with a stubbed API so a test can push any event, including types the server does not emit yet.
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser.mjs";

// Software WebGL needs about two seconds per frame; on Windows the headless browser can use the GPU or WARP instead.
export const sceneBrowser = process.platform === "win32" ? { args: ["--use-angle=d3d11"] } : {};

export async function openOffice(t, { viewport = { width: 1366, height: 768 }, reducedMotion = "no-preference", history = [], webgl = true, touch = false, clock = false, built = true, init } = {}) {
  const browser = await launchBrowser(sceneBrowser);
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport, reducedMotion, hasTouch: touch });
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.route("http://studio.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const path = new URL("../../tools/studio/public" + (["/", "/connections", "/history"].includes(pathname) ? "/index.html" : pathname), import.meta.url);
    return route.fulfill({ path: fileURLToPath(path) });
  });
  await page.addInitScript(({ history, webgl }) => {
    if (!webgl) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
        return kind.startsWith("webgl") ? null : getContext.call(this, kind, ...options);
      };
    }
    // Resolves once the page has read the event. MessageChannel, because a test may hold the timers of the page.
    const turn = () => new Promise((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); done(); }; port2.postMessage(0); });
    const stream = () => new ReadableStream({ start(controller) { window.emit = async (event) => { controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n")); await turn(); await turn(); }; } });
    window.fetch = async (path) => {
      const { pathname } = new URL(path, location.href);
      if (pathname === "/api/events") return { ok: true, status: 200, body: stream() };
      const data = {
        "/api/projects": { sessionId: "live", fixture: true, projects: [{ id: "demo" }, { id: "other" }] },
        "/api/snapshot": { seq: history.length, events: history.map((e) => ({ time: Date.now(), ...e })) },
        "/api/sessions": { sessions: [{ sessionId: "live", current: true }] },
      }[pathname] ?? { status: "idle" };
      return { ok: true, status: 200, json: async () => data };
    };
  }, { history, webgl });
  if (init) await page.addInitScript(init);
  if (clock) await page.clock.install();
  await page.goto("http://studio.test/");
  await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
  // built: false returns as soon as the page is usable, while the scene is still being built.
  if (built) await page.locator('#room:not([aria-busy="true"])').waitFor({ timeout: 60000 });
  return page;
}

let seq = 0;
export const event = (type, actor, recipient, extra = {}) => ({
  projectId: "demo", sessionId: "live", eventId: "e" + ++seq, seq, type, actor, recipient,
  taskId: "T-05", runId: "r1", ...(["handoff", "revision"].includes(type) ? { confirmed: true } : {}), ...extra,
});
// Without its own time an event happens now, on the clock of the page.
export const emit = (page, value) => page.evaluate((value) => window.emit({ time: Date.now(), ...value }), value);
export const view = (page) => page.evaluate(() => window.officeProbe.view());
export const signs = (page) => page.evaluate(() => window.officeProbe.signs());
// Client coordinates of a point on the floor plan (metres) and of a role's head.
export const at = (page, point) => page.evaluate((point) => window.officeProbe.point(point), point);
export const head = (page, role) => page.evaluate((role) => window.officeProbe.head(role), role);
