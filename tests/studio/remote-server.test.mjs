import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudioServer, commandNames } from '../../tools/studio/server.mjs';
import { sessionOf } from './session.mjs';

const host = 'may-tinh.example.ts.net:10443', login = 'sep@example.com';
const day = 24 * 60 * 60 * 1000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) { const value = await check(); if (value) return value; }
  assert.fail('hết thời gian chờ: ' + check);
}

// In-memory Tailscale. No test here ever starts the real one.
function tailscale() {
  let foreground = {}, child;
  const calls = [];
  const fake = {
    calls, stopped: false, slow: 0, targets: [],
    die: () => child.kill(),
    served: () => Object.keys(foreground).length > 0,
    options: {
      waitMs: 1000, retryMs: [30, 30, 30], identity: async () => 'tien-trinh-gia',
      run: async (args) => {
        calls.push(args.join(' '));
        if (fake.slow) await pause(fake.slow);
        if (args[0] === 'status') return { output: JSON.stringify({ BackendState: fake.stopped ? 'Stopped' : 'Running', CertDomains: [host.split(':')[0]],
          Self: { DNSName: host.split(':')[0] + '.', UserID: 7 }, User: { 7: { LoginName: login } } }) };
        return { output: JSON.stringify(foreground) };
      },
      spawnServe: (args) => {
        calls.push(args.join(' ')); fake.targets.push(args[2]);
        foreground = { Foreground: { phien: { TCP: { 10443: { HTTPS: true } }, Web: { [host]: { Handlers: { '/': { Proxy: args[2] } } } } } } };
        child = Object.assign(new EventEmitter(), { pid: 4321, exitCode: null, signalCode: null });
        const mine = child;
        mine.kill = () => { if (mine.signalCode) return; foreground = {}; mine.signalCode = 'SIGTERM'; mine.emit('exit', null, 'SIGTERM'); };
        return mine;
      },
    },
  };
  return fake;
}

function send(port, path, { method, headers = {}, body, address = '127.0.0.1' } = {}) {
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: address, port, path, method: method ?? (text === undefined ? 'GET' : 'POST'), agent: false,
      headers: { ...(text === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers } }, (res) => {
      let data = '';
      res.setEncoding('utf8').on('data', (chunk) => { data += chunk; }).on('end', () => {
        let json; try { json = JSON.parse(data); } catch { /* Static files. */ }
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      }).on('error', reject);
    });
    req.on('error', reject);
    req.end(text);
  });
}

async function studio(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-phone-'));
  const publicDir = join(dir, 'public');
  mkdirSync(join(publicDir, 'assets'), { recursive: true });
  for (const name of ['index.html', 'boot.mjs', 'phone.mjs', 'phone.css', 'chat.mjs', 'chat.css', 'review.mjs', 'roster.mjs', 'studio.css', 'app.mjs', 'agents.mjs', 'history.mjs',
    'access.mjs', 'office.mjs', 'office-ui.mjs', 'office.css', 'assets/kit.mjs', 'assets/office-scene.mjs', 'session.mjs', 'assets/qr.mjs', 'assets/icons-phone.mjs', 'assets/inter.woff2'])
    writeFileSync(join(publicDir, name), name);
  const clock = { time: Date.UTC(2026, 11, 23) }, fake = options.fake ?? tailscale();
  const app = createStudioServer({ stateDir: join(dir, 'state'), publicDir, projects: [{ id: 'demo', name: 'Dự án mật' }], now: () => clock.time, rateLimit: 5000,
    tailscale: fake.options, ...options });
  await app.listen(0);
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  t.after(close);
  const local = Number(new URL(app.origin).port);
  const own = { Host: `127.0.0.1:${local}`, Origin: app.origin };
  const signedIn = await send(local, '/api/bootstrap', { headers: own, body: app.bootstrap });
  const Cookie = signedIn.headers['set-cookie'][0].split(';')[0], session = { Cookie, 'X-Studio-Session-Key': signedIn.json.key };
  const desktop = (path, body, headers) => send(local, path, { body, headers: { ...own, ...session, ...headers } });
  const remote = async (body) => (await desktop('/api/remote', body)).json;
  const port = () => Number(new URL(fake.targets.at(-1)).port);
  const proxied = { Host: host, 'X-Forwarded-For': '100.64.0.2', 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https', 'Tailscale-User-Login': login,
    'Tailscale-User-Name': 'Sep', Origin: `https://${host}`, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
  const phone = (path, body, headers) => send(port(), path, { body, headers: { ...proxied, ...headers } });
  const claim = async (name = 'iPhone') => {
    const { url } = await remote({ action: 'pair' });
    return (await phone('/api/pair', { code: new URL(url).hash.slice('#pair='.length), name })).json;
  };
  // A paired phone: its request headers and a request function that uses them.
  const pair = async (name) => {
    const { ticket, number } = await claim(name);
    const { device } = await remote({ action: 'allow', number });
    const collected = await phone('/api/pair', { ticket });
    const headers = { Cookie: collected.headers['set-cookie'][0].split(';')[0], 'X-Studio-Device-Key': collected.json.key };
    return { id: device.id, headers, collected, api: (path, body, extra) => phone(path, body, { ...headers, ...extra }),
      command: (body, extra) => phone('/api/commands', { projectId: 'demo', requestId: randomUUID(), ...body }, { ...headers, ...extra }),
      stream: (query = '') => stream(port(), '/api/events?projectId=demo' + query, { ...proxied, ...headers }) };
  };
  return { session, app, dir, stateDir: join(dir, 'state'), clock, fake, close, local, own, Cookie, desktop, remote, port, proxied, phone, claim, pair,
    enable: () => remote({ action: 'enable' }), desktopStream: (query = '') => stream(local, '/api/events?projectId=demo' + query, { ...own, ...session }) };
}

function stream(port, path, headers) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => {
      const client = { status: res.statusCode, text: '', closed: false, stop: () => req.destroy(),
        frames: () => client.text.split('\n\n').slice(0, -1).map((frame) => Object.fromEntries(frame.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)])))
          .filter((frame) => frame.event || frame.data) };
      res.setEncoding('utf8').on('data', (chunk) => { client.text += chunk; }).on('close', () => { client.closed = true; }).on('error', () => { client.closed = true; });
      resolve(client);
    });
    req.on('error', reject);
    req.end();
  });
}

const desktopOnly = { dispatch: { goal: 'x' }, resume: { runId: 'r' }, 'set-budget': { tokens: 5 },
  login: { runtime: 'agy' }, 'check-connection': { runtime: 'agy' } };
const phoneCommands = {
  approve: { taskId: 't', approvalId: 'a', revision: 1, decision: 'approve' }, revise: { taskId: 't', approvalId: 'a', revision: 1, text: 'sửa' },
  interrupt: { taskId: 't' }, cancel: { taskId: 't', cancelId: 'c' }, 'cancel-intake': { taskId: 't', cancelId: 'c' }, 'resume-queue': {},
};
const phoneRoutes = ['GET /api/projects', 'GET /api/job', 'GET /api/chat', 'GET /api/events', 'POST /api/chat', 'POST /api/commands'];
const otherRoutes = ['POST /api/bootstrap', 'POST /api/browser-access', 'GET /api/fixture-bootstrap', 'POST /api/projects/select', 'POST /api/projects/open', 'POST /api/settings', 'GET /api/connections', 'GET /api/sessions', 'GET /api/snapshot',
  'GET /api/remote', 'POST /api/remote', 'GET /api/pair', 'GET /api/khong-co', 'DELETE /api/chat'];
const pages = ['GET /', 'GET /connections', 'GET /history'], outsideApi = ['GET /health'];
const accepts = { onCommand: async () => ({ status: 'idle' }) };

