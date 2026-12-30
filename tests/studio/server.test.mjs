import test from "node:test";
test('AC-DESK-03 AC-DESK-04 desktop API accepts only native selection, starts requirements and restores proposal', async (t) => {
  const { createStudioServer } = await import('../../tools/studio/server.mjs');
  const { mkdtempSync, existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-desktop-api-'));
  const path = mkdtempSync(join(tmpdir(), 'studio-native-project-'));
  const app = createStudioServer({ stateDir, fixture: true, desktop: true, picker: async ({ nonce }) => ({ nonce, path }), propose: async () => ({ title: 'Demo', summary: 'Result', ac: ['AC-DESK-04: Result exists'], files: ['result.txt'], hasUI: false, testCommand: 'node --test' }) });
  await app.listen(0); t.after(() => app.close());
  const auth = await fetch(app.origin + '/api/bootstrap', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(app.bootstrap) });
  const session = await sessionOf(auth);
  const post = (url, body) => fetch(app.origin + url, { method: 'POST', headers: { ...session, origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('/api/projects/select', { mode: 'open', path })).status, 400);
  const selected = await (await post('/api/projects/select', { mode: 'open' })).json();
  assert.equal(selected.status, 'selected');
  assert.equal(JSON.stringify(selected).includes(path), false);
  const first = await (await post('/api/commands', { action: 'dispatch', projectId: selected.project.id, requestId: 'd1', goal: 'Create result' })).json();
  assert.equal(first.stage, 'spec'); assert.equal(existsSync(join(path, '.team')), false);
  const status = await (await fetch(app.origin + '/api/job?projectId=' + selected.project.id, { headers: session })).json();
  assert.equal(status.approvalId, first.approvalId); assert.equal(status.proposal.summary, 'Result');
});
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { sessionOf, withKey } from "./session.mjs";

async function setup(t, options = {}) {
  const { createStudioServer } = await import("../../tools/studio/server.mjs");
  const dir = mkdtempSync(join(tmpdir(), "studio-http-"));
  const publicDir = join(dir, "public");
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, "index.html"), "<h1>Studio</h1>");
  const app = createStudioServer({
    stateDir: dir,
    publicDir,
    projects: [{ id: "demo" }],
    ...options,
  });
  await app.listen(0);
  t.after(() => app.close());
  const origin = app.origin;
  const request = (path, body, headers = {}) =>
    fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: origin,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(headers.Cookie && !Object.hasOwn(headers, 'X-Studio-Session-Key') ? withKey(headers.Cookie) : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = async () => {
    const response = await request("/api/bootstrap", app.bootstrap);
    assert.equal(response.status, 200);
    return (await sessionOf(response)).Cookie;
  };
  return { app, request, login, publicDir, dir };
}
test("AC-STU-07 authenticates API and SSE; checks Host, Origin, one-time session bootstrap", async (t) => {
  const { app, request, login } = await setup(t);
  assert.equal((await request("/api/snapshot")).status, 401);
  assert.equal((await request("/api/events")).status, 401);
  assert.equal(
    (await request("/api/bootstrap", { ...app.bootstrap, sessionId: "wrong" }))
      .status,
    401,
  );
  assert.equal(
    (
      await request("/api/bootstrap", app.bootstrap, {
        Origin: "https://evil.test",
      })
    ).status,
    403,
  );
  const badHostStatus = await new Promise((resolve) => {
    httpRequest(app.origin, { headers: { Host: "evil.test" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).end();
  });
  assert.equal(badHostStatus, 403);
  const cookie = await login();
  assert.equal((await request("/api/bootstrap", app.bootstrap)).status, 401);
  assert.equal(
    (await request("/api/snapshot", undefined, { Cookie: cookie })).status,
    200,
  );
  assert.equal(
    (
      await request("/api/snapshot", undefined, {
        Cookie: cookie,
        Origin: "null",
      })
    ).status,
    403,
  );
});
test("AC-STU-07 expires bootstrap and sessions, rejects oversized and unknown inputs", async (t) => {
  let now = 0;
  const a = await setup(t, { now: () => now, bootstrapTtlMs: 10 });
  now = 11;
  assert.equal(
    (await a.request("/api/bootstrap", a.app.bootstrap)).status,
    401,
  );
  now = 0;
  const b = await setup(t, { now: () => now, sessionTtlMs: 10 });
  const cookie = await b.login();
  assert.equal(
    (
      await b.request(
        "/api/commands",
        { x: "x".repeat(66000) },
        { Cookie: cookie },
      )
    ).status,
    413,
  );
  assert.equal(
    (await b.request("/api/commands", { command: "rm" }, { Cookie: cookie }))
      .status,
    400,
  );
  now = 11;
  assert.equal(
    (await b.request("/api/snapshot", undefined, { Cookie: cookie })).status,
    401,
  );
});
test("AC-STU-07 fixture issues independent one-time tickets and keeps both cookies valid", async (t) => {
  const { request } = await setup(t, { fixture: true });
  const tickets = await Promise.all(
    Array.from({ length: 2 }, async () =>
      (await request("/api/fixture-bootstrap")).json(),
    ),
  );
  const logins = await Promise.all(
    tickets.map((ticket) => request("/api/bootstrap", ticket)),
  );
  assert.deepEqual(logins.map((response) => response.status), [200, 200]);
  for (const [index, response] of logins.entries()) {
    const { Cookie } = await sessionOf(response);
    assert.equal(
      (await request("/api/snapshot", undefined, { Cookie })).status,
      200,
    );
    assert.equal((await request("/api/bootstrap", tickets[index])).status, 401);
  }
});

test("AC-STU-07 fixture tickets and cookies expire from their own issuance time", async (t) => {
  let now = 0;
  const { request } = await setup(t, {
    fixture: true,
    now: () => now,
    bootstrapTtlMs: 10,
    sessionTtlMs: 20,
  });
  const first = await (await request("/api/fixture-bootstrap")).json();
  now = 9;
  const second = await (await request("/api/fixture-bootstrap")).json();
  now = 10;
  assert.equal((await request("/api/bootstrap", first)).status, 401);
  const response = await request("/api/bootstrap", second);
  assert.equal(response.status, 200);
  const { Cookie } = await sessionOf(response);
  now = 30;
  assert.equal(
    (await request("/api/snapshot", undefined, { Cookie })).status,
    401,
  );
});

test("AC-STU-07 fixture budget serves 30 page audits within one minute", async (t) => {
  const { request } = await setup(t, { fixture: true, now: () => 0 });
  for (let page = 0; page < 30; page++) {
    for (let resource = 0; resource < 20; resource++) {
      const response = await request("/");
      assert.equal(
        response.status,
        200,
        `page ${page + 1}, resource ${resource + 1}`,
      );
      await response.text();
    }
  }
});

test("AC-STU-07 static allowlist blocks traversal and junction escape", async (t) => {
  const { request, publicDir, dir } = await setup(t);
  for (const page of ["/", "/connections", "/history"])
    assert.equal((await request(page)).status, 200);
  assert.equal((await request("/package.json")).status, 404);
  const outside = join(dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "file.png"), "secret");
  symlinkSync(outside, join(publicDir, "assets"), "junction");
  assert.equal((await request("/assets/file.png")).status, 404);
});
test('AC-CHAT-03 serves the shared roster module to the browser', async (t) => {
  const { fileURLToPath } = await import('node:url');
  const { request } = await setup(t, { publicDir: fileURLToPath(new URL('../../tools/studio/public', import.meta.url)) });
  const response = await request('/roster.mjs');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
  assert.match(await response.text(), /export function parseMentions/);
});

test('AC-STU-07 root static files are every .mjs, .css and .html present at startup, never links that leave publicDir', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-static-'));
  const publicDir = join(dir, 'public');
  mkdirSync(join(publicDir, 'nested'), { recursive: true });
  for (const name of ['index.html', 'extra.mjs', 'extra.css', 'extra.html', 'notes.txt', 'data.json', join('nested', 'inner.mjs')])
    writeFileSync(join(publicDir, name), 'ok');
  writeFileSync(join(dir, 'secret.mjs'), 'secret');
  symlinkSync(join(dir, 'secret.mjs'), join(publicDir, 'leak.mjs'), 'file');
  const { request } = await setup(t, { publicDir });
  for (const path of ['/extra.mjs', '/extra.css', '/extra.html']) assert.equal((await request(path)).status, 200, path);
  for (const path of ['/leak.mjs', '/notes.txt', '/data.json', '/nested/inner.mjs', '/..%2fsecret.mjs']) assert.equal((await request(path)).status, 404, path);
  writeFileSync(join(publicDir, 'late.mjs'), 'late');
  assert.equal((await request('/late.mjs')).status, 404);
});

