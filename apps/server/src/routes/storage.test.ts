import type { AppEnv } from '../types.js';

// @vitest-environment node
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Hono } from 'hono';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  FsObjectExistsError,
  FsStorage,
  getStorage,
  resetStorageForTests,
} from '../lib/storage/index.js';

const SECRET = 'route-test-secret-0123456789abcdef';
const AUTH_ADMIN_SECRET = 'storage-route-test-admin-jwt-secret-0123456789';
const AUTH_CLIENT_SECRET = 'storage-route-test-client-jwt-secret-9876543210';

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
        headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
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
    expect(readResponse.headers.get('content-length')).toBe('3');
    expect(readResponse.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(readResponse.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await readResponse.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );

    // 重复上传同一对象被拒绝（禁止覆盖）
    const secondUpload = await app.request(
      `${uploadUrl.pathname}${uploadUrl.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(secondUpload.status).toBe(409);
  });

  it('returns 409 when the object appears between the existence check and write', async () => {
    const app = createApp();
    const key = 'public/products/route-race.jpg';
    const ticket = await ticketFor(key, 'image/jpeg', 3);
    const uploadUrl = new URL(ticket.uploadUrl, 'http://localhost');
    const spy = vi
      .spyOn(FsStorage.prototype, 'putObject')
      .mockRejectedValueOnce(new FsObjectExistsError(key));
    try {
      const response = await app.request(
        `${uploadUrl.pathname}${uploadUrl.search}`,
        {
          method: 'PUT',
          headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
          body: new Uint8Array([1, 2, 3]),
        },
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: 409,
        message: '对象已存在',
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('rejects mismatched content-type, missing/chunked/mismatched Content-Length, tampered signature and expiry', async () => {
    const app = createApp();
    const key = 'public/products/route-bad.jpg';
    const ticket = await ticketFor(key, 'image/jpeg', 3);
    const url = new URL(ticket.uploadUrl, 'http://localhost');
    const uploadPath = `${url.pathname}${url.search}`;

    const wrongType = await app.request(uploadPath, {
      method: 'PUT',
      headers: { 'Content-Length': '3', 'Content-Type': 'image/png' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(wrongType.status).toBe(400);

    // 缺少 Content-Length（如 chunked 请求）必须在读取请求体前拒绝
    const missingLength = await app.request(uploadPath, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(missingLength.status).toBe(400);

    const chunked = await app.request(uploadPath, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/jpeg',
        'Transfer-Encoding': 'chunked',
      },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(chunked.status).toBe(400);

    const headerMismatch = await app.request(uploadPath, {
      method: 'PUT',
      headers: { 'Content-Length': '4', 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(headerMismatch.status).toBe(400);

    // 请求头与签名一致，但实际 body 比声明短/长：读到 body 后再核对一次
    const shortBody = await app.request(uploadPath, {
      method: 'PUT',
      headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2]),
    });
    expect(shortBody.status).toBe(400);

    const longBody = await app.request(uploadPath, {
      method: 'PUT',
      headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3, 4]),
    });
    expect(longBody.status).toBe(400);

    const tampered = new URL(url.toString());
    tampered.searchParams.set('len', '999');
    const tamperedResponse = await app.request(
      `${tampered.pathname}${tampered.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(tamperedResponse.status).toBe(403);

    // 非十进制数字参数（如十六进制）必须拒绝
    const nonDecimalLen = new URL(url.toString());
    nonDecimalLen.searchParams.set('len', '0x3');
    const nonDecimalResponse = await app.request(
      `${nonDecimalLen.pathname}${nonDecimalLen.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(nonDecimalResponse.status).toBe(400);

    const expiredTicket = await getStorage().createUploadTicket(
      'public/products/route-expired.jpg',
      { contentType: 'image/jpeg', contentLength: 3, expiresIn: -10 },
    );
    const expiredUrl = new URL(expiredTicket.uploadUrl, 'http://localhost');
    const expiredResponse = await app.request(
      `${expiredUrl.pathname}${expiredUrl.search}`,
      {
        method: 'PUT',
        headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([1, 2, 3]),
      },
    );
    expect(expiredResponse.status).toBe(403);
    expect(await getStorage().headObject(key)).toBeNull();
  });

  it('serves signed private reads with streaming headers and returns 404 for missing objects', async () => {
    const app = createApp();
    const key = 'private/report.txt';
    await getStorage().putObject(key, new Uint8Array([4, 5]), {
      contentType: 'text/plain',
    });
    const signedUrl = await getStorage().getUrl(key, { expiresIn: 60 });
    const response = await app.request(signedUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'application/octet-stream',
    );
    expect(response.headers.get('content-length')).toBe('2');
    expect(response.headers.get('cache-control')).toBe('private, max-age=0');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([4, 5]),
    );

    const missing = await app.request(
      '/api/storage/fs/public/products/missing.jpg',
    );
    expect(missing.status).toBe(404);
  });

  it('requires admin authentication for presign', async () => {
    const app = createApp();
    const response = await app.request('/api/storage/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: 'product',
        contentType: 'image/jpeg',
        size: 1024,
      }),
    });
    expect(response.status).toBe(401);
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
