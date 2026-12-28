// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { closeServer } from './http-server.js';

describe('closeServer', () => {
  it('waits for the server close callback before resolving', async () => {
    let finish: (error?: Error) => void = () => undefined;
    const server = {
      close: (callback: (error?: Error) => void) => {
        finish = callback;
      },
    };

    let resolved = false;
    const closing = closeServer(server).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    finish();
    await closing;
    expect(resolved).toBe(true);
  });

  it('resolves when the server close reports an error', async () => {
    const server = {
      close: (callback: (error?: Error) => void) => {
        callback(new Error('server not running'));
      },
    };

    await expect(closeServer(server)).resolves.toBeUndefined();
  });
});