test("AC-STU-02 AC-STU-09 SSE catch-up and command idempotency never repeat execution", async (t) => {
  let calls = 0;
  const { app, request, login } = await setup(t, {
    onCommand: async () => {
      calls++;
      return { accepted: true };
    },
  });
  const cookie = await login();
  const command = {
    action: "dispatch",
    projectId: "demo",
    requestId: "req1",
    goal: "test",
  };
  assert.equal(
    (await request("/api/commands", command, { Cookie: cookie })).status,
    200,
  );
  assert.equal(
    (await request("/api/commands", command, { Cookie: cookie })).status,
    200,
  );
  assert.equal(calls, 1);
  app.stores.get("demo").appendEvent({
    taskId: "T01",
    runId: "run1",
    type: "started",
    actor: "coder",
  });
  const controller = new AbortController();
  const response = await fetch(
    app.origin + "/api/events?projectId=demo&after=0",
    {
      headers: { ...withKey(cookie), Origin: app.origin },
      signal: controller.signal,
    },
  );
  assert.equal(response.status, 200);
  const { value } = await response.body.getReader().read();
  assert.match(new TextDecoder().decode(value), /"seq":1/);
  controller.abort();
  assert.equal(calls, 1);
});

test("AC-STU-07 limits requests and rejects changed duplicate commands and foreign sessions", async (t) => {
  const { request, login } = await setup(t);
  const cookie = await login();
  const body = {
    action: "dispatch",
    projectId: "demo",
    requestId: "req1",
    goal: "one",
  };
  await request("/api/commands", body, { Cookie: cookie });
  assert.equal(
    (
      await request(
        "/api/commands",
        { ...body, goal: "two" },
        { Cookie: cookie },
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/api/snapshot?sessionId=other", undefined, {
        Cookie: cookie,
      })
    ).status,
    403,
  );
  assert.equal((await request("/api/fixture-bootstrap")).status, 401);
  // S6: static files are never counted before authentication, so a local page cannot starve the UI.
  const limited = await setup(t, { rateLimit: 1 });
  await limited.request("/");
  assert.equal((await limited.request("/")).status, 200);
});

