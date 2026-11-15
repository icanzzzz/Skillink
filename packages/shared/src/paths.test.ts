import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillDir, getSkillinkPaths } from './paths.js';

describe('Skillink paths', () => {
  it('builds every control plane file path and a skill version directory', () => {
    const home = 'C:/tmp/skillink-home';
    const resolvedHome = path.resolve(home);
    const paths = getSkillinkPaths(home);

    expect(paths.home).toBe(resolvedHome);
    expect(paths.packageFile).toBe(path.join(resolvedHome, 'package.json'));
    expect(paths.skillFile).toBe(path.join(resolvedHome, 'skill.json'));
    expect(paths.routeFile).toBe(path.join(resolvedHome, 'route.json'));
    expect(paths.settingsFile).toBe(path.join(resolvedHome, 'settings.json'));
    expect(paths.localesDir).toBe(path.join(resolvedHome, 'locales'));
    expect(paths.libraryDir).toBe(path.join(resolvedHome, 'skills'));
    expect(getSkillDir(paths, 'pdf', '1.0.0')).toBe(
      path.join(paths.libraryDir, 'pdf', '1.0.0'),
    );
  });

  it('expands ~ as the home directory and rejects a missing home', () => {
    expect(getSkillinkPaths('~').home).toBe(path.resolve(os.homedir()));
    expect(() => getSkillinkPaths(undefined as unknown as string)).toThrow();
  });

  it('rejects unsafe skill name and version segments', () => {
    const paths = getSkillinkPaths('C:/tmp/skillink-home');

    expect(() => getSkillDir(paths, '../victim', '1.0.0')).toThrowError(
      /unsafe/i,
    );
    expect(() => getSkillDir(paths, 'pdf', '..')).toThrowError(/unsafe/i);
  });
});
