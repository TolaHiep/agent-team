// Server tĩnh stdlib cho fixture: chỉ phục vụ file .html ngay trong thư mục này.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] ?? 4917);
http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname) || 'good.html';
  const file = path.join(dir, name);
  if (!name.endsWith('.html') || !fs.existsSync(file)) { res.writeHead(404).end('không có'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(file));
}).listen(port, '127.0.0.1');
