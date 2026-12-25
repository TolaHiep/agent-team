import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer } from '../fixtures/studio/tailscale.mjs';
import { runProcess } from '../../tools/studio/adapters.mjs';
import { createRemoteAccess, hidePaths } from '../../tools/studio/remote.mjs';

const cli = fileURLToPath(new URL('../fixtures/studio/tailscale.mjs', import.meta.url));
const host = 'may-tinh.example.ts.net';
const login = 'sep@example.com';
const target = 'http://127.0.0.1:50001';
const nextTarget = 'http://127.0.0.1:50002';
const day = 24 * 60 * 60 * 1000;

const machine = () => ({ BackendState: 'Running', CertDomains: [host], Self: { DNSName: host + '.', UserID: 7 },
  User: { 7: { ID: 7, LoginName: login }, 8: { ID: 8, LoginName: 'khac@example.com' } } });
const web = (port, proxy) => ({ [`${host}:${port}`]: { Handlers: { '/': { Proxy: proxy } } } });
const own = (proxy = target, port = 10443) => ({ TCP: { [port]: { HTTPS: true } }, Web: web(port, proxy) });
const existing = () => ({ TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
  Web: { ...web(443, 'http://127.0.0.1:8000'), ...web(8443, 'http://127.0.0.1:3000') } });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check) => {
  for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
  assert.fail('hết thời gian chờ');
};

// Fake Tailscale CLI running as real processes; state survives across Studio "restarts" in the same directory.
function setup(t, patch = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-remote-'));
  const file = join(dir, 'tailscale.json');
  const stateDir = join(dir, 'state');
  const write = (value) => writeFileSync(file, JSON.stringify({ status: machine(), serve: existing(), ...value }));
  write(patch);
  const children = [];
  const run = async (args) => {
    const output = answer(file, args);
    return output === undefined ? runProcess({ executable: process.execPath, args: [cli, file, ...args], env: process.env }) : { output, stopped: true };
  };
  const spawnServe = (args) => {
    const child = spawn(process.execPath, [cli, file, ...args], { stdio: 'ignore', windowsHide: true });
    children.push(child);
    return child;
  };
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const log = () => existsSync(file + '.log') ? readFileSync(file + '.log', 'utf8').trim().split('\n').map((line) => JSON.parse(line).join(' ')) : [];
  const sessions = () => existsSync(file + '.sessions') ? readdirSync(file + '.sessions').filter((name) => alive(parseInt(name, 10))) : [];
  return {
    dir, file, stateDir, write, run, spawnServe, children, log, sessions,
    changes: () => log().filter((line) => !['status --json', 'serve status --json'].includes(line)),
    serve: async () => JSON.parse((await run(['serve', 'status', '--json'])).output),
    editSession: (config) => writeFileSync(join(file + '.sessions', sessions()[0]), JSON.stringify(config)),
    record: () => JSON.parse(readFileSync(join(stateDir, 'remote.json'), 'utf8')),
    open: (options = {}) => createRemoteAccess({ stateDir, run, spawnServe, waitMs: 8000, ...options }),
  };
}

// In-memory Tailscale for the pairing, device and request checks, which do not depend on the serve process.
async function paired(t, { devices = 0 } = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'studio-remote-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  const clock = { time: Date.UTC(2026, 11, 23) };
  let foreground = {};
  const options = {
    stateDir, now: () => clock.time, identity: async () => 'tien-trinh-gia', waitMs: 1000,
    run: async (args) => ({ output: JSON.stringify(args[0] === 'status' ? machine() : { ...existing(), ...foreground }) }),
    spawnServe: (args) => {
      foreground = { Foreground: { phien: own(args[2]) } };
      const child = Object.assign(new EventEmitter(), { pid: 4321, exitCode: null, signalCode: null });
      child.kill = () => { foreground = {}; child.signalCode = 'SIGTERM'; child.emit('exit', null, 'SIGTERM'); };
      return child;
    },
  };
  const remote = createRemoteAccess(options);
  assert.equal((await remote.enable({ target })).active, true);
  const code = () => new URL(remote.issuePairing().url).hash.slice('#pair='.length);
  const pair = (name = 'iPhone') => {
    const claim = remote.claimPairing({ code: code(), name });
    const allowed = remote.allowPairing({ number: claim.number });
    return { ...remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), id: allowed.device.id };
  };
  for (let i = 0; i < devices; i++) pair(`Máy ${i + 1}`);
  return { remote, clock, code, pair, stateDir, reopen: () => createRemoteAccess(options), file: join(stateDir, 'remote.json') };
}

test('AC-REM-01 mặc định tắt và không chạy lệnh Tailscale nào', async (t) => {
  const env = setup(t);
  const status = await env.open().reconcile({ target });
  assert.deepEqual(status, { enabled: false, active: false, url: null, devices: [] });
  assert.deepEqual(env.log(), []);
});

test('AC-REM-01 bật rồi tắt giữ nguyên cổng 443 và 8443, không dùng reset hay funnel', async (t) => {
  const env = setup(t);
  const remote = env.open();
  const on = await remote.enable({ target });
  assert.equal(on.error, undefined);
  assert.deepEqual([on.enabled, on.active, on.url], [true, true, `https://${host}:10443`]);
  const { Foreground, ...others } = await env.serve();
  assert.deepEqual(others, existing());
  assert.deepEqual(Object.values(Foreground), [own()]);
  assert.equal(env.record().serve.pid, env.children[0].pid);
  assert.ok(env.record().serve.identity);

  const off = await remote.disable();
  assert.deepEqual([off.enabled, off.active, off.error], [false, false, undefined]);
  assert.deepEqual(await env.serve(), existing());
  assert.equal(env.record().serve, null);
  assert.deepEqual(env.changes(), [`serve --https=10443 ${target}`]);
});