test("AC-STU-08 authenticated history survives restart and isolates fixture journals", async (t) => {
  const first = await setup(t);
  first.app.stores
    .get("demo")
    .appendEvent({ taskId: "T01", runId: "run1", type: "started" });
  const oldSession = first.app.bootstrap.sessionId;
  const restarted = await setup(t, { stateDir: first.dir });
  const cookie = await restarted.login();
  const sessions = await (
    await restarted.request("/api/sessions?projectId=demo", undefined, {
      Cookie: cookie,
    })
  ).json();
  assert.ok(
    sessions.sessions.some((session) => session.sessionId === oldSession),
  );
  const history = await (
    await restarted.request(
      "/api/snapshot?projectId=demo&sessionId=" + oldSession,
      undefined,
      { Cookie: cookie },
    )
  ).json();
  assert.equal(history.events.length, 1);
  const fixture = await setup(t, { stateDir: first.dir, fixture: true });
  const fixtureCookie = await fixture.login();
  const fixtureSessions = await (
    await fixture.request("/api/sessions?projectId=demo", undefined, {
      Cookie: fixtureCookie,
    })
  ).json();
  assert.ok(
    !fixtureSessions.sessions.some(
      (session) => session.sessionId === oldSession,
    ),
  );
});

test("AC-STU-03 AC-STU-09 server wires fixture commands into actual workflow and events", async (t) => {
  const { app, request, login } = await setup(t, { fixture: true });
  const cookie = await login();
  const headers = { Cookie: cookie };
  const first = await (
    await request(
      "/api/commands",
      {
        action: "dispatch",
        projectId: "demo",
        requestId: "dispatch1",
        goal: "hello",
      },
      headers,
    )
  ).json();
  assert.equal(first.status, "approval_required");
  const done = await (
    await request(
      "/api/commands",
      {
        action: "approve",
        projectId: "demo",
        requestId: "approve1",
        approvalId: first.approvalId,
        decision: "approve",
      },
      headers,
    )
  ).json();
  assert.equal(done.status, "completed");
  assert.equal(
    app.stores
      .get("demo")
      .snapshot()
      .events.filter((e) => e.type === "handoff").length,
    5,
  );
});

