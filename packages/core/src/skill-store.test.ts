import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createEmptySkillFile,
  getSkillDir,
  getSkillinkPaths,
  type SkillinkPaths,
} from '@skillink/shared';
import { pathExists, tempDir } from '@test-support';
import {
  readSkillFile,
  removeSkillVersion,
  setSkillTag,
  upsertSkillVersion,
  writeSkillFile,
} from './skill-store.js';
import { removePackageVersion } from './package-store.js';

async function setup(): Promise<SkillinkPaths> {
  return getSkillinkPaths(path.join(await tempDir('skillink-skill-store-'), 'home'));
}

const writeJsonFile = (target: string, value: unknown) =>
  writeFile(target, JSON.stringify(value), 'utf8');

const upsertDemo = (paths: SkillinkPaths, version = '1.0.0') =>
  upsertSkillVersion(paths, {
    name: 'demo',
    version,
    integrity: `sha512-${version}`,
    fileCount: 1,
    size: 10,
  });

async function seedVersionDir(
  paths: SkillinkPaths,
  version: string,
): Promise<string> {
  const dir = getSkillDir(paths, 'demo', version);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), `# demo ${version}`, 'utf8');
  return dir;
}

/** A route target whose package closure requires the given skill versions. */
const routeWithPackage = (version: string) => ({
  schemaVersion: 2,
  targets: [
    {
      id: 'project-a',
      path: 'C:/tmp/target',
      mode: 'link',
      packages: {
        frontend: { requested: version, resolved: version, integrity: 'sha256-x' },
      },
    },
  ],
});

/** A package file whose only version depends on the given skills. */
const packageWithSkills = (skills: Record<string, string>) => ({
  schemaVersion: 2,
  packages: {
    frontend: { versions: { '1.0.0': { packages: {}, skills } } },
  },
});

describe('skill file store', () => {
  it('writes and reads an empty skill file', async () => {
    const paths = await setup();

    await writeSkillFile(paths, createEmptySkillFile());

    expect(await readSkillFile(paths)).toEqual({ schemaVersion: 2, skills: {} });
  });

  it('creates a version without a source path and reuses the same integrity', async () => {
    const paths = await setup();

    await expect(upsertDemo(paths)).resolves.toEqual({ created: true });

    const file = await readSkillFile(paths);
    expect(file.skills.demo?.versions['1.0.0']).toEqual({
      integrity: 'sha512-1.0.0',
      fileCount: 1,
      size: 10,
      built: false,
    });
    expect(file.skills.demo?.versions['1.0.0']).not.toHaveProperty('source');
    await expect(upsertDemo(paths)).resolves.toEqual({ created: false });
  });

  it('rejects the same version with different integrity', async () => {
    const paths = await setup();
    await upsertDemo(paths);

    await expect(
      upsertSkillVersion(paths, {
        name: 'demo',
        version: '1.0.0',
        integrity: 'sha512-other',
        fileCount: 1,
        size: 10,
      }),
    ).rejects.toMatchObject({ code: 'PACKAGE_EXISTS' });
  });

  it('tags an existing version and rejects missing skills or versions', async () => {
    const paths = await setup();
    await upsertDemo(paths);

    await setSkillTag(paths, 'demo', '1.0.0', 'latest');
    expect((await readSkillFile(paths)).skills.demo?.tags?.latest).toBe('1.0.0');
    await expect(setSkillTag(paths, 'missing', '1.0.0', 'latest')).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
    await expect(setSkillTag(paths, 'demo', '9.9.9', 'latest')).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
  });
});

