// @vitest-environment node
import type { ReadStream } from 'node:fs';

import type { ObjectStorage } from './types.js';

import { Buffer } from 'node:buffer';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  isNotExpired,
  signFsRead,
  signFsUpload,
  verifyFsSignature,
} from './fs-sign.js';
import { FsObjectExistsError, FsStorage } from './fs.js';
import {
  buildObjectKey,
  isSafeObjectKey,
  isUploadScene,
  validateUploadMeta,
  verifyUploadedObject,
} from './policy.js';

const fsHooks = vi.hoisted(() => ({
  onReaddir: undefined as ((dir: string) => void) | undefined,
  onStat: undefined as ((target: string) => Promise<void> | void) | undefined,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readdir: (async (...args: Parameters<typeof actual.readdir>) => {
      fsHooks.onReaddir?.(String(args[0]));
      return actual.readdir(...args);
    }) as typeof actual.readdir,
    stat: (async (...args: Parameters<typeof actual.stat>) => {
      await fsHooks.onStat?.(String(args[0]));
      return actual.stat(...args);
    }) as typeof actual.stat,
  };
});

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

  it('skips files that disappear between readdir and stat and prunes unrelated directories', async () => {
    const isolatedRoot = await mkdtemp(path.join(tmpdir(), 'mall-fs-walk-'));
    const isolated = new FsStorage({
      fsRoot: isolatedRoot,
      fsSecret: SECRET,
      presignTtl: 300,
      publicBaseUrl: '/api/storage/fs',
    });
    const bytes = new Uint8Array([1, 2]);
    await isolated.putObject('public/products/keep.jpg', bytes, {
      contentType: 'image/jpeg',
    });
    await isolated.putObject('public/products/vanish.jpg', bytes, {
      contentType: 'image/jpeg',
    });
    await isolated.putObject('private/secret.txt', bytes, {
      contentType: 'text/plain',
    });

    const visitedDirs: string[] = [];
    fsHooks.onReaddir = (dir) => {
      visitedDirs.push(dir);
    };
    fsHooks.onStat = async (target) => {
      if (target.endsWith('vanish.jpg')) {
        await isolated.deleteObject('public/products/vanish.jpg');
      }
    };
    try {
      const listed = await isolated.listObjects('public/');
      expect(listed.map((item) => item.key)).toEqual([
        'public/products/keep.jpg',
      ]);
      expect(
        visitedDirs.some((dir) => dir.endsWith(`${path.sep}private`)),
      ).toBe(false);
    } finally {
      fsHooks.onReaddir = undefined;
      fsHooks.onStat = undefined;
    }
  });

  it('rejects overwriting an existing key atomically under concurrent writes', async () => {
    const key = 'public/products/exclusive.jpg';
    await storage.putObject(key, new Uint8Array([1, 2, 3]), {
      contentType: 'image/jpeg',
    });
    await expect(
      storage.putObject(key, new Uint8Array([4, 5]), {
        contentType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(FsObjectExistsError);
    const existing = await storage.headObject(key);
    expect(existing?.size).toBe(3);

    const raceKey = 'public/products/race.jpg';
    const results = await Promise.allSettled([
      storage.putObject(raceKey, new Uint8Array([1, 2, 3]), {
        contentType: 'image/jpeg',
      }),
      storage.putObject(raceKey, new Uint8Array([4, 5, 6, 7]), {
        contentType: 'image/jpeg',
      }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(FsObjectExistsError);
    const listed = await storage.listObjects('public/products/');
    expect(listed.some((item) => item.key.endsWith('.tmp'))).toBe(false);
    const winner = await storage.headObject(raceKey);
    const size = winner?.size;
    expect([3, 4]).toContain(size);
  });

  it('closes the file handle after consuming the read stream', async () => {
    const key = 'public/products/stream-close.jpg';
    await storage.putObject(key, new Uint8Array([9, 8, 7]), {
      contentType: 'image/jpeg',
    });
    const stream = await storage.openReadStream(key);
    expect(stream).not.toBeNull();
    const fileStream = stream as ReadStream;
    const chunks: Buffer[] = [];
    for await (const chunk of fileStream) {
      chunks.push(Buffer.from(chunk));
    }
    expect([...Buffer.concat(chunks)]).toEqual([9, 8, 7]);
    if (!fileStream.closed) {
      await new Promise<void>((resolve) => {
        fileStream.once('close', () => resolve());
      });
    }
    expect(fileStream.closed).toBe(true);
    expect(
      await storage.openReadStream('public/products/missing.jpg'),
    ).toBeNull();
    expect(await storage.openReadStream('public/../../etc/passwd')).toBeNull();
  });

  it('reports readiness only when the root directory exists', async () => {
    await expect(storage.checkReady()).resolves.toBeUndefined();

    const missingRoot = new FsStorage({
      fsRoot: path.join(root, 'missing-root'),
      fsSecret: SECRET,
      presignTtl: 300,
      publicBaseUrl: '/api/storage/fs',
    });
    await expect(missingRoot.checkReady()).rejects.toThrow('not accessible');

    const fileRootPath = path.join(root, 'root-is-a-file');
    await writeFile(fileRootPath, 'x');
    const fileRoot = new FsStorage({
      fsRoot: fileRootPath,
      fsSecret: SECRET,
      presignTtl: 300,
      publicBaseUrl: '/api/storage/fs',
    });
    await expect(fileRoot.checkReady()).rejects.toThrow('not a directory');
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

  it('rejects file and parent directory symlinks in headObject and openRead', async () => {
    const outsideDir = await mkdtemp(path.join(tmpdir(), 'mall-fs-outside-'));
    const outsideFile = path.join(outsideDir, 'secret.jpg');
    await writeFile(outsideFile, new Uint8Array([7, 7, 7]));

    await mkdir(path.join(root, 'public', 'products'), { recursive: true });
    await symlink(
      outsideFile,
      path.join(root, 'public', 'products', 'linked-file.jpg'),
    );
    await symlink(outsideDir, path.join(root, 'public', 'linked-dir'));

    expect(
      await storage.headObject('public/products/linked-file.jpg'),
    ).toBeNull();
    expect(
      await storage.openRead('public/products/linked-file.jpg'),
    ).toBeNull();
    expect(await storage.headObject('public/linked-dir/secret.jpg')).toBeNull();
    expect(await storage.openRead('public/linked-dir/secret.jpg')).toBeNull();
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

  it('rejects storage metadata with a non-finite size', async () => {
    const key = 'public/products/nan.jpg';
    const stubStorage = {
      headObject: () =>
        Promise.resolve({ contentType: 'image/jpeg', key, size: Number.NaN }),
    } as ObjectStorage;
    await expect(
      verifyUploadedObject(stubStorage, key, ['product']),
    ).rejects.toThrow('对象大小不合法');
  });

  it('accepts uppercase or parameterized image Content-Type from storage metadata', async () => {
    const key = 'public/products/meta.jpg';
    const stubStorage = {
      headObject: () =>
        Promise.resolve({
          contentType: 'IMAGE/JPEG; charset=binary',
          key,
          size: 128,
        }),
    } as ObjectStorage;
    await expect(
      verifyUploadedObject(stubStorage, key, ['product']),
    ).resolves.toMatchObject({ key, size: 128 });
  });
});
