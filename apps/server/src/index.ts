import process from 'node:process';

import { serve } from '@hono/node-server';

import app from './app.js';
import { closeDb } from './db/client.js';
import { closeServer } from './lib/http-server.js';
import { closeRedis } from './lib/redis.js';

const port = Number(process.env.PORT) || 8080;

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`);
  },
);

let isShuttingDown = false;

const shutdown = async (signal: string) => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`Received ${signal}, shutting down...`);
  await closeServer(server);
  await Promise.allSettled([closeDb(), closeRedis()]);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
