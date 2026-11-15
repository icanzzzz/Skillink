import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type SkillinkPaths,
  type StatusReport,
} from '@skillink/shared';
import { makeSkillSource, tempDir } from '@test-support';
import { apply } from './apply.js';
import { doctor } from './doctor/index.js';
import { importSkill } from './import-skill.js';
import { createDirectoryLink } from './links.js';
import { computePackageIntegrity } from './package-graph.js';
import {
  createPackageVersion,
  readPackageFile,
  writePackageFile,
} from './package-store.js';
import { addRouteEntry, readRouteFile, writeRouteFile } from './route.js';
import { status } from './status.js';
import { addTarget, setTargetMode } from './target.js';

interface Fixture {
  paths: SkillinkPaths;
  targetPath: string;
}

interface MissingCase {
  label: string;
  expected: Record<string, unknown>;
  arrange: (fixture: Fixture) => Promise<void>;
}

async function importSkillVersion(
  home: string,
  name: string,
  version: string,
): Promise<void> {
  const source = await makeSkillSource({
    skillMd: `# ${name} ${version}`,
    files: { 'content.txt': `${name}@${version}` },
    prefix: `skillink-status-source-${name}-${version}-`,
  });
  await importSkill({ sourceDir: source, name, version, home });
}

async function setup(): Promise<Fixture> {
  const root = await tempDir('skillink-status-');
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(home);
  for (const [name, version] of [
    ['pdf', '1.0.0'],
    ['pdf', '1.1.0'],
    ['review', '1.0.0'],
    ['docs', '1.0.0'],
  ] as const) {
    await importSkillVersion(home, name, version);
  }
  for (const [name, version, skills] of [
    ['pdf-pack', '1.0.0', { pdf: '1.0.0' }],
    ['pdf-pack', '1.1.0', { pdf: '1.1.0' }],
    ['pdf-new', '1.0.0', { pdf: '1.1.0' }],
    ['pdf-old', '1.0.0', { pdf: '1.0.0' }],
    ['combo', '1.0.0', { pdf: '1.0.0', review: '1.0.0' }],
    ['docs-pack', '1.0.0', { docs: '1.0.0', review: '1.0.0' }],
    ['same', '1.0.0', { pdf: '1.0.0' }],
  ] as const) {
    await createPackageVersion({ paths, name, version, skills });
  }
  await addTarget({ paths, id: 'project-a', path: targetPath, mode: 'link' });
  return { paths, targetPath };
}

async function useCopyTarget(paths: SkillinkPaths): Promise<void> {
  const route = await readRouteFile(paths);
  route.targets[0]!.mode = 'copy';
  await writeRouteFile(paths, route);
}

async function addEntries(paths: SkillinkPaths, ...names: string[]): Promise<void> {
  for (const name of names) {
    await addRouteEntry({ paths, targetId: 'project-a', name, requested: '1.0.0' });
  }
}

function expectEntry(report: StatusReport, expected: Record<string, unknown>): void {
  expect(report.entries).toContainEqual(expect.objectContaining(expected));
}

