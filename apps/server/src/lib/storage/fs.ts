import type { Readable } from 'node:stream';

import type {
  GetUrlOptions,
  ObjectMeta,
  ObjectStorage,
  PutObjectInput,
  PutObjectOptions,
  UploadTicket,
  UploadTicketOptions,
} from './types.js';

import { randomUUID } from 'node:crypto';
import { createWriteStream, constants as fsConstants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

import { signFsRead, signFsUpload } from './fs-sign.js';
import {
  contentTypeForKey,
  isPublicObjectKey,
  isSafeObjectKey,
} from './policy.js';

/** fs 驱动浏览器直传端点（固定挂载在 server 路由上） */
export const FS_UPLOAD_ROUTE = '/api/storage/fs/upload';

export interface FsStorageOptions {
  fsRoot: string;
  fsSecret: string;
  presignTtl: number;
  publicBaseUrl: string;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function isSymlinkOpenError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ELOOP'
  );
}

function isAlreadyExistsError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'EEXIST'
  );
}

function shouldDescendDirectory(
  childRelative: string,
  prefix: string,
): boolean {
  if (prefix.length === 0) {
    return true;
  }
  return (
    childRelative.startsWith(prefix) || prefix.startsWith(`${childRelative}/`)
  );
}

function compareKeys(left: ObjectMeta, right: ObjectMeta): number {
  if (left.key < right.key) {
    return -1;
  }
  if (left.key > right.key) {
    return 1;
  }
  return 0;
}

/** fs 对象写入冲突：目标 key 已存在（并发上传时也由原子 link 兜底拒绝覆盖） */
export class FsObjectExistsError extends Error {
  readonly key: string;

  constructor(key: string) {
    super(`object already exists: ${key}`);
    this.name = 'FsObjectExistsError';
    this.key = key;
  }
}

/** 将 object key 解析为根目录内的绝对路径；越界或非法 key 返回 null */
export function resolveFsObjectPath(root: string, key: string): null | string {
  if (!isSafeObjectKey(key)) {
    return null;
  }
  const absoluteRoot = path.resolve(root);
  const full = path.resolve(absoluteRoot, key);
  if (!full.startsWith(`${absoluteRoot}${path.sep}`)) {
    return null;
  }
  return full;
}

export class FsStorage implements ObjectStorage {
  readonly driver = 'fs' as const;
  private readonly root: string;

  constructor(private readonly options: FsStorageOptions) {
    this.root = path.resolve(options.fsRoot);
  }

  async checkReady(): Promise<void> {
    let info;
    try {
      info = await stat(this.root);
    } catch (error) {
      throw new Error(`fs storage root is not accessible: ${this.root}`, {
        cause: error,
      });
    }
    if (!info.isDirectory()) {
      throw new Error(`fs storage root is not a directory: ${this.root}`);
    }
  }

  async createUploadTicket(
    key: string,
    opts: UploadTicketOptions,
  ): Promise<UploadTicket> {
    if (!isSafeObjectKey(key)) {
      throw new Error(`invalid object key: ${key}`);
    }
    const expiresAt =
      Math.floor(Date.now() / 1000) +
      (opts.expiresIn ?? this.options.presignTtl);
    const signature = signFsUpload(this.options.fsSecret, {
      key,
      expiresAt,
      contentType: opts.contentType,
      contentLength: opts.contentLength,
    });
    const query = new URLSearchParams({
      key,
      exp: String(expiresAt),
      ct: opts.contentType,
      len: String(opts.contentLength),
      sig: signature,
    });
    return {
      key,
      method: 'PUT',
      uploadUrl: `${FS_UPLOAD_ROUTE}?${query.toString()}`,
      headers: { 'Content-Type': opts.contentType },
      expiresAt: new Date(expiresAt * 1000).toISOString(),
      publicUrl: await this.getUrl(key),
    };
  }

  async deleteObject(key: string): Promise<void> {
    const full = resolveFsObjectPath(this.root, key);
    if (!full) {
      return;
    }
    await rm(full, { force: true });
  }

  async deleteObjects(keys: string[]): Promise<void> {
    for (const key of keys) {
      await this.deleteObject(key);
    }
  }

  async getUrl(key: string, opts?: GetUrlOptions): Promise<string> {
    if (!isSafeObjectKey(key)) {
      throw new Error(`invalid object key: ${key}`);
    }
    if (isPublicObjectKey(key)) {
      return `${this.options.publicBaseUrl}/${key}`;
    }
    const expiresAt = Math.floor(Date.now() / 1000) + (opts?.expiresIn ?? 600);
    const signature = signFsRead(this.options.fsSecret, key, expiresAt);
    return `${this.options.publicBaseUrl}/${key}?exp=${expiresAt}&sig=${signature}`;
  }

