import { describe, expect, it } from 'vitest';

import { parseDeviceSeedMode } from './cli.js';

describe('parseDeviceSeedMode', () => {
  it('defaults to import mode', () => {
    expect(parseDeviceSeedMode([])).toBe('import');
    expect(parseDeviceSeedMode(['--'])).toBe('import');
  });

  it('recognizes validate, export and help modes', () => {
    expect(parseDeviceSeedMode(['--dry-run'])).toBe('validate');
    expect(parseDeviceSeedMode(['--export-only'])).toBe('export');
    expect(parseDeviceSeedMode(['--help'])).toBe('help');
    expect(parseDeviceSeedMode(['-h'])).toBe('help');
    expect(parseDeviceSeedMode(['--dry-run', '--help'])).toBe('help');
  });

  it('rejects unknown or conflicting mode flags', () => {
    expect(() => parseDeviceSeedMode(['--unknown'])).toThrow('未知参数');
    expect(() => parseDeviceSeedMode(['--export-only', '--unknown'])).toThrow(
      '未知参数',
    );
    expect(() => parseDeviceSeedMode(['--export-only', '--dry-run'])).toThrow(
      '只能指定一个',
    );
  });
});
