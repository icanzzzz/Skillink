import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type PackageFile,
  type SkillFile,
  type SkillinkPaths,
} from '@skillink/shared';
import { tempDir } from '@test-support';
import {
  createPackageVersion,
  readPackageFile,
  removePackageVersion,
  resolvePackageVersion,
  setPackageTag,
  writePackageFile,
} from './package-store.js';
import { writeSkillFile } from './skill-store.js';

type Deps = { packages?: Record<string, string>; skills?: Record<string, string> };
type Entry = { tags?: Record<string, string>; versions: Record<string, Deps> };

function pkg(entries: Record<string, Entry>): PackageFile {
  const packages = Object.entries(entries).map(([name, entry]) => [
    name,
    {
      ...(entry.tags ? { tags: entry.tags } : {}),
      versions: Object.fromEntries(
        Object.entries(entry.versions).map(([version, deps]) => [
          version,
          { packages: deps.packages ?? {}, skills: deps.skills ?? {} },
        ]),
      ),
    },
  ]);
  return { schemaVersion: 2, packages: Object.fromEntries(packages) };
}

async function setup(): Promise<SkillinkPaths> {
  const root = await tempDir('skillink-package-store-');
  return getSkillinkPaths(path.join(root, 'home'));
}

async function seedSkills(
  paths: SkillinkPaths,
  versions: Record<string, string[]>,
): Promise<void> {
  const file: SkillFile = { schemaVersion: 2, skills: {} };
  for (const [name, list] of Object.entries(versions)) {
    file.skills[name] = { versions: {} };
    for (const version of list) {
      file.skills[name].versions[version] = {
        integrity: `sha512-${name}-${version}`,
        fileCount: 1,
        size: 1,
        built: false,
      };
      const dir = getSkillDir(paths, name, version);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), `# ${name} ${version}`, 'utf8');
    }
  }
  await writeSkillFile(paths, file);
}

const create = (paths: SkillinkPaths, name: string, version: string, deps: Deps = {}) =>
  createPackageVersion({ paths, name, version, ...deps });

/** Matches a thrown SkillinkError by code, keeping the strict check. */
const codeOf = (code: string) =>
  expect.objectContaining({ code }) as unknown as Error;

const tagOf = async (paths: SkillinkPaths, tag: string) =>
  (await readPackageFile(paths)).packages.frontend?.tags?.[tag];

describe('resolvePackageVersion', () => {
  it('resolves exact, semver range, and tag references', () => {
    const file = pkg({
      frontend: {
        tags: { latest: '1.2.0' },
        versions: { '1.0.0': { skills: { pdf: '1.0.0' } }, '1.2.0': { skills: { pdf: '1.0.0' } } },
      },
    });

    expect(resolvePackageVersion(file, 'frontend', '1.0.0')).toMatchObject({ version: '1.0.0' });
    expect(resolvePackageVersion(file, 'frontend', '^1.0.0')).toMatchObject({ version: '1.2.0' });
    expect(resolvePackageVersion(file, 'frontend', 'latest')).toMatchObject({ version: '1.2.0' });
    expect(() => resolvePackageVersion(file, 'missing', '1.0.0')).toThrow(codeOf('PACKAGE_NOT_FOUND'));
    expect(() => resolvePackageVersion(file, 'frontend', '9.9.9')).toThrow(codeOf('VERSION_NOT_FOUND'));
  });
});

describe('createPackageVersion', () => {
  it('creates skill-only and mixed versions and records them', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'], review: ['1.0.0'] });

    const skillOnly = await create(paths, 'pdf-pack', '1.0.0', { skills: { pdf: '1.0.0' } });
    expect(skillOnly).toEqual({ packages: {}, skills: { pdf: '1.0.0' } });

    const mixed = await create(paths, 'frontend', '1.0.0', {
      packages: { 'pdf-pack': '1.0.0' },
      skills: { review: '1.0.0' },
    });
    expect(mixed).toEqual({ packages: { 'pdf-pack': '1.0.0' }, skills: { review: '1.0.0' } });
    expect((await readPackageFile(paths)).packages.frontend?.versions['1.0.0']).toEqual(mixed);
  });

  interface InvalidCase {
    label: string;
    deps?: Deps;
    damage?: (paths: SkillinkPaths) => Promise<void>;
    code: string;
  }

  const invalidCases: InvalidCase[] = [
    { label: 'no dependencies', code: 'PACKAGE_EMPTY' },
    { label: 'missing skill', deps: { skills: { ghost: '1.0.0' } }, code: 'VERSION_NOT_FOUND' },
    {
      label: 'missing package dependency',
      deps: { packages: { ghost: '1.0.0' } },
      code: 'PACKAGE_NOT_FOUND',
    },
    {
      label: 'missing skill content',
      deps: { skills: { pdf: '1.0.0' } },
      damage: (paths) => rm(getSkillDir(paths, 'pdf', '1.0.0'), { recursive: true, force: true }),
      code: 'VERSION_NOT_FOUND',
    },
    {
      label: 'missing SKILL.md',
      deps: { skills: { pdf: '1.0.0' } },
      damage: (paths) => rm(path.join(getSkillDir(paths, 'pdf', '1.0.0'), 'SKILL.md')),
      code: 'SKILL_MD_MISSING',
    },
  ];

  it.each(invalidCases)(
    'rejects an invalid package version with $code: $label',
    async ({ deps = {}, damage, code }) => {
      const paths = await setup();
      await seedSkills(paths, { pdf: ['1.0.0'] });
      await damage?.(paths);

      await expect(create(paths, 'invalid', '1.0.0', deps)).rejects.toMatchObject({ code });
    },
  );

  it('rejects duplicate and case-colliding package versions', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'] });
    await create(paths, 'Frontend', '1.0.0', { skills: { pdf: '1.0.0' } });

    await expect(
      create(paths, 'frontend', '1.0.0', { skills: { pdf: '1.0.0' } }),
    ).rejects.toMatchObject({ code: 'PACKAGE_EXISTS' });
    await expect(create(paths, 'Frontend', '1.1.0', { skills: { pdf: '1.0.0' } })).resolves.toMatchObject({
      skills: { pdf: '1.0.0' },
    });
    await expect(create(paths, 'Frontend', '1.1.0', { skills: { pdf: '1.0.0' } })).rejects.toMatchObject({
      code: 'PACKAGE_EXISTS',
    });
  });

  it('rejects cycles and transitive skill conflicts without writing', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0', '2.0.0'] });

    await expect(
      create(paths, 'self', '1.0.0', { packages: { self: '1.0.0' } }),
    ).rejects.toMatchObject({ code: 'PACKAGE_CYCLE' });
    await expect(readFile(paths.packageFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    await create(paths, 'a', '1.0.0', { skills: { pdf: '1.0.0' } });
    await create(paths, 'b', '1.0.0', { skills: { pdf: '2.0.0' } });
    await expect(
      create(paths, 'conflict', '1.0.0', { packages: { a: '1.0.0', b: '1.0.0' } }),
    ).rejects.toMatchObject({ code: 'SKILL_VERSION_CONFLICT' });
  });
});

