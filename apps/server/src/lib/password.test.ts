import { describe, expect, it } from 'vitest';

import { hashPassword, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies the correct password', async () => {
    const hash = await hashPassword('S3cret-password!');
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    await expect(verifyPassword('S3cret-password!', hash)).resolves.toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('right-password');
    await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
  });

  it('uses a random salt for the same password', async () => {
    const first = await hashPassword('same-password');
    const second = await hashPassword('same-password');
    expect(first).not.toBe(second);
    await expect(verifyPassword('same-password', second)).resolves.toBe(true);
  });

  it('returns false for malformed or tampered hashes', async () => {
    expect(await verifyPassword('x', '')).toBe(false);
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$bad$8$1$c2FsdA$aGFzaA')).toBe(
      false,
    );
    const hash = await hashPassword('tampered-password');
    const tampered = `${hash.slice(0, -2)}AA`;
    await expect(verifyPassword('tampered-password', tampered)).resolves.toBe(
      false,
    );
  });
});
