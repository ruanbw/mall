// @vitest-environment node

import { afterAll, describe, expect, it, vi } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:1/test';

const { closeDb, pool } = await import('./client.js');

afterAll(async () => {
  await closeDb();
});

describe('postgres pool error handling', () => {
  it('handles idle client errors instead of crashing the process', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(pool.listenerCount('error')).toBeGreaterThan(0);
      expect(() => pool.emit('error', new Error('connection terminated'))).not.toThrow();
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
