import { sign } from 'hono/jwt';
import { beforeAll, describe, expect, it } from 'vitest';

const ADMIN_SECRET = 'test-admin-jwt-secret-0123456789abcdef0123456789';
const CLIENT_SECRET = 'test-client-jwt-secret-0123456789abcdef0123456789';

type JwtModule = typeof import('./jwt.js');
let jwt: JwtModule;

beforeAll(async () => {
  process.env.AUTH_ADMIN_JWT_SECRET = ADMIN_SECRET;
  process.env.AUTH_CLIENT_JWT_SECRET = CLIENT_SECRET;
  process.env.AUTH_ADMIN_ACCESS_TTL = '60';
  process.env.AUTH_CLIENT_ACCESS_TTL = '120';
  jwt = await import('./jwt.js');
});

describe('access token', () => {
  it('signs and verifies within the same realm', async () => {
    const token = await jwt.signAccessToken('admin', 'user-1', 3);
    const payload = await jwt.verifyAccessToken('admin', token);
    expect(payload).not.toBeNull();
    expect(payload?.sub).toBe('user-1');
    expect(payload?.typ).toBe('admin');
    expect(payload?.ver).toBe(3);
    expect((payload?.exp ?? 0) - (payload?.iat ?? 0)).toBe(60);

    const clientToken = await jwt.signAccessToken('client', 'user-2', 0);
    const clientPayload = await jwt.verifyAccessToken('client', clientToken);
    expect((clientPayload?.exp ?? 0) - (clientPayload?.iat ?? 0)).toBe(120);
  });

  it('rejects tokens from the other realm', async () => {
    const adminToken = await jwt.signAccessToken('admin', 'user-1', 0);
    const clientToken = await jwt.signAccessToken('client', 'user-2', 0);
    await expect(
      jwt.verifyAccessToken('client', adminToken),
    ).resolves.toBeNull();
    await expect(
      jwt.verifyAccessToken('admin', clientToken),
    ).resolves.toBeNull();
  });

  it('rejects tampered and expired tokens', async () => {
    const token = await jwt.signAccessToken('admin', 'user-1', 0);
    const [header, payload, signature] = token.split('.');
    const tampered = `${header}.${payload}.${signature?.slice(0, -2)}AA`;
    await expect(jwt.verifyAccessToken('admin', tampered)).resolves.toBeNull();
    await expect(
      jwt.verifyAccessToken('admin', 'not-a-jwt'),
    ).resolves.toBeNull();

    const now = Math.floor(Date.now() / 1000);
    const expired = await sign(
      { sub: 'user-1', typ: 'admin', ver: 0, iat: now - 120, exp: now - 60 },
      ADMIN_SECRET,
      'HS256',
    );
    await expect(jwt.verifyAccessToken('admin', expired)).resolves.toBeNull();
  });
});
