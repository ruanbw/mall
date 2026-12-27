import { describe, expect, it } from 'vitest';

import { consumeFixedWindow } from './rate-limit.js';

function fakeRedis(results: number[]) {
  const calls: Array<{ args: unknown[]; key: string }> = [];
  return {
    calls,
    redis: {
      async eval(
        _script: string,
        _numKeys: number,
        key: string,
        ...args: unknown[]
      ) {
        calls.push({ args, key });
        return results.shift() ?? 0;
      },
    } as never,
  };
}

describe('consumeFixedWindow', () => {
  it('passes the window in seconds and allows counts at the limit', async () => {
    const { calls, redis } = fakeRedis([2, 3]);

    await expect(consumeFixedWindow(redis, 'rl:key', 3, 60)).resolves.toEqual({
      allowed: true,
      count: 2,
    });
    await expect(consumeFixedWindow(redis, 'rl:key', 3, 60)).resolves.toEqual({
      allowed: true,
      count: 3,
    });
    expect(calls).toEqual([
      { args: ['60'], key: 'rl:key' },
      { args: ['60'], key: 'rl:key' },
    ]);
  });

  it('rejects counts above the limit', async () => {
    const { redis } = fakeRedis([4]);
    await expect(consumeFixedWindow(redis, 'rl:key', 3, 60)).resolves.toEqual({
      allowed: false,
      count: 4,
    });
  });
});
