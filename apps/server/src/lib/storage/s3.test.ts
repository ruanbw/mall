// @vitest-environment node
import type { S3StorageConfig } from './config.js';

import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initS3Bucket, S3Storage } from './s3.js';

function s3Config(overrides: Partial<S3StorageConfig> = {}): S3StorageConfig {
  return {
    accessKeyId: 'ak',
    bucket: 'mall',
    driver: 's3',
    endpoint: 'http://127.0.0.1:9000',
    forcePathStyle: true,
    presignTtl: 300,
    publicBaseUrl: 'http://127.0.0.1:9000/mall',
    publicEndpoint: 'http://127.0.0.1:9000',
    region: 'us-east-1',
    secretAccessKey: 'sk',
    ...overrides,
  };
}

type SendImplementation = (command: unknown) => Promise<unknown>;

function spyS3Send(impl: SendImplementation) {
  let proto = Object.getPrototypeOf(S3Client.prototype) as null | object;
  while (proto && !Object.prototype.hasOwnProperty.call(proto, 'send')) {
    proto = Object.getPrototypeOf(proto) as null | object;
  }
  if (!proto) {
    throw new Error('S3 client send method not found');
  }
  return vi
    .spyOn(proto as { send: (command: unknown) => Promise<unknown> }, 'send')
    .mockImplementation(impl);
}

describe('s3Storage readiness and batch delete', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks readiness with HeadBucket on the configured bucket', async () => {
    const send = spyS3Send(async () => ({}));
    const storage = new S3Storage(s3Config());
    await expect(storage.checkReady()).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(HeadBucketCommand);
    expect((command as HeadBucketCommand).input.Bucket).toBe('mall');

    send.mockRejectedValueOnce(new Error('NotFound'));
    await expect(storage.checkReady()).rejects.toThrow(
      'S3 bucket is not ready: mall',
    );
  });

  it('deletes objects and throws when S3 reports partial errors', async () => {
    const send = spyS3Send(async () => ({}));
    const storage = new S3Storage(s3Config());
    await storage.deleteObjects(['public/a.jpg', 'public/b.jpg']);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(DeleteObjectsCommand);
    expect(
      (command as DeleteObjectsCommand).input.Delete?.Objects?.map(
        (item) => item.Key,
      ),
    ).toEqual(['public/a.jpg', 'public/b.jpg']);

    send.mockResolvedValueOnce({
      Errors: [
        { Code: 'AccessDenied', Key: 'public/b.jpg', Message: 'denied' },
      ],
    });
    await expect(
      storage.deleteObjects(['public/a.jpg', 'public/b.jpg']),
    ).rejects.toThrow(
      /批量删除部分失败（1 个）：public\/b\.jpg: AccessDenied \(denied\)/,
    );
  });

  it('lists objects across truncated pages using continuation tokens', async () => {
    const tokens: Array<string | undefined> = [];
    spyS3Send(async (command) => {
      expect(command).toBeInstanceOf(ListObjectsV2Command);
      const input = (command as ListObjectsV2Command).input;
      tokens.push(input.ContinuationToken);
      if (!input.ContinuationToken) {
        return {
          Contents: [{ Key: 'public/a.jpg', Size: 1 }],
          IsTruncated: true,
          NextContinuationToken: 'page-2',
        };
      }
      return {
        Contents: [{ Key: 'public/b.jpg', Size: 2 }],
        IsTruncated: false,
      };
    });
    const storage = new S3Storage(s3Config());
    const listed = await storage.listObjects('public/');
    expect(tokens).toEqual([undefined, 'page-2']);
    expect(listed.map((item) => item.key)).toEqual([
      'public/a.jpg',
      'public/b.jpg',
    ]);
  });

  it('throws when a truncated page is missing NextContinuationToken', async () => {
    spyS3Send(async () => ({
      Contents: [{ Key: 'public/a.jpg', Size: 1 }],
      IsTruncated: true,
    }));
    const storage = new S3Storage(s3Config());
    await expect(storage.listObjects('public/')).rejects.toThrow(
      /分页被截断但缺少 NextContinuationToken/,
    );
  });

  it('throws when a truncated page repeats the same continuation token', async () => {
    spyS3Send(async () => ({
      Contents: [{ Key: 'public/a.jpg', Size: 1 }],
      IsTruncated: true,
      NextContinuationToken: 'stuck-token',
    }));
    const storage = new S3Storage(s3Config());
    await expect(storage.listObjects('public/')).rejects.toThrow(/分页未推进/);
  });
});