test('AC-REM-01 bật hai lần cùng lúc với cùng đích chỉ tạo một mục serve', async (t) => {
  const env = setup(t);
  const remote = env.open();
  await Promise.all([remote.enable({ target }), remote.enable({ target })]);
  assert.equal(remote.status().active, true);
  assert.equal(env.changes().length, 1);
  await remote.disable();
});

test('AC-REM-01 cổng 10443 đã dùng ở bất kỳ đâu hoặc JSON lạ thì từ chối trước khi đổi serve', async (t) => {
  const used = {
    TCP: { serve: { TCP: { 10443: { TCPForward: '127.0.0.1:22' } } } },
    Web: { serve: { Web: web(10443, 'http://127.0.0.1:9') } },
    Funnel: { serve: { AllowFunnel: { [`${host}:10443`]: true } } },
    'phiên foreground': { serve: { Foreground: { khac: own('http://127.0.0.1:9') } } },
    'dịch vụ': { serve: { Services: { 'svc:a': { TCP: { 10443: { HTTPS: true } } } } } },
    'mục lạ': { serve: { ...existing(), Moi: {} } },
    'cổng lạ': { serve: { TCP: { abc: { HTTPS: true } } } },
    'sai kiểu': { serve: { TCP: [] } },
    'mảng': { raw: '[]' },
    'không phải JSON': { raw: 'No serve config' },
  };
  for (const [name, patch] of Object.entries(used)) await t.test(name, async (t) => {
    const env = setup(t, patch);
    const status = await env.open().enable({ target });
    assert.deepEqual([status.error, status.enabled, status.active], ['port_in_use', false, false]);
    assert.deepEqual(env.changes(), []);
  });
});

test('AC-REM-01 chưa có cấu hình serve nào thì vẫn bật được', async (t) => {
  for (const raw of ['{}', 'null']) await t.test(raw, async (t) => {
    const env = setup(t, { raw });
    const remote = env.open({ spawnServe: (args) => { env.write({ serve: {} }); return env.spawnServe(args); } });
    assert.equal((await remote.enable({ target })).active, true);
    await remote.disable();
  });
});

test('AC-REM-01 cổng 443, 8443, 10000 và đích ngoài 127.0.0.1 bị từ chối, không gọi Tailscale', async (t) => {
  const env = setup(t, { serve: {} });
  const remote = env.open();
  for (const port of [443, 8443, 10000, 0, 70000, '10443'])
    assert.equal((await remote.enable({ target, port })).error, 'port_not_allowed', String(port));
  for (const bad of [undefined, 'http://0.0.0.0:50001', 'http://127.0.0.1:50001/x', 'http://127.0.0.1:99999', '--bg'])
    assert.equal((await remote.enable({ target: bad })).error, 'target_not_allowed', String(bad));
  assert.deepEqual(env.log(), []);
});

test('AC-REM-01 mỗi điều kiện Tailscale còn thiếu có lỗi và cách xử lý riêng', async (t) => {
  const cases = {
    tailscale_stopped: [{ down: true }, { status: { ...machine(), BackendState: 'Stopped' } }],
    tailscale_login_required: [{ status: { ...machine(), BackendState: 'NeedsLogin' } }],
    tailscale_https_required: [{ status: { ...machine(), CertDomains: null } }],
    tailscale_user_required: [{ status: { ...machine(), User: {} } }, { status: { ...machine(), Self: { ...machine().Self, Tags: ['tag:may-chu'] } } }],
    tailscale_unrecognized: [{ status: { ...machine(), Self: { DNSName: 'a b/', UserID: 7 } } }, { status: [] }],
  };
  const helps = new Set();
  for (const [code, patches] of Object.entries(cases)) for (const patch of patches) {
    const env = setup(t, patch);
    const status = await env.open().enable({ target });
    assert.deepEqual([status.error, status.enabled], [code, false]);
    helps.add(status.help);
    assert.deepEqual(env.changes(), []);
  }
  const env = setup(t);
  const status = await createRemoteAccess({ stateDir: env.stateDir, executable: join(env.dir, 'khong-co.exe') }).enable({ target });
  assert.equal(status.error, 'tailscale_missing');
  helps.add(status.help);
  assert.equal(helps.size, 6);
  assert.ok([...helps].every((help) => help?.length > 10));
});

test('AC-REM-01 không truyền đủ CLI thì không chạy gì và báo lỗi rõ', async (t) => {
  for (const given of [[], ['run'], ['spawnServe']]) await t.test(given.join() || 'không có gì', async (t) => {
    const env = setup(t);
    const saved = env.open();
    await saved.enable({ target });
    await saved.stop();
    const calls = [];
    const options = Object.fromEntries(given.map((name) => [name, () => { calls.push(name); throw new Error('không được gọi'); }]));
    // An unusable ProgramFiles keeps a regression from reaching the real CLI on this machine.
    const programFiles = process.env.ProgramFiles;
    process.env.ProgramFiles = env.dir;
    t.after(() => { process.env.ProgramFiles = programFiles; });
    const before = env.log().length;
    const remote = createRemoteAccess({ stateDir: env.stateDir, waitMs: 500, ...options });
    for (const status of [await remote.reconcile({ target }), await remote.enable({ target })]) {
      assert.deepEqual([status.error, status.active], ['remote_not_configured', false]);
      assert.ok(status.help);
    }
    assert.deepEqual([calls, env.log().length], [[], before]);
  });
});

