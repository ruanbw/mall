// @vitest-environment node
import { Buffer } from 'node:buffer';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { DEV_FS_SECRET, readStorageConfig } from './config.js';
import {
  isNotExpired,
  signFsRead,
  signFsUpload,
  verifyFsSignature,
} from './fs-sign.js';
import { FsStorage } from './fs.js';
import {
  buildObjectKey,
  isSafeObjectKey,
  isUploadScene,
  validateUploadMeta,
  verifyUploadedObject,
} from './policy.js';

const SECRET = 'test-secret-0123456789abcdefghijklmnop';

describe('storage policy', () => {
  it('accepts only safe object keys', () => {
    expect(isSafeObjectKey('public/products/abc.jpg')).toBe(true);
    expect(isSafeObjectKey('public/brands/a_b-c.webp')).toBe(true);
    expect(isSafeObjectKey('/public/products/abc.jpg')).toBe(false);
    expect(isSafeObjectKey('public/../secret.jpg')).toBe(false);
    expect(isSafeObjectKey('public//abc.jpg')).toBe(false);
    expect(isSafeObjectKey('')).toBe(false);
  });

  it('builds object keys by server-side scene', () => {
    const key = buildObjectKey('product', 'image/jpeg');
    expect(key).toMatch(/^public\/products\/[0-9a-f-]+\.jpg$/);
    expect(buildObjectKey('brand', 'image/avif')).toMatch(
      /^public\/brands\/[0-9a-f-]+\.avif$/,
    );
    expect(buildObjectKey('sku', 'image/png')).toMatch(/\.png$/);
  });

  it('validates upload meta by scene', () => {
    expect(isUploadScene('product')).toBe(true);
    expect(isUploadScene('__proto__')).toBe(false);
    expect(
      validateUploadMeta({
        scene: 'brand',
        contentType: 'image/webp',
        size: 1024,
      }),
    ).toBeNull();
    expect(
      validateUploadMeta({
        scene: 'brand',
        contentType: 'image/svg+xml',
        size: 1024,
      }),
    ).toContain('不支持的图片类型');
    expect(
      validateUploadMeta({
        scene: 'brand',
        contentType: 'image/png',
        size: 3 * 1024 * 1024,
      }),
    ).toContain('2MB');
    expect(
      validateUploadMeta({
        scene: 'product',
        contentType: 'image/png',
        size: 0,
      }),
    ).toContain('文件大小不合法');
  });
});

describe('fs signature', () => {
  it('signs upload payload bound to length and contentType', () => {
    const input = {
      key: 'public/products/a.jpg',
      expiresAt: 2_000_000_000,
      contentType: 'image/jpeg',
      contentLength: 123,
    };
    const signature = signFsUpload(SECRET, input);
    expect(verifyFsSignature(signature, signature)).toBe(true);
    expect(
      verifyFsSignature(
        signFsUpload(SECRET, { ...input, contentLength: 124 }),
        signature,
      ),
    ).toBe(false);
    expect(
      verifyFsSignature(
        signFsUpload(SECRET, { ...input, contentType: 'image/png' }),
        signature,
      ),
    ).toBe(false);
    expect(verifyFsSignature('not-hex', signature)).toBe(false);
  });

  it('checks expiry in seconds', () => {
    const now = 1_700_000_000_000;
    expect(isNotExpired(now / 1000 + 5, now)).toBe(true);
    expect(isNotExpired(now / 1000 - 1, now)).toBe(false);
    expect(isNotExpired(Number.NaN, now)).toBe(false);
    expect(typeof signFsRead(SECRET, 'public/products/a.jpg', 1)).toBe(
      'string',
    );
  });
});

