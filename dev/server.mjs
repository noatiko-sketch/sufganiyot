import { createServer as createHttpServer } from 'node:http';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from './worker.mjs';

const appPath = fileURLToPath(new URL('.', import.meta.url));
const sitePath = resolve(appPath, '..');
const defaultDatabase = resolve(appPath, 'data/game.sqlite');
const maxRequestBytes = 300_000;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/main.js', ['main.js', 'text/javascript; charset=utf-8']],
  ['/api.js', ['api.js', 'text/javascript; charset=utf-8']],
  ['/config.js', ['dev/config.js', 'text/javascript; charset=utf-8']],
  ['/profile-transfer.js', ['profile-transfer.js', 'text/javascript; charset=utf-8']],
  ['/analytics.js', ['analytics.js', 'text/javascript; charset=utf-8']],
  ['/dialogs.js', ['dialogs.js', 'text/javascript; charset=utf-8']],
  ['/assets/donut-avatars.png', ['assets/donut-avatars.png', 'image/png']],
  ['/assets/sufganiyah.webp', ['assets/sufganiyah.webp', 'image/webp']],
  ['/assets/levivot.webp', ['assets/levivot.webp', 'image/webp']],
  ['/assets/share.jpg', ['assets/share.jpg', 'image/jpeg']],
  ['/assets/share-cool.jpg', ['assets/share-cool.jpg', 'image/jpeg']],
  ['/assets/donuts12.webp', ['assets/donuts12.webp', 'image/webp']]
]);

function withTransaction(database, callback) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function migrate(database) {
  const directory = resolve(appPath, 'migrations');
  database.exec('CREATE TABLE IF NOT EXISTS app_migrations (name TEXT PRIMARY KEY)');
  const seen = database.prepare('SELECT 1 FROM app_migrations WHERE name = ?');
  const record = database.prepare('INSERT INTO app_migrations (name) VALUES (?)');

  for (const name of readdirSync(directory).filter((file) => file.endsWith('.sql')).sort()) {
    withTransaction(database, () => {
      if (seen.get(name)) return;
      database.exec(readFileSync(resolve(directory, name), 'utf8'));
      record.run(name);
    });
  }
}

function d1Adapter(database) {
  function prepare(sql, params = []) {
    const statement = database.prepare(sql);
    const read = () => ({ success: true, results: statement.all(...params) });
    const write = () => {
      const result = statement.run(...params);
      return { success: true, results: [], meta: { changes: result.changes } };
    };

    return {
      bind: (...values) => prepare(sql, values),
      all: read,
      run: write,
      first(column) {
        const row = statement.get(...params);
        return column === undefined ? row ?? null : row?.[column] ?? null;
      },
      execute() {
        return statement.columns().length ? read() : write();
      }
    };
  }

  return {
    prepare,
    batch: (statements) => withTransaction(database, () => statements.map((statement) => statement.execute()))
  };
}

function readBody(request) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxRequestBytes) {
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolveBody(size > maxRequestBytes ? null : Buffer.concat(chunks, size)));
    request.on('error', reject);
  });
}

function sendJson(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ message }));
}

async function route(request, response, env) {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const method = request.method;
    const acceptsBody = method !== 'GET' && method !== 'HEAD';
    const body = acceptsBody ? await readBody(request) : undefined;
    if (body === null) {
      sendJson(response, 413, 'request_too_large');
      return;
    }
    const result = await handleApi(new Request(url, { method, headers: request.headers, body }), env);
    const data = Buffer.from(await result.arrayBuffer());
    response.writeHead(result.status, Object.fromEntries(result.headers.entries()));
    response.end(data);
    return;
  }

  const asset = assets.get(url.pathname);
  if (!asset || (request.method !== 'GET' && request.method !== 'HEAD')) {
    sendJson(response, 404, 'not_found');
    return;
  }

  const [file, mime] = asset;
  const data = readFileSync(resolve(sitePath, file));
  response.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': data.byteLength,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(request.method === 'HEAD' ? undefined : data);
}

export function createServer({ dbPath = process.env.DB_PATH || defaultDatabase } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const database = new DatabaseSync(dbPath);
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    migrate(database);
  } catch (error) {
    database.close();
    throw error;
  }

  const env = { DB: d1Adapter(database) };
  const server = createHttpServer((request, response) => {
    route(request, response, env).catch((error) => {
      console.error(error);
      if (response.headersSent) response.destroy();
      else sendJson(response, 500, 'server_error');
    });
  });
  server.once('close', () => database.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`Serving on http://${host}:${server.address().port}`);
  });
}