test('AC-REM-01 không ghi được đĩa khi tắt hoặc ngay sau khi chạy serve thì vẫn gỡ serve và báo lỗi đầu tiên', async (t) => {
  // A directory in place of the temporary file makes every later write fail.
  const block = (env) => mkdirSync(join(env.stateDir, 'remote.json.tmp'));
  await t.test('khi tắt', async (t) => {
    const env = setup(t);
    const remote = env.open();
    await remote.enable({ target });
    block(env);
    const status = await remote.disable();
    assert.deepEqual([status.error, status.active], ['remote_failed', false]);
    assert.deepEqual(await env.serve(), existing());
  });
  await t.test('sau khi chạy serve', async (t) => {
    const env = setup(t);
    const remote = env.open({ spawnServe: (args) => { const child = env.spawnServe(args); block(env); return child; } });
    const status = await remote.enable({ target });
    assert.deepEqual([status.error, status.active], ['remote_failed', false]);
    await until(() => !alive(env.children[0].pid));
    assert.deepEqual(await env.serve(), existing());
  });
  await t.test('lỗi đầu tiên là lỗi serve', async (t) => {
    const env = setup(t);
    const remote = env.open();
    await remote.enable({ target });
    env.write({ status: { ...machine(), BackendState: 'Stopped' } });
    block(env);
    assert.equal((await remote.enable({ target: nextTarget })).error, 'tailscale_stopped');
    assert.deepEqual(await env.serve(), existing());
  });
});

test('AC-REM-01 tiến trình serve chết trong lúc lấy danh tính thì không lưu danh tính đó', async (t) => {
  const env = setup(t);
  const seen = [];
  const remote = env.open({
    identity: async () => {
      const [child] = env.children;
      child.kill();
      await once(child, 'exit');
      return 'tien-trinh-khac-dung-lai-pid';
    },
    run: (args) => { if (env.children.length) seen.push(env.record().serve.identity); return env.run(args); },
  });
  assert.equal((await remote.enable({ target })).error, 'serve_failed');
  assert.ok(seen.length);
  assert.ok(seen.every((identity) => identity === undefined), String(seen));
});

test('AC-REM-01 lệnh serve hỏng, không đăng ký hoặc đăng ký sai thì báo lỗi và không để lại trạng thái bật', async (t) => {
  for (const [behavior, error] of [['exit', 'serve_failed'], ['silent', 'serve_failed'], ['touch-others', 'serve_changed']]) await t.test(behavior, async (t) => {
    const env = setup(t, { behavior });
    const status = await env.open({ waitMs: 2500 }).enable({ target });
    assert.deepEqual([status.error, status.enabled, status.active], [error, false, false]);
    await until(() => env.children.every((child) => !alive(child.pid)));
    assert.equal(env.record().serve, null);
  });
  await t.test('funnel', async (t) => {
    const env = setup(t, { behavior: 'funnel' });
    const status = await env.open().enable({ target });
    assert.deepEqual([status.error, status.enabled, status.active], ['serve_changed', false, false]);
  });
});

test('AC-REM-01 mục serve bị đổi đích hoặc thêm đường dẫn sau khi bật thì để nguyên và báo serve_changed', async (t) => {
  const extra = own();
  extra.Web[`${host}:10443`].Handlers['/khac'] = { Proxy: 'http://127.0.0.1:9' };
  for (const [name, changed] of [['đổi đích', own('http://127.0.0.1:9')], ['thêm đường dẫn', extra]]) await t.test(name, async (t) => {
    const env = setup(t);
    const remote = env.open();
    await remote.enable({ target });
    env.editSession(changed);
    const status = await remote.disable();
    assert.deepEqual([status.error, status.enabled, status.active], ['serve_changed', false, false]);
    assert.deepEqual(Object.values((await env.serve()).Foreground), [changed]);
    assert.equal(alive(env.children[0].pid), true);
    assert.equal(env.changes().length, 1);
  });
});

test('AC-REM-01 cổng 10443 có thêm mục của việc khác ngoài phiên của Studio thì không tắt', async (t) => {
  const env = setup(t);
  const remote = env.open();
  await remote.enable({ target });
  env.write({ serve: { ...existing(), Web: { ...existing().Web, ...web(10443, 'http://127.0.0.1:9') } } });
  assert.equal((await remote.disable()).error, 'serve_changed');
  assert.equal(alive(env.children[0].pid), true);
});

test('AC-REM-01 tiến trình serve tự chết thì trạng thái báo đã dừng và bật lại được', async (t) => {
  const env = setup(t);
  const remote = env.open();
  await remote.enable({ target });
  env.children[0].kill();
  await until(() => !remote.status().active);
  assert.equal(remote.status().error, 'serve_stopped');
  assert.equal((await remote.enable({ target })).active, true);
  await remote.disable();
});

test('AC-REM-01 dừng Studio gỡ mục serve nhưng nhớ đang bật; mở lại tạo mục tới cổng mới', async (t) => {
  const env = setup(t);
  const first = env.open();
  await first.enable({ target });
  await first.stop();
  assert.deepEqual(await env.serve(), existing());
  const second = env.open();
  assert.deepEqual([second.status().enabled, second.status().active], [true, false]);
  assert.equal((await second.reconcile({ target: nextTarget })).active, true);
  assert.deepEqual(Object.values((await env.serve()).Foreground), [own(nextTarget)]);
  await second.disable();
});

