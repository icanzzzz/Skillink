import { describe, expect, it } from 'vitest';
import {
  compareVersionDesc,
  highestVersion,
  preferredVersion,
  sortVersionsDesc,
  suggestNextVersion,
} from './version-order.js';

describe('version order', () => {
  it('sorts valid versions descending, pushes invalid ones last, and does not mutate the input', () => {
    const input = ['1.0.0', '1.10.0', '2.0.0-rc.1', '1.2.0', 'bogus'];

    expect(sortVersionsDesc(input)).toEqual([
      '2.0.0-rc.1',
      '1.10.0',
      '1.2.0',
      '1.0.0',
      'bogus',
    ]);
    expect(input).toEqual(['1.0.0', '1.10.0', '2.0.0-rc.1', '1.2.0', 'bogus']);
  });

  it('compares descending', () => {
    expect(compareVersionDesc('2.0.0', '1.0.0')).toBeLessThan(0);
    expect(compareVersionDesc('1.0.0', '2.0.0')).toBeGreaterThan(0);
    expect(compareVersionDesc('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersionDesc('1.0.0', 'bogus')).toBeLessThan(0);
  });

  it('returns the highest version and prefers the highest stable release', () => {
    expect(highestVersion([])).toBeNull();
    expect(highestVersion(['2.0.0', '1.0.0'])).toBe('2.0.0');
    expect(preferredVersion(['1.0.0', '1.1.0', '1.1.1-beta.1'])).toBe('1.1.0');
    expect(preferredVersion(['1.1.1-beta.1'])).toBe('1.1.1-beta.1');
    expect(preferredVersion([])).toBeNull();
    expect(preferredVersion(['1.2.0+abc', '1.3.0'])).toBe('1.3.0');
  });

  it('suggests the next patch of the highest version, stripping build metadata', () => {
    expect(suggestNextVersion([])).toBe('1.0.0');
    expect(suggestNextVersion(['1.0.0', '1.2.0'])).toBe('1.2.1');
    expect(suggestNextVersion(['not-a-version'])).toBe('1.0.0');
    expect(suggestNextVersion(['1.2.0+abc'])).toBe('1.2.1');
  });
});