test('AC-REM-01 mặc định tắt: không có cổng thứ hai, không chạy lệnh nào; bật thì Serve trỏ vào cổng điện thoại, tắt thì cổng đó đóng', async (t) => {
  const s = await studio(t, accepts);
  assert.deepEqual(await s.remote(), { enabled: false, active: false, url: null, devices: [] });
  assert.deepEqual(s.fake.calls, []);
  const on = await s.enable();
  assert.deepEqual([on.enabled, on.active, on.url], [true, true, `https://${host}`]);
  const port = s.port();
  assert.match(s.fake.targets[0], /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(port, s.local); assert.notEqual(port, 4173);
  assert.equal((await s.phone('/')).status, 200);
  // Bật lại khi đang bật không đổi cổng.
  assert.equal((await s.enable()).active, true); assert.equal(s.fake.targets.length, 1);
  const outside = Object.values(networkInterfaces()).flat().filter((item) => !item.internal && item.family === 'IPv4').map((item) => item.address);
  for (const address of ['::1', ...outside]) for (const at of [s.local, port]) {
    const reached = await new Promise((resolve) => {
      const socket = connect({ port: at, host: address, timeout: 1000 });
      socket.on('connect', () => { socket.destroy(); resolve(true); }).on('error', () => resolve(false)).on('timeout', () => { socket.destroy(); resolve(false); });
    });
    assert.equal(reached, false, address + ' ' + at);
  }
  const off = await s.remote({ action: 'disable' });
  assert.deepEqual([off.enabled, off.active], [false, false]);
  await assert.rejects(send(port, '/', { headers: s.proxied }), /ECONNREFUSED/);
  assert.equal(s.fake.served(), false);
  assert.equal((await s.desktop('/health')).status, 200);
});

test('AC-REM-01 bật lỗi thì cổng điện thoại không mở; chế độ dữ liệu mẫu hoặc thiếu CLI thì không bật được', async (t) => {
  const s = await studio(t, accepts);
  s.fake.stopped = true;
  const failed = await s.enable();
  assert.deepEqual([failed.error, failed.active, s.fake.targets.length], ['tailscale_stopped', false, 0]); assert.ok(failed.help);
  // An executable alone never makes the sample mode reach for a program on this machine.
  for (const options of [{ fixture: true, tailscale: { executable: join(s.dir, 'khong-duoc-chay.exe') } }, { fixture: true, tailscale: undefined }, { tailscale: undefined }]) {
    const other = await studio(t, options);
    const status = await other.enable();
    assert.deepEqual([status.error, status.active], ['remote_not_configured', false]);
  }
  const sample = await studio(t, { fixture: true });
  assert.equal((await sample.enable()).active, true);
  assert.equal(existsSync(join(sample.stateDir, 'remote.json')), false, 'dữ liệu mẫu không đụng tệp thật');
});

test('AC-REM-01 AC-REM-05 /api/remote chỉ có ở cổng máy tính, cần phiên đăng nhập, Origin và đúng trường của từng việc', async (t) => {
  const s = await studio(t, accepts);
  assert.equal((await send(s.local, '/api/remote', { headers: s.own })).status, 401);
  assert.equal((await send(s.local, '/api/remote', { headers: s.own, body: { action: 'enable' } })).status, 401);
  assert.equal((await send(s.local, '/api/remote', { headers: { Host: s.own.Host, ...s.session }, body: { action: 'enable' } })).status, 403);
  for (const body of [{}, { action: 'reset' }, { action: ['enable'] }, { action: 'toString' }, { action: 'enable', port: 443 }, { action: 'enable', target: 'http://127.0.0.1:1' }, { action: 'disable', id: 'x' },
    { action: 'allow' }, { action: 'allow', number: 123456 }, { action: 'allow', number: '123456', id: 'x' }, { action: 'revoke' }, { action: 'revoke', id: ['x'] }, { action: 'pair', name: 'x' }])
    assert.equal((await s.desktop('/api/remote', body)).status, 400, JSON.stringify(body));
  assert.deepEqual(s.fake.calls, []);
  assert.deepEqual(await s.remote({ action: 'pair' }), { error: 'remote_off' });
});

test('AC-REM-02 ghép hai bước qua HTTP: số giống nhau, chỉ máy tính cho phép, cookie và khoá chỉ trả một lần', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  const { url, expiresAt } = await s.remote({ action: 'pair' });
  assert.match(url, new RegExp(`^https://${host}/#pair=[\\w-]{43}$`)); assert.equal(expiresAt, s.clock.time + 120000);
  const code = new URL(url).hash.slice('#pair='.length);
  const pairing = async () => (await s.desktop('/api/remote?pairing=1')).json.pairing;
  assert.equal((await pairing()).state, 'waiting');
  assert.equal((await s.remote()).pairing, undefined);
  const first = await s.phone('/api/pair', { code, name: '<b>iPhone</b>' });
  assert.equal(first.status, 200); assert.match(first.json.number, /^\d{6}$/); assert.equal(first.headers['set-cookie'], undefined);
  assert.deepEqual((await s.phone('/api/pair', { code, name: 'Khác' })).json, { error: 'pair_invalid' });
  const shown = await pairing();
  assert.deepEqual([shown.state, shown.number, shown.name], ['claimed', first.json.number, '<b>iPhone</b>']);
  assert.deepEqual((await s.phone('/api/pair', { ticket: first.json.ticket })).json, { state: 'waiting' });
  // The ticket is no credential.
  assert.equal((await s.phone('/api/projects', undefined, { Cookie: '__Host-studio_device=' + first.json.ticket, 'X-Studio-Device-Key': first.json.ticket })).status, 401);
  const { device } = await s.remote({ action: 'allow', number: first.json.number });
  assert.equal(device.name, '<b>iPhone</b>');
  const done = await s.phone('/api/pair', { ticket: first.json.ticket });
  const [cookie, ...attributes] = done.headers['set-cookie'][0].split('; ');
  assert.match(cookie, /^__Host-studio_device=[\w-]{43}$/);
  assert.deepEqual(attributes.sort(), ['HttpOnly', 'Max-Age=2592000', 'Path=/', 'SameSite=Strict', 'Secure']);
  assert.deepEqual(Object.keys(done.json).sort(), ['key', 'state']); assert.equal(done.text.includes(cookie.split('=')[1]), false);
  const again = await s.phone('/api/pair', { ticket: first.json.ticket });
  assert.deepEqual([again.json, again.headers['set-cookie']], [{ state: 'cancelled' }, undefined]);
  const headers = { Cookie: cookie, 'X-Studio-Device-Key': done.json.key };
  assert.deepEqual((await s.phone('/api/projects', undefined, headers)).json.projects, [{ id: 'demo', name: 'Dự án mật', attention: null }]);
  assert.equal(JSON.stringify([await s.remote(), device]).includes(done.json.key), false);
  // Closing the dialog cancels a code and a waiting phone.
  const late = await s.claim('Máy hai');
  assert.deepEqual(await s.remote({ action: 'cancel-pair' }), { state: 'none' });
  assert.deepEqual(await s.remote({ action: 'allow', number: late.number }), { error: 'pair_invalid' });
  assert.deepEqual((await s.phone('/api/pair', { ticket: late.ticket })).json, { state: 'cancelled' });
});