test('AC-REM-01 mở lại khi Tailscale chưa chạy thì báo lỗi nhưng vẫn nhớ đang bật', async (t) => {
  const env = setup(t);
  const first = env.open();
  await first.enable({ target });
  await first.stop();
  env.write({ down: true });
  const status = await env.open().reconcile({ target: nextTarget });
  assert.deepEqual([status.error, status.enabled, status.active], ['tailscale_stopped', true, false]);
});

test('AC-REM-01 Studio bị giết đột ngột rồi mở lại: chỉ còn một mục mới, việc khác nguyên vẹn', async (t) => {
  const env = setup(t);
  const script = join(env.dir, 'host.mjs');
  writeFileSync(script, `import { spawn } from 'node:child_process';
import { runProcess } from ${JSON.stringify(new URL('../../tools/studio/adapters.mjs', import.meta.url).href)};
import { createRemoteAccess } from ${JSON.stringify(new URL('../../tools/studio/remote.mjs', import.meta.url).href)};
const base = ${JSON.stringify([cli, env.file])};
const remote = createRemoteAccess({ stateDir: ${JSON.stringify(env.stateDir)},
  run: (args) => runProcess({ executable: process.execPath, args: [...base, ...args], env: process.env }),
  spawnServe: (args) => spawn(process.execPath, [...base, ...args], { stdio: 'ignore', windowsHide: true }) });
console.log(JSON.stringify(await remote.enable({ target: ${JSON.stringify(target)} })));`);
  const studio = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const [line] = await once(studio.stdout, 'data');
  assert.equal(JSON.parse(line).active, true);
  const { pid } = env.record().serve;
  t.after(() => { if (alive(pid)) process.kill(pid); });
  studio.kill('SIGKILL');
  await once(studio, 'exit');

  const remote = env.open();
  assert.equal((await remote.reconcile({ target: nextTarget })).error, undefined);
  assert.equal(alive(pid), false);
  const { Foreground, ...others } = await env.serve();
  assert.deepEqual(others, existing());
  assert.deepEqual(Object.values(Foreground), [own(nextTarget)]);
  await remote.disable();
});

test('AC-REM-01 crash ngay sau lệnh serve, trước khi đọc lại: lần sau dọn đúng tiến trình theo ý định đã ghi', async (t) => {
  const env = setup(t);
  // The first Studio "crashes" here: it never gets an answer after spawning, and its child outlives it.
  const crashed = env.open({
    run: (args) => env.children.length ? new Promise(() => {}) : env.run(args),
    identity: () => new Promise(() => {}),
    spawnServe: (args) => {
      assert.equal(env.record().serve.target, target, 'ý định phải có trên đĩa trước khi chạy serve');
      return env.spawnServe(args);
    },
  });
  crashed.enable({ target });
  await until(() => env.sessions().length === 1);
  const { at, pid, identity } = env.record().serve;
  assert.deepEqual([pid, identity], [env.children[0].pid, undefined]);

  // Windows identity is "<start time in ticks>:<path>"; without a recorded one, start time and path must both fit.
  const started = (ms, path = process.execPath) => async (id) => id === pid ? `${BigInt(ms) * 10000n + 621355968000000000n}:${path}` : 'mới';
  for (const identity of [started(at + 60000), started(at - 60000), started(at + 20, 'C:\\khac.exe')]) {
    const other = await env.open({ executable: process.execPath, identity, waitMs: 500 }).reconcile({ target: nextTarget });
    assert.deepEqual([other.error, alive(pid)], ['serve_stale', true]);
  }
  const remote = env.open({ executable: process.execPath, identity: started(at + 20) });
  assert.equal((await remote.reconcile({ target: nextTarget })).active, true);
  assert.equal(alive(pid), false);
  assert.deepEqual(Object.values((await env.serve()).Foreground), [own(nextTarget)]);
  await remote.disable();
});

test('AC-REM-01 PID đã thuộc tiến trình khác thì không dừng tiến trình đó', async (t) => {
  const env = setup(t);
  const first = env.open();
  await first.enable({ target });
  const { pid } = env.record().serve;
  const status = await env.open({ identity: async () => 'tien-trinh-khac', waitMs: 500 }).reconcile({ target: nextTarget });
  assert.deepEqual([status.error, status.active, alive(pid)], ['serve_stale', false, true]);
  assert.equal(env.changes().length, 1);
});

test('AC-REM-01 đang tắt mà còn mục cũ của Studio thì mở lại chỉ dọn, không bật', async (t) => {
  const env = setup(t);
  await env.open().enable({ target });
  writeFileSync(join(env.stateDir, 'remote.json'), JSON.stringify({ ...env.record(), enabled: false }));
  const status = await env.open().reconcile({ target: nextTarget });
  assert.deepEqual([status.error, status.enabled, status.active], [undefined, false, false]);
  assert.deepEqual(await env.serve(), existing());
  assert.equal(env.changes().length, 1);
});

test('AC-REM-01 AC-REM-02 remote.json hỏng thì tắt, không có thiết bị, không chạy lệnh nào', async (t) => {
  const env = setup(t);
  const first = env.open();
  await first.enable({ target });
  const good = env.record();
  await first.disable();
  const before = env.log().length;
  for (const bad of ['{"enabled":true', 'null', '[]', ...[
    { ...good, enabled: 'yes' }, { ...good, devices: {} }, { ...good, devices: [{ id: 'x' }] }, { ...good, serve: { ...good.serve, pid: -1 } },
    { ...good, serve: { ...good.serve, port: 443 } }, { ...good, serve: { ...good.serve, target: 'http://10.0.0.1:80' } }, { ...good, host: 5 },
  ].map((value) => JSON.stringify(value))]) {
    writeFileSync(join(env.stateDir, 'remote.json'), bad);
    const status = await env.open().reconcile({ target });
    assert.deepEqual([status.error, status.enabled, status.active, status.devices], ['remote_state_corrupt', false, false, []], bad);
  }
  assert.equal(env.log().length, before);
});