describe('fsStorage', () => {
  let root: string;
  let storage: FsStorage;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'mall-fs-storage-'));
    storage = new FsStorage({
      fsRoot: root,
      fsSecret: SECRET,
      presignTtl: 300,
      publicBaseUrl: '/api/storage/fs',
    });
  });

  it('puts, heads, lists, reads and deletes objects', async () => {
    const key = 'public/products/test.jpg';
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await storage.putObject(key, bytes, { contentType: 'image/jpeg' });

    const meta = await storage.headObject(key);
    expect(meta?.size).toBe(4);
    expect(meta?.contentType).toBe('image/jpeg');
    expect(await storage.headObject('public/products/missing.jpg')).toBeNull();

    await storage.putObject('public/brands/logo.png', bytes, {
      contentType: 'image/png',
    });
    const listed = await storage.listObjects('public/');
    expect(listed.map((item) => item.key)).toEqual([
      'public/brands/logo.png',
      'public/products/test.jpg',
    ]);

    const stream = await storage.openReadStream(key);
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    if (stream) {
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
    }
    expect([...Buffer.concat(chunks)]).toEqual([1, 2, 3, 4]);

    expect(await storage.getUrl(key)).toBe(`/api/storage/fs/${key}`);
    await storage.deleteObject(key);
    expect(await storage.headObject(key)).toBeNull();
    await storage.deleteObjects(['public/brands/logo.png', 'missing']);
    expect(await storage.listObjects('public/')).toEqual([]);
  });

  it('rejects path traversal in all operations', async () => {
    expect(await storage.headObject('public/../../etc/passwd')).toBeNull();
    expect(await storage.openReadStream('public/../../etc/passwd')).toBeNull();
    await expect(
      storage.putObject('../outside.jpg', new Uint8Array([1]), {
        contentType: 'image/jpeg',
      }),
    ).rejects.toThrow('invalid object key');
    await expect(
      storage.createUploadTicket('../x.jpg', {
        contentType: 'image/jpeg',
        contentLength: 1,
      }),
    ).rejects.toThrow('invalid object key');
    expect(root).not.toBe('');
  });

  it('creates a signed upload ticket that matches the upload payload', async () => {
    const key = 'public/products/ticket.jpg';
    const ticket = await storage.createUploadTicket(key, {
      contentType: 'image/jpeg',
      contentLength: 4,
      expiresIn: 60,
    });
    expect(ticket.method).toBe('PUT');
    expect(ticket.headers).toEqual({ 'Content-Type': 'image/jpeg' });
    const url = new URL(ticket.uploadUrl, 'http://localhost');
    expect(url.pathname).toBe('/api/storage/fs/upload');
    expect(url.searchParams.get('key')).toBe(key);
    expect(url.searchParams.get('len')).toBe('4');
    expect(url.searchParams.get('ct')).toBe('image/jpeg');
    const expiresAt = Number(url.searchParams.get('exp'));
    const expected = signFsUpload(SECRET, {
      key,
      expiresAt,
      contentType: 'image/jpeg',
      contentLength: 4,
    });
    expect(verifyFsSignature(expected, url.searchParams.get('sig') ?? '')).toBe(
      true,
    );
  });

  it('verifies uploaded objects against scene rules', async () => {
    const key = 'public/products/ok.jpg';
    await storage.putObject(key, new Uint8Array([1, 2]), {
      contentType: 'image/jpeg',
    });
    const meta = await verifyUploadedObject(storage, key, ['product']);
    expect(meta.size).toBe(2);

    await expect(
      verifyUploadedObject(storage, 'public/products/missing.jpg', ['product']),
    ).rejects.toThrow('对象不存在');
    await expect(verifyUploadedObject(storage, key, ['brand'])).rejects.toThrow(
      '上传场景不匹配',
    );
    await expect(
      verifyUploadedObject(storage, 'public/contracts/a.pdf', ['product']),
    ).rejects.toThrow('对象 key 与上传场景不匹配');
    await expect(
      verifyUploadedObject(storage, 'public/products/missing.jpg', ['product']),
    ).rejects.toThrow('对象不存在');
  });
});

describe('readStorageConfig', () => {
  it('defaults to fs driver and validates s3 driver requirements', () => {
    const fsConfig = readStorageConfig({});
    expect(fsConfig.driver).toBe('fs');
    expect(fsConfig.driver === 'fs' && fsConfig.fsSecret).toBe(DEV_FS_SECRET);

    expect(() => readStorageConfig({ STORAGE_DRIVER: 's3' })).toThrow(
      'STORAGE_S3_ACCESS_KEY_ID is not set',
    );
    const s3Config = readStorageConfig({
      STORAGE_DRIVER: 's3',
      STORAGE_S3_ACCESS_KEY_ID: 'ak',
      STORAGE_S3_SECRET_ACCESS_KEY: 'sk',
      STORAGE_S3_PUBLIC_ENDPOINT: 'http://localhost:9000/',
    });
    expect(s3Config.driver).toBe('s3');
    if (s3Config.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(s3Config.bucket).toBe('mall');
    expect(s3Config.publicBaseUrl).toBe('http://localhost:9000/mall');
    expect(s3Config.endpoint).toBe('http://127.0.0.1:9000');
    expect(() => readStorageConfig({ STORAGE_DRIVER: 'unknown' })).toThrow(
      'Unsupported STORAGE_DRIVER',
    );
    expect(() =>
      readStorageConfig({ NODE_ENV: 'production', STORAGE_DRIVER: 'fs' }),
    ).toThrow('STORAGE_FS_SECRET');
  });
});
