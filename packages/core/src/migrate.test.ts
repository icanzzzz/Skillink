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
import { migrateV1ToV2 } from './migrate.js';
import { readPackageFile, resolvePackageVersion } from './package-store.js';
import { readRouteFile } from './route.js';
import { readSkillFile } from './skill-store.js';

async function setup(): Promise<SkillinkPaths> {
  return getSkillinkPaths(path.join(await tempDir('skillink-migrate-'), 'home'));
}

async function createContent(
  paths: SkillinkPaths,
  name: string,
  version: string,
  withSkillMd = true,
): Promise<void> {
  const dir = getSkillDir(paths, name, version);
  await mkdir(dir, { recursive: true });
  if (withSkillMd) {
    await writeFile(path.join(dir, 'SKILL.md'), `# ${name} ${version}`, 'utf8');
  }
  await writeFile(path.join(dir, 'content.txt'), `${name}@${version}`, 'utf8');
}

function legacyPackage(
  name: string,
  versions: string[],
  extra: { description?: string; kind?: string; tags?: Record<string, string> } = {},
) {
  return {
    ...extra,
    versions: Object.fromEntries(
      versions.map((version) => [
        version,
        { integrity: `sha512-${name}-${version}`, source: `skills/${name}/${version}`, fileCount: 1, size: 1, built: false },
      ]),
    ),
  };
}

type LegacyPackage = ReturnType<typeof legacyPackage>;

interface LegacyTarget {
  skills: Record<string, { requested?: string; resolved: string; enabled?: boolean }>;
}

function legacyRoute(packages: Record<string, LegacyPackage>, targets: LegacyTarget[]) {
  return {
    schemaVersion: 1,
    targets: targets.map((target) => ({
      id: 'project-a',
      path: 'C:/tmp/project-a',
      mode: 'link',
      skills: Object.fromEntries(
        Object.entries(target.skills).map(([name, lock]) => {
          const version = packages[name]?.versions[lock.resolved];
          return [
            name,
            {
              ...(lock.requested !== undefined ? { requested: lock.requested } : {}),
              resolved: lock.resolved,
              integrity: version?.integrity,
              source: version?.source,
              ...(lock.enabled === false ? { enabled: false } : {}),
            },
          ];
        }),
      ),
    })),
  };
}

async function writeLegacy(
  paths: SkillinkPaths,
  packages: Record<string, LegacyPackage>,
  route: ReturnType<typeof legacyRoute>,
): Promise<void> {
  await mkdir(paths.home, { recursive: true });
  await writeFile(paths.skillsFile, JSON.stringify({ schemaVersion: 1, packages }, null, 2), 'utf8');
  await writeFile(paths.routeFile, JSON.stringify(route, null, 2), 'utf8');
}

async function completedMigrationWithLegacySkillsRestored(): Promise<{
  paths: SkillinkPaths;
  legacyRouteJson: string;
}> {
  const paths = await setup();
  const packages = { demo: legacyPackage('demo', ['1.0.0']) };
  await createContent(paths, 'demo', '1.0.0');
  await writeLegacy(
    paths,
    packages,
    legacyRoute(packages, [
      { skills: { demo: { requested: '1.0.0', resolved: '1.0.0' } } },
    ]),
  );
  const legacySkills = await readFile(paths.skillsFile, 'utf8');
  const legacyRouteJson = await readFile(paths.routeFile, 'utf8');

  await migrateV1ToV2(paths);

  // Simulate a crash after the three v2 files were written but before the
  // legacy skills.json was removed: only the v1 skills.json comes back.
  await writeFile(paths.skillsFile, legacySkills, 'utf8');

  return { paths, legacyRouteJson };
}

interface MigrateRow {
  title: string;
  packages: Record<string, LegacyPackage>;
  content: Array<[string, string]>;
  routeSkills: LegacyTarget['skills'];
  counts: { skills: number; packages: number; targets: number };
  resolved: Record<string, string>;
  versions: Record<string, string[]>;
  deep?: boolean;
}

