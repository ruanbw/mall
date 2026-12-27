import { Hono } from 'hono';

import { healthRoutes } from './routes/health.js';

const app = new Hono();

app.get('/', (c) => c.text('Hello Hono!'));

const api = new Hono();

api.route('/health', healthRoutes);

app.route('/api', api);

export default app;