test('AC-REM-02 mã ghép 256 bit, đổi lấy vé chờ, hai bên cùng số, cookie và khoá chỉ trả một lần', async (t) => {
  const { remote, code, file } = await paired(t);
  const secret = code();
  assert.equal(Buffer.from(secret, 'base64url').length, 32);
  assert.equal(remote.pairingStatus({ source: 'desktop' }).state, 'waiting');
  const claim = remote.claimPairing({ code: secret, name: 'iPhone' });
  assert.match(claim.number, /^\d{6}$/);
  const shown = remote.pairingStatus({ source: 'desktop' });
  assert.deepEqual([shown.state, shown.number, shown.name], ['claimed', claim.number, 'iPhone']);
  assert.equal(JSON.stringify(shown).includes(claim.ticket), false);

  assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), { state: 'waiting' });
  assert.equal(remote.authenticate({ cookie: claim.ticket, key: claim.ticket }), null);
  assert.deepEqual(remote.status().devices, []);

  assert.deepEqual(remote.allowPairing({ number: 'khác' }), { error: 'pair_invalid' });
  const { device } = remote.allowPairing({ number: claim.number });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).devices[0].id, device.id);
  const done = remote.pairingStatus({ source: 'phone', ticket: claim.ticket });
  assert.equal(done.state, 'allowed');
  assert.equal(remote.authenticate(done).id, device.id);
  assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), { state: 'cancelled' });
});

test('AC-REM-02 máy tính không bao giờ nhận cookie hay khoá của thiết bị', async (t) => {
  const { remote, code } = await paired(t);
  const claim = remote.claimPairing({ code: code(), name: 'A' });
  const allowed = remote.allowPairing({ number: claim.number });
  const desktop = remote.pairingStatus({ source: 'desktop' });
  assert.equal(desktop.state, 'allowed');
  const { cookie, key } = remote.pairingStatus({ source: 'phone', ticket: claim.ticket });
  const seen = JSON.stringify([allowed, desktop, remote.status()]);
  assert.equal(seen.includes(cookie) || seen.includes(key) || /cookie|key|hash/i.test(seen), false);
});

test('AC-REM-02 mã sai, dùng lại, hết hạn hoặc bị thay thì không ghép được', async (t) => {
  const { remote, clock, code } = await paired(t);
  const invalid = { error: 'pair_invalid' };
  assert.deepEqual(remote.claimPairing({ code: 'x', name: 'A' }), invalid);
  const first = code();
  for (const bad of ['x', undefined, first + 'a', ['x']]) assert.deepEqual(remote.claimPairing({ code: bad, name: 'A' }), invalid);
  const results = await Promise.all([1, 2].map(async () => remote.claimPairing({ code: first, name: 'A' })));
  assert.equal(results.filter((result) => result.ticket).length, 1);

  const old = code();
  const fresh = code();
  assert.deepEqual(remote.claimPairing({ code: old, name: 'A' }), invalid);
  assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: results.find((r) => r.ticket).ticket }), { state: 'cancelled' });
  assert.ok(remote.claimPairing({ code: fresh, name: 'A' }).ticket);

  const late = code();
  for (let i = 0; i < 60; i++) { clock.time += 2000; remote.pairingStatus({ source: 'desktop' }); }
  assert.deepEqual(remote.claimPairing({ code: late, name: 'A' }), invalid);
});

test('AC-REM-02 đóng hộp thoại, im 10 giây hoặc tắt truy cập thì huỷ mã và vé chờ', async (t) => {
  const { remote, clock, code } = await paired(t);
  for (const stop of [() => remote.cancelPairing(), () => { clock.time += 10001; }]) {
    const unused = code();
    stop();
    assert.deepEqual(remote.claimPairing({ code: unused, name: 'A' }), { error: 'pair_invalid' });
    const claim = remote.claimPairing({ code: code(), name: 'A' });
    stop();
    assert.deepEqual(remote.allowPairing({ number: claim.number }), { error: 'pair_invalid' });
    assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), { state: 'cancelled' });
    assert.deepEqual(remote.pairingStatus({ source: 'desktop' }), { state: 'none' });
  }
  const claim = remote.claimPairing({ code: code(), name: 'A' });
  // Polling from the phone must not keep the desktop dialog alive.
  for (let i = 0; i < 6; i++) { clock.time += 2000; remote.pairingStatus({ source: 'phone', ticket: claim.ticket }); }
  assert.deepEqual(remote.allowPairing({ number: claim.number }), { error: 'pair_invalid' });
  const last = code();
  await remote.disable();
  assert.deepEqual(remote.claimPairing({ code: last, name: 'A' }), { error: 'pair_invalid' });
  assert.deepEqual(remote.issuePairing(), { error: 'remote_off' });
});

test('AC-REM-02 đóng hộp thoại sau khi đã bấm Cho phép thì điện thoại vẫn nhận được khoá', async (t) => {
  const { remote, clock, code } = await paired(t);
  const claim = remote.claimPairing({ code: code(), name: 'A' });
  remote.allowPairing({ number: claim.number });
  remote.cancelPairing();
  clock.time += 15000;
  assert.equal(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }).state, 'allowed');
});