const SUCCESS_ROWS: MigrateRow[] = [
  {
    title: 'migrates a package, a skill, and a route target',
    packages: { demo: legacyPackage('demo', ['1.0.0']) },
    content: [['demo', '1.0.0']],
    routeSkills: { demo: { requested: '1.0.0', resolved: '1.0.0' } },
    counts: { skills: 1, packages: 1, targets: 1 },
    resolved: { demo: '1.0.0' },
    versions: { demo: ['1.0.0'] },
    deep: true,
  },
  {
    title: 'preserves multiple versions and multiple skills',
    packages: { pdf: legacyPackage('pdf', ['1.0.0', '1.1.0']), review: legacyPackage('review', ['2.0.0']) },
    content: [['pdf', '1.0.0'], ['pdf', '1.1.0'], ['review', '2.0.0']],
    routeSkills: { pdf: { requested: '^1.0.0', resolved: '1.1.0' }, review: { requested: '2.0.0', resolved: '2.0.0' } },
    counts: { skills: 2, packages: 2, targets: 1 },
    resolved: { pdf: '1.1.0', review: '2.0.0' },
    versions: { pdf: ['1.0.0', '1.1.0'] },
  },
];

interface PreflightRow {
  title: string;
  packages: Record<string, LegacyPackage>;
  content?: Array<[string, string, boolean?]>;
  routeSkills?: LegacyTarget['skills'];
  message?: RegExp;
}

const PREFLIGHT_ROWS: PreflightRow[] = [
  { title: 'rejects a package with no versions', packages: { empty: legacyPackage('empty', []) }, message: /empty/ },
  { title: 'rejects missing skill content', packages: { demo: legacyPackage('demo', ['1.0.0']) } },
  {
    title: 'rejects content without SKILL.md',
    packages: { demo: legacyPackage('demo', ['1.0.0'], { kind: 'skill' }) },
    content: [['demo', '1.0.0', false]],
  },
  {
    title: 'rejects invalid tags',
    packages: { demo: legacyPackage('demo', ['1.0.0'], { tags: { latest: '9.9.9' } }) },
    content: [['demo', '1.0.0']],
  },
  {
    title: 'rejects a route reference that resolves to nothing',
    packages: { demo: legacyPackage('demo', ['1.0.0']) },
    content: [['demo', '1.0.0']],
    routeSkills: { demo: { requested: '9.9.9', resolved: '9.9.9' } },
  },
];

