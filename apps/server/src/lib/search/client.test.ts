import { MeilisearchApiError } from 'meilisearch';
import { describe, expect, it } from 'vitest';

import { isIndexNotFoundError, isSearchSettingsLagError } from './client.js';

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