test('AC-REM-02 gọi trạng thái ghép không nêu nguồn thì không nhận được dữ liệu máy tính', async (t) => {
  const { remote, code } = await paired(t);
  remote.claimPairing({ code: code(), name: 'A' });
  for (const query of [undefined, {}, { ticket: undefined }, { source: 'phone' }, { source: 'phone', ticket: '' }])
    assert.deepEqual(remote.pairingStatus(query), { state: 'cancelled' });
});

test('AC-REM-02 AC-REM-03 thiết bị chỉ lưu hash, đòi đủ cookie và khoá, dùng lại sau khi mở lại Studio', async (t) => {
  const { remote, pair, reopen, file, stateDir } = await paired(t);
  const { cookie, key, id } = pair();
  const saved = readFileSync(file, 'utf8');
  assert.equal(saved.includes(cookie) || saved.includes(key), false);
  assert.deepEqual(readdirSync(stateDir), ['remote.json']);
  assert.deepEqual(Object.keys(JSON.parse(saved).devices[0]).sort(), ['cookieHash', 'createdAt', 'expiresAt', 'id', 'keyHash', 'lastSeen', 'name']);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const other = pair('Máy hai');
  for (const wrong of [undefined, {}, { cookie }, { key }, { cookie, key: '' }, { cookie: key, key: cookie }, { cookie, key: other.key }, { cookie: other.cookie, key }, { cookie: [cookie], key }])
    assert.equal(remote.authenticate(wrong), null);
  assert.equal(remote.authenticate({ cookie, key }).id, id);
  await remote.stop();
  assert.equal(remote.authenticate({ cookie, key }), null);
  const again = reopen();
  await again.reconcile({ target: nextTarget });
  assert.equal(again.authenticate({ cookie, key }).id, id);
});

test('AC-REM-02 thiết bị hết hạn đúng 30 ngày sau khi ghép, không gia hạn khi dùng', async (t) => {
  const { remote, clock, pair, file } = await paired(t);
  const device = pair();
  clock.time += 30 * day - 1;
  assert.ok(remote.authenticate(device));
  assert.equal(remote.status().devices[0].lastSeen, clock.time);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).devices[0].lastSeen, clock.time);
  clock.time += 1;
  assert.equal(remote.authenticate(device), null);
  assert.deepEqual(remote.status().devices, []);
});

test('AC-REM-02 gỡ thiết bị mất quyền ngay và còn hiệu lực sau khi mở lại', async (t) => {
  const { remote, pair, reopen } = await paired(t);
  const first = pair();
  const second = pair('Máy hai');
  assert.deepEqual(remote.revoke({ id: 'khong-co' }), { error: 'device_not_found' });
  assert.deepEqual(remote.revoke({ id: first.id }), { revoked: first.id });
  assert.equal(remote.authenticate(first), null);
  assert.ok(remote.authenticate(second));
  assert.deepEqual(reopen().status().devices.map(({ id }) => id), [second.id]);
});

test('AC-REM-02 đã Cho phép mà điện thoại không nhận khoá kịp thì thiết bị không còn chiếm chỗ, kể cả sau khi mở lại', async (t) => {
  const { remote, clock, code, pair, reopen } = await paired(t, { devices: 4 });
  const claim = remote.claimPairing({ code: code(), name: 'Không nhận' });
  const { device } = remote.allowPairing({ number: claim.number });
  assert.deepEqual(remote.issuePairing(), { error: 'device_limit' });
  clock.time += 2 * 60 * 1000;
  assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), { state: 'cancelled' });
  for (const access of [remote, reopen()]) {
    assert.equal(access.status().devices.length, 4);
    assert.equal(access.status().devices.some(({ id }) => id === device.id), false);
  }
  const fifth = pair('Máy năm');
  assert.equal(remote.status().devices.find(({ id }) => id === fifth.id).expiresAt, clock.time + 30 * day);
});

test('AC-REM-02 không ghi được xuống đĩa: gỡ báo lỗi và thiết bị vẫn còn, Cho phép báo lỗi và không cấp khoá', async (t) => {
  const { remote, code, pair, stateDir } = await paired(t);
  const device = pair();
  const claim = remote.claimPairing({ code: code(), name: 'Máy hai' });
  const block = join(stateDir, 'remote.json.tmp');
  mkdirSync(block);
  assert.throws(() => remote.revoke({ id: device.id }));
  assert.equal(remote.authenticate(device).id, device.id);
  assert.throws(() => remote.allowPairing({ number: claim.number }));
  assert.deepEqual(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }), { state: 'waiting' });
  assert.deepEqual(remote.status().devices.map(({ id }) => id), [device.id]);

  rmdirSync(block);
  remote.allowPairing({ number: claim.number });
  mkdirSync(block);
  assert.throws(() => remote.pairingStatus({ source: 'phone', ticket: claim.ticket }));
  rmdirSync(block);
  assert.equal(remote.pairingStatus({ source: 'phone', ticket: claim.ticket }).state, 'allowed');
});

