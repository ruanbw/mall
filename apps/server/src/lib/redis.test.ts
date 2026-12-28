import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ClosableRedis } from './redis.js';

let closeRedisClient: (client: ClosableRedis) => Promise<void>;

beforeAll(async () => {
  vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:6399');
  ({ closeRedisClient } = await import('./redis.js'));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function createFakeClient(
  status: string,
  quitImpl: () => Promise<unknown>,
): ClosableRedis & {
  disconnect: ReturnType<typeof vi.fn>;
  quit: ReturnType<typeof vi.fn>;
} {
  return {
    disconnect: vi.fn(),
    quit: vi.fn(quitImpl),
    status,
  };
}

describe('closeRedisClient', () => {
  it('disconnects without QUIT when the client never connected', async () => {
    const client = createFakeClient('wait', async () => 'OK');

    await closeRedisClient(client);

    expect(client.quit).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it('disconnects without QUIT when the client already ended', async () => {
    const client = createFakeClient('end', async () => 'OK');

    await closeRedisClient(client);

    expect(client.quit).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledOnce();
  });

  it('sends QUIT and waits when the client is ready', async () => {
    let releaseQuit: (() => void) | undefined;
    const client = createFakeClient(
      'ready',
      () =>
        new Promise((resolve) => {
          releaseQuit = () => resolve('OK');
        }),
    );

    let settled = false;
    const closing = closeRedisClient(client).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(client.quit).toHaveBeenCalledOnce();
    expect(settled).toBe(false);

    releaseQuit?.();
    await closing;

    expect(settled).toBe(true);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects when QUIT rejects during reconnect', async () => {
    const client = createFakeClient('reconnecting', async () => {
      throw new Error('Reached the max retries per request limit');
    });

    await expect(closeRedisClient(client)).resolves.toBeUndefined();

    expect(client.quit).toHaveBeenCalledOnce();
    expect(client.disconnect).toHaveBeenCalledOnce();
  });
});
