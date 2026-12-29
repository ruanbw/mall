// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  DEV_DEFAULT_SEED_PASSWORD,
  MAX_SEED_PASSWORD_LENGTH,
  MAX_SEED_USERNAME_LENGTH,
  MIN_SEED_PASSWORD_LENGTH,
  resolveSeedConfig,
  validateSeedPassword,
} from './seed-config.js';

describe('resolveSeedConfig outside production', () => {
  it('falls back to the development default admin and creates no client user by default', () => {
    const config = resolveSeedConfig({ NODE_ENV: 'development' });
    expect(config.admin).toEqual({
      password: DEV_DEFAULT_SEED_PASSWORD,
      username: 'admin',
    });
    expect(config.client).toBeNull();
  });

  it('keeps explicit values and trims usernames in development', () => {
    const config = resolveSeedConfig({
      NODE_ENV: 'development',
      SEED_ADMIN_PASSWORD: 'dev-password',
      SEED_ADMIN_USERNAME: '  root  ',
      SEED_CLIENT_PASSWORD: 'client-password',
      SEED_CLIENT_USERNAME: '  demo  ',
    });
    expect(config.admin).toEqual({
      password: 'dev-password',
      username: 'root',
    });
    expect(config.client).toEqual({
      password: 'client-password',
      username: 'demo',
    });
  });

  it('falls back to the development default for the client when only the username is set', () => {
    const config = resolveSeedConfig({
      NODE_ENV: 'development',
      SEED_CLIENT_USERNAME: 'demo',
    });
    expect(config.client).toEqual({
      password: DEV_DEFAULT_SEED_PASSWORD,
      username: 'demo',
    });
  });

  it('rejects explicit passwords longer than the login limit', () => {
    const overlong = 'x'.repeat(MAX_SEED_PASSWORD_LENGTH + 1);
    expect(() =>
      resolveSeedConfig({
        NODE_ENV: 'development',
        SEED_ADMIN_PASSWORD: overlong,
      }),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
    expect(() =>
      resolveSeedConfig({
        NODE_ENV: 'development',
        SEED_CLIENT_PASSWORD: overlong,
        SEED_CLIENT_USERNAME: 'demo',
      }),
    ).toThrow(/SEED_CLIENT_PASSWORD/);
    const atLimit = 'x'.repeat(MAX_SEED_PASSWORD_LENGTH);
    expect(validateSeedPassword('SEED_ADMIN_PASSWORD', atLimit, false)).toBe(
      atLimit,
    );
  });

  it('rejects usernames longer than the database and login limit', () => {
    const overlong = 'u'.repeat(MAX_SEED_USERNAME_LENGTH + 1);
    expect(() =>
      resolveSeedConfig({
        NODE_ENV: 'development',
        SEED_ADMIN_USERNAME: overlong,
      }),
    ).toThrow(/SEED_ADMIN_USERNAME/);
    expect(() =>
      resolveSeedConfig({
        NODE_ENV: 'development',
        SEED_CLIENT_USERNAME: overlong,
      }),
    ).toThrow(/SEED_CLIENT_USERNAME/);

    const atLimit = 'u'.repeat(MAX_SEED_USERNAME_LENGTH);
    const config = resolveSeedConfig({
      NODE_ENV: 'development',
      SEED_ADMIN_USERNAME: atLimit,
      SEED_CLIENT_USERNAME: atLimit,
    });
    expect(config.admin.username).toBe(atLimit);
    expect(config.client?.username).toBe(atLimit);
  });
});

describe('resolveSeedConfig in production', () => {
  const strongPassword = 'correct-horse-battery-staple';

  it('requires an explicit admin password', () => {
    expect(() => resolveSeedConfig({ NODE_ENV: 'production' })).toThrow(
      /SEED_ADMIN_PASSWORD/,
    );
    expect(() =>
      resolveSeedConfig({ NODE_ENV: 'production', SEED_ADMIN_PASSWORD: '' }),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('rejects short, whitespace-only and repository-default admin passwords', () => {
    for (const password of [
      'short',
      '       ',
      DEV_DEFAULT_SEED_PASSWORD,
      ` ${DEV_DEFAULT_SEED_PASSWORD} `,
    ]) {
      expect(() =>
        resolveSeedConfig({
          NODE_ENV: 'production',
          SEED_ADMIN_PASSWORD: password,
        }),
      ).toThrow(/SEED_ADMIN_PASSWORD/);
    }
  });

  it('rejects passwords longer than the login limit', () => {
    const overlong = 'x'.repeat(MAX_SEED_PASSWORD_LENGTH + 1);
    expect(() =>
      validateSeedPassword('SEED_ADMIN_PASSWORD', overlong, true),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
    const atLimit = 'x'.repeat(MAX_SEED_PASSWORD_LENGTH);
    expect(validateSeedPassword('SEED_ADMIN_PASSWORD', atLimit, true)).toBe(
      atLimit,
    );
    expect(() =>
      resolveSeedConfig({
        NODE_ENV: 'production',
        SEED_ADMIN_PASSWORD: strongPassword,
        SEED_CLIENT_PASSWORD: overlong,
        SEED_CLIENT_USERNAME: 'demo',
      }),
    ).toThrow(/SEED_CLIENT_PASSWORD/);
  });

  it('does not leak the password value in error messages', () => {
    const attempt = (password: string) => {
      try {
        validateSeedPassword('SEED_ADMIN_PASSWORD', password, true);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    };
    for (const password of [
      'short',
      DEV_DEFAULT_SEED_PASSWORD,
      'x'.repeat(MIN_SEED_PASSWORD_LENGTH - 1),
      `overlong-${'x'.repeat(MAX_SEED_PASSWORD_LENGTH)}`,
    ]) {
      const message = attempt(password);
      expect(message).not.toBeNull();
      expect(message).not.toContain(DEV_DEFAULT_SEED_PASSWORD);
      expect(message).not.toContain(password);
    }
  });

  it('accepts an explicit strong admin password and ignores the dev opt-in flag', () => {
    const config = resolveSeedConfig({
      ALLOW_INSECURE_DEV_SECRETS: 'true',
      NODE_ENV: 'production',
      SEED_ADMIN_PASSWORD: strongPassword,
    });
    expect(config.admin.password).toBe(strongPassword);
    expect(config.client).toBeNull();
    expect(() =>
      resolveSeedConfig({
        ALLOW_INSECURE_DEV_SECRETS: 'true',
        NODE_ENV: 'production',
        SEED_ADMIN_PASSWORD: DEV_DEFAULT_SEED_PASSWORD,
      }),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('requires a strong client password only when SEED_CLIENT_USERNAME is set', () => {
    expect(
      resolveSeedConfig({
        NODE_ENV: 'production',
        SEED_ADMIN_PASSWORD: strongPassword,
      }).client,
    ).toBeNull();

    for (const password of [
      undefined,
      '',
      'short',
      DEV_DEFAULT_SEED_PASSWORD,
    ]) {
      expect(() =>
        resolveSeedConfig({
          NODE_ENV: 'production',
          SEED_ADMIN_PASSWORD: strongPassword,
          SEED_CLIENT_PASSWORD: password,
          SEED_CLIENT_USERNAME: 'demo',
        }),
      ).toThrow(/SEED_CLIENT_PASSWORD/);
    }

    const config = resolveSeedConfig({
      NODE_ENV: 'production',
      SEED_ADMIN_PASSWORD: strongPassword,
      SEED_CLIENT_PASSWORD: 'another-strong-password',
      SEED_CLIENT_USERNAME: 'demo',
    });
    expect(config.client).toEqual({
      password: 'another-strong-password',
      username: 'demo',
    });
  });
});