test("AC-STU-04 restart retains owner identity while rotating bootstrap credentials", async (t) => {
  const first = await setup(t);
  const next = await setup(t, { stateDir: first.dir });
  assert.equal(next.app.bootstrap.sessionId, first.app.bootstrap.sessionId);
  assert.notEqual(next.app.bootstrap.code, first.app.bootstrap.code);
});

test('AC-STU-07 unauthenticated traffic cannot consume authenticated API quota', async (t) => {
  const { request, login } = await setup(t, { rateLimit: 2 });
  for (let i = 0; i < 4; i++) await request('/');
  for (let i = 0; i < 4; i++) assert.equal((await request('/api/projects')).status, 401);
  const cookie = await login();
  for (let i = 0; i < 4; i++) assert.equal((await request('/api/projects', undefined, { Cookie: cookie, 'Sec-Fetch-Dest': 'image' })).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await request('/api/projects', undefined, { Cookie: cookie })).status, 200);
  assert.equal((await request('/api/projects', undefined, { Cookie: cookie })).status, 429);
});

test('AC-STU-07 active sessions renew cookies with a fixed absolute lifetime', async (t) => {
  let time = 0;
  const { request, login } = await setup(t, { now: () => time, sessionTtlMs: 2000, sessionMaxAgeMs: 5000 });
  const Cookie = await login();
  for (const next of [1500, 3000, 4500]) {
    time = next;
    const response = await request('/api/projects', undefined, { Cookie });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  }
  time = 5000;
  assert.equal((await request('/api/projects', undefined, { Cookie })).status, 401);
});

test('AC-STU-04 AC-STU-07 SSE activity renews idle expiry but cannot exceed absolute lifetime', async (t) => {
  let time = 0;
  const { app, request, login } = await setup(t, { now: () => time, sessionTtlMs: 2000, sessionMaxAgeMs: 5000 });
  const Cookie = await login();
  const response = await request('/api/events', undefined, { Cookie });
  assert.match(response.headers.get('set-cookie'), /Max-Age=5/);
  const reader = response.body.getReader();
  await reader.read();
  time = 1500;
  await reader.read();
  time = 2500;
  app.stores.get('demo').appendEvent({ taskId: 't1', runId: 'r1', type: 'started' });
  const event = await reader.read();
  assert.equal(event.done, false);
  assert.match(new TextDecoder().decode(event.value), /"type":"started"/);
  time = 5000;
  app.stores.get('demo').appendEvent({ taskId: 't1', runId: 'r1', type: 'completed' });
  assert.equal((await reader.read()).done, true);
  assert.equal((await request('/api/projects', undefined, { Cookie })).status, 401);
});

test('AC-STU-04 AC-STU-07 completed command cache rotates without evicting active work', async (t) => {
  let release, pendingCalls = 0;
  const pending = new Promise((resolve) => { release = resolve; });
  const { request, login } = await setup(t, {
    rateLimit: 2000,
    onCommand: async (body) => {
      if (body.requestId === 'pending') { pendingCalls++; await pending; }
      return { requestId: body.requestId };
    },
  });
  const Cookie = await login();
  const command = (requestId) => request('/api/commands', { action: 'dispatch', projectId: 'demo', requestId, goal: 'work' }, { Cookie });
  const first = command('pending');
  t.after(() => release());
  for (let i = 0; i < 1001; i++) {
    const response = await command('request-' + i);
    assert.equal(response.status, 200, 'command ' + i);
    await response.text();
  }
  const duplicate = command('pending');
  release();
  assert.deepEqual(await (await first).json(), { requestId: 'pending' });
  assert.deepEqual(await (await duplicate).json(), { requestId: 'pending' });
  assert.equal(pendingCalls, 1);
});

