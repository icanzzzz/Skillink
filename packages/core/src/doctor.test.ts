import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type DoctorReport,
  type PackageFile,
  type SkillinkPaths,
  type StatusReport,
} from '@skillink/shared';
import { makeSkillSource, tempDir } from '@test-support';
import { apply } from './apply.js';
import { doctor } from './doctor/index.js';
import { importSkill } from './import-skill.js';
import { computePackageIntegrity } from './package-graph.js';
import {
  createPackageVersion,
  readPackageFile,
  writePackageFile,
} from './package-store.js';
import { addRouteEntry, readRouteFile, writeRouteFile } from './route.js';
import { removeSkillVersion } from './skill-store.js';
import { addTarget } from './target.js';

interface Fixture {
  paths: SkillinkPaths;
  targetPath: string;
}

interface LinkCase {
  label: string;
  expected: Record<string, unknown>;
  arrange?: (fixture: Fixture) => Promise<void>;
  statusReport?: (paths: SkillinkPaths) => StatusReport;
}

async function importSkillVersion(
  home: string,
  name: string,
  version: string,
): Promise<void> {
  const source = await makeSkillSource({
    skillMd: `# ${name} ${version}`,
    files: { 'content.txt': `${name}@${version}` },
    prefix: `skillink-doctor-source-${name}-${version}-`,
  });
  await importSkill({ sourceDir: source, name, version, home });
}

async function setup(): Promise<Fixture> {
  const root = await tempDir('skillink-doctor-');
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(home);
  await importSkillVersion(home, 'pdf', '1.0.0');
  await importSkillVersion(home, 'review', '1.0.0');
  await createPackageVersion({
    paths,
    name: 'frontend',
    version: '1.0.0',
    skills: { pdf: '1.0.0', review: '1.0.0' },
  });
  await addTarget({ paths, id: 'project-a', path: targetPath, mode: 'link' });
  await addRouteEntry({
    paths,
    targetId: 'project-a',
    name: 'frontend',
    requested: '1.0.0',
  });
  return { paths, targetPath };
}

async function addEntries(paths: SkillinkPaths, ...names: string[]): Promise<void> {
  for (const name of names) {
    await addRouteEntry({ paths, targetId: 'project-a', name, requested: '1.0.0' });
  }
}

function expectIssue(report: DoctorReport, expected: Record<string, unknown>): void {
  expect(report.issues).toContainEqual(expect.objectContaining(expected));
}

