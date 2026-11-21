import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSkillDir, getSkillinkPaths } from '@skillink/shared';
import { pathExists, tempDir } from '@test-support';

const state = vi.hoisted(() => ({ failWritePath: '' }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      // Only the final placement of a staged temp file fails: moving an existing
      // file aside must keep working so a failed replace can restore it.
      if (state.failWritePath && to === state.failWritePath && from.endsWith('.tmp')) {
        throw Object.assign(new Error('EACCES: simulated write failure'), { code: 'EACCES' });
      }
      return actual.rename(from, to);
    },
  };
});

import { migrateV1ToV2 } from './migrate.js';

const legacySkill = {
  integrity: 'sha512-demo',
  source: 'skills/demo/1.0.0',
  fileCount: 1,
  size: 1,
};

async function setup() {
  const paths = getSkillinkPaths(path.join(await tempDir('skillink-migrate-failure-'), 'home'));
  await mkdir(paths.home, { recursive: true });
  const contentDir = getSkillDir(paths, 'demo', '1.0.0');
  await mkdir(contentDir, { recursive: true });
  await writeFile(path.join(contentDir, 'SKILL.md'), '# demo', 'utf8');
  await writeFile(
    paths.skillsFile,
    JSON.stringify({
      schemaVersion: 1,
      packages: { demo: { versions: { '1.0.0': legacySkill } } },
    }),
    'utf8',
  );
  await writeFile(
    paths.routeFile,
    JSON.stringify({
      schemaVersion: 1,
      targets: [
        {
          id: 'project-a',
          path: 'C:/tmp/project-a',
          mode: 'link',
          skills: { demo: { requested: '1.0.0', resolved: '1.0.0', ...legacySkill } },
        },
      ],
    }),
    'utf8',
  );

  return {
    paths,
    legacySkills: await readFile(paths.skillsFile, 'utf8'),
    legacyRoute: await readFile(paths.routeFile, 'utf8'),
  };
}

afterEach(() => {
  state.failWritePath = '';
});

describe('migration failure handling', () => {
  it('removes partial new files and keeps v1 files when package.json write fails', async () => {
    const { paths, legacySkills, legacyRoute } = await setup();
    state.failWritePath = paths.packageFile;

    await expect(migrateV1ToV2(paths)).rejects.toThrow(/failed to replace/i);

    expect(await readFile(paths.skillsFile, 'utf8')).toBe(legacySkills);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(legacyRoute);
    expect(await pathExists(paths.skillFile)).toBe(false);
    expect(await pathExists(paths.packageFile)).toBe(false);
  });
});