test('AC-STU-04 cancel reaches the coordinator with its task snapshot token', async (t) => {
  let received;
  const { request, login } = await setup(t, { onCommand: async (body) => { received = body; return { status: 'cancelled' }; } });
  const body = { action: 'cancel', projectId: 'demo', requestId: 'cancel1', taskId: 'task1', cancelId: 'token1' };
  assert.deepEqual(await (await request('/api/commands', body, { Cookie: await login() })).json(), { status: 'cancelled' });
  assert.deepEqual(received, body);
});

// Đợt D, bảo mật #4: trang same-site không được đốt hạn mức, giữ SSE hay khởi chạy CLI/PowerShell mỗi request.
test('AC-STU-07 security #4 PoC same-site no-cors requests with the cookie are rejected before rate counting', async (t) => {
  const { app, request, login } = await setup(t, { rateLimit: 2 });
  const cookie = await login();
  // What a page on another 127.0.0.1 port sends with fetch(url, {mode:'no-cors', credentials:'include'}): no Origin.
  const sameSite = { ...withKey(cookie), 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'empty' };
  for (const path of ['/api/projects', '/api/events?projectId=demo', '/api/job?projectId=demo', '/api/connections', '/api/projects', '/api/projects']) {
    const response = await fetch(app.origin + path, { headers: sameSite });
    assert.equal(response.status, 403, path);
    await response.text();
  }
  for (const site of ['same-origin', 'none']) assert.equal((await request('/api/projects', undefined, { Cookie: cookie, 'Sec-Fetch-Site': site })).status, 200, site);
  assert.equal((await request('/api/projects', undefined, { Cookie: cookie })).status, 429);
});

test('AC-STU-07 security #4 one session cannot hold every event stream', async (t) => {
  const { app, request, login } = await setup(t, { rateLimit: 100 });
  const first = await login();
  const open = [];
  t.after(() => open.forEach((response) => response.body.cancel().catch(() => {})));
  for (let i = 0; i < 4; i++) {
    const response = await request('/api/events?projectId=demo', undefined, { Cookie: first });
    assert.equal(response.status, 200); open.push(response);
  }
  assert.equal((await request('/api/events?projectId=demo', undefined, { Cookie: first })).status, 429);
  const { Cookie: second } = await sessionOf(await request('/api/bootstrap', app.issueBootstrap()));
  const other = await request('/api/events?projectId=demo', undefined, { Cookie: second });
  assert.equal(other.status, 200); open.push(other);
});

test('AC-STU-07 security #4 connection and job polling reuse a recent check instead of launching processes', async (t) => {
  const { readFileSync, existsSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'studio-poll-'));
  const log = join(dir, 'calls.txt'), counter = join(dir, 'counter.mjs');
  writeFileSync(counter, `import {appendFileSync} from 'node:fs';appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');await import(${JSON.stringify(new URL('../fixtures/studio/cli.mjs', import.meta.url).href)});`);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0);
  const desktop = await setup(t, { desktop: true, stateDir: dir, runtimes: { agy: { executable: process.execPath, cliScript: counter } } });
  const desktopCookie = await desktop.login();
  assert.equal((await desktop.request('/api/connections', undefined, { Cookie: desktopCookie })).status, 200);
  const afterFirst = calls();
  assert.ok(afterFirst > 0);
  assert.equal((await desktop.request('/api/connections', undefined, { Cookie: desktopCookie })).status, 200);
  assert.equal(calls(), afterFirst);
  await (await desktop.request('/api/commands', { action: 'check-connection', runtime: 'agy', requestId: 'c1' }, { Cookie: desktopCookie })).json();
  const afterCheck = calls();
  assert.ok(afterCheck > afterFirst);
  let statuses = 0;
  const { request, login } = await setup(t, { onCommand: async (body) => { if (body.action === 'status') statuses++; return { status: 'idle' }; } });
  const Cookie = await login();
  await (await request('/api/job?projectId=demo', undefined, { Cookie })).json();
  await (await request('/api/job?projectId=demo', undefined, { Cookie })).json();
  assert.equal(statuses, 1);
  await (await request('/api/commands', { action: 'interrupt', projectId: 'demo', requestId: 'i1' }, { Cookie })).json();
  await (await request('/api/job?projectId=demo', undefined, { Cookie })).json();
  assert.equal(statuses, 2);
});

