// A phone in front of the real server: an HTTPS stand-in for `tailscale serve`, made here, adds the headers Tailscale
// adds and passes streams through. Nothing in this file starts or asks the real Tailscale.
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser } from "./browser.mjs";
import { createStudioServer } from "../../tools/studio/server.mjs";

export const host = "may-tinh.example.ts.net:10443", login = "sep@example.com", address = "https://" + host;

let port = 0; // The same for all tests of a file, so that they can share one browser: its rule for the host names the port.

// A certificate signed by itself, made anew for each run so that no private key lies in the repository.
let made;
const certificate = () => (made ??= makeCertificate());
function makeCertificate() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts.map((part) => Buffer.from(part))), n = body.length;
    return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
  };
  const algorithm = der(0x30, [0x06, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2]);
  const name = der(0x30, der(0x31, der(0x30, [0x06, 3, 0x55, 4, 3], der(0x0c, "studio-test"))));
  const body = der(0x30, der(0x02, [1]), algorithm, name, der(0x30, der(0x17, "250101000000Z"), der(0x17, "490101000000Z")), name, publicKey.export({ type: "spki", format: "der" }));
  const cert = der(0x30, body, algorithm, der(0x03, [0], sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n` };
}

async function serve() {
  let foreground = {}, target;
  const open = new Set();
  const fake = {
    stopped: false, down: false, slow: 0, requests: [],
    // (path) → true: the request reaches Studio, its answer never reaches the phone.
    swallow: () => false,
    // (path) → true: the answer comes in five pieces, each when the test calls next().
    drip: () => false,
    cut() { for (const socket of open) socket.destroy(); },
    options: {
      waitMs: 1000, identity: async () => "tien-trinh-gia",
      run: async (args) => {
        if (fake.slow) await new Promise((resolve) => setTimeout(resolve, fake.slow));
        if (args[0] !== "status") return { output: JSON.stringify(foreground) };
        const name = host.split(":")[0];
        return { output: JSON.stringify({ BackendState: fake.stopped ? "Stopped" : "Running", CertDomains: [name], Self: { DNSName: name + ".", UserID: 7 }, User: { 7: { LoginName: login } } }) };
      },
      spawnServe(args) {
        target = new URL(args[2]);
        foreground = { Foreground: { phien: { TCP: { 10443: { HTTPS: true } }, Web: { [host]: { Handlers: { "/": { Proxy: args[2] } } } } } } };
        const child = Object.assign(new EventEmitter(), { pid: 4321, exitCode: null, signalCode: null });
        child.kill = () => { if (child.signalCode) return; foreground = {}; target = undefined; child.signalCode = "SIGTERM"; child.emit("exit", null, "SIGTERM"); };
        fake.die = child.kill;
        return child;
      },
    },
  };
  const server = createServer(certificate(), (req, res) => {
    fake.requests.push(req.method + " " + req.url);
    if (fake.down) return req.socket.destroy();
    if (!target) return res.writeHead(502).end(); // Tailscale is there, Studio is not.
    const headers = { ...req.headers, "x-forwarded-for": "100.64.0.2", "x-forwarded-host": host, "x-forwarded-proto": "https", "tailscale-user-login": login, "tailscale-user-name": "Sep" };
    const upstream = request({ host: "127.0.0.1", port: target.port, method: req.method, path: req.url, headers }, (answer) => {
      if (fake.swallow(req.url)) return answer.resume().on("end", () => res.destroy());
      if (fake.drip(req.url)) {
        const parts = [];
        return answer.on("data", (part) => parts.push(part)).on("end", () => {
          const whole = Buffer.concat(parts), size = Math.ceil(whole.length / 5);
          let at = 0;
          res.writeHead(answer.statusCode, answer.headers).flushHeaders();
          fake.next = () => { res.write(whole.subarray(at, (at += size))); if (at >= whole.length) res.end(); };
        });
      }
      res.writeHead(answer.statusCode, answer.headers);
      answer.on("error", () => res.destroy()).pipe(res);
    });
    upstream.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  server.on("connection", (socket) => {
    if (fake.down) return socket.destroy();
    open.add(socket);
    socket.on("close", () => open.delete(socket)).on("error", () => {});
  });
  server.on("tlsClientError", () => {});
  const listen = (wanted) => new Promise((resolve, reject) => { server.once("error", reject); server.listen(wanted, "127.0.0.1", resolve); });
  await listen(port).catch(() => listen(0));
  port = fake.port = server.address().port;
  fake.close = () => { fake.cut(); return new Promise((resolve) => server.close(resolve)); };
  return fake;
}

// The real server with the sample agents, or with `onCommand` in place of the coordinator. on: phone access is switched on.
export async function studio(t, { on = true, projects = [{ id: "demo", name: "orbit-web" }, { id: "other", name: "kho-hang" }], ...options } = {}) {
  const tailscale = await serve();
  const app = createStudioServer({ fixture: true, stateDir: mkdtempSync(join(tmpdir(), "studio-phone-ui-")), projects, tailscale: tailscale.options, ...options });
  const local = await app.listen(0);
  t.after(async () => { await app.close(); await tailscale.close(); });
  let Cookie;
  const desktop = async (path, body) => {
    const response = await fetch(local + path, { method: body ? "POST" : "GET", headers: { Origin: local, "Content-Type": "application/json", ...(Cookie ? { Cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    Cookie = response.headers.getSetCookie()[0]?.split(";")[0] ?? Cookie;
    return response.json();
  };
  await desktop("/api/bootstrap", app.bootstrap);
  const remote = (action, fields) => desktop("/api/remote", { action, ...fields });
  const browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${host} 127.0.0.1:${tailscale.port}`] });
  t.after(() => browser.close());
  if (on) await remote("enable");
  const open = async ({ storage, ...context }) => {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true, reducedMotion: "reduce", ...context })).newPage();
    page.setDefaultTimeout(15000);
    page.errors = []; page.files = [];
    page.on("pageerror", (error) => page.errors.push(error.message));
    page.on("crash", () => browser.close()); // Ends the test at once; calls to a crashed page would wait for ever.
    page.on("request", (r) => page.files.push(new URL(r.url()).pathname));
    if (storage) await page.addInitScript(storage);
    return page;
  };
  return { app, tailscale, local, desktop, remote, browser,
    say: (text, projectId = "demo") => desktop("/api/chat", { projectId, clientMessageId: randomUUID(), text }),
    phone: ({ viewport = { width: 390, height: 844 }, touch = true, ...context } = {}) => open({ viewport, screen: viewport, isMobile: touch, hasTouch: touch, deviceScaleFactor: 2, ...context }),
    // The page on the computer, without the scene.
    async computer({ viewport = { width: 1366, height: 768 }, ...context } = {}) {
      const page = await open({ viewport, storage: () => { HTMLCanvasElement.prototype.getContext = () => null; }, ...context });
      await page.goto(local);
      await page.locator("#notice").filter({ hasText: "Đã kết nối" }).waitFor();
      return page;
    } };
}
export async function numberOn(page) {
  await page.locator("#pair-number").waitFor(); // Visible; its text could be read before.
  return (await page.locator("#pair-number b").innerText()).replace(" ", "");
}
export const connected = (page) => page.locator('#net[data-net="on"]').waitFor();
// Scans the code, allows the number on the computer and waits for the chat.
export async function pair(s, page) {
  await page.goto((await s.remote("pair")).url);
  await s.remote("allow", { number: await numberOn(page) });
  await connected(page);
  return page;
}
