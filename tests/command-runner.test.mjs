import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCmd, startServer } from '../tools/lib/run.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTools } from '../tools/doctor.mjs';

test('AC-COMPAT-01 mô phỏng tra PATH Windows bỏ nháy theo mục, POSIX giữ nguyên', () => {
  const command = new URL('../tools/lib/command.mjs', import.meta.url);
  for (const platform of ['win32','linux']) {
    const probe = "Object.defineProperty(process, 'platform', {value:" + JSON.stringify(platform) + "});" +
      "const {pathEnv} = await import(" + JSON.stringify(command.href) + ");" +
      "console.log(pathEnv({PATH:" + JSON.stringify('"C:\\a b";"D:\\bin"') + "}));";
    const run = spawnSync(process.execPath,['--input-type=module','-e',probe], {encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    assert.equal(run.stdout.trim(), platform === 'win32' ? 'C:\\a b;D:\\bin' : '"C:\\a b";"D:\\bin"');
  }
});

test('AC-09 runner rejects malformed argv and timeout before execution', async () => {
  for (const cmd of [[], '', '  ', [process.execPath, '-e', 'process.exit(0)', 42]]) {
    const r = await runCmd(cmd);
    assert.equal(r.code, null);
    assert.match(r.err, /lệnh|argv/i);
  }
  for (const timeoutSec of [0, -1, Infinity, NaN, '2']) {
    const r = await runCmd([process.execPath, '-e', 'process.exit(0)'], { timeoutSec });
    assert.equal(r.code, null);
    assert.match(r.err, /timeout/i);
  }
});

test('AC-09 runner preserves literal argv and trusted shell pipelines', async () => {
  const args = ['a b', '& literal', '%PATH%', '$HOME', '"quoted"', ''];
  const r = await runCmd([process.execPath, '-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', ...args]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), args);
  const pipe = await runCmd('echo hello | node -e "process.stdin.on(\'data\',d=>process.stdout.write(d.toString().toUpperCase()))"');
  assert.equal(pipe.code, 0, pipe.err);
  assert.equal(pipe.out.trim(), 'HELLO');
});

test('AC-09 runner starts argv server and stop closes it', async () => {
  const socket = createServer();
  await new Promise(r => socket.listen(0, '127.0.0.1', r));
  const port = socket.address().port;
  await new Promise(r => socket.close(r));
  const url = `http://127.0.0.1:${port}`;
  const server = await startServer([process.execPath, '-e', `require('http').createServer((q,s)=>s.end('ready')).listen(${port},'127.0.0.1')`], url, { timeoutSec: 5 });
  try { assert.equal(await (await fetch(url)).text(), 'ready'); }
  finally { await server.stop(); }
  await assert.rejects(fetch(url));
});

test('AC-09 installer rejects option-like directory before touching git', () => {
  const cli = fileURLToPath(new URL('../bin/agent-team.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [cli, 'install', '--bad-option'], { encoding: 'utf8', env: { ...process.env, AGENT_TEAM_REPO: 'C:/nonexistent-agent-team-test-repo' } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /đối số|tùy chọn/i);
});

test('AC-09 npm argv uses selected PATH and preserves literal arguments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'runner space & '));
  try {
    const bin = join(dir, 'node_modules', 'npm', 'bin');
    mkdirSync(bin, { recursive: true });
    const script = 'console.log(JSON.stringify(process.argv.slice(2)))';
    writeFileSync(join(bin, 'npm-cli.js'), script);
    writeFileSync(join(bin, 'npx-cli.js'), script);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
    env.PATH = dir;
    const cmd = process.platform === 'win32' ? ['npm', 'x & y', '%PATH%', ''] : [process.execPath, join(bin, 'npm-cli.js'), 'x & y', '%PATH%', ''];
    const r = await runCmd(cmd, { env });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), ['x & y', '%PATH%', '']);
    const empty = await checkTools({ path: '' });
    assert.ok(empty.filter(x => x.name !== 'node').every(x => !x.ok));
    if (process.platform === 'win32') {
      for (const path of [dir, '"' + dir + '"']) {
        const tools = await checkTools({path});
        assert.equal(tools.find(x => x.name === 'playwright').version, '["playwright","--version"]');
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

if (process.platform === 'win32') {
  test('AC-09 npm and npx prefer a native shim only when its PATH directory comes first', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'npm precedence & '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const nativeDir = join(dir, 'native');
    const npmDir = join(dir, 'standard');
    const npmBin = join(npmDir, 'node_modules', 'npm', 'bin');
    mkdirSync(nativeDir);
    mkdirSync(npmBin, { recursive: true });

    const args = ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', 'x & y', '%PATH%', ''];
    for (const name of ['npm', 'npx']) {
      copyFileSync(process.execPath, join(nativeDir, `${name}.exe`));
      writeFileSync(join(npmBin, `${name}-cli.js`), 'console.log("standard npm layout")');
      const nativeFirst = { PATH: `${nativeDir};${npmDir}` };
      const standardFirst = { PATH: `${npmDir};${nativeDir}` };

      const native = await runCmd([name, ...args], { env: nativeFirst });
      assert.equal(native.code, 0, native.err);
      assert.deepEqual(JSON.parse(native.out), ['x & y', '%PATH%', '']);

      const standard = await runCmd([name, ...args], { env: standardFirst });
      assert.equal(standard.code, 0, standard.err);
      assert.equal(standard.out.trim(), 'standard npm layout');

      const explicit = await runCmd([`${name}.exe`, ...args], { env: standardFirst });
      assert.equal(explicit.code, 0, explicit.err);
      assert.deepEqual(JSON.parse(explicit.out), ['x & y', '%PATH%', '']);
    }
  });
}

test('AC-09 POSIX PATH lookup distinguishes the Path environment variable', () => {
  const command = new URL('../tools/lib/command.mjs', import.meta.url);
  const probe = `Object.defineProperty(process, 'platform', { value: 'linux' });
    const { pathEnv } = await import(${JSON.stringify(command.href)});
    console.log(JSON.stringify([pathEnv({ Path: '/wrong', PATH: '/right' }), pathEnv({ Path: '/wrong' })]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['/right', '']);
});

test('AC-09 installer passes git literal argv for paths and repo data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'installer space & '));
  try {
    const hook = join(dir, 'capture.mjs'), log = join(dir, 'args.json');
    // No git/network/setup runs: intercept only the OS boundary in a child process.
    writeFileSync(hook, `import cp from 'node:child_process'; import {syncBuiltinESMExports} from 'node:module'; import {writeFileSync} from 'node:fs'; cp.spawnSync=(file,args,opts)=>{writeFileSync(process.env.CAPTURE,JSON.stringify({file,args,opts})); return {status:7};}; syncBuiltinESMExports();`);
    const cli = fileURLToPath(new URL('../bin/agent-team.mjs', import.meta.url));
    const destination = join(dir, 'new & %PATH% $x');
    const repo = join(dir, 'source & %PATH% $x');
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, cli, 'install', destination], { cwd: dir, encoding: 'utf8', env: { ...process.env, AGENT_TEAM_REPO: repo, CAPTURE: log } });
    assert.equal(r.status, 7, r.stderr);
    const call = JSON.parse(readFileSync(log, 'utf8'));
    assert.equal(call.file, 'git');
    assert.deepEqual(call.args, ['clone', '--', repo, destination]);
    assert.equal(call.opts.shell, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