describe('doctor', () => {
  it.each(['link', 'copy'] as const)(
    'reports a healthy %s target without repository metadata issues',
    async (mode) => {
      const { paths } = await setup();
      if (mode === 'copy') {
        const route = await readRouteFile(paths);
        route.targets[0]!.mode = 'copy';
        await writeRouteFile(paths, route);
      }
      await mkdir(path.join(paths.libraryDir, '.git', 'objects'), { recursive: true });
      await writeFile(path.join(paths.libraryDir, '.gitattributes'), '* -text\n', 'utf8');
      await apply({ paths });

      const report = await doctor({ paths });

      expect(report.issues).toEqual([]);
      expect(report.ok).toBe(true);
    },
  );

  it('reports an unsafe target path', async () => {
    const { paths } = await setup();
    const route = await readRouteFile(paths);
    route.targets[0]!.path = path.parse(paths.home).root;
    await writeRouteFile(paths, route);

    const report = await doctor({ paths });

    expectIssue(report, { code: 'UNSAFE_PATH', targetId: 'project-a' });
  });

  it('reports a missing SKILL.md', async () => {
    const { paths } = await setup();
    await rm(path.join(getSkillDir(paths, 'pdf', '1.0.0'), 'SKILL.md'));

    const report = await doctor({ paths });

    expectIssue(report, { code: 'SKILL_MD_MISSING', name: 'pdf' });
  });

  it('reports skill content that no longer matches skill.json', async () => {
    const { paths } = await setup();
    await writeFile(
      path.join(getSkillDir(paths, 'pdf', '1.0.0'), 'content.txt'),
      'tampered',
      'utf8',
    );

    const report = await doctor({ paths });

    expectIssue(report, {
      code: 'SKILL_INTEGRITY_MISMATCH',
      name: 'pdf',
      version: '1.0.0',
    });
  });

  it('does not report an empty removed skill directory as orphan', async () => {
    const { paths } = await setup();
    await importSkillVersion(paths.home, 'temp', '1.0.0');
    await removeSkillVersion(paths, 'temp', '1.0.0');

    const report = await doctor({ paths });

    expect(
      report.issues.filter(
        (issue) => issue.code === 'ORPHAN_CONTENT' && issue.name === 'temp',
      ),
    ).toEqual([]);
  });

  it('reports names that collide case-insensitively', async () => {
    const { paths } = await setup();
    await writePackageFile(paths, {
      schemaVersion: 2,
      packages: {
        Demo: { versions: { '1.0.0': { packages: {}, skills: { pdf: '1.0.0' } } } },
        demo: { versions: { '1.0.0': { packages: {}, skills: { pdf: '1.0.0' } } } },
      },
    });

    const report = await doctor({ paths });

    expectIssue(report,  {
      code: 'INVALID_CONFIG',
      message: expect.stringMatching(/case-insensitive/i),
    });
  });

  it('reports a package that references a missing skill', async () => {
    const { paths } = await setup();
    const packageFile: PackageFile = {
      schemaVersion: 2,
      packages: {
        frontend: {
          versions: { '1.0.0': { packages: {}, skills: { ghost: '1.0.0' } } },
        },
      },
    };
    await writePackageFile(paths, packageFile);

    const report = await doctor({ paths });

    expectIssue(report, { code: 'SKILL_NOT_FOUND', name: 'ghost', packageName: 'frontend' });
  });

  it('reports a route package version missing from package.json', async () => {
    const { paths } = await setup();
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.ghost = {
      requested: '1.0.0',
      resolved: '1.0.0',
      integrity: 'sha256-ghost',
      enabled: true,
    };
    await writeRouteFile(paths, route);

    const report = await doctor({ paths });

    expectIssue(report, { code: 'ROUTE_MISSING_VERSION', name: 'ghost' });
  });

  it('reports a package graph cycle', async () => {
    const { paths } = await setup();
    const packageFile: PackageFile = {
      schemaVersion: 2,
      packages: {
        a: { versions: { '1.0.0': { packages: { b: '1.0.0' }, skills: {} } } },
        b: { versions: { '1.0.0': { packages: { a: '1.0.0' }, skills: {} } } },
      },
    };
    await writePackageFile(paths, packageFile);

    const report = await doctor({ paths });

    expectIssue(report, { code: 'PACKAGE_CYCLE' });
  });

  it('reports a skill version conflict inside a target', async () => {
    const { paths } = await setup();
    await importSkillVersion(paths.home, 'pdf', '1.1.0');
    await createPackageVersion({
      paths,
      name: 'pdf-old',
      version: '1.0.0',
      skills: { pdf: '1.0.0' },
    });
    await createPackageVersion({
      paths,
      name: 'pdf-new',
      version: '1.0.0',
      skills: { pdf: '1.1.0' },
    });
    const packageFile = await readPackageFile(paths);
    const route = await readRouteFile(paths);
    route.targets[0]!.packages = Object.fromEntries(
      ['pdf-old', 'pdf-new'].map((name) => [
        name,
        {
          requested: '1.0.0',
          resolved: '1.0.0',
          integrity: computePackageIntegrity(packageFile, [{ name, version: '1.0.0' }]),
          enabled: true,
        },
      ]),
    );
    await writeRouteFile(paths, route);

    const report = await doctor({ paths });

    expectIssue(report, { code: 'SKILL_VERSION_CONFLICT', targetId: 'project-a' });
  });

  it('reports every stale route lock', async () => {
    const { paths } = await setup();
    await createPackageVersion({
      paths,
      name: 'docs',
      version: '1.0.0',
      skills: { pdf: '1.0.0' },
    });
    await addEntries(paths, 'docs');
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.frontend!.integrity = 'sha256-wrong';
    route.targets[0]!.packages.docs!.integrity = 'sha256-wrong';
    await writeRouteFile(paths, route);

    const report = await doctor({ paths });
    const stale = report.issues.filter(
      (issue) => issue.code === 'PACKAGE_INTEGRITY_MISMATCH',
    );

    expect(stale.map((issue) => issue.name).sort()).toEqual(['docs', 'frontend']);
  });

  const linkCases: LinkCase[] = [
    {
      label: 'a scanned status report',
      expected: { code: 'LINK_ISSUE', name: 'pdf', targetId: 'project-a' },
      arrange: async ({ paths, targetPath }) => {
        await apply({ paths });
        await rm(path.join(targetPath, 'pdf'));
      },
    },
    {
      label: 'a provided status report',
      expected: { code: 'LINK_ISSUE', name: 'fake-skill' },
      statusReport: (paths) => ({
        healthy: false,
        entries: [
          {
            targetId: 'project-a',
            targetPath: paths.home,
            name: 'fake-skill',
            version: '1.0.0',
            state: 'missing',
            path: paths.home,
          },
        ],
      }),
    },
  ];

  it.each(linkCases)('reports LINK_ISSUE from $label', async ({ arrange, statusReport, expected }) => {
    const fixture = await setup();
    await arrange?.(fixture);

    const report = await doctor({
      paths: fixture.paths,
      statusReport: statusReport?.(fixture.paths),
    });

    expectIssue(report, expected);
  });
});
