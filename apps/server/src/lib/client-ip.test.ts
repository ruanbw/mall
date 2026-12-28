import { describe, expect, it } from 'vitest';

import { resolveClientIp } from './client-ip.js';

describe('resolveClientIp', () => {
  it('uses the socket address when no trusted proxy is configured', () => {
    expect(
      resolveClientIp({
        forwardedFor: '203.0.113.1',
        remoteAddress: '198.51.100.10',
        trustProxyHops: 0,
      }),
    ).toBe('198.51.100.10');
  });

  it('takes the rightmost untrusted address from X-Forwarded-For', () => {
    expect(
      resolveClientIp({
        forwardedFor: '203.0.113.1, 198.51.100.20',
        remoteAddress: '10.0.0.2',
        trustProxyHops: 1,
      }),
    ).toBe('198.51.100.20');
  });

  it('uses the leftmost address only when the chain covers all trusted hops', () => {
    expect(
      resolveClientIp({
        forwardedFor: '203.0.113.1, 198.51.100.20',
        remoteAddress: '10.0.0.2',
        trustProxyHops: 2,
      }),
    ).toBe('203.0.113.1');
  });

  it('ignores a forwarded chain shorter than the trusted hops and falls back to the socket', () => {
    expect(
      resolveClientIp({
        forwardedFor: '203.0.113.1',
        remoteAddress: '198.51.100.10',
        trustProxyHops: 2,
      }),
    ).toBe('198.51.100.10');
  });

  it('ignores malformed forwarded addresses and falls back to the socket', () => {
    expect(
      resolveClientIp({
        forwardedFor: 'not-an-ip, also-invalid',
        remoteAddress: '198.51.100.10',
        trustProxyHops: 1,
      }),
    ).toBe('198.51.100.10');
  });

  it('falls back to anonymous when no address is available', () => {
    expect(
      resolveClientIp({
        forwardedFor: undefined,
        remoteAddress: undefined,
        trustProxyHops: 0,
      }),
    ).toBe('anonymous');
  });
});
