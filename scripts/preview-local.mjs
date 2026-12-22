import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/worker.js';
import { localDB } from '../test-support/local-db.js';

const port = Number(process.argv[2] || 8794);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use a local port from 1024 to 65535.');
const address = '127.0.0.1';
const origin = `http://${address}:${port}`;
const staticRoot = fileURLToPath(new URL('../public/', import.meta.url));
const database = localDB();
const types = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };

const preview = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, origin);
    if (url.origin !== origin) { response.writeHead(400).end(); return; }
    const staticFile = path.resolve(staticRoot, '.' + url.pathname);
    const media = types[path.extname(staticFile)];
    if (media && staticFile.startsWith(staticRoot) && ['HEAD', 'GET'].includes(request.method)) {
      const asset = await readFile(staticFile);
      response.writeHead(200, { 'Content-Type': media, 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : asset);
      return;
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (value != null) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    const parts = [];
    let size = 0;
    if (!['GET', 'HEAD'].includes(request.method)) for await (const part of request) {
      size += part.length;
      if (size > 8192) { response.writeHead(413).end(); return; }
      parts.push(part);
    }
    const current = new Request(url, { method: request.method, headers, body: parts.length ? Buffer.concat(parts) : undefined });
    const page = await worker.fetch(current, { ROOM_DB: database });
    response.writeHead(page.status, Object.fromEntries(page.headers));
    response.end(request.method === 'HEAD' ? undefined : Buffer.from(await page.arrayBuffer()));
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});

preview.listen(port, address, () => console.log(`젠페어 로컬 미리보기 ${origin}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => preview.close(() => database.sqlite.close()));
}
