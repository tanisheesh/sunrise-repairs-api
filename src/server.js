import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createHandler } from './app.js';
import { openDatabase } from './db.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/sunrise.db', import.meta.url));

const db = openDatabase(dbPath);
const server = http.createServer(createHandler(db));

server.listen(port, host, () => {
  const address = server.address();
  console.log(`Sunrise Repairs API listening on http://${host}:${address.port}`);
  console.log(`Database: ${dbPath}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, shutting down.`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