test('AC-REM-02 không ghi được lần dùng gần nhất thì vẫn xác thực được, và chỉ thử ghi lại sau 5 phút', async (t) => {
  const { remote, clock, pair, stateDir, file } = await paired(t);
  const one = pair(), two = pair('Máy hai'), block = join(stateDir, 'remote.json.tmp');
  // Every failed write leaves one line in the log.
  const log = t.mock.method(process.stderr, 'write', () => true), tries = () => log.mock.callCount();
  clock.time += 5 * 60 * 1000;
  mkdirSync(block);
  for (let i = 0; i < 100; i++) assert.equal(remote.authenticate(one).id, one.id);
  assert.equal(tries(), 1);
  for (let i = 0; i < 100; i++) assert.equal(remote.authenticate(two).id, two.id);
  assert.equal(tries(), 2);
  clock.time += 5 * 60 * 1000 - 1;
  remote.authenticate(one); assert.equal(tries(), 2);
  clock.time += 1;
  remote.authenticate(one); remote.authenticate(one); assert.equal(tries(), 3);
  rmdirSync(block);
  clock.time += 5 * 60 * 1000;
  remote.authenticate(one);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).devices[0].lastSeen, clock.time); assert.equal(tries(), 3);
});

test('AC-REM-05 đường dẫn tuyệt đối bị che trong chữ gửi sang điện thoại, đường dẫn trong dự án giữ phần tương đối', () => {
  const raw = String.raw, hide = hidePaths([raw`C:\Users\Hiep Nguyen\Dự án\web`]);
  for (const [text, expected] of [
    [raw`Sửa C:\Users\Hiep Nguyen\Dự án\web\src\a.mjs, xong.`, raw`Sửa src\a.mjs, xong.`],
    ['c:/users/hiep nguyen/dự án/WEB/src/a.mjs:12', 'src/a.mjs:12'],
    ['/c/Users/Hiep Nguyen/Dự án/web/src/a.mjs', 'src/a.mjs'],
    ['/mnt/c/Users/Hiep Nguyen/Dự án/web/a b.txt', 'a b.txt'],
    ['file:///C:/Users/Hiep Nguyen/Dự án/web/src/a.mjs', 'src/a.mjs'],
    [raw`"C:\\Users\\Hiep Nguyen\\Dự án\\web\\src\\a.mjs"`, raw`"src\\a.mjs"`],
    [raw`\\?\C:\Users\Hiep Nguyen\Dự án\web\a.mjs`, 'a.mjs'],
    [raw`Thư mục C:\Users\Hiep Nguyen\Dự án\web.`, raw`Thư mục …\web.`],
    [raw`C:\Users\Hiep Nguyen\Dự án\web\..\..\khac.txt`, raw`…\khac.txt`],
    [raw`C:\Users\Hiep Nguyen\Dự án\web-cu\a.txt`, raw`…\a.txt`],
    [raw`Lỗi ở C:\Users\Tran Van An\Tài liệu\mật.txt`, raw`Lỗi ở …\mật.txt`],
    [raw`C:\Users\An`, '…'], ['C:\\Users\\An\\', '…'], ['/home/an', '…'], ['/c/Users/An/', '…'], [raw`C:\Users\Tran V…`, '…'], [raw`C:\Users\Tran Van An`, '…'],
    ['/c/Users/an/x.txt và src/b.mjs', raw`…\x.txt và src/b.mjs`], ['-I/c/Users/an/include', raw`-I…\include`],
    ['PATH=/usr/bin:/c/Users/an/bin', raw`PATH=…\bin:…\bin`],
    ['file:///home/an/x.txt', raw`…\x.txt`], ['file://may-chu/chung/x.txt', raw`…\x.txt`], ['FILE:/D:/an/x.txt', raw`…\x.txt`],
    [raw`\\may-chu\chung\bí mật\x.txt`, raw`…\x.txt`], ['//may-chu/chung/x.txt', raw`…\x.txt`], [raw`\\wsl$\Ubuntu\home\an\x`, raw`…\x`],
    [raw`\\?\UNC\may-chu\chung\x.txt`, raw`…\x.txt`],
    ['`D:\\kho\\x.txt`, (E:/kho/y.txt)', '`…\\x.txt`, (…\\y.txt)'], [raw`\Users\an\x.txt`, raw`…\x.txt`], ['/tmp/an/x.txt', raw`…\x.txt`],
    [raw`C:\Program Files (x86)\App\app.exe --help`, raw`…\app.exe --help`],
  ]) assert.equal(hide(text), expected, text);
  for (const text of [raw`src/a.mjs và tests\b.mjs`, 'https://vi-du.vn/home/an', 'http://127.0.0.1:4175/tmp/x', 'Trang /products/list và /users/1', 'và/hoặc 1/2, 23/12/2026', '// ghi chú', 'a // b', 'Tỉ lệ 3:2', 'node --test', raw`a\nb`])
    assert.equal(hide(text), text, text);
  // Agents write these texts, so a hostile one must not hold up the server.
  const from = Date.now();
  for (const part of ['C:\\a ', '/c/', '\\', '/', 'C:\\' + 'a '.repeat(200), 'file:', '//a', 'C:\\a.b ']) hide(part.repeat(Math.ceil(64000 / part.length)));
  assert.ok(Date.now() - from < 1000, String(Date.now() - from));
});

test('AC-REM-02 thiết bị thứ 6 bị từ chối cho tới khi gỡ bớt', async (t) => {
  const { remote, pair } = await paired(t, { devices: 5 });
  assert.equal(remote.status().devices.length, 5);
  assert.deepEqual(remote.issuePairing(), { error: 'device_limit' });
  remote.revoke({ id: remote.status().devices[0].id });
  assert.ok(pair('Máy sáu').id);
});

