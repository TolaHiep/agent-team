// CLI Tailscale giả: node tailscale.mjs <tệp trạng thái> <argv thật>.
// Tệp trạng thái: { status, serve, raw, down, behavior }. Phiên foreground nằm ở <tệp>.sessions/<pid>.json và mất khi
// tiến trình chết, giống daemon thật bỏ phiên khi CLI ngắt kết nối. Mọi lệnh được ghi vào <tệp>.log.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const note = (file, args) => appendFileSync(file + '.log', JSON.stringify(args) + '\n');
// Câu trả lời của hai lệnh hỏi trạng thái; undefined cho lệnh khác hoặc khi daemon tắt. Test gọi thẳng hàm này để khỏi mở một
// tiến trình cho mỗi câu hỏi; lệnh serve và mọi lỗi vẫn chạy qua tiến trình thật.
export function answer(file, args) {
  const state = JSON.parse(readFileSync(file, 'utf8')), sessions = file + '.sessions', command = args.join(' ');
  if (state.down || !['status --json', 'serve status --json'].includes(command)) return;
  note(file, args);
  if (command === 'status --json') return JSON.stringify(state.status);
  const foreground = { ...state.serve.Foreground };
  for (const name of existsSync(sessions) ? readdirSync(sessions) : [])
    if (alive(Number.parseInt(name, 10))) foreground['session-' + name] = JSON.parse(readFileSync(join(sessions, name), 'utf8'));
  return state.raw ?? JSON.stringify({ ...state.serve, ...(Object.keys(foreground).length ? { Foreground: foreground } : {}) });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(...process.argv.slice(2));
function main(file, ...args) {
  const said = answer(file, args);
  if (said !== undefined) return process.stdout.write(said);
  note(file, args);
  const state = JSON.parse(readFileSync(file, 'utf8')), sessions = file + '.sessions', command = args.join(' ');
  const serve = /^serve --https=(\d+) (http:\/\/\S+)$/.exec(command);

  if (state.down) {
    process.stderr.write('failed to connect to local Tailscale service; is Tailscale running?\n');
    process.exit(1);
  } else if (serve) {
    if (state.behavior === 'exit') process.exit(1);
    const [, port, target] = serve;
    const host = `${state.status.Self.DNSName.replace(/\.$/, '')}:${port}`;
    const config = { TCP: { [port]: { HTTPS: true } }, Web: { [host]: { Handlers: { '/': { Proxy: target } } } } };
    if (state.behavior === 'funnel') config.AllowFunnel = { [host]: true };
    if (state.behavior === 'touch-others') writeFileSync(file, JSON.stringify({ ...state, serve: {} }));
    if (state.behavior !== 'silent') {
      mkdirSync(sessions, { recursive: true });
      writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify(config));
    }
    setInterval(() => {}, 1000);
  } else {
    process.stderr.write('unexpected command\n');
    process.exit(64);
  }
}