test('AC-REM-02 AC-REM-03 /api/pair chỉ nhận đúng trường, đúng Origin và kiểu JSON; không có ở cổng máy tính', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  for (const body of [{}, { code: 5 }, { ticket: null }, { code: 'x', ticket: 'y' }, { ticket: 'x', name: 'y' }, { code: 'x', state: 'allowed' }, '[]', 'null', '{'])
    assert.equal((await s.phone('/api/pair', body)).status, 400, JSON.stringify(body));
  const { Origin, ...noOrigin } = s.proxied;
  assert.equal((await send(s.port(), '/api/pair', { headers: noOrigin, body: { code: 'x' } })).status, 403);
  assert.equal((await s.phone('/api/pair', { code: 'x' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await s.desktop('/api/pair', { code: 'x' })).status, 404);
});

test('AC-REM-02 không ghi được đĩa: gỡ và Cho phép báo lỗi, không báo đã xong; điện thoại hỏi lại vẫn nhận được khoá', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  const device = await s.pair(), block = join(s.stateDir, 'server-remote', 'remote.json.tmp');
  const waiting = await s.claim('Máy hai');
  mkdirSync(block);
  const refused = await s.desktop('/api/remote', { action: 'revoke', id: device.id });
  assert.deepEqual([refused.status, refused.json.error, refused.json.revoked], [500, 'remote_failed', undefined]); assert.ok(refused.json.help);
  assert.equal((await device.api('/api/projects')).status, 200);
  assert.equal((await s.desktop('/api/remote', { action: 'allow', number: waiting.number })).status, 500);
  rmdirSync(block);
  assert.ok((await s.remote({ action: 'allow', number: waiting.number })).device);
  mkdirSync(block);
  const lost = await s.phone('/api/pair', { ticket: waiting.ticket });
  assert.deepEqual([lost.status, lost.headers['set-cookie']], [500, undefined]);
  rmdirSync(block);
  assert.equal((await s.phone('/api/pair', { ticket: waiting.ticket })).json.state, 'allowed');
  assert.deepEqual(await s.remote({ action: 'revoke', id: device.id }), { revoked: device.id });
  assert.equal((await device.api('/api/projects')).status, 401);
  assert.deepEqual(await s.remote({ action: 'revoke', id: device.id }), { error: 'device_not_found' });
});

test('AC-REM-02 AC-REM-03 chưa ghép, chờ Cho phép, chỉ cookie, chỉ khoá hoặc cookie của cổng kia: mọi API trả 401, không lộ tên dự án', async (t) => {
  let calls = 0;
  const s = await studio(t, { onCommand: async () => { calls++; return { status: 'idle' }; } }); await s.enable();
  const device = await s.pair(), other = await s.pair('Máy hai'), waiting = await s.claim('Máy ba');
  const { Cookie, 'X-Studio-Device-Key': key } = device.headers;
  const cases = {
    'không có gì': {}, 'chỉ cookie': { Cookie }, 'chỉ khoá': { 'X-Studio-Device-Key': key }, 'khoá của máy khác': { Cookie, 'X-Studio-Device-Key': other.headers['X-Studio-Device-Key'] },
    'vé chờ': { Cookie: '__Host-studio_device=' + waiting.ticket, 'X-Studio-Device-Key': waiting.ticket }, 'phiên máy tính': { ...s.session, 'X-Studio-Device-Key': key },
    'hai cookie': { Cookie: Cookie + '; __Host-studio_device=x', 'X-Studio-Device-Key': key }, 'khoá lặp': { Cookie, 'X-Studio-Device-Key': [key, key] },
    'cookie thiếu tiền tố': { Cookie: Cookie.replace('__Host-', ''), 'X-Studio-Device-Key': key },
  };
  for (const [name, headers] of Object.entries(cases)) for (const route of [...phoneRoutes, ...otherRoutes]) {
    const [method, path] = route.split(' ');
    const response = await send(s.port(), path, { method, headers: { ...s.proxied, ...headers }, ...(method === 'POST' ? { body: { projectId: 'demo' } } : {}) });
    assert.equal(response.status, 401, name + ' ' + route);
    assert.equal(/mật|demo/.test(response.text), false, route);
  }
  assert.equal(calls, 0);
  for (const path of ['/api/projects', '/api/job', '/api/events'])
    assert.equal((await send(s.local, path, { headers: { ...s.own, ...device.headers } })).status, 401, 'cổng máy tính ' + path);
});