test('AC-REM-02 tên thiết bị là chữ không tin cậy: cắt 40 ký tự, bỏ ký tự điều khiển, giữ HTML dạng chữ', async (t) => {
  const { remote, code } = await paired(t);
  for (const [name, expected] of [
    ['😀'.repeat(60), '😀'.repeat(40)],
    ['  Máy\u0000 của\n\u202eSếp\u2028 ', 'Máy củaSếp'],
    ['<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'],
    ['\u0007', 'Điện thoại'], [undefined, 'Điện thoại'], [{ a: 1 }, 'Điện thoại'],
  ]) {
    remote.claimPairing({ code: code(), name });
    assert.equal(remote.pairingStatus({ source: 'desktop' }).name, expected);
  }
});

test('AC-REM-03 checkRequest theo từng nguồn, qua HTTP thật', async (t) => {
  const { remote } = await paired(t);
  let source;
  const server = createServer((req, res) => res.end(`ket-qua:${remote.checkRequest(source, req)}`));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  const send = async (from, headers) => {
    source = from;
    const socket = connect(port, '127.0.0.1');
    socket.write(`GET / HTTP/1.1\r\n${headers.map(([name, value]) => `${name}: ${value}\r\n`).join('')}Connection: close\r\n\r\n`);
    let text = '';
    for await (const chunk of socket) text += chunk;
    const result = /ket-qua:(\w+)/.exec(text)?.[1];
    assert.ok(result, 'yêu cầu phải tới được checkRequest: ' + text.split('\r\n')[0]);
    return result;
  };
  const local = `127.0.0.1:${port}`;
  const remoteHost = `${host}:10443`;
  const phone = [['Host', remoteHost], ['X-Forwarded-For', '100.64.0.2'], ['X-Forwarded-Host', remoteHost], ['X-Forwarded-Proto', 'https'],
    ['Tailscale-User-Login', login], ['Tailscale-User-Name', 'Sep'], ['Tailscale-User-Profile-Pic', '']];
  const replace = (name, value) => phone.map((header) => header[0] === name ? [name, value] : header);
  const without = (name) => phone.filter((header) => header[0] !== name);

  for (const [name, headers, expected] of [
    ['đúng Host', [['Host', local]], true],
    ['đúng Origin', [['Host', local], ['Origin', `http://${local}`]], true],
    ['localhost', [['Host', `localhost:${port}`]], false],
    ['địa chỉ LAN', [['Host', `192.168.1.5:${port}`]], false],
    ['Host điện thoại', [['Host', remoteHost]], false],
    ['Origin chéo', [['Host', local], ['Origin', 'https://xau.example']], false],
    ['Origin https', [['Host', local], ['Origin', `https://${local}`]], false],
    ['Origin null', [['Host', local], ['Origin', 'null']], false],
    ...['X-Forwarded-For', 'x-forwarded-host', 'X-Forwarded-Proto', 'Tailscale-User-Login', 'tailscale-funnel-request', 'Tailscale-La']
      .map((header) => [`header ${header}`, [['Host', local], [header, 'x']], false]),
    ['header đủ của điện thoại', replace('Host', local), false],
  ]) assert.equal(await send('desktop', headers), String(expected), `máy tính: ${name}`);

  for (const [name, headers, expected] of [
    ['đủ header', phone, true],
    ['đúng Origin', [...phone, ['Origin', `https://${remoteHost}`]], true],
    ['Host máy tính', replace('Host', local), false],
    ['Host thiếu cổng', replace('Host', host), false],
    ['Origin http', [...phone, ['Origin', `http://${remoteHost}`]], false],
    ['Origin cổng khác cùng máy', [...phone, ['Origin', `https://${host}:8443`]], false],
    ['Origin chéo', [...phone, ['Origin', 'https://xau.example']], false],
    ['tài khoản khác', replace('Tailscale-User-Login', 'khac@example.com'), false],
    ['Funnel', [...phone, ['Tailscale-Funnel-Request', '?1']], false],
    ['X-Forwarded-Host khác', replace('X-Forwarded-Host', local), false],
    ['X-Forwarded-Proto http', replace('X-Forwarded-Proto', 'http'), false],
    ['X-Forwarded-For hai giá trị', replace('X-Forwarded-For', '100.64.0.2, 100.64.0.3'), false],
    ...['X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'Tailscale-User-Login'].map((header) => [`thiếu ${header}`, without(header), false]),
  ]) assert.equal(await send('phone', headers), String(expected), `điện thoại: ${name}`);

  assert.equal(await send('khác', phone), 'false');
  await remote.disable();
  assert.equal(await send('phone', phone), 'false');
  assert.equal(await send('desktop', [['Host', local]]), 'true');
});

test('AC-REM-03 checkRequest từ chối mọi header lặp mà nó dùng, dù hai giá trị giống nhau', async (t) => {
  const { remote } = await paired(t);
  const remoteHost = `${host}:10443`;
  const cases = {
    desktop: [['Host', '127.0.0.1:4173'], ['Origin', 'http://127.0.0.1:4173']],
    phone: [['Host', remoteHost], ['Origin', `https://${remoteHost}`], ['X-Forwarded-For', '100.64.0.2'], ['X-Forwarded-Host', remoteHost],
      ['X-Forwarded-Proto', 'https'], ['Tailscale-User-Login', login], ['Tailscale-User-Name', 'Sep']],
  };
  // Called directly: an HTTP parser in front could refuse the duplicate and hide a missing check.
  const check = (source, headers) => remote.checkRequest(source, { rawHeaders: headers.flat(), socket: { localPort: 4173 } });
  for (const [source, headers] of Object.entries(cases)) {
    assert.equal(check(source, headers), true, source);
    for (const [name, value] of headers) assert.equal(check(source, [...headers, [name.toLowerCase(), value]]), false, `${source}: ${name}`);
  }
});