describe('setPackageTag', () => {
  it('tags, re-points, and reports missing targets or a cyclic graph', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'] });
    await create(paths, 'frontend', '1.0.0', { skills: { pdf: '1.0.0' } });
    await create(paths, 'frontend', '1.1.0', { skills: { pdf: '1.0.0' } });

    await setPackageTag(paths, 'frontend', '1.0.0', 'latest');
    expect(await tagOf(paths, 'latest')).toBe('1.0.0');
    await setPackageTag(paths, 'frontend', '1.1.0', 'latest');
    expect(await tagOf(paths, 'latest')).toBe('1.1.0');

    await expect(setPackageTag(paths, 'frontend', '9.9.9', 'latest')).rejects.toMatchObject({
      code: 'VERSION_NOT_FOUND',
    });
    await expect(setPackageTag(paths, 'missing', '1.0.0', 'latest')).rejects.toMatchObject({
      code: 'PACKAGE_NOT_FOUND',
    });

    await writePackageFile(
      paths,
      pkg({
        a: { versions: { '1.0.0': { packages: { b: '1.0.0' } } } },
        b: { versions: { '1.0.0': { packages: { a: '1.0.0' } } } },
      }),
    );
    await expect(setPackageTag(paths, 'a', '1.0.0', 'latest')).rejects.toMatchObject({
      code: 'PACKAGE_CYCLE',
    });
  });
});

describe('removePackageVersion', () => {
  it('rejects removing a missing version', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'] });
    await create(paths, 'frontend', '1.0.0', { skills: { pdf: '1.0.0' } });

    await expect(removePackageVersion(paths, 'frontend', '9.9.9')).rejects.toMatchObject({
      code: 'VERSION_NOT_FOUND',
    });
  });

  interface InUseCase {
    label: string;
    name: string;
    code: string;
    seed: (paths: SkillinkPaths) => Promise<void>;
  }

  const inUseCases: InUseCase[] = [
    {
      label: 'a route target',
      name: 'frontend',
      code: 'VERSION_IN_USE',
      seed: async (paths) => {
        await create(paths, 'frontend', '1.0.0', { skills: { pdf: '1.0.0' } });
        await writeFile(
          paths.routeFile,
          JSON.stringify({
            schemaVersion: 2,
            targets: [
              {
                id: 'project-a',
                path: 'C:/tmp/target',
                mode: 'link',
                packages: {
                  frontend: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-x' },
                },
              },
            ],
          }),
          'utf8',
        );
      },
    },
    {
      label: 'another package',
      name: 'base',
      code: 'PACKAGE_IN_USE',
      seed: async (paths) => {
        await create(paths, 'base', '1.0.0', { skills: { pdf: '1.0.0' } });
        await create(paths, 'frontend', '1.0.0', { packages: { base: '1.0.0' } });
      },
    },
  ];

  it.each(inUseCases)('refuses to remove a version referenced by $label', async ({ seed, name, code }) => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'] });
    await seed(paths);

    await expect(removePackageVersion(paths, name, '1.0.0')).rejects.toMatchObject({ code });
  });

  it('removes an unreferenced version, cleans tags, and drops empty entries', async () => {
    const paths = await setup();
    await seedSkills(paths, { pdf: ['1.0.0'] });
    await create(paths, 'frontend', '1.0.0', { skills: { pdf: '1.0.0' } });
    await create(paths, 'frontend', '1.1.0', { skills: { pdf: '1.0.0' } });
    await setPackageTag(paths, 'frontend', '1.0.0', 'stable');
    await setPackageTag(paths, 'frontend', '1.1.0', 'latest');

    await removePackageVersion(paths, 'frontend', '1.0.0');

    const file = await readPackageFile(paths);
    expect(file.packages.frontend?.versions['1.0.0']).toBeUndefined();
    expect(file.packages.frontend?.tags?.stable).toBeUndefined();
    expect(file.packages.frontend?.tags?.latest).toBe('1.1.0');

    await removePackageVersion(paths, 'frontend', '1.1.0');
    expect((await readPackageFile(paths)).packages.frontend).toBeUndefined();
  });
});
