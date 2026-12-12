import { startGameServer } from './net/ws-server.js';

const port = Number(process.env['PORT'] ?? '3001');
const host = process.env['HOST'] ?? '127.0.0.1';
const rawOrigins = process.env['ALLOWED_ORIGINS'] ?? '';
const allowedOrigins = rawOrigins
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item.length > 0);

const server = await startGameServer({
  port,
  host,
  allowedOrigins,
});

console.log(`Web FPS server listening on ${server.url}`);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