describe('migrateV1ToV2', () => {
  it.each(SUCCESS_ROWS)('$title', async (row) => {
    const paths = await setup();
    await writeLegacy(paths, row.packages, legacyRoute(row.packages, [{ skills: row.routeSkills }]));
    for (const [name, version] of row.content) {
      await createContent(paths, name, version);
    }

    const result = await migrateV1ToV2(paths);

    expect(result).toMatchObject({
      migrated: true,
      skillCount: row.counts.skills,
      packageCount: row.counts.packages,
      targetCount: row.counts.targets,
    });
    const packageFile = await readPackageFile(paths);
    const route = await readRouteFile(paths);
    for (const [name, version] of Object.entries(row.resolved)) {
      expect(route.targets[0]?.packages[name]?.resolved).toBe(version);
      expect(route.targets[0]?.packages[name]?.integrity).toMatch(/^sha256-/);
    }
    for (const [name, versions] of Object.entries(row.versions)) {
      expect(Object.keys(packageFile.packages[name]!.versions)).toEqual(versions);
    }
    if (row.deep) {
      const skillFile = await readSkillFile(paths);
      expect(skillFile.skills.demo?.versions['1.0.0']).toMatchObject({
        integrity: 'sha512-demo-1.0.0',
        fileCount: 1,
        size: 1,
      });
      expect(skillFile.skills.demo?.versions['1.0.0']).not.toHaveProperty('source');
      expect(packageFile.packages.demo?.versions['1.0.0']?.skills.demo).toBe('1.0.0');
    }
    expect(await pathExists(paths.skillsFile)).toBe(false);
    expect(await pathExists(paths.skillFile)).toBe(true);
    expect(await pathExists(paths.packageFile)).toBe(true);
  });

  it('copies descriptions and tags to both skills and packages', async () => {
    const paths = await setup();
    const packages = {
      demo: legacyPackage('demo', ['1.0.0'], {
        description: 'Demo skill',
        kind: 'skill',
        tags: { latest: '1.0.0' },
      }),
    };
    await createContent(paths, 'demo', '1.0.0');
    await writeLegacy(
      paths,
      packages,
      legacyRoute(packages, [{ skills: { demo: { requested: 'latest', resolved: '1.0.0' } } }]),
    );

    await migrateV1ToV2(paths);

    const skillFile = await readSkillFile(paths);
    const packageFile = await readPackageFile(paths);
    expect(skillFile.skills.demo?.description).toBe('Demo skill');
    expect(skillFile.skills.demo?.tags?.latest).toBe('1.0.0');
    expect(packageFile.packages.demo?.description).toBe('Demo skill');
    expect(packageFile.packages.demo?.tags?.latest).toBe('1.0.0');
    expect(resolvePackageVersion(packageFile, 'demo', 'latest').version).toBe('1.0.0');

    const route = await readRouteFile(paths);
    expect(route.targets[0]?.packages.demo?.requested).toBe('latest');
  });

  it('does nothing when there is no v1 skills.json', async () => {
    const paths = await setup();

    const result = await migrateV1ToV2(paths);

    expect(result.migrated).toBe(false);
    expect(await pathExists(paths.skillFile)).toBe(false);
    expect(await pathExists(paths.packageFile)).toBe(false);
  });

  it('refuses to overwrite an existing v2 skill.json that conflicts with v1 data', async () => {
    const paths = await setup();
    const packages = { demo: legacyPackage('demo', ['1.0.0']) };
    await createContent(paths, 'demo', '1.0.0');
    await mkdir(paths.home, { recursive: true });
    await writeFile(paths.skillsFile, JSON.stringify({ schemaVersion: 1, packages }), 'utf8');
    await writeFile(paths.skillFile, JSON.stringify(createEmptySkillFile()), 'utf8');

    await expect(migrateV1ToV2(paths)).rejects.toMatchObject({ code: 'PACKAGE_EXISTS' });
    expect(await pathExists(paths.packageFile)).toBe(false);
    expect(await pathExists(paths.skillsFile)).toBe(true);
  });

  it('finishes an interrupted migration when the v2 files and skills.json coexist', async () => {
    const { paths } = await completedMigrationWithLegacySkillsRestored();
    const skillJson = await readFile(paths.skillFile, 'utf8');
    const packageJson = await readFile(paths.packageFile, 'utf8');
    const routeJson = await readFile(paths.routeFile, 'utf8');

    const result = await migrateV1ToV2(paths);

    expect(result).toEqual({
      migrated: true,
      skillCount: 1,
      packageCount: 1,
      targetCount: 1,
    });
    expect(await pathExists(paths.skillsFile)).toBe(false);
    expect(await readFile(paths.skillFile, 'utf8')).toBe(skillJson);
    expect(await readFile(paths.packageFile, 'utf8')).toBe(packageJson);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeJson);
  });

  it('re-runs the migration when the crash happened before route.json was written', async () => {
    const { paths, legacyRouteJson } = await completedMigrationWithLegacySkillsRestored();
    await writeFile(paths.routeFile, legacyRouteJson, 'utf8');

    const result = await migrateV1ToV2(paths);

    expect(result).toEqual({
      migrated: true,
      skillCount: 1,
      packageCount: 1,
      targetCount: 1,
    });
    expect(await pathExists(paths.skillsFile)).toBe(false);
    expect(await pathExists(paths.skillFile)).toBe(true);
    expect(await pathExists(paths.packageFile)).toBe(true);
    expect(JSON.parse(await readFile(paths.routeFile, 'utf8')).schemaVersion).toBe(2);
  });

  it('reports an actionable conflict when v2 data cannot be explained by v1', async () => {
    const { paths } = await completedMigrationWithLegacySkillsRestored();
    const skillFile = JSON.parse(await readFile(paths.skillFile, 'utf8')) as {
      skills: Record<string, { versions: Record<string, { integrity: string }> }>;
    };
    skillFile.skills.demo!.versions['1.0.0']!.integrity = 'sha512-tampered';
    await writeFile(paths.skillFile, JSON.stringify(skillFile, null, 2), 'utf8');

    await expect(migrateV1ToV2(paths)).rejects.toMatchObject({
      code: 'PACKAGE_EXISTS',
      message: expect.stringMatching(/skillink init/),
    });
    expect(await pathExists(paths.skillsFile)).toBe(true);
  });

  it.each(PREFLIGHT_ROWS)('$title without touching the v1 files', async (row) => {
    const paths = await setup();
    const route = legacyRoute(row.packages, [{ skills: row.routeSkills ?? {} }]);
    await writeLegacy(paths, row.packages, route);
    for (const [name, version, withSkillMd] of row.content ?? []) {
      await createContent(paths, name, version, withSkillMd);
    }
    const oldSkills = await readFile(paths.skillsFile, 'utf8');
    const oldRoute = await readFile(paths.routeFile, 'utf8');

    await expect(migrateV1ToV2(paths)).rejects.toMatchObject(
      row.message ? { code: 'IO_ERROR', message: row.message } : { code: 'IO_ERROR' },
    );

    expect(await readFile(paths.skillsFile, 'utf8')).toBe(oldSkills);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(oldRoute);
    expect(await pathExists(paths.skillFile)).toBe(false);
    expect(await pathExists(paths.packageFile)).toBe(false);
  });
});