test('AC-STU-02 AC-REM-05 a status read before an event is never the answer after it, also one still being read when it came', async (t) => {
  let state = 'approval_required', hold;
  // The clock stands still, so an answer kept by time alone would be kept for ever.
  const { app, request, login } = await setup(t, { now: () => 0, onCommand: async () => { const seen = { status: state }; await hold; return seen; } });
  const Cookie = await login(), job = async () => (await (await request('/api/job?projectId=demo', undefined, { Cookie })).json()).status;
  const change = (status, type) => { state = status; app.stores.get('demo').appendEvent({ type, actor: 'coder', taskId: 't', runId: 'r' }); };
  assert.equal(await job(), 'approval_required');
  change('running', 'started');
  assert.equal(await job(), 'running');
  change('blocked', 'blocked');
  let free; hold = new Promise((resolve) => { free = resolve; });
  const slow = job();
  await new Promise((resolve) => setTimeout(resolve, 100));
  change('idle', 'gate');
  hold = undefined;
  // The next reading starts when the old one is over; what the old one found is not the answer.
  const after = job();
  await new Promise((resolve) => setTimeout(resolve, 100));
  free();
  assert.equal(await after, 'idle');
  assert.equal(await slow, 'blocked');
  assert.equal(await job(), 'idle', 'the old reading, finished late, is not kept');
});