  async headObject(key: string): Promise<null | ObjectMeta> {
    const full = resolveFsObjectPath(this.root, key);
    if (!full) {
      return null;
    }
    try {
      if (!(await this.isParentWithinRoot(full))) {
        return null;
      }
      const info = await lstat(full);
      if (!info.isFile()) {
        return null;
      }
      return {
        key,
        size: info.size,
        contentType: contentTypeForKey(key),
        lastModified: info.mtime,
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async listObjects(prefix: string): Promise<ObjectMeta[]> {
    if (prefix.includes('..')) {
      throw new Error(`invalid prefix: ${prefix}`);
    }
    const result: ObjectMeta[] = [];
    await this.walk(this.root, '', prefix, result);
    return result.toSorted(compareKeys);
  }

  /**
   * 供 fs 读取路由使用：单次打开文件并基于同一文件句柄读取元数据与流，
   * 避免 headObject + openReadStream 之间的 TOCTOU 不一致，同时拒绝符号链接。
   */
  async openRead(
    key: string,
  ): Promise<null | { meta: ObjectMeta; stream: Readable }> {
    const full = resolveFsObjectPath(this.root, key);
    if (!full) {
      return null;
    }
    try {
      if (!(await this.isParentWithinRoot(full))) {
        return null;
      }
      // 先显式 open（禁用跟随符号链接）让 ENOENT/ELOOP 等错误在返回流之前暴露；
      // 文件句柄交给 createReadStream 管理（autoClose），消费结束或销毁时自动关闭，避免 fd 泄漏。
      const handle = await open(
        full,
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
      );
      let info;
      try {
        info = await handle.stat();
      } catch (error) {
        await handle.close().catch(() => undefined);
        throw error;
      }
      if (!info.isFile()) {
        await handle.close();
        return null;
      }
      return {
        meta: {
          contentType: contentTypeForKey(key),
          key,
          lastModified: info.mtime,
          size: info.size,
        },
        stream: handle.createReadStream({ autoClose: true }),
      };
    } catch (error) {
      if (isNotFoundError(error) || isSymlinkOpenError(error)) {
        return null;
      }
      throw error;
    }
  }

  /** 供 fs 读取路由使用：返回文件流（对象不存在时返回 null） */
  async openReadStream(key: string): Promise<null | Readable> {
    const opened = await this.openRead(key);
    return opened?.stream ?? null;
  }

  async putObject(
    key: string,
    body: PutObjectInput,
    _opts?: PutObjectOptions,
  ): Promise<void> {
    const full = resolveFsObjectPath(this.root, key);
    if (!full) {
      throw new Error(`invalid object key: ${key}`);
    }
    await mkdir(path.dirname(full), { recursive: true });
    const temp = `${full}.${randomUUID()}.tmp`;
    try {
      const writeTask =
        body instanceof Uint8Array
          ? writeFile(temp, body, { flag: 'wx' })
          : pipeline(body, createWriteStream(temp, { flags: 'wx' }));
      await writeTask;
      // 用 link 而不是 rename：目标已存在时 link 原子返回 EEXIST，
      // 避免并发上传同一 key 时后写者静默覆盖先写者。
      await link(temp, full);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      if (isAlreadyExistsError(error)) {
        throw new FsObjectExistsError(key);
      }
      throw error;
    }
    await rm(temp, { force: true }).catch(() => undefined);
  }

  private async isParentWithinRoot(full: string): Promise<boolean> {
    const [realRoot, realParent] = await Promise.all([
      realpath(this.root),
      realpath(path.dirname(full)),
    ]);
    return (
      realParent === realRoot || realParent.startsWith(`${realRoot}${path.sep}`)
    );
  }

  private async walk(
    dir: string,
    relative: string,
    prefix: string,
    out: ObjectMeta[],
  ): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isNotFoundError(error)) {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        if (!shouldDescendDirectory(childRelative, prefix)) {
          continue;
        }
        await this.walk(path.join(dir, entry.name), childRelative, prefix, out);
      } else if (entry.isFile() && childRelative.startsWith(prefix)) {
        let info;
        try {
          info = await stat(path.join(dir, entry.name));
        } catch (error) {
          // 并发上传清理 .tmp 或并发删除会导致文件在 readdir 与 stat 之间消失
          if (isNotFoundError(error)) {
            continue;
          }
          throw error;
        }
        if (!info.isFile()) {
          continue;
        }
        out.push({
          key: childRelative,
          size: info.size,
          contentType: contentTypeForKey(childRelative),
          lastModified: info.mtime,
        });
      }
    }
  }
}
