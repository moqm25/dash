import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequestHandler } from '../src/worker.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const rawPort = process.env.PORT || '4173';
if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) throw new Error('PORT must be a number from 1 to 65535.');
const port = Number(rawPort);
const host = '127.0.0.1';
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
const handleRequest = createRequestHandler({
  async getAsset(path) {
    const file = resolve(publicDir, `.${path}`);
    if (!file.startsWith(resolve(publicDir) + sep)) return null;
    try {
      if (!(await stat(file)).isFile()) return null;
      const body = await readFile(file);
      return {
        body,
        encoding: 'bytes',
        type: types[extname(file).toLowerCase()] || 'application/octet-stream',
        etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 24)}"`,
      };
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    }
  },
});

const server = createServer(async (incoming, outgoing) => {
  try {
    if (!incoming.url?.startsWith('/')) {
      outgoing.writeHead(400, { 'Content-Type': 'text/plain' });
      outgoing.end('Invalid request URL.');
      return;
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    const request = new Request(`http://${host}:${port}${incoming.url}`, { method: incoming.method, headers });
    const response = await handleRequest(request);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Request failed:', error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    outgoing.end('The local server could not complete this request. See terminal output for details.');
  }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Start with PORT=4174 npm run dev to use another port.` : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log(`Eisenhower commute is running at http://${host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
