import type { Task } from 'meilisearch';

import type { SearchConfig } from './config.js';

import { Meilisearch, MeilisearchApiError } from 'meilisearch';

import { resolveSearchApiKey } from './config.js';

const SETTINGS_LAG_ERROR_CODES = new Set([
  'invalid_search_facets',
  'invalid_search_filter',
]);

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
 * 等待 Meilisearch 异步任务完成；任务失败或被取消时抛出异常。
 * waitForTask 在 failed / canceled 时都会正常返回任务对象，只有 succeeded 才算成功。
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
  if (task.status !== 'succeeded') {
    const reason =
      task.error?.message ??
      (task.status === 'canceled' ? 'task canceled' : 'unknown error');
    throw new Error(`Meilisearch task ${taskUid} ${task.status}: ${reason}`);
  }
  return task;
}

/**
 * 判断异常是否为「索引不存在」。
 * 只有 Meilisearch API 的 404 / index_not_found 才视为未创建；
 * 网络错误、鉴权失败、服务端 5xx 等必须原样抛出，避免吞掉真实故障。
 */
export function isIndexNotFoundError(error: unknown): boolean {
  if (!(error instanceof MeilisearchApiError)) {
    return false;
  }
  if (error.cause?.code === 'index_not_found') {
    return true;
  }
  return error.response?.status === 404;
}

/**
 * 判断搜索失败是否由索引设置尚未同步引起
 * （新增/变更属性后，worker 还未把新的 filterableAttributes 写入 Meilisearch）。
 */
export function isSearchSettingsLagError(error: unknown): boolean {
  if (!(error instanceof MeilisearchApiError)) {
    return false;
  }
  return SETTINGS_LAG_ERROR_CODES.has(error.cause?.code ?? '');
}