describe('initS3Bucket', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws when CORS configuration fails and does not overwrite policy', async () => {
    const commands: unknown[] = [];
    spyS3Send(async (command) => {
      commands.push(command);
      if (command instanceof HeadBucketCommand) {
        return {};
      }
      if (command instanceof PutBucketCorsCommand) {
        throw new TypeError('CORS not supported');
      }
      return {};
    });
    await expect(
      initS3Bucket(s3Config(), {
        corsOrigins: ['http://localhost:5666'],
      }),
    ).rejects.toThrow('CORS 设置失败');
    expect(
      commands.some((command) => command instanceof PutBucketPolicyCommand),
    ).toBe(false);
  });

  it('is idempotent for an existing bucket and creates a missing bucket', async () => {
    const existingCommands: unknown[] = [];
    spyS3Send(async (command) => {
      existingCommands.push(command);
      return {};
    });
    const first = await initS3Bucket(s3Config(), {
      corsOrigins: ['http://localhost:5666'],
    });
    expect(first.join('\n')).toContain('bucket mall 已存在');
    expect(
      existingCommands.some(
        (command) => command instanceof CreateBucketCommand,
      ),
    ).toBe(false);
    expect(
      existingCommands.some(
        (command) => command instanceof PutBucketCorsCommand,
      ),
    ).toBe(true);
    expect(
      existingCommands.some(
        (command) => command instanceof PutBucketPolicyCommand,
      ),
    ).toBe(true);

    const second = await initS3Bucket(s3Config(), {
      corsOrigins: ['http://localhost:5666'],
    });
    expect(second).toEqual(first);
    expect(existingCommands.length).toBe(6);
    vi.restoreAllMocks();

    const missingCommands: unknown[] = [];
    spyS3Send(async (command) => {
      missingCommands.push(command);
      if (command instanceof HeadBucketCommand) {
        const error = new Error('NotFound') as Error & {
          $metadata: { httpStatusCode: number };
        };
        error.name = 'NotFound';
        error.$metadata = { httpStatusCode: 404 };
        throw error;
      }
      return {};
    });
    const created = await initS3Bucket(s3Config(), {
      corsOrigins: ['http://localhost:5666'],
    });
    expect(created.join('\n')).toContain('bucket mall 已创建');
    const createCommand = missingCommands.find(
      (command) => command instanceof CreateBucketCommand,
    );
    expect(createCommand).toBeInstanceOf(CreateBucketCommand);
    expect(createCommand?.input.Bucket).toBe('mall');
    expect(createCommand?.input.CreateBucketConfiguration).toBeUndefined();
  });

  it('passes LocationConstraint when creating a bucket outside us-east-1', async () => {
    const missingCommands: unknown[] = [];
    spyS3Send(async (command) => {
      missingCommands.push(command);
      if (command instanceof HeadBucketCommand) {
        const error = new Error('NotFound') as Error & {
          $metadata: { httpStatusCode: number };
        };
        error.name = 'NotFound';
        error.$metadata = { httpStatusCode: 404 };
        throw error;
      }
      return {};
    });
    await initS3Bucket(s3Config({ region: 'ap-southeast-1' }), {
      corsOrigins: ['http://localhost:5666'],
    });
    const createCommand = missingCommands.find(
      (command) => command instanceof CreateBucketCommand,
    );
    expect(createCommand?.input.CreateBucketConfiguration).toEqual({
      LocationConstraint: 'ap-southeast-1',
    });
  });
});
