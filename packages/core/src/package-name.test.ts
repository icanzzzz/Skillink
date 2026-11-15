import { describe, expect, it } from 'vitest';
import {
  assertSafePackageName,
  findCaseInsensitiveCollision,
  findCaseInsensitiveDuplicates,
  normalizeVersion,
} from './package-name.js';

describe('package names', () => {
  it.each(['demo', 'my-package', '我的包', 'a b'])('accepts %s', (name) => {
    expect(assertSafePackageName(name)).toBe(name);
  });

  it.each([
    '',
    '.',
    '..',
    'a/b',
    'a\\b',
    'CON',
    'name.',
    'name ',
    'a:b',
    '__proto__',
    'constructor',
    'prototype',
  ])('rejects %s', (name) => {
    expect(() => assertSafePackageName(name)).toThrow();
  });
});

describe('case-insensitive names', () => {
  it('detects collisions and lists duplicate spellings', () => {
    expect(findCaseInsensitiveCollision(['Demo'], 'demo')).toBe('Demo');
    expect(findCaseInsensitiveCollision(['Demo'], 'Demo')).toBeUndefined();
    expect(
      findCaseInsensitiveDuplicates(['Demo', 'demo', 'DEMO', 'other']),
    ).toEqual([
      ['Demo', 'demo'],
      ['Demo', 'DEMO'],
    ]);
  });
});

describe('versions', () => {
  it.each([
    ['1.2.3', '1.2.3'],
    ['1.0.0+abc12345', '1.0.0+abc12345'],
    [undefined, undefined],
    ['   ', undefined],
  ])('normalizes %s', (version, expected) => {
    expect(normalizeVersion(version)).toBe(expected);
  });

  it('rejects an invalid version', () => {
    expect(() => normalizeVersion('not-a-version')).toThrow();
  });
});