test('AC-STU-02 AC-STU-07 thirty questions among thirty events cost two readings, one running and one shared, and each answer is as new as its event', async (t) => {
  let state = 0, readings = 0, running = 0, peak = 0, free;
  const held = new Promise((resolve) => { free = resolve; });
  const { app, request, login } = await setup(t, { now: () => 0, onCommand: async () => {
    peak = Math.max(peak, ++running); readings++;
    const seen = state; await held; running--;
    return { status: String(seen) };
  } });
  const Cookie = await login(), job = async () => Number((await (await request('/api/job?projectId=demo', undefined, { Cookie })).json()).status);
  const first = job();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const answers = [];
  for (let i = 1; i <= 30; i++) {
    state = i; app.stores.get('demo').appendEvent({ type: 'status', actor: 'coder', taskId: 't', runId: 'r' });
    answers.push(job());
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  free();
  assert.equal(await first, 0);
  for (const [i, answer] of (await Promise.all(answers)).entries()) assert.ok(answer > i, `question ${i + 1} got ${answer}`);
  assert.deepEqual([readings, peak], [2, 1]);
});

test('AC-BUD-01 AC-BUD-02 AC-UX-02 limits are set and cleared over HTTP, survive restart and appear with usage in the job status', async (t) => {
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-budget-api-'));
  const path = mkdtempSync(join(tmpdir(), 'studio-budget-project-'));
  const options = { stateDir, fixture: true, desktop: true, picker: async ({ nonce }) => ({ nonce, path }) };
  const open = async () => {
    const s = await setup(t, options), Cookie = await s.login();
    const post = async (body) => { const response = await s.request('/api/commands', { requestId: crypto.randomUUID(), ...body }, { Cookie }); return { status: response.status, body: await response.json() }; };
    return { ...s, post, select: async () => (await (await s.request('/api/projects/select', { mode: 'open' }, { Cookie })).json()).project.id,
      job: async (projectId) => (await s.request('/api/job?projectId=' + projectId, undefined, { Cookie })).json() };
  };
  const first = await open(), projectId = await first.select();
  const none = { measured: 0, unmeasured: 0, byRuntime: {} };
  assert.deepEqual(await first.job(projectId), { status: 'idle', approvalMode: 'once', gatePlace: 'docker', budget: { project: null, task: null }, usage: { project: none, task: null } });
  assert.deepEqual((await first.post({ action: 'set-budget', projectId, tokens: 5000 })).body.budget, { project: 5000, task: null });
  const spec = (await first.post({ action: 'dispatch', projectId, goal: 'measured' })).body;
  assert.equal(spec.stage, 'spec', JSON.stringify(spec));
  await first.post({ action: 'set-budget', projectId, taskId: spec.taskId, tokens: 700 });
  const status = await first.job(projectId);
  assert.deepEqual(status.budget, { project: 5000, task: 700 });
  assert.deepEqual(status.usage, { project: { measured: 0, unmeasured: 1, byRuntime: { agy: { measured: 0, unmeasured: 1 } } }, task: { measured: 0, unmeasured: 1, byRuntime: { agy: { measured: 0, unmeasured: 1 } } } });
  await first.app.close();
  const second = await open();
  assert.deepEqual((await second.job(projectId)).budget, { project: 5000, task: 700 });
  assert.equal((await second.post({ action: 'set-budget', projectId, tokens: null })).body.budget.project, null);
  assert.deepEqual((await second.job(projectId)).budget, { project: null, task: 700 });
});

test('AC-BUD-01 AC-STU-07 set-budget accepts only a whole number or null, and dispatch no longer takes limits', async (t) => {
  let calls = 0;
  const { request, login } = await setup(t, { onCommand: async () => { calls++; return { status: 'saved' }; } });
  const Cookie = await login();
  const post = async (body) => (await request('/api/commands', { projectId: 'demo', requestId: crypto.randomUUID(), ...body }, { Cookie })).status;
  for (const body of [
    { action: 'set-budget' }, { action: 'set-budget', tokens: 0 }, { action: 'set-budget', tokens: -1 }, { action: 'set-budget', tokens: 1.5 }, { action: 'set-budget', tokens: '5' },
    { action: 'set-budget', tokens: 1000000001 }, { action: 'set-budget', tokens: 5, taskId: '../x' }, { action: 'set-budget', tokens: 5, projectId: 'other' },
    { action: 'dispatch', goal: 'x', tokens: 5 }, { action: 'dispatch', goal: 'x', taskBudget: 5, projectBudget: 10 },
  ]) assert.equal(await post(body), 400, JSON.stringify(body));
  assert.equal(calls, 0);
  assert.equal(await post({ action: 'set-budget', tokens: 5 }), 200); assert.equal(await post({ action: 'set-budget', tokens: null, taskId: 't1' }), 200);
});

test('AC-FAIL-01 connections publish the fallback chain next to the runtime fields the current page reads', async (t) => {
  const { request, login } = await setup(t);
  const { roleRuntimes } = await (await request('/api/connections', undefined, { Cookie: await login() })).json();
  const row = (role) => roleRuntimes.find((item) => item.role === role);
  assert.deepEqual(row('coder'), { role: 'coder', runtime: 'claude', chain: ['claude', 'codex', 'agy'], lowDifficulty: 'agy', lowDifficultyChain: ['agy', 'claude', 'codex'] });
  assert.deepEqual(row('reviewer'), { role: 'reviewer', runtime: 'claude', chain: ['claude', 'codex'] });
  assert.deepEqual(row('lead').chain, ['agy', 'claude', 'codex']);
});

async function talkative(t, count) {
  const s = await setup(t), cookie = await s.login();
  const add = (index) => s.app.stores.get('demo').appendEvent({ taskId: 't', runId: 'r' + index, type: 'talk', actor: 'coder', recipient: 'reviewer', source: 'agent', text: 'x '.repeat(130) });
  for (let index = 1; index <= count; index++) add(index);
  const { connect } = await import('node:net');
  const { hostname, port } = new URL(s.app.origin);
  // A raw socket so the test decides when bytes are read.
  const open = (after = 0) => {
    const socket = connect(Number(port), hostname);
    socket.on('error', () => {});
    socket.write(`GET /api/events?projectId=demo&after=${after} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nCookie: ${cookie}\r\nX-Studio-Session-Key: ${withKey(cookie)['X-Studio-Session-Key']}\r\n\r\n`);
    const client = { socket, text: '', ended: false, ids: () => [...client.text.matchAll(/^id: (\d+)$/gm)].map(([, id]) => Number(id)) };
    socket.on('data', (chunk) => { client.text += chunk; }); socket.on('close', () => { client.ended = true; });
    t.after(() => socket.destroy());
    return client;
  };
  const until = async (done, ms = 8000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); assert.ok(done()); };
  return { ...s, cookie, add, open, until };
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

test('AC-STU-02 AC-STU-08 replay longer than the socket buffer arrives complete and the stream stays open for live events', async (t) => {
  const s = await talkative(t, 50), client = s.open();
  await s.until(() => client.ids().length >= 50);
  s.add(51);
  await s.until(() => client.ids().length >= 51);
  assert.deepEqual(client.ids(), range(1, 51)); assert.equal(client.ended, false);
});

test('AC-STU-02 AC-STU-08 a slow reader gets every event once, including those added while it was not reading', async (t) => {
  const s = await talkative(t, 4000), client = s.open();
  client.socket.pause();
  await new Promise((r) => setTimeout(r, 300));
  for (let index = 4001; index <= 4050; index++) s.add(index);
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal((await s.request('/health')).status, 200);
  client.socket.resume();
  await s.until(() => client.ids().length >= 4050, 20000);
  assert.deepEqual(client.ids(), range(1, 4050));
});

test('AC-STU-02 AC-STU-04 a client that disappears during replay does not stop the server and reconnects without gaps', async (t) => {
  const s = await talkative(t, 4000), first = s.open();
  await s.until(() => first.ids().length > 10);
  first.socket.destroy();
  for (let index = 4001; index <= 4010; index++) s.add(index);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await s.request('/health')).status, 200);
  const seen = first.ids().at(-1), second = s.open(seen);
  await s.until(() => second.ids().length >= 4010 - seen, 20000);
  assert.deepEqual(second.ids(), range(seen + 1, 4010));
  // The abandoned stream gave its slot back: a session may hold four.
  const more = [s.open(4010), s.open(4010), s.open(4010)];
  await s.until(() => more.every((client) => client.text.includes('connected')));
});