describe('removeSkillVersion', () => {
  it('deletes content, keeps remaining versions, and drops the empty entry and parent', async () => {
    const paths = await setup();
    await upsertDemo(paths, '1.0.0');
    await upsertDemo(paths, '1.1.0');
    const firstDir = await seedVersionDir(paths, '1.0.0');

    await removeSkillVersion(paths, 'demo', '1.0.0');

    expect(await pathExists(firstDir)).toBe(false);
    const file = await readSkillFile(paths);
    expect(file.skills.demo?.versions['1.0.0']).toBeUndefined();
    expect(file.skills.demo?.versions['1.1.0']).toBeDefined();

    await expect(removeSkillVersion(paths, 'demo', '9.9.9')).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });

    await seedVersionDir(paths, '1.1.0');
    await removeSkillVersion(paths, 'demo', '1.1.0');
    expect((await readSkillFile(paths)).skills.demo).toBeUndefined();
    expect(await pathExists(path.join(paths.libraryDir, 'demo'))).toBe(false);

    await expect(removeSkillVersion(paths, 'demo', '1.0.0')).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
  });

  interface InUseCase {
    label: string;
    seed: (paths: SkillinkPaths) => Promise<void>;
  }

  const inUseCases: InUseCase[] = [
    {
      label: 'route package closure',
      seed: async (paths) => {
        await writeJsonFile(paths.packageFile, packageWithSkills({ demo: '1.0.0' }));
        await writeJsonFile(paths.routeFile, routeWithPackage('1.0.0'));
      },
    },
    {
      label: 'skill tag',
      seed: async (paths) => {
        await setSkillTag(paths, 'demo', '1.0.0', 'stable');
      },
    },
  ];

  it.each(inUseCases)(
    'refuses to remove a version referenced by a $label',
    async ({ seed }) => {
      const paths = await setup();
      await upsertDemo(paths);
      await seed(paths);

      await expect(removeSkillVersion(paths, 'demo', '1.0.0')).rejects.toMatchObject({ code: 'VERSION_IN_USE' });
    },
  );

  it('refuses to remove a version referenced by a package that no route target uses', async () => {
    const paths = await setup();
    await upsertDemo(paths);
    const dir = await seedVersionDir(paths, '1.0.0');
    await writeJsonFile(paths.packageFile, packageWithSkills({ demo: '1.0.0' }));
    const skillFileBefore = await readFile(paths.skillFile, 'utf8');

    await expect(removeSkillVersion(paths, 'demo', '1.0.0')).rejects.toMatchObject({
      code: 'VERSION_IN_USE',
      message: 'Skill version demo@1.0.0 is still referenced by package frontend@1.0.0.',
      details: { name: 'demo', version: '1.0.0', references: ['frontend@1.0.0'] },
    });

    expect(await pathExists(dir)).toBe(true);
    expect(await readFile(paths.skillFile, 'utf8')).toBe(skillFileBefore);
    expect((await readSkillFile(paths)).skills.demo?.versions['1.0.0']).toBeDefined();
  });

  it('lists every referencing package version in sorted order', async () => {
    const paths = await setup();
    await upsertDemo(paths);
    await seedVersionDir(paths, '1.0.0');
    await writeJsonFile(paths.packageFile, {
      schemaVersion: 2,
      packages: {
        zeta: { versions: { '2.0.0': { packages: {}, skills: { demo: '1.0.0' } } } },
        alpha: {
          versions: {
            '1.0.0': { packages: {}, skills: { demo: '1.0.0' } },
            '1.1.0': { packages: {}, skills: { demo: '1.0.0' } },
          },
        },
      },
    });

    await expect(removeSkillVersion(paths, 'demo', '1.0.0')).rejects.toMatchObject({
      message:
        'Skill version demo@1.0.0 is still referenced by package alpha@1.0.0, alpha@1.1.0, zeta@2.0.0.',
      details: { references: ['alpha@1.0.0', 'alpha@1.1.0', 'zeta@2.0.0'] },
    });
  });

  it('allows removal after the referencing package version is deleted', async () => {
    const paths = await setup();
    await upsertDemo(paths);
    const dir = await seedVersionDir(paths, '1.0.0');
    await writeJsonFile(paths.packageFile, packageWithSkills({ demo: '1.0.0' }));

    await expect(removeSkillVersion(paths, 'demo', '1.0.0')).rejects.toMatchObject({
      code: 'VERSION_IN_USE',
    });

    await removePackageVersion(paths, 'frontend', '1.0.0');
    await removeSkillVersion(paths, 'demo', '1.0.0');

    expect(await pathExists(dir)).toBe(false);
    expect((await readSkillFile(paths)).skills.demo).toBeUndefined();
  });
});
