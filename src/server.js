import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { loadConfig } from './config.js';
import { SqliteDriver } from './db/sqlite-driver.js';
import { migrate } from './db/migrate.js';
import { createApp } from './http/app.js';
import { seed } from './seed.js';

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(here, '..', 'docs');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const config = loadConfig();
const driver = new SqliteDriver(process.env.DATABASE_PATH || 'data/earnhub.db');
await migrate(driver);
await seed({ db: driver, config, quiet: true });

const app = createApp({ config, db: driver });

async function serveStatic(pathname, res) {
  const rel = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return true;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'content-type': TYPES[extname(filePath)] || 'application/octet-stream' });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (!url.pathname.startsWith('/api/')) {
    const served = await serveStatic(url.pathname, res);
    if (served) return;
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }

  const request = new Request(url, {
    method: req.method,
    headers,
    body: body.length && !['GET', 'HEAD'].includes(req.method) ? body : undefined,
  });

  const response = await app.fetch(request);
  res.statusCode = response.status;
  for (const [key, value] of response.headers) {
    if (key === 'set-cookie') continue;
    res.setHeader(key, value);
  }
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
});

const port = Number(process.env.PORT || 8787);
server.listen(port, () => {
  console.log(`EarnHub API + app listening on http://localhost:${port}`);
  console.log(`Allowed client origins: ${config.allowedOrigins.join(', ')}`);
});
