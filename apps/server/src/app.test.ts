// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';

vi.mock('./db/client.js', () => ({ db: {} }));
vi.mock('./lib/redis.js', () => ({ redis: {} }));

process.env.AUTH_ADMIN_JWT_SECRET = `${'a'.repeat(32)}-admin`;
process.env.AUTH_CLIENT_JWT_SECRET = `${'b'.repeat(32)}-client`;

const { default: app } = await import('./app.js');

describe('unknown route handling', () => {
  it.each(['/api/unknown', '/unknown'])(
    'returns the unified JSON error shape for %s',
    async (path) => {
      const response = await app.request(path);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        code: 404,
        data: null,
        message: '接口不存在',
      });
    },
  );
});
