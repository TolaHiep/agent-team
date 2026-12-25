// Mounts chat.mjs or review.mjs on an empty page with a transport made by the test, the way another shell (the phone) uses them.
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./browser.mjs";

export const TASK = "0f8fad5b-d9cb-469f-a165-70867728950e";
export const T0 = Date.UTC(2026, 11, 23, 7, 0);
let next = 1;
// One message as the server stores it.
export function msg(fields) {
  const n = next++;
  return { messageId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, projectId: "demo", seq: n, order: n, time: T0 + n * 1000, author: "user", kind: "message", text: "", mentions: [], state: "done", ...fields };
}

const html = '<!doctype html><html lang="vi"><title>Chat</title><link rel="stylesheet" href="studio.css"><link rel="stylesheet" href="chat.css"><body style="height:100vh">'
  + '<section id="chat" aria-label="Chat"></section></body></html>';
// localhost counts as a secure context, so crypto.randomUUID is there without a server.
export async function shell(t, { viewport = { width: 420, height: 760 }, storage } = {}) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await (await browser.newContext({ viewport, reducedMotion: "reduce" })).newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  page.on("crash", () => browser.close()); // Ends the test at once; calls to a crashed page would wait for ever.
  await page.route("http://localhost/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return route.fulfill({ path: fileURLToPath(new URL("../../tools/studio/public" + pathname, import.meta.url)) });
  });
  if (storage) await page.addInitScript(storage);
  await page.goto("http://localhost/");
  return page;
}

// window.calls records what the chat asked for; window.push delivers a live change; window.settings steers the transport.
export async function mountChat(t, { messages = [], job = { status: "idle" }, project = { id: "demo", name: "demo" }, page, options = {}, ...rest } = {}) {
  page ??= await shell(t, rest);
  await page.evaluate(async ({ messages, job, project, options }) => {
    const { mountChat } = await import("/chat.mjs");
    const list = [...messages];
    window.calls = [];
    window.settings = { result: { status: "ok" } };
    const seq = () => Math.max(0, ...list.map((m) => m.seq));
    const transport = {
      async page(projectId, before) {
        window.calls.push(["page", projectId, before]);
        if (window.settings.pageError) throw Error(window.settings.pageError);
        const mine = list.filter((m) => m.projectId === projectId && (before === undefined || m.order < before));
        return { messages: mine.slice(-50), hasMore: mine.length > 50, seq: seq(), queue: { items: [], limit: 10, paused: null } };
      },
      async send(body) {
        window.calls.push(["send", body]);
        await window.settings.hold;
        if (window.settings.sendError) throw Object.assign(Error(window.settings.sendError.message ?? "Mất kết nối"), window.settings.sendError);
        const stored = { messageId: crypto.randomUUID(), projectId: body.projectId, seq: seq() + 1, order: seq() + 1, time: Date.now(), author: "user", kind: "message", mentions: [], state: "received", text: body.text,
          clientMessageId: body.clientMessageId, ...(body.replyTo ? { replyTo: body.replyTo } : {}) };
        list.push(stored);
        return stored;
      },
      async command(body) { window.calls.push(["command", body]); return window.settings.result; },
      stream(projectId, handlers) { window.calls.push(["stream", projectId, handlers.chatAfter]); window.live = handlers; },
    };
    window.push = (m) => { list.push(m); window.live.onMessage(m); };
    window.quietly = (m) => list.push(m);
    const hook = (name) => (...args) => window.calls.push([name, ...args]);
    window.chat = mountChat({ root: document.querySelector("#chat"), transport, icons() {}, openReview: hook("review"), openConnections: hook("connections"),
      pickProject: hook("pick"), recheck: hook("recheck"), onUnread: hook("unread"), onSettled: hook("settled"), ...options });
    await window.chat.open(project);
    window.chat.setJob(job);
  }, { messages, job, project, options });
  return page;
}
export const calls = (page, name) => page.evaluate((name) => window.calls.filter(([kind]) => kind === name).map(([, ...args]) => args), name);
export const push = (page, message) => page.evaluate((message) => window.push(message), message);
export const button = (scope, name) => scope.getByRole("button", { name, exact: true });
