import type { AppEnv } from '../types.js';

// @vitest-environment node
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Hono } from 'hono';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getStorage, resetStorageForTests } from '../lib/storage/index.js';

const SECRET = 'route-test-secret-0123456789abcdef';
const AUTH_ADMIN_SECRET = '{{SECRET_tgdos3pn}}';
const AUTH_CLIENT_SECRET = '{{SECRET_wxd5ldrs}}';

let storageRoutes: typeof import('./storage.js').storageRoutes;

function createApp() {
  const app = new Hono<AppEnv>();
  app.route('/api/storage', storageRoutes);
  return app;
}

describe('storageRoutes (fs driver)', () => {
  let root: string;
  const env = process.env;

  beforeAll(async () => {
    process.env = {
      ...process.env,
      AUTH_ADMIN_JWT_SECRET: AUTH_ADMIN_SECRET,
      AUTH_CLIENT_JWT_SECRET: AUTH_CLIENT_SECRET,
    };
    ({ storageRoutes } = await import('./storage.js'));
  });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'mall-storage-routes-'));
    process.env = {
      ...env,
      AUTH_ADMIN_JWT_SECRET: AUTH_ADMIN_SECRET,
      AUTH_CLIENT_JWT_SECRET: AUTH_CLIENT_SECRET,
      STORAGE_DRIVER: 'fs',
      STORAGE_FS_ROOT: root,
      STORAGE_FS_SECRET: SECRET,
    };
    resetStorageForTests();
  });

  afterEach(() => {
    process.env = env;
    resetStorageForTests();
  });

  async function ticketFor(key: string, contentType: string, length: number) {
    return getStorage().createUploadTicket(key, {
      contentType,
      contentLength: length,
      expiresIn: 60,
    });
  }

  it('uploads through the signed endpoint and serves public objects anonymously', async () => {
    const app = createApp();
    const key = 'public/products/route-test.jpg';
    const ticket = await ticketFor(key, 'image/jpeg', 3);
    const uploadUrl = new URL(ticket.uploadUrl, 'http://localhost');

    const uploadResponse = await app.request(
      `${uploadUrl.pathname}${uploadUrl.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(uploadResponse.status).toBe(200);
    const uploaded = (await uploadResponse.json()) as {
      data: { key: string; publicUrl: string };
    };
    expect(uploaded.data.key).toBe(key);
    expect(uploaded.data.publicUrl).toBe(`/api/storage/fs/${key}`);

    const readResponse = await app.request(`/api/storage/fs/${key}`);
    expect(readResponse.status).toBe(200);
    expect(readResponse.headers.get('content-type')).toBe('image/jpeg');
    expect(readResponse.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await readResponse.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    // 重复上传同一对象被拒绝（禁止覆盖）
    const secondUpload = await app.request(
      `${uploadUrl.pathname}${uploadUrl.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(secondUpload.status).toBe(409);
  });

  it('rejects mismatched content-type, mismatched length, tampered signature and expiry', async () => {
    const app = createApp();
    const key = 'public/products/route-bad.jpg';
    const ticket = await ticketFor(key, 'image/jpeg', 3);
    const url = new URL(ticket.uploadUrl, 'http://localhost');

    const wrongType = await app.request(`${url.pathname}${url.search}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(wrongType.status).toBe(400);

    const wrongLength = await app.request(`${url.pathname}${url.search}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2]),
    });
    expect(wrongLength.status).toBe(400);

    const tampered = new URL(url.toString());
    tampered.searchParams.set('len', '999');
    const tamperedResponse = await app.request(
      `${tampered.pathname}${tampered.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(tamperedResponse.status).toBe(403);

    const expiredTicket = await getStorage().createUploadTicket(
      'public/products/route-expired.jpg',
      { contentType: 'image/jpeg', contentLength: 3, expiresIn: -10 },
    );
    const expiredUrl = new URL(expiredTicket.uploadUrl, 'http://localhost');
    const expiredResponse = await app.request(
      `${expiredUrl.pathname}${expiredUrl.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(expiredResponse.status).toBe(403);
    expect(await getStorage().headObject(key)).toBeNull();
  });

  it('forbids anonymous access to non-public keys and path traversal', async () => {
    const app = createApp();
    await getStorage().putObject('private/report.txt', new Uint8Array([1]), {
      contentType: 'text/plain',
    });
    const privateResponse = await app.request(
      '/api/storage/fs/private/report.txt',
    );
    expect(privateResponse.status).toBe(403);

    // URL 规范化后仍可能带编码的 ../ 段进入路由，必须被 safe key 校验拦截
    const traversal = await app.request(
      '/api/storage/fs/public/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    );
    expect(traversal.status).toBe(400);
  });
});
