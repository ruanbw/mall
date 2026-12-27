import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';

import { clientUserRoutes } from './client-users.js';
import { systemUserRoutes } from './users.js';

/** 后台「系统管理」接口，挂载在 /api/system */
const systemRoutes = new Hono<AppEnv>();

systemRoutes.route('/', systemUserRoutes);
systemRoutes.route('/', clientUserRoutes);

export { systemRoutes };