test('AC-REM-03 nguồn gắn theo cổng: Host và cookie máy tính gửi tới cổng điện thoại không thành máy tính, header chuyển tiếp ở cổng máy tính bị từ chối', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  const device = await s.pair();
  assert.equal((await send(s.port(), '/api/projects', { headers: { ...s.own, ...s.session } })).status, 403);
  assert.equal((await send(s.port(), '/api/bootstrap', { headers: s.own, body: s.app.issueBootstrap() })).status, 403);
  assert.equal((await device.api('/api/bootstrap', s.app.issueBootstrap())).status, 403);
  assert.equal((await s.phone('/health')).status, 404);
  for (const [name, value] of [['Tailscale-User-Login', 'khac@example.com'], ['Tailscale-Funnel-Request', '?1'], ['Origin', 'https://xau.example'], ['Origin', `http://${s.own.Host}`],
    ['X-Forwarded-Proto', 'http'], ['X-Forwarded-For', ['100.64.0.2', '100.64.0.2']]])
    for (const path of ['/', '/api/projects']) assert.equal((await device.api(path, undefined, { [name]: value })).status, 403, name + ' ' + path);
  for (const [name, value] of Object.entries({ 'X-Forwarded-For': '100.64.0.2', 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https', 'Tailscale-User-Login': login, 'Tailscale-Moi': 'x' }))
    for (const path of ['/', '/health', '/api/projects']) assert.equal((await s.desktop(path, undefined, { [name]: value })).status, 403, name + ' ' + path);
  assert.equal((await send(s.local, '/api/projects', { headers: { ...s.proxied, ...s.session } })).status, 403);
  assert.equal((await s.desktop('/api/projects')).status, 200);
});

test('AC-REM-03 CSRF: Sec-Fetch và Origin được kiểm ở cả hai cổng', async (t) => {
  let calls = 0;
  const s = await studio(t, { onCommand: async () => { calls++; return { status: 'idle' }; } }); await s.enable();
  const device = await s.pair(), body = { action: 'interrupt', projectId: 'demo', requestId: 'r1', taskId: 't' };
  for (const [name, api] of [['máy tính', s.desktop], ['điện thoại', device.api]]) {
    for (const site of ['cross-site', 'same-site']) for (const [path, sent] of [['/api/projects'], ['/api/events?projectId=demo'], ['/api/commands', body]])
      assert.equal((await api(path, sent, { 'Sec-Fetch-Site': site })).status, 403, [name, site, path].join(' '));
    for (const dest of ['image', 'document', 'script']) assert.equal((await api('/api/projects', undefined, { 'Sec-Fetch-Dest': dest })).status, 403, name + ' ' + dest);
    assert.equal((await api('/', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403, name);
  }
  const { Origin, ...noOrigin } = s.proxied;
  assert.equal((await send(s.port(), '/api/commands', { headers: { ...noOrigin, ...device.headers }, body })).status, 403);
  assert.equal(calls, 0);
  assert.equal((await device.api('/api/commands', body)).status, 200);
});

test('AC-REM-05 mọi route và lệnh của máy chủ đều được khai là điện thoại dùng được hay không; phần còn lại trả desktop_only', async (t) => {
  const source = readFileSync(new URL('../../tools/studio/server.mjs', import.meta.url), 'utf8');
  // Every quoted path in the server, inside and outside /api/. '/api/' itself is only a prefix.
  const known = new Set([...phoneRoutes, ...otherRoutes, ...pages, ...outsideApi, 'POST /api/pair', 'GET /api/'].map((route) => route.split(' ')[1]));
  const found = new Set([...source.matchAll(/["'`](\/[\w/.-]*)["'`]/g)].map((match) => match[1]));
  assert.ok(found.size >= 17, String(found.size));
  for (const path of found) assert.ok(known.has(path), 'route mới chưa khai quyền điện thoại: ' + path);
  assert.deepEqual([...commandNames].sort(), [...Object.keys(phoneCommands), ...Object.keys(desktopOnly)].sort());

  const seen = [];
  const s = await studio(t, { onCommand: async (body, context) => { seen.push([body, context]); return { status: 'idle' }; }, desktop: true, projects: [], picker: async () => { throw new Error('không được gọi'); } });
  await s.enable();
  const device = await s.pair();
  for (const route of otherRoutes) {
    const [method, path] = route.split(' ');
    const response = await send(s.port(), path, { method, headers: { ...s.proxied, ...device.headers }, ...(method === 'POST' ? { body: { action: 'disable', mode: 'open' } } : {}) });
    assert.deepEqual([response.status, response.json.error], [403, 'desktop_only'], route);
  }
  // Outside /api/ only GET of the page and its files passes; the rest is refused before any handler, paired or not.
  for (const page of pages) assert.equal((await device.api(page.split(' ')[1])).status, 200, page);
  for (const route of [...outsideApi, ...pages.flatMap((page) => ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'].map((method) => method + page.slice(3))), 'GET /khong-co', 'GET /%', 'GET /API/projects', 'GET /api', 'GET //api/projects'])
    for (const headers of [{}, device.headers]) {
      const [method, path] = route.split(' ');
      assert.equal((await send(s.port(), path, { method, headers: { ...s.proxied, ...headers } })).status, 404, route);
    }
  assert.equal(s.fake.served(), true);
  assert.equal(seen.length, 0);
});

test('AC-REM-05 từng lệnh từ điện thoại: chỉ sáu lệnh được phép, mỗi lệnh đúng trường của nó, máy chủ gắn nguồn và thiết bị', async (t) => {
  const seen = [];
  const s = await studio(t, { onCommand: async (body, context) => { seen.push({ body, context }); return { status: 'idle' }; } }); await s.enable();
  const device = await s.pair();
  for (const [action, fields] of Object.entries(desktopOnly)) {
    const response = await device.command({ action, ...fields });
    assert.deepEqual([response.status, response.json.error], [403, 'desktop_only'], action);
  }
  for (const action of ['status', 'khac', ['approve'], undefined, 'toString']) assert.equal((await device.command({ action })).status, 403, String(action));
  const everyField = { goal: 'x', runId: 'r', runtime: 'agy', tokens: 5, approvalId: 'a', cancelId: 'c', decision: 'approve', revision: 1, note: 'x', text: 'x', taskId: 't',
    scope: 'desktop', deviceId: 'khac', source: 'desktop', fixture: true, la: 1 };
  for (const [action, fields] of Object.entries(phoneCommands)) {
    for (const [name, value] of Object.entries(everyField)) {
      if (name in fields || (action === 'approve' && name === 'note')) continue;
      assert.equal((await device.command({ action, ...fields, [name]: value })).status, 400, action + ' + ' + name);
    }
    for (const name of ['taskId', 'approvalId'].filter((field) => field in fields)) {
      const { [name]: _, ...missing } = fields;
      assert.equal((await device.command({ action, ...missing })).status, 400, action + ' thiếu ' + name);
    }
    assert.equal((await device.command({ action, ...fields, projectId: 'khac' })).status, 400);
  }
  assert.equal(seen.length, 0);
  for (const [action, fields] of Object.entries(phoneCommands)) assert.equal((await device.command({ action, ...fields })).status, 200, action);
  assert.equal((await device.command({ action: 'approve', ...phoneCommands.approve, decision: 'reject', note: 'thôi' })).status, 200);
  assert.deepEqual(seen.map(({ body }) => body.action), [...Object.keys(phoneCommands), 'approve']);
  for (const { context } of seen) assert.deepEqual([context.scope, context.deviceId], ['phone', device.id]);
  await s.desktop('/api/commands', { action: 'interrupt', projectId: 'demo', requestId: 'm1' });
  assert.deepEqual([seen.at(-1).context.scope, seen.at(-1).context.deviceId], ['desktop', undefined]);
});

test('AC-REM-04 AC-REM-05 cùng requestId từ thiết bị khác hoặc từ máy tính là 409; gửi lại từ cùng thiết bị nhận lại kết quả, không chạy lần hai', async (t) => {
  let calls = 0;
  const s = await studio(t, { onCommand: async () => ({ status: 'completed', taskId: 't' + ++calls }) }); await s.enable();
  const one = await s.pair(), two = await s.pair('Máy hai');
  const body = { action: 'approve', ...phoneCommands.approve, projectId: 'demo', requestId: 'cung-ma' };
  const [first, repeated] = await Promise.all([one.api('/api/commands', body), one.api('/api/commands', body)]);
  assert.deepEqual([first.json, repeated.json], [{ status: 'completed', taskId: 't1' }, { status: 'completed', taskId: 't1' }]);
  assert.equal((await one.api('/api/commands', { ...body, decision: 'reject' })).status, 409);
  for (const other of [await two.api('/api/commands', body), await s.desktop('/api/commands', body)]) { assert.equal(other.status, 409); assert.equal(other.json.taskId, undefined); }
  assert.equal(calls, 1);
  await s.desktop('/api/commands', { ...body, requestId: 'tu-may-tinh' });
  assert.equal((await one.api('/api/commands', { ...body, requestId: 'tu-may-tinh' })).status, 409);
});

test('AC-REM-04 hai điện thoại cùng duyệt một bản trên luồng thật: chỉ một lệnh thắng', async (t) => {
  const s = await studio(t, { fixture: true }); await s.enable();
  const one = await s.pair(), two = await s.pair('Máy hai');
  const job = (await s.desktop('/api/commands', { action: 'dispatch', projectId: 'demo', requestId: 'd1', goal: 'hello' })).json;
  const results = (await Promise.all([one, two].map((device) => device.command({ action: 'approve', taskId: job.taskId, approvalId: job.approvalId, ...(job.revision ? { revision: job.revision } : {}), decision: 'approve' })))).map(({ json }) => json);
  assert.equal(results.filter((result) => result.status === 'completed').length, 1, JSON.stringify(results));
  assert.equal(results.filter((result) => result.error).length, 1);
  assert.equal(s.app.stores.get('demo').snapshot().events.filter((event) => event.type === 'started' && event.actor === 'lead').length, 1);
});

test('AC-REM-03 gửi nửa thân lệnh duyệt, gỡ thiết bị rồi gửi nốt: 401 và việc không đổi', async (t) => {
  const s = await studio(t, { fixture: true }); await s.enable();
  const device = await s.pair();
  const job = (await s.desktop('/api/commands', { action: 'dispatch', projectId: 'demo', requestId: 'd1', goal: 'hello' })).json;
  const messages = async () => (await s.desktop('/api/chat?projectId=demo')).json.messages.length;
  const before = await messages();
  const half = async (path, body) => {
    const text = JSON.stringify(body), socket = connect(s.port(), '127.0.0.1');
    let answer = ''; socket.setEncoding('utf8').on('data', (chunk) => { answer += chunk; }).on('error', () => {});
    socket.write(`POST ${path} HTTP/1.1\r\n${Object.entries({ ...s.proxied, ...device.headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'close' })
      .map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n${text.slice(0, 20)}`);
    await pause(100);
    return async () => { socket.write(text.slice(20)); await until(() => answer.includes('\r\n\r\n')); return Number(answer.split(' ')[1]); };
  };
  const rest = [await half('/api/commands', { action: 'approve', projectId: 'demo', requestId: 'a1', taskId: job.taskId, approvalId: job.approvalId, decision: 'approve' }),
    await half('/api/chat', { projectId: 'demo', clientMessageId: randomUUID(), text: 'sửa giúp anh' })];
  assert.deepEqual(await s.remote({ action: 'revoke', id: device.id }), { revoked: device.id });
  for (const finish of rest) assert.equal(await finish(), 401);
  await pause(100);
  const now = (await s.desktop('/api/job?projectId=demo')).json;
  assert.deepEqual([now.status, now.approvalId], ['approval_required', job.approvalId]);
  assert.equal(await messages(), before);
});

test('AC-REM-03 thiết bị bị gỡ trong lúc lệnh còn chờ Studio nạp cấu hình hoặc chờ kết quả: lệnh không chạy, kết quả không gửi đi', async (t) => {
  let ready, finish, calls = 0;
  const s = await studio(t, { configuring: new Promise((resolve) => { ready = resolve; }), onCommand: async () => { calls++; await new Promise((resolve) => { finish = resolve; }); return { status: 'completed' }; } });
  await s.enable();
  const one = await s.pair(), two = await s.pair('Máy hai');
  const waiting = one.command({ action: 'approve', ...phoneCommands.approve });
  await pause(80);
  await s.remote({ action: 'revoke', id: one.id }); ready();
  assert.equal((await waiting).status, 401); assert.equal(calls, 0);
  const running = two.command({ action: 'approve', ...phoneCommands.approve });
  await until(() => calls === 1);
  await s.remote({ action: 'revoke', id: two.id }); finish();
  const answer = await running;
  assert.equal(answer.status, 401); assert.equal(answer.text.includes('completed'), false);
});

test('AC-REM-05 AC-DESK-03 mở dự án trên máy tính đổi thứ tự ở cả hai nơi: dự án mở gần nhất đứng đầu, điện thoại không tự đổi được', async (t) => {
  let path;
  const s = await studio(t, { fixture: true, desktop: true, approval: 'step', projects: [], picker: async ({ nonce }) => ({ nonce, path }) }); await s.enable();
  const device = await s.pair(), ids = [];
  for (let n = 0; n < 2; n++) { path = mkdtempSync(join(tmpdir(), 'studio-order-')); ids.push((await s.desktop('/api/projects/select', { mode: 'open' })).json.project.id); }
  const order = async (answer) => (await answer).json.projects.map(({ id }) => id);
  const both = async (wanted, step) => { for (const api of [s.desktop, device.api]) assert.deepEqual(await order(api('/api/projects')), wanted, step); };
  await both(ids.toReversed(), 'vừa thêm');
  assert.deepEqual((await s.desktop('/api/projects/open', { projectId: ids[0] })).json, { status: 'opened' });
  await both(ids, 'mở lại dự án đầu');
  assert.equal((await device.api('/api/projects/open', { projectId: ids[1] })).status, 403);
  await both(ids, 'điện thoại bị từ chối');
  // Không nêu dự án thì cũng là dự án đứng đầu.
  assert.equal((await s.desktop('/api/sessions')).json.projectId, ids[0]);
  await s.desktop('/api/projects/open', { projectId: ids[1] });
  assert.equal((await s.desktop('/api/sessions')).json.projectId, ids[1]);
});

test('AC-REM-05 bản rút gọn của dự án, việc, chat và luồng: không đường dẫn tuyệt đối, không sessionId', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-phone-project-'));
  const s = await studio(t, { fixture: true, desktop: true, approval: 'step', projects: [], picker: async ({ nonce }) => ({ nonce, path }) }); await s.enable();
  const projectId = (await s.desktop('/api/projects/select', { mode: 'open' })).json.project.id;
  const device = await s.pair();
  const texts = [];
  const api = async (at, body) => { const response = await device.api(at, body); assert.equal(response.status, 200, at + response.text); texts.push(response.text); return response.json; };
  const live = await stream(s.port(), `/api/events?projectId=${projectId}&chatAfter=0`, { ...s.proxied, ...device.headers });
  assert.deepEqual(Object.keys(await api('/api/projects')).sort(), ['fixture', 'projects']);
  await api('/api/chat', { projectId, clientMessageId: randomUUID(), text: '@coder sửa result.txt' });
  // The status is cached for a second of the test clock.
  const approval = () => until(async () => { s.clock.time += 1100; const now = await api('/api/job?projectId=' + projectId); return now.status === 'approval_required' && now; });
  const job = await approval();
  assert.deepEqual([job.stage, job.origin.text, job.origin.label], ['spec', '@coder sửa result.txt', 'Coder đề xuất']);
  assert.ok(job.approvalId && job.revision && job.taskId && job.proposal.summary && job.proposal.files.length && job.proposal.testCommand);
  // What Sếp approves must be readable on the phone; the files the project already had stay on the computer.
  assert.deepEqual(Object.keys(job.documents), ['.team/spec.md', '.team/plan.md', '.team/tasks.md', '.team/gate.config.json']);
  assert.match(job.documents['.team/spec.md'], /AC-/);
  for (const hidden of ['runId', 'previousDocuments', 'sessionId']) assert.equal(hidden in job, false, hidden);
  for (let i = 0; i < 2; i++) {
    const now = await approval();
    await api('/api/commands', { projectId, requestId: randomUUID(), action: 'approve', taskId: now.taskId, approvalId: now.approvalId, ...(now.revision ? { revision: now.revision } : {}), decision: 'approve' });
  }
  assert.ok(existsSync(join(path, 'result.txt')));
  const page = await until(async () => { const seen = await api('/api/chat?projectId=' + projectId); return seen.messages.some((m) => m.gate === 'PASS') && seen; });
  assert.ok(page.messages.some((m) => m.eventKey === undefined && m.kind === 'status')); assert.ok(page.seq);
  await until(() => live.frames().some((frame) => frame.event === 'chat' && frame.data.includes('"PASS"')));
  texts.push(live.text);
  live.stop();
  const all = texts.join('\n');
  for (const secret of [path, s.dir, s.app.bootstrap.sessionId]) assert.equal(all.includes(JSON.stringify(secret).slice(1, -1)), false, secret);
  assert.doesNotMatch(all, /eventKey|"sessionId"|"runId"/);
});

test('AC-REM-05 chữ có đường dẫn tuyệt đối tới điện thoại đã được che ở /api/job, help, kết quả lệnh, tin chat và luồng; máy tính vẫn thấy đủ', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio phone paths-')), inside = join(path, 'src', 'a.mjs'), outside = String.raw`C:\Users\Tran Van An\kho\b.txt`;
  const words = `Sửa ${inside} theo ${outside}`, hidden = String.raw`Sửa src\a.mjs theo …\b.txt`;
  const job = { status: 'blocked', taskId: 't', error: 'gate_failed', help: words, origin: { text: words, goal: words }, documents: { '.team/spec.md': words },
    proposal: { summary: words, ac: [words], files: ['src/a.mjs'], testCommand: words }, queue: { items: [{ taskId: 'q', goal: words }] } };
  const s = await studio(t, { projects: [{ id: 'demo', path }], onCommand: async () => job }); await s.enable();
  const device = await s.pair();
  for (const { json } of [await device.api('/api/job?projectId=demo'), await device.command({ action: 'interrupt', taskId: 't' })])
    assert.deepEqual([json.help, json.origin.text, json.origin.goal, json.documents['.team/spec.md'], json.proposal.summary, json.proposal.ac[0], json.proposal.testCommand, json.queue.items[0].goal, json.proposal.files[0]],
      [...Array(8).fill(hidden), 'src/a.mjs']);
  assert.equal((await s.desktop('/api/job?projectId=demo')).json.help, words);

  const live = await studio(t, { fixture: true, projects: [{ id: 'demo', path }] }); await live.enable();
  const phone = await live.pair(), frames = await phone.stream('&chatAfter=0');
  const sent = await phone.api('/api/chat', { projectId: 'demo', clientMessageId: randomUUID(), text: words });
  assert.equal(sent.json.text, hidden);
  const shown = await until(() => frames.frames().find((frame) => frame.event === 'chat' && frame.data.includes(sent.json.messageId)));
  assert.equal(JSON.parse(shown.data).text, hidden);
  assert.equal((await phone.api('/api/chat?projectId=demo')).json.messages[0].text, hidden);
  assert.equal((await live.desktop('/api/chat?projectId=demo')).json.messages[0].text, words);
  assert.equal(frames.text.includes('Tran Van An'), false);
  frames.stop();
});

test('AC-REM-04 AC-UX-07 máy tính và điện thoại cùng duyệt trên luồng Desktop thật: một bên thắng, bên thua biết bản đã được quyết thế nào và ở đâu', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-phone-both-'));
  const s = await studio(t, { fixture: true, desktop: true, approval: 'step', projects: [], picker: async ({ nonce }) => ({ nonce, path }) }); await s.enable();
  const projectId = (await s.desktop('/api/projects/select', { mode: 'open' })).json.project.id, device = await s.pair();
  const sides = { desktop: async (body) => (await s.desktop('/api/commands', body)).json, phone: async (body) => (await device.api('/api/commands', body)).json };
  const approval = () => until(async () => { s.clock.time += 1100; const now = (await device.api('/api/job?projectId=' + projectId)).json; return now.status === 'approval_required' && now; });
  await device.api('/api/chat', { projectId, clientMessageId: randomUUID(), text: '@coder sửa result.txt' });
  // The request is asked for once more, then approved; after it the start of the work.
  for (const [stage, first, second, decision] of [['spec', 'phone', 'desktop', 'revise'], ['spec', 'desktop', 'phone', 'approve'], ['start', 'phone', 'desktop', 'approve']]) {
    const job = await approval();
    assert.equal(job.stage ?? 'start', stage); assert.ok(job.decisions.includes(decision)); assert.equal(typeof job.reviseCount, 'number');
    const version = { projectId, taskId: job.taskId, approvalId: job.approvalId, revision: job.revision };
    const choice = () => ({ ...version, requestId: randomUUID(), ...(decision === 'revise' ? { action: 'revise', text: 'gọn hơn' } : { action: 'approve', decision }) });
    const bodies = { [first]: choice(), [second]: choice() };
    const results = Object.fromEntries(await Promise.all([first, second].map(async (side) => [side, await sides[side](bodies[side])])));
    const [loser, ...more] = Object.keys(results).filter((side) => results[side].error);
    assert.ok(loser && !more.length, JSON.stringify(results));
    const winner = loser === 'phone' ? 'desktop' : 'phone', taken = { decision, scope: winner, taskId: job.taskId, revision: job.revision };
    assert.deepEqual(results[loser], { error: 'approval_stale', ...taken });
    // Too late with another decision, and the lost answer asked for again.
    assert.deepEqual(await sides[loser]({ ...version, requestId: randomUUID(), action: 'approve', decision: 'reject' }), { error: 'approval_stale', ...taken });
  }
  await until(() => existsSync(join(path, 'result.txt')));
  const { messages } = (await device.api('/api/chat?projectId=' + projectId)).json;
  assert.deepEqual(messages.filter((m) => m.author === 'user').map((m) => m.kind), ['message', 'revision_request', 'approval', 'approval']);
  assert.equal(s.app.stores.get(projectId).snapshot().events.filter((event) => event.type === 'started' && event.actor === 'coder' && event.source !== 'chat').length, 1);
});

test('AC-REM-04 mở lại Studio rồi gửi lại lệnh duyệt: đúng lệnh cũ nhận lại quyết định, cùng mã mà khác nội dung hoặc thiết bị là 409', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'studio-phone-again-')), stateDir = mkdtempSync(join(tmpdir(), 'studio-phone-state-'));
  const open = async () => { const s = await studio(t, { fixture: true, stateDir, projects: [{ id: 'demo', path }] }); await s.enable(); return s; };
  const first = await open(), one = await first.pair();
  const job = (await first.desktop('/api/commands', { action: 'dispatch', projectId: 'demo', requestId: 'd1', goal: 'hello' })).json;
  const body = { action: 'approve', projectId: 'demo', requestId: 'cung-ma', taskId: job.taskId, approvalId: job.approvalId, revision: job.revision, decision: 'reject' };
  assert.equal((await one.api('/api/commands', body)).json.status, 'rejected');
  const refused = async (response) => { const { status, json } = await response; assert.equal(status, 409); assert.equal(json.error, 'request_conflict'); assert.equal(json.decision, undefined); return json; };
  await refused(first.desktop('/api/commands', body)); // Still remembered in memory.
  await first.close();
  const next = await open(), two = await next.pair('Máy hai'), again = (request) => send(next.port(), '/api/commands', { body: request, headers: { ...next.proxied, ...one.headers } });
  const repeated = await again(body);
  assert.deepEqual([repeated.status, repeated.json], [200, { status: 'decided', decision: 'reject', scope: 'phone', taskId: job.taskId, revision: job.revision }]);
  await next.close();
  const last = await open();
  assert.match((await refused(send(last.port(), '/api/commands', { body: { ...body, decision: 'approve' }, headers: { ...last.proxied, ...one.headers } }))).help, /mở lại bản duyệt/);
  await last.close();
  for (const side of ['phone', 'desktop']) {
    const other = await open();
    assert.ok((await refused(side === 'phone' ? send(other.port(), '/api/commands', { body, headers: { ...other.proxied, ...two.headers } }) : other.desktop('/api/commands', body))).help, side);
    await other.close();
  }
});

test('AC-REM-04 việc vừa rời hàng đợi: điện thoại nhận task_starting kèm hướng dẫn', async (t) => {
  const s = await studio(t, { onCommand: async () => ({ error: 'task_starting', help: 'Sếp thử lại sau vài giây.' }) }); await s.enable();
  assert.deepEqual((await (await s.pair()).command({ action: 'interrupt', taskId: 't' })).json, { error: 'task_starting', help: 'Sếp thử lại sau vài giây.' });
});

test('AC-REM-04 bản đã quyết định ở nơi khác: điện thoại thấy ai quyết gì', async (t) => {
  const s = await studio(t, { onCommand: async () => ({ error: 'approval_stale', decision: 'reject', scope: 'desktop', taskId: 't', revision: 2, deviceId: 'khac' }) }); await s.enable();
  const device = await s.pair();
  assert.deepEqual((await device.command({ action: 'approve', ...phoneCommands.approve })).json, { error: 'approval_stale', decision: 'reject', scope: 'desktop', taskId: 't', revision: 2 });
});

test('AC-REM-04 AC-REM-05 luồng điện thoại chỉ có tin chat, báo việc đổi trạng thái và ping mỗi 15 giây; không có nhật ký', async (t) => {
  const s = await studio(t, { fixture: true }); await s.enable();
  const device = await s.pair(), live = await device.stream('&chatAfter=0&after=0&sessionId=' + randomUUID());
  assert.equal(live.status, 200);
  const store = s.app.stores.get('demo');
  store.appendEvent({ taskId: 't1', runId: 'r1', type: 'talk', actor: 'coder', recipient: 'reviewer', source: 'agent', text: 'CHỈ-MÁY-TÍNH' });
  store.appendEvent({ taskId: 't1', runId: 'r1', type: 'handoff', actor: 'coder', recipient: 'reviewer', confirmed: true, files: ['rieng.txt'] });
  store.appendEvent({ taskId: 't1', runId: 'r1', type: 'started', actor: 'coder', goal: 'CHỈ-MÁY-TÍNH' });
  await until(() => live.frames().some((frame) => frame.event === 'job'));
  assert.deepEqual(live.frames().filter((frame) => frame.event === 'job').map((frame) => JSON.parse(frame.data)), [{ projectId: 'demo', taskId: 't1', type: 'started' }]);
  await device.api('/api/chat', { projectId: 'demo', clientMessageId: randomUUID(), text: 'Chào' });
  await until(() => live.frames().some((frame) => frame.event === 'chat' && frame.data.includes('"reply"') && frame.data.includes('"done"')));
  assert.equal(live.frames().some((frame) => frame.event === 'ping'), false);
  s.clock.time += 15000;
  await until(() => live.frames().some((frame) => frame.event === 'ping'));
  await pause(1200);
  assert.equal(live.frames().filter((frame) => frame.event === 'ping').length, 1);
  assert.deepEqual([...new Set(live.frames().map((frame) => frame.event))].sort(), ['chat', 'job', 'ping']);
  assert.doesNotMatch(live.text, /^id:|CHỈ-MÁY-TÍNH|rieng\.txt|heartbeat/m);
  live.stop();
});

test('AC-REM-04 điện thoại đổi mạng mở luồng thứ ba: luồng cũ nhất của chính nó đóng, luồng của máy khác giữ nguyên', async (t) => {
  const s = await studio(t, { fixture: true }); await s.enable();
  const one = await s.pair('A'), two = await s.pair('B'), other = await two.stream();
  const [first, second] = [await one.stream(), await one.stream()], third = await one.stream();
  t.after(() => [first, second, third, other].forEach((client) => client.stop()));
  assert.equal(third.status, 200);
  await until(() => first.closed, 1000);
  assert.deepEqual([second.closed, third.closed, other.closed], [false, false, false]);
  // A refused request closes nothing.
  assert.equal((await one.stream('&chatAfter=-1')).status, 400);
  const fourth = await one.stream(); assert.equal(fourth.status, 200);
  await until(() => second.closed, 1000);
  s.app.stores.get('demo').appendEvent({ taskId: 't1', runId: 'r1', type: 'started', actor: 'coder' });
  for (const client of [third, fourth, other]) await until(() => client.text.includes('event: job'));
  assert.equal(first.text.includes('event: job') || second.text.includes('event: job'), false);
  fourth.stop();
});

test('AC-REM-04 chia luồng: mỗi điện thoại tối đa 2, mọi điện thoại tối đa 4, máy tính luôn còn 4', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  const devices = [await s.pair('A'), await s.pair('B'), await s.pair('C')], open = [];
  t.after(() => open.forEach((client) => client.stop()));
  for (const device of devices.slice(0, 2)) {
    for (let i = 0; i < 2; i++) { const client = await device.stream(); assert.equal(client.status, 200); open.push(client); }
    // One more takes the place of its own oldest stream, so the total stays the same.
    const client = await device.stream(); assert.equal(client.status, 200); open.push(client);
  }
  await until(() => open.filter((client) => client.closed).length === 2);
  assert.equal((await devices[2].stream()).status, 429);
  for (let i = 0; i < 4; i++) { const client = await s.desktopStream(); assert.equal(client.status, 200, 'máy tính ' + i); open.push(client); }
  open.filter((client) => !client.closed)[0].stop();
  await until(async () => { const client = await devices[2].stream(); if (client.status === 200) open.push(client); return client.status === 200; });
});

test('AC-REM-02 AC-REM-04 gỡ thiết bị, hết hạn hoặc tắt truy cập khi luồng đang mở: luồng đóng trong 1 giây, request sau là 401', async (t) => {
  const s = await studio(t, { fixture: true, projects: [{ id: 'demo' }, { id: 'yen' }] }); await s.enable();
  const closes = async (client, ms = 1500) => { const from = Date.now(); await until(() => client.closed, ms); return Date.now() - from; };
  const one = await s.pair('A'), two = await s.pair('B');
  const gone = await one.stream('&chatAfter=0'), kept = await two.stream('&chatAfter=0'), computer = await s.desktopStream();
  await s.remote({ action: 'revoke', id: one.id });
  assert.ok(await closes(gone) < 1000);
  const size = gone.text.length;
  s.app.stores.get('demo').appendEvent({ taskId: 't1', runId: 'r1', type: 'started', actor: 'coder' });
  await until(() => kept.text.includes('event: job'));
  assert.equal(gone.text.length, size);
  assert.equal((await one.api('/api/projects')).status, 401);
  assert.equal((await one.stream()).status, 401);

  const third = await (await s.pair('C')).stream();
  await s.remote({ action: 'disable' });
  assert.ok(await closes(third) < 1000); assert.ok(kept.closed); assert.equal(computer.closed, false);
  await s.enable();
  // Devices stay paired across off and on; the 30 days do not start again.
  const again = await two.stream();
  assert.equal(again.status, 200);
  const quiet = await stream(s.port(), '/api/events?projectId=yen', { ...s.proxied, ...two.headers });
  assert.equal(quiet.status, 200);
  await until(() => again.text.includes('connected'));
  const read = again.text.length;
  s.clock.time += 30 * day;
  // Written before the next tick notices the expiry: nothing may go out.
  s.app.stores.get('demo').appendEvent({ taskId: 't1', runId: 'r2', type: 'started', actor: 'coder' });
  await closes(again);
  assert.equal(again.text.length, read);
  await closes(quiet); // Nothing is written there; the check of every second ends it.
  assert.equal((await two.api('/api/projects')).status, 401);
  computer.stop();
});

test('AC-REM-02 AC-REM-04 điện thoại ngừng đọc rồi bị gỡ: luồng bị cắt ngang, không kết thúc bình thường', async (t) => {
  const s = await studio(t, { fixture: true }); await s.enable();
  const device = await s.pair(), socket = connect(s.port(), '127.0.0.1');
  t.after(() => socket.destroy());
  let text = '', ended = false;
  socket.setEncoding('latin1').on('data', (chunk) => { text += chunk; }).on('error', () => {}).on('close', () => { ended = true; });
  socket.write(`GET /api/events?projectId=demo&chatAfter=0 HTTP/1.1\r\n${Object.entries({ ...s.proxied, ...device.headers }).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
  await until(() => text.includes('connected'));
  socket.pause();
  for (let i = 0; i < 20; i++) assert.equal((await device.api('/api/chat', { projectId: 'demo', clientMessageId: randomUUID(), text: 'ữ'.repeat(7900) })).status, 200);
  await s.remote({ action: 'revoke', id: device.id });
  socket.resume();
  await until(() => ended, 1000);
  assert.equal(text.endsWith('0\r\n\r\n'), false);
});

test('AC-MOB-01 cổng điện thoại chỉ trả tệp của bản chat; app.mjs, kit.mjs, office*.mjs và tệp khác là 404', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  for (const path of ['/', '/connections', '/history', '/index.html', '/boot.mjs', '/phone.mjs', '/phone.css', '/chat.mjs', '/chat.css', '/review.mjs', '/roster.mjs', '/agents.mjs', '/studio.css', '/assets/icons-phone.mjs', '/assets/inter.woff2'])
    assert.equal((await s.phone(path)).status, 200, path);
  for (const path of ['/app.mjs', '/history.mjs', '/access.mjs', '/office.mjs', '/office-ui.mjs', '/office.css', '/assets/kit.mjs', '/assets/office-scene.mjs', '/assets/qr.mjs', '/%61pp.mjs', '/assets/%6bit.mjs']) {
    assert.equal((await s.phone(path)).status, 404, path);
    assert.equal((await s.desktop(path)).status, 200, path);
  }
});

test('AC-REM-02 AC-REM-03 giới hạn 10 lần ghép mỗi phút; hỏi trạng thái và đăng nhập máy tính không bị ảnh hưởng', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  for (let i = 0; i < 10; i++) assert.equal((await s.phone('/api/pair', { code: 'sai' })).status, 200, String(i));
  const { url } = await s.remote({ action: 'pair' }), code = new URL(url).hash.slice('#pair='.length);
  assert.equal((await s.phone('/api/pair', { code })).status, 429);
  assert.equal((await s.phone('/api/pair', { ticket: 'x' })).status, 200);
  assert.equal((await send(s.local, '/api/bootstrap', { headers: s.own, body: s.app.issueBootstrap() })).status, 200);
  assert.equal((await s.desktop('/api/projects')).status, 200);
  s.clock.time += 60000; // Also ends the code; a new one works again.
  const { ticket } = await s.claim();
  assert.ok(ticket);
});

test('AC-REM-03 mỗi điện thoại có hạn mức riêng, không ăn vào hạn mức của máy tính hay máy khác', async (t) => {
  const s = await studio(t, { ...accepts, rateLimit: 30 }); await s.enable();
  const one = await s.pair('A'), two = await s.pair('B');
  for (let i = 0; i < 30; i++) assert.equal((await one.api('/api/projects')).status, 200);
  assert.equal((await one.api('/api/projects')).status, 429);
  assert.equal((await two.api('/api/projects')).status, 200); assert.equal((await s.desktop('/api/projects')).status, 200);
});

test('AC-REM-01 Tailscale khởi động lại: cổng cũ đóng, Studio tự nối lại vài lần rồi dừng, và không tự bật lại khi đã tắt', async (t) => {
  const s = await studio(t, accepts); await s.enable();
  const device = await s.pair(), old = s.port(), live = await device.stream();
  s.fake.stopped = true; s.fake.die();
  await until(() => live.closed, 1500);
  await assert.rejects(send(old, '/', { headers: s.proxied }), /ECONNREFUSED/);
  assert.equal((await s.remote()).enabled, true);
  s.fake.stopped = false;
  await until(async () => (await s.remote()).active);
  assert.equal(s.fake.targets.length, 2);
  assert.equal((await device.api('/api/projects')).status, 200);
  // Tailscale stays away: a limited number of tries, then the error stays for Sếp to see.
  s.fake.stopped = true; s.fake.die();
  await until(async () => (await s.remote()).error === 'tailscale_stopped');
  await pause(300);
  const tries = s.fake.calls.length; await pause(200);
  assert.equal(s.fake.calls.length, tries);
  s.fake.stopped = false;
  assert.equal((await s.enable()).active, true);
  s.fake.die(); await s.remote({ action: 'disable' });
  const count = s.fake.targets.length; await pause(200);
  assert.deepEqual([s.fake.targets.length, (await s.remote()).enabled], [count, false]);
});

test('AC-REM-01 tắt hoặc đóng Studio trong lúc đang bật: cổng điện thoại đóng ngay, không để lại Serve, không kẹt', async (t) => {
  const s = await studio(t, accepts);
  s.fake.slow = 150;
  const enabling = s.enable(), waiting = s.enable();
  await until(() => s.fake.targets.length);
  const port = s.port(), disabling = s.remote({ action: 'disable' });
  await pause(50);
  await assert.rejects(send(port, '/', { headers: s.proxied }), /ECONNREFUSED/);
  await Promise.all([enabling, waiting]);
  const off = await disabling;
  assert.deepEqual([off.enabled, off.active, s.fake.served(), s.fake.targets.length], [false, false, false, 1]);
  // Right after the request, and in the middle of it.
  for (const ms of [0, 200]) {
    const other = await studio(t, accepts);
    other.fake.slow = 100;
    const pending = other.enable().catch(() => {});
    await pause(ms); await other.close(); await pending;
    assert.equal(other.fake.served(), false);
    const count = other.fake.calls.length; await other.app.reconcileRemote(); await pause(50);
    assert.equal(other.fake.served(), false); assert.equal(other.fake.calls.length, count);
  }
});

test('AC-REM-01 đóng Studio gỡ Serve và cổng điện thoại nhưng nhớ đang bật; ứng dụng máy tính mở lại thì nối tới cổng mới, thiết bị vẫn dùng được', async (t) => {
  const { startDesktopHost } = await import('../../tools/studio/desktop.mjs');
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-phone-desktop-')), fake = tailscale();
  const open = () => startDesktopHost({ stateDir, port: 0, onCommand: async () => ({ status: 'idle' }), tailscale: fake.options });
  const first = await open(); t.after(() => first.close());
  const origin = first.app.origin;
  const signedIn = await fetch(origin + '/api/bootstrap', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(first.app.bootstrap) });
  const headers = { ...await sessionOf(signedIn), origin, 'content-type': 'application/json' };
  assert.deepEqual(fake.calls, [], 'chưa bật thì mở Studio không chạy lệnh nào');
  const on = await (await fetch(origin + '/api/remote', { method: 'POST', headers, body: '{"action":"enable"}' })).json();
  assert.equal(on.active, true);
  await first.close();
  assert.equal(fake.served(), false);
  await assert.rejects(send(Number(new URL(fake.targets[0]).port), '/'), /ECONNREFUSED/);
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'remote.json'), 'utf8')).enabled, true);
  const second = await open(); t.after(() => second.close());
  await until(() => fake.served());
  assert.equal(fake.targets.length, 2);
  assert.equal((await send(Number(new URL(fake.targets[1]).port), '/health', { headers: { Host: 'x' } })).status, 403);
  // Closing while the address is still being opened leaves nothing behind.
  await second.close();
  const third = await open(); await third.close();
  assert.equal(fake.served(), false);
});

test('AC-AUTO-03 AC-ORDER-01 AC-GATE-01 AC-GATE-02 a paired phone learns the level of approval and the place of the gate but can change neither, nor the order of the tools', async (t) => {
  const s = await studio(t, { fixture: true, approval: 'once' }); await s.enable();
  const phone = await s.pair();
  assert.equal((await phone.api('/api/job?projectId=demo')).json.approvalMode, 'once');
  for (const body of [{ approval: 'step' }, { gate: 'host' }, { role: 'reviewer', chain: ['agy'] }, { reset: true }]) {
    const refused = await phone.api('/api/settings', body);
    assert.deepEqual([refused.status, refused.json.error], [403, 'desktop_only']);
  }
  assert.equal(existsSync(join(s.stateDir, 'fixture-settings.json')), false);
  // N2: the level it showed goes with an approval, out of a closed list, and must be the one of Studio.
  const { approvalId, taskId, revision } = (await s.desktop('/api/commands', { action: 'dispatch', projectId: 'demo', requestId: 'giao-viec', goal: 'hello' })).json ?? (await phone.api('/api/job?projectId=demo')).json;
  const approve = (approvalMode, decision = 'approve') => phone.command({ action: 'approve', taskId, approvalId, ...(revision ? { revision } : {}), decision, approvalMode });
  assert.equal((await approve('never')).status, 400); assert.equal((await approve('once', 'reject')).status, 400);
  assert.equal((await approve('step')).json.error, 'approval_mode_changed');
  assert.equal((await phone.api('/api/job?projectId=demo')).json.approvalId, approvalId);
  assert.equal((await s.desktop('/api/settings', { approval: 'step' })).status, 200);
  assert.equal((await phone.api('/api/job?projectId=demo')).json.approvalMode, 'step');
  // AC-GATE-02: the same for where the gate runs.
  const place = (gatePlace, decision = 'approve') => phone.command({ action: 'approve', taskId, approvalId, ...(revision ? { revision } : {}), decision, approvalMode: 'step', gatePlace });
  assert.equal((await phone.api('/api/job?projectId=demo')).json.gatePlace, 'docker');
  assert.equal((await place('máy')).status, 400); assert.equal((await place('docker', 'reject')).status, 400);
  assert.equal((await place('host')).json.error, 'gate_place_changed');
  assert.equal((await (await s.desktop('/api/settings', { gate: 'host' })).json).gate, 'host');
  assert.deepEqual([(await phone.api('/api/job?projectId=demo')).json.gatePlace, (await phone.api('/api/job?projectId=demo')).json.approvalId], ['host', approvalId]);
});
