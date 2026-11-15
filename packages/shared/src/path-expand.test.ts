import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandPath } from './path-expand.js';

const home = path.resolve('C:/Users/TestUser');

describe('expandPath', () => {
  it('expands a bare tilde and tilde-prefixed paths', () => {
    expect(expandPath('~', { home })).toBe(home);
    expect(expandPath('~/skills', { home })).toBe(path.join(home, 'skills'));
    expect(expandPath('~\\skills', { home })).toBe(path.join(home, 'skills'));
  });

  it('expands percent- and dollar-style environment variables, case-insensitively on Windows', () => {
    expect(expandPath('%USERPROFILE%\\skills', { env: { USERPROFILE: 'C:\\Users\\TestUser' } }))
      .toBe('C:\\Users\\TestUser\\skills');
    expect(expandPath('%USERPROFILE%\\skills', { env: { UserProfile: 'C:\\Users\\TestUser' }, caseInsensitiveEnv: true }))
      .toBe('C:\\Users\\TestUser\\skills');
    expect(expandPath('$HOME/skills', { env: { HOME: '/home/test' } })).toBe('/home/test/skills');
    expect(expandPath('${HOME}/skills', { env: { HOME: '/home/test' } })).toBe('/home/test/skills');
  });

  it('uses process.env by default', () => {
    const previous = process.env.SKILLINK_PATH_TEST;
    process.env.SKILLINK_PATH_TEST = '/tmp/skillink-path-test';
    try {
      expect(expandPath('%SKILLINK_PATH_TEST%/skills')).toBe('/tmp/skillink-path-test/skills');
    } finally {
      if (previous === undefined) {
        delete process.env.SKILLINK_PATH_TEST;
      } else {
        process.env.SKILLINK_PATH_TEST = previous;
      }
    }
  });

  it('rejects unresolved environment variables', () => {
    expect(() => expandPath('%MISSING%\\skills', { env: {} })).toThrow(/MISSING/);
    expect(() => expandPath('$MISSING/skills', { env: {} })).toThrow(/MISSING/);
  });
});
