import type { Task } from 'meilisearch';

import type { SearchConfig } from './config.js';

import { Meilisearch } from 'meilisearch';

import { resolveSearchApiKey } from './config.js';

/**
 * 创建 Meilisearch 客户端。
 * 注意：SDK 实际导出类名为 `Meilisearch`（大小写与文档中的 `MeiliSearch` 不同）。
 */
export function createMeiliClient(
  config: SearchConfig,
  role: 'master' | 'search' = 'master',
): Meilisearch {
  return new Meilisearch({
    host: config.host,
    apiKey: resolveSearchApiKey(config, role),
  });
}

/**
 * 等待 Meilisearch 异步任务完成；任务失败时抛出带错误信息的异常。
 */
export async function waitTask(
  client: Meilisearch,
  taskUid: number,
  timeoutMs = 60_000,
): Promise<Task> {
  const task = await client.tasks.waitForTask(taskUid, {
    timeout: timeoutMs,
    interval: 100,
  });
  if (task.status === 'failed') {
    throw new Error(
      `Meilisearch task ${taskUid} failed: ${task.error?.message ?? 'unknown error'}`,
    );
  }
  return task;
}
