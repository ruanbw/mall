import { MeilisearchApiError } from 'meilisearch';
import { describe, expect, it } from 'vitest';

import { isSearchSettingsLagError } from './client.js';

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
