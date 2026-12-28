// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_GC_GRACE_HOURS,
  parseGcArgs,
  parseGcGraceHoursArgs,
  readGcGraceHours,
} from './gc-config.js';

describe('parseGcGraceHoursArgs', () => {
  it('returns undefined when the flag is absent', () => {
    expect(parseGcGraceHoursArgs([])).toEqual({ graceHours: undefined });
    expect(parseGcGraceHoursArgs(['--dry-run'])).toEqual({
      graceHours: undefined,
    });
  });

  it('accepts positive finite values in both flag forms', () => {
    expect(parseGcGraceHoursArgs(['--grace-hours=12'])).toEqual({
      graceHours: 12,
    });
    expect(parseGcGraceHoursArgs(['--grace-hours=0.5'])).toEqual({
      graceHours: 0.5,
    });
    expect(parseGcGraceHoursArgs(['--dry-run', '--grace-hours', '36'])).toEqual(
      { graceHours: 36 },
    );
  });

  it.each([
    ['--grace-hours='],
    ['--grace-hours=   '],
    ['--grace-hours=abc'],
    ['--grace-hours=NaN'],
    ['--grace-hours=Infinity'],
    ['--grace-hours=-1'],
    ['--grace-hours=0'],
    ['--grace-hours'],
    ['--grace-hours', '--dry-run'],
    ['--grace-hours=1', '--grace-hours=2'],
  ])('rejects invalid flag %j', (...args: string[]) => {
    const result = parseGcGraceHoursArgs(args);
    expect(result.error).toBeTruthy();
    expect(result.graceHours).toBeUndefined();
  });
});

describe('parseGcArgs', () => {
  it('parses dry-run and grace hours together', () => {
    expect(parseGcArgs([])).toEqual({ dryRun: false, graceHours: undefined });
    expect(parseGcArgs(['--dry-run'])).toEqual({
      dryRun: true,
      graceHours: undefined,
    });
    expect(
      parseGcArgs(['--dry-run', '--grace-hours', '36']),
    ).toEqual({ dryRun: true, graceHours: 36 });
    expect(parseGcArgs(['--grace-hours=12'])).toEqual({
      dryRun: false,
      graceHours: 12,
    });
  });

  it.each([
    ['--dryrun'],
    ['--dry-run', '--unknown'],
    ['--dry-run', 'extra'],
    ['--grace-hours', 'abc'],
    ['--grace-hours'],
    ['--grace-hours', '--dry-run'],
    ['--grace-hours=1', '--grace-hours=2'],
  ])('rejects invalid or unknown arguments %j', (...args: string[]) => {
    const result = parseGcArgs(args);
    expect(result.error).toBeTruthy();
    expect(result.dryRun).toBeUndefined();
  });
});

describe('readGcGraceHours', () => {
  it('reads positive finite env values and falls back to 24 otherwise', () => {
    expect(readGcGraceHours({ STORAGE_GC_GRACE_HOURS: '12' })).toBe(12);
    expect(readGcGraceHours({ STORAGE_GC_GRACE_HOURS: '0.5' })).toBe(0.5);
    expect(readGcGraceHours({ STORAGE_GC_GRACE_HOURS: ' 8 ' })).toBe(8);
    for (const invalid of [
      undefined,
      '',
      '   ',
      '0',
      '-1',
      'abc',
      'NaN',
      'Infinity',
    ]) {
      expect(
        readGcGraceHours(
          invalid === undefined ? {} : { STORAGE_GC_GRACE_HOURS: invalid },
        ),
      ).toBe(DEFAULT_GC_GRACE_HOURS);
    }
  });
});
