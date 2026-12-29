// @vitest-environment node
import type { OssStorageConfig } from './config.js';

import OSS from 'ali-oss';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readStorageConfig } from './config.js';
import { OssStorage } from './oss.js';

function ossConfig(env: NodeJS.ProcessEnv): OssStorageConfig {
  const config = readStorageConfig({
    STORAGE_DRIVER: 'oss',
    STORAGE_OSS_ACCESS_KEY_ID: 'test-ak',
    STORAGE_OSS_ACCESS_KEY_SECRET: 'test-sk',
    STORAGE_OSS_BUCKET: 'mall-assets',
    ...env,
  });
  if (config.driver !== 'oss') {
    throw new Error('expected oss config');
  }
  return config;
}

describe('ossStorage offline urls', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps bucket in presigned upload host when cname=false even if publicBaseUrl is set', async () => {
    const storage = new OssStorage(
      ossConfig({
        STORAGE_OSS_PUBLIC_BASE_URL: 'https://cdn.example.com',
        STORAGE_OSS_REGION: 'cn-hangzhou',
      }),
    );
    const ticket = await storage.createUploadTicket('public/products/a.jpg', {
      contentLength: 123,
      contentType: 'image/jpeg',
    });
    const url = new URL(ticket.uploadUrl);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('mall-assets.oss-cn-hangzhou.aliyuncs.com');
    expect(url.pathname).toBe('/public/products/a.jpg');
    expect(url.searchParams.get('OSSAccessKeyId')).toBe('test-ak');
    expect(url.searchParams.get('Signature')).toBeTruthy();
    expect(ticket.headers).toEqual({ 'Content-Type': 'image/jpeg' });
    expect(ticket.publicUrl).toBe(
      'https://cdn.example.com/public/products/a.jpg',
    );

    const publicUrl = await storage.getUrl('public/brands/logo.png');
    expect(publicUrl).toBe('https://cdn.example.com/public/brands/logo.png');
    const privateUrl = await storage.getUrl('private/report.pdf');
    expect(new URL(privateUrl).hostname).toBe(
      'mall-assets.oss-cn-hangzhou.aliyuncs.com',
    );
  });

  it('uses the configured cname endpoint for signing when cname=true', async () => {
    const storage = new OssStorage(
      ossConfig({
        STORAGE_OSS_CNAME: 'true',
        STORAGE_OSS_ENDPOINT: 'https://assets.example.com',
        STORAGE_OSS_REGION: 'oss-cn-hangzhou',
      }),
    );
    const ticket = await storage.createUploadTicket('public/products/a.jpg', {
      contentLength: 123,
      contentType: 'image/jpeg',
    });
    const url = new URL(ticket.uploadUrl);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('assets.example.com');
    expect(url.pathname).toBe('/public/products/a.jpg');
  });

  it('builds default public urls with normalized region', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'cn-shanghai' }),
    );
    expect(await storage.getUrl('public/brands/logo.png')).toBe(
      'https://mall-assets.oss-cn-shanghai.aliyuncs.com/public/brands/logo.png',
    );
    const ticket = await storage.createUploadTicket('private/file.png', {
      contentLength: 10,
      contentType: 'image/png',
    });
    expect(new URL(ticket.uploadUrl).hostname).toBe(
      'mall-assets.oss-cn-shanghai.aliyuncs.com',
    );
    expect(
      new URL(ticket.publicUrl).searchParams.get('Signature'),
    ).toBeTruthy();
  });
});

describe('ossStorage batch delete', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws when OSS omits keys from the deleted result', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'oss-cn-hangzhou' }),
    );
    const deleteMulti = vi
      .spyOn(OSS.prototype, 'deleteMulti')
      .mockResolvedValueOnce({
        deleted: [{ Key: 'public/a.jpg' }],
        res: undefined as never,
      });
    await expect(
      storage.deleteObjects(['public/a.jpg', 'public/b.jpg']),
    ).rejects.toThrow('OSS 批量删除部分失败（1 个）：public/b.jpg');
    expect(deleteMulti).toHaveBeenCalledWith(['public/a.jpg', 'public/b.jpg'], {
      quiet: false,
    });

    deleteMulti.mockResolvedValueOnce({
      deleted: [{ Key: 'public/a.jpg' }, { Key: 'public/b.jpg' }],
      res: undefined as never,
    });
    await expect(
      storage.deleteObjects(['public/a.jpg', 'public/b.jpg']),
    ).resolves.toBeUndefined();
  });
});

describe('ossStorage list pagination', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('falls back to the last key as marker when truncated without NextMarker', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'oss-cn-hangzhou' }),
    );
    const object = (name: string) => ({
      etag: 'etag',
      lastModified: '2026-01-01T00:00:00.000Z',
      name,
      size: 1,
      storageClass: 'Standard',
      type: 'Normal',
      url: `https://mall-assets.oss-cn-hangzhou.aliyuncs.com/${name}`,
    });
    const list = vi
      .spyOn(OSS.prototype, 'list')
      .mockResolvedValueOnce({
        isTruncated: true,
        nextMarker: null as unknown as string,
        objects: [object('public/a.jpg'), object('public/b.jpg')],
        prefixes: [],
        res: undefined as never,
      })
      .mockResolvedValueOnce({
        isTruncated: false,
        nextMarker: '',
        objects: [object('public/c.jpg')],
        prefixes: [],
        res: undefined as never,
      });

    const result = await storage.listObjects('public/');
    expect(result.map((item) => item.key)).toEqual([
      'public/a.jpg',
      'public/b.jpg',
      'public/c.jpg',
    ]);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0]?.[0]).toMatchObject({
      'max-keys': 1000,
      prefix: 'public/',
    });
    expect(list.mock.calls[0]?.[0]?.marker).toBeUndefined();
    expect(list.mock.calls[1]?.[0]?.marker).toBe('public/b.jpg');
  });

  it('fails fast when a truncated page has neither NextMarker nor objects', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'oss-cn-hangzhou' }),
    );
    vi.spyOn(OSS.prototype, 'list').mockResolvedValueOnce({
      isTruncated: true,
      nextMarker: '',
      objects: undefined as unknown as never[],
      prefixes: [],
      res: undefined as never,
    });

    await expect(storage.listObjects('public/')).rejects.toThrow(
      /分页被截断但缺少下一页 marker/,
    );
  });

  it('fails fast when a truncated page repeats the same marker', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'oss-cn-hangzhou' }),
    );
    vi.spyOn(OSS.prototype, 'list')
      .mockResolvedValueOnce({
        isTruncated: true,
        nextMarker: 'public/a.jpg',
        objects: [],
        prefixes: [],
        res: undefined as never,
      })
      .mockResolvedValueOnce({
        isTruncated: true,
        nextMarker: 'public/a.jpg',
        objects: [],
        prefixes: [],
        res: undefined as never,
      });

    await expect(storage.listObjects('public/')).rejects.toThrow(/分页未推进/);
  });
});

describe('ossStorage readiness', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('probes bucket metadata with getBucketInfo', async () => {
    const storage = new OssStorage(
      ossConfig({ STORAGE_OSS_REGION: 'oss-cn-hangzhou' }),
    );
    const probe = vi
      .spyOn(OSS.prototype, 'getBucketInfo')
      .mockResolvedValue({ bucket: 'mall-assets' });
    await expect(storage.checkReady()).resolves.toBeUndefined();
    expect(probe).toHaveBeenCalledWith('mall-assets');

    probe.mockRejectedValueOnce(new Error('NoSuchBucket'));
    await expect(storage.checkReady()).rejects.toThrow(
      'OSS bucket is not ready: mall-assets',
    );
  });
});
