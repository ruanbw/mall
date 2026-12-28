import type { Meilisearch, Task } from 'meilisearch';

import { MeilisearchApiError } from 'meilisearch';
import { describe, expect, it } from 'vitest';

import {
  isIndexNotFoundError,
  isSearchSettingsLagError,
  waitTask,
} from './client.js';

function apiError(code: string): MeilisearchApiError {
  return new MeilisearchApiError(new Response(null, { status: 400 }), {
    code,
    link: 'https://docs.meilisearch.com/errors',
    message: 'bad request',
    type: 'invalid_request',
  });
}

describe('isSearchSettingsLagError', () => {
  it('recognizes facets and filter errors caused by stale index settings', () => {
    expect(isSearchSettingsLagError(apiError('invalid_search_facets'))).toBe(
      true,
    );
    expect(isSearchSettingsLagError(apiError('invalid_search_filter'))).toBe(
      true,
    );
  });

  it('ignores other API errors and non-API errors', () => {
    expect(isSearchSettingsLagError(apiError('invalid_search_sort'))).toBe(
      false,
    );
    expect(isSearchSettingsLagError(new Error('invalid_search_facets'))).toBe(
      false,
    );
    expect(isSearchSettingsLagError(undefined)).toBe(false);
  });
});

describe('waitTask', () => {
  function clientReturning(task: Partial<Task>): Meilisearch {
    return {
      tasks: {
        waitForTask: async () => task,
      },
    } as unknown as Meilisearch;
  }

  it('returns succeeded tasks', async () => {
    const task = { status: 'succeeded', uid: 1 } as Task;
    await expect(waitTask(clientReturning(task), 1)).resolves.toBe(task);
  });

  it('throws for failed and canceled tasks', async () => {
    const failed = {
      error: { code: 'internal', message: 'boom' },
      status: 'failed',
    } as Partial<Task>;
    await expect(waitTask(clientReturning(failed), 2)).rejects.toThrow(
      'Meilisearch task 2 failed: boom',
    );
    await expect(
      waitTask(clientReturning({ status: 'canceled' }), 3),
    ).rejects.toThrow('Meilisearch task 3 canceled: task canceled');
  });
});

describe('isIndexNotFoundError', () => {
  function responseError(status: number, code: string): MeilisearchApiError {
    return new MeilisearchApiError(new Response(null, { status }), {
      code,
      link: 'https://docs.meilisearch.com/errors',
      message: 'error',
      type: 'invalid_request',
    });
  }

  it('recognizes 404 and index_not_found API errors', () => {
    expect(isIndexNotFoundError(responseError(404, 'index_not_found'))).toBe(
      true,
    );
    expect(isIndexNotFoundError(responseError(404, 'route_not_found'))).toBe(
      true,
    );
    expect(isIndexNotFoundError(responseError(400, 'index_not_found'))).toBe(
      true,
    );
  });

  it('does not treat other API errors or network errors as missing index', () => {
    expect(isIndexNotFoundError(responseError(500, 'internal'))).toBe(false);
    expect(
      isIndexNotFoundError(responseError(400, 'invalid_search_filter')),
    ).toBe(false);
    expect(isIndexNotFoundError(new Error('socket hang up'))).toBe(false);
    expect(isIndexNotFoundError(undefined)).toBe(false);
  });
});