describe('status', () => {
  it.each(['link', 'copy'] as const)(
    'reports ok for correctly applied %s skills and deduplicates versions',
    async (mode) => {
      const { paths } = await setup();
      if (mode === 'copy') await useCopyTarget(paths);
      await addEntries(paths, 'combo', 'pdf-pack', 'same');
      await apply({ paths });

      const report = await status({ paths });

      expect(report.healthy).toBe(true);
      expectEntry(report, { name: 'pdf', state: 'ok', version: '1.0.0' });
      expectEntry(report, { name: 'review', state: 'ok', version: '1.0.0' });
      expect(report.entries.filter((entry) => entry.name === 'pdf')).toHaveLength(1);
    },
  );

  const missingCases: MissingCase[] = [
    {
      label: 'a missing link entry',
      expected: { name: 'pdf', state: 'missing' },
      arrange: async ({ paths, targetPath }) => {
        await addEntries(paths, 'combo');
        await apply({ paths });
        await rm(path.join(targetPath, 'pdf'));
      },
    },
    {
      label: 'a missing copy entry',
      expected: { name: 'pdf', state: 'missing' },
      arrange: async ({ paths, targetPath }) => {
        await useCopyTarget(paths);
        await addEntries(paths, 'combo');
        await apply({ paths });
        await rm(path.join(targetPath, 'pdf'), { recursive: true, force: true });
      },
    },
    {
      label: 'a package version missing from package.json',
      expected: { name: 'pdf-pack', packageName: 'pdf-pack', state: 'missing' },
      arrange: async ({ paths }) => {
        await addEntries(paths, 'pdf-pack');
        await writePackageFile(paths, { schemaVersion: 2, packages: {} });
      },
    },
  ];

  it.each(missingCases)('reports missing for $label', async ({ arrange, expected }) => {
    const fixture = await setup();
    await arrange(fixture);

    const report = await status({ paths: fixture.paths });

    expect(report.healthy).toBe(false);
    expectEntry(report, expected);
  });

  it.each(['link', 'copy'] as const)(
    'reports wrong-mode for a competing %s entry',
    async (mode) => {
      const { paths, targetPath } = await setup();
      await addEntries(paths, 'pdf-pack');
      if (mode === 'link') {
        await mkdir(path.join(targetPath, 'pdf'));
      } else {
        await useCopyTarget(paths);
        await createDirectoryLink(
          getSkillDir(paths, 'pdf', '1.0.0'),
          path.join(targetPath, 'pdf'),
        );
      }

      const report = await status({ paths });

      expect(report.healthy).toBe(false);
      expectEntry(report, { name: 'pdf', state: 'wrong-mode' });
    },
  );

  it('reports wrong-mode after a mode switch until the user applies', async () => {
    const { paths } = await setup();
    await addEntries(paths, 'combo');
    await apply({ paths });
    await setTargetMode(paths, 'project-a', 'copy');

    const beforeApply = await status({ paths });
    expect(beforeApply.healthy).toBe(false);
    expectEntry(beforeApply, { name: 'pdf', state: 'wrong-mode' });
    expectEntry(beforeApply, { name: 'review', state: 'wrong-mode' });
    const diagnosis = await doctor({ paths, statusReport: beforeApply });
    expect(diagnosis.ok).toBe(false);
    expect(diagnosis.issues).toContainEqual(
      expect.objectContaining({ code: 'LINK_ISSUE', targetId: 'project-a' }),
    );

    await apply({ paths });
    expect((await status({ paths })).healthy).toBe(true);
  });

  it('reports broken-link for a dangling skill link', async () => {
    const { paths, targetPath } = await setup();
    await addEntries(paths, 'pdf-pack');
    const missing = path.join(await tempDir('skillink-status-missing-target-'), 'gone');
    await mkdir(missing);
    await createDirectoryLink(missing, path.join(targetPath, 'pdf'));
    await rm(missing, { recursive: true, force: true });

    const report = await status({ paths });

    expectEntry(report, { name: 'pdf', state: 'broken-link' });
  });

  it.each(['link', 'copy'] as const)(
    'reports wrong-version for a %s target',
    async (mode) => {
      const { paths, targetPath } = await setup();
      if (mode === 'copy') await useCopyTarget(paths);
      await addEntries(paths, 'pdf-pack');
      await apply({ paths });
      if (mode === 'link') {
        await addRouteEntry({
          paths,
          targetId: 'project-a',
          name: 'pdf-pack',
          requested: '1.1.0',
        });
      } else {
        await writeFile(path.join(targetPath, 'pdf', 'content.txt'), 'changed', 'utf8');
      }

      const report = await status({ paths });

      expect(report.healthy).toBe(false);
      if (mode === 'link') {
        expectEntry(report, {
          name: 'pdf',
          state: 'wrong-version',
          version: '1.1.0',
          sourcePath: getSkillDir(paths, 'pdf', '1.1.0'),
        });
      } else {
        expectEntry(report, { name: 'pdf', state: 'wrong-version', version: '1.0.0' });
      }
    },
  );

  it('reports a skill version conflict for the target', async () => {
    const { paths } = await setup();
    const packageFile = await readPackageFile(paths);
    const route = await readRouteFile(paths);
    const target = route.targets[0]!;
    for (const name of ['pdf-new', 'pdf-old']) {
      target.packages[name] = {
        requested: '1.0.0',
        resolved: '1.0.0',
        integrity: computePackageIntegrity(packageFile, [{ name, version: '1.0.0' }]),
        enabled: true,
      };
    }
    await writeRouteFile(paths, route);

    const report = await status({ paths });

    expect(report.healthy).toBe(false);
    expectEntry(report, {
      state: 'conflict',
      detail: expect.stringContaining('SKILL_VERSION_CONFLICT'),
    });
  });

  it('marks a disabled target as disabled and keeps the report healthy', async () => {
    const { paths } = await setup();
    await addEntries(paths, 'combo');
    const route = await readRouteFile(paths);
    route.targets[0]!.enabled = false;
    await writeRouteFile(paths, route);

    const report = await status({ paths });

    expect(report.healthy).toBe(true);
    expectEntry(report, { name: '<target>', state: 'disabled', targetId: 'project-a' });
  });

  it('reports every stale route lock', async () => {
    const { paths } = await setup();
    await addEntries(paths, 'combo', 'docs-pack');
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.combo!.integrity = 'sha256-wrong';
    route.targets[0]!.packages['docs-pack']!.integrity = 'sha256-wrong';
    await writeRouteFile(paths, route);

    const report = await status({ paths });
    const stale = report.entries.filter((entry) =>
      entry.detail?.includes('PACKAGE_INTEGRITY_MISMATCH'),
    );

    expect(stale.map((entry) => entry.name)).toEqual(['combo', 'docs-pack']);
  });

  it.each(['link', 'copy'] as const)(
    'ignores %s entries outside the route',
    async (mode) => {
      const { paths, targetPath } = await setup();
      if (mode === 'copy') await useCopyTarget(paths);
      await addEntries(paths, 'pdf-pack');
      await apply({ paths });
      const source = getSkillDir(paths, 'review', '1.0.0');
      const destination = path.join(targetPath, 'review');
      if (mode === 'link') await createDirectoryLink(source, destination);
      else await cp(source, destination, { recursive: true });

      const report = await status({ paths });

      expect(report.healthy).toBe(true);
      expect(report.entries.some((entry) => entry.name === 'review')).toBe(false);
    },
  );
});
