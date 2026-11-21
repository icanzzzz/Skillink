import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandPath } from './path-expand.js';

const home = path.resolve('C:/Users/TestUser');

function withoutProcessHome(run: () => void): void {
  const previous = process.env.HOME;
  delete process.env.HOME;
  try {
    run();
  } finally {
    if (previous === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previous;
    }
  }
}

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

  it('keeps unresolved variables as literal path segments instead of throwing', () => {
    expect(expandPath('C:\\$Recycle.Bin')).toBe('C:\\$Recycle.Bin');
    expect(expandPath('C:\\work\\$foo')).toBe('C:\\work\\$foo');
    expect(expandPath('$foo/skills', { env: {} })).toBe('$foo/skills');
    expect(expandPath('${foo}/skills', { env: {} })).toBe('${foo}/skills');
    expect(expandPath('%MISSING%\\skills', { env: {} })).toBe('%MISSING%\\skills');
  });

  it('resolves $HOME and ${HOME} from process.env.HOME', () => {
    const previous = process.env.HOME;
    process.env.HOME = 'C:\\Users\\EnvHome';
    try {
      expect(expandPath('$HOME/skills', { env: {} })).toBe('C:\\Users\\EnvHome/skills');
      expect(expandPath('${HOME}/skills', { env: {} })).toBe('C:\\Users\\EnvHome/skills');
    } finally {
      if (previous === undefined) {
        delete process.env.HOME;
      } else {
        process.env.HOME = previous;
      }
    }
  });

  it('falls back to os.homedir() for $HOME and ${HOME} when HOME is unset', () => {
    withoutProcessHome(() => {
      const homedir = os.homedir();
      expect(expandPath('$HOME').startsWith(homedir)).toBe(true);
      expect(expandPath('${HOME}/skills').startsWith(homedir)).toBe(true);
      expect(expandPath('$HOME/skills', { env: {} }).startsWith(homedir)).toBe(true);
      expect(expandPath('$HOME\\skills', { env: {}, home })).toBe(
        `${home}\\skills`,
      );
    });
  });

  it('rejects only truly invalid input', () => {
    expect(() => expandPath('')).toThrowError(/empty/i);
    const nulPath = `C:${path.sep}bad${String.fromCharCode(0)}name`;
    expect(() => expandPath(nulPath)).toThrowError(/NUL/i);
  });
});