test('AC-DESK-06 AC-STU-07 security PoC a cookie another port of this computer has seen opens nothing without the key of the page', async (t) => {
  const { app, request } = await setup(t, { fixture: true, rateLimit: 5000 });
  const start = async (headers) => { const response = await request('/api/bootstrap', app.issueBootstrap(), headers); assert.equal(response.status, 200); return { Cookie: response.headers.get('set-cookie')?.split(';')[0], key: (await response.json()).key }; };
  const mine = await start(), other = await start();
  assert.match(mine.key, /^[\w-]{43}$/); assert.notEqual(mine.key, other.key);
  const status = async (path, headers, body) => (await request(path, body, headers)).status;
  const reads = ['/api/projects', '/api/snapshot?projectId=demo', '/api/sessions?projectId=demo', '/api/connections', '/api/job?projectId=demo', '/api/chat?projectId=demo', '/api/events?projectId=demo', '/api/remote'];
  const wrong = [{ Cookie: mine.Cookie }, { 'X-Studio-Session-Key': mine.key }, { Cookie: mine.Cookie, 'X-Studio-Session-Key': other.key }, { Cookie: mine.Cookie, 'X-Studio-Session-Key': '' }, { Cookie: mine.Cookie, 'X-Studio-Device-Key': mine.key }];
  for (const headers of wrong) {
    for (const path of reads) assert.equal(await status(path, headers), 401, path);
    for (const path of ['/api/commands', '/api/chat', '/api/remote', '/api/projects/select']) assert.equal(await status(path, headers, {}), 401, path);
  }
  const good = { Cookie: mine.Cookie, 'X-Studio-Session-Key': mine.key };
  assert.equal(await status('/api/projects', good), 200);
  // Another tab opened by the shortcut goes on with the session of the browser, so the tabs never end each other.
  assert.deepEqual(await start(good), { Cookie: undefined, key: undefined });
  assert.equal(await status('/api/projects', good), 200);
});
