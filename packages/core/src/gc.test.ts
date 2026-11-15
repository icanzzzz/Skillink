import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type SkillinkPaths,
  type TargetRoute,
} from '@skillink/shared';
import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { doctor } from './doctor/index.js';
import { gc, planGc } from './gc.js';
import { importSkill } from './import-skill.js';
import { createPackageVersion, readPackageFile } from './package-store.js';
import { addRouteEntry, readRouteFile, writeRouteFile } from './route.js';
import { readSkillFile, setSkillTag } from './skill-store.js';
import { addTarget } from './target.js';

const SKILLS = [['pdf', '1.0.0'], ['pdf', '1.1.0'], ['review', '1.0.0']] as const;

async function setup(): Promise<{ paths: SkillinkPaths; targetPath: string }> {
  const root = await tempDir('skillink-gc-');
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(path.join(root, 'home'));

  for (const [name, version] of SKILLS) {
    const source = await makeSkillSource({
      skillMd: `# ${name} ${version}`,
      files: { 'content.txt': `${name}@${version}` },
      prefix: `skillink-gc-source-${name}-${version}-`,
    });
    await importSkill({ sourceDir: source, name, version, home: paths.home });
  }
  const packs: Array<{ name: string; skills: Record<string, string>; packages?: Record<string, string> }> = [
    { name: 'frontend', skills: { pdf: '1.0.0', review: '1.0.0' } },
    { name: 'base', skills: { review: '1.0.0' } },
    { name: 'nested', packages: { base: '1.0.0' }, skills: {} },
  ];
  for (const pkg of packs) {
    await createPackageVersion({ paths, version: '1.0.0', ...pkg });
  }
  await addTarget({ paths, id: 'project-a', path: targetPath, mode: 'link' });
  return { paths, targetPath };
}

function candidateNames(report: { candidates: Array<{ name: string; version: string }> }): string[] {
  return report.candidates.map((candidate) => `${candidate.name}@${candidate.version}`);
}

async function addFrontend(paths: SkillinkPaths): Promise<void> {
  await addRouteEntry({ paths, targetId: 'project-a', name: 'frontend', requested: '1.0.0' });
}

async function updateTarget(paths: SkillinkPaths, update: (target: TargetRoute) => void): Promise<void> {
  const route = await readRouteFile(paths);
  update(route.targets[0]!);
  await writeRouteFile(paths, route);
}

interface PlanRow {
  title: string;
  maxAgeDays: number;
  expected: string[];
}

const PLAN_ROWS: PlanRow[] = [
  {
    title: 'reports every unreferenced skill version in a dry run',
    maxAgeDays: 0,
    expected: ['pdf@1.0.0', 'pdf@1.1.0', 'review@1.0.0'],
  },
  { title: 'respects maxAgeDays for recent skill versions', maxAgeDays: 7, expected: [] },
];

interface ReferenceRow extends PlanRow {
  prepare?: (paths: SkillinkPaths) => Promise<void>;
  keepTagged?: boolean;
}

const REFERENCE_ROWS: ReferenceRow[] = [
  {
    title: 'keeps skills referenced by a route package',
    maxAgeDays: 0,
    expected: ['pdf@1.1.0'],
    prepare: addFrontend,
  },
  {
    title: 'keeps skills referenced through nested packages',
    maxAgeDays: 0,
    expected: ['pdf@1.0.0', 'pdf@1.1.0'],
    prepare: async (paths) => {
      await addRouteEntry({ paths, targetId: 'project-a', name: 'nested', requested: '1.0.0' });
    },
  },
  {
    title: 'counts a disabled target as a reference',
    maxAgeDays: 0,
    expected: ['pdf@1.1.0'],
    prepare: async (paths) => {
      await addFrontend(paths);
      await updateTarget(paths, (target) => {
        target.enabled = false;
      });
    },
  },
  {
    title: 'counts a disabled package lock as a reference',
    maxAgeDays: 0,
    expected: ['pdf@1.1.0'],
    prepare: async (paths) => {
      await addFrontend(paths);
      await updateTarget(paths, (target) => {
        target.packages.frontend!.enabled = false;
      });
    },
  },
  {
    title: 'keeps tagged skill versions when keepTagged is true',
    maxAgeDays: 0,
    expected: ['pdf@1.1.0', 'review@1.0.0'],
    prepare: async (paths) => {
      await setSkillTag(paths, 'pdf', '1.0.0', 'latest');
    },
  },
  {
    title: 'collects tagged skill versions when keepTagged is false',
    maxAgeDays: 0,
    expected: ['pdf@1.0.0', 'pdf@1.1.0', 'review@1.0.0'],
    keepTagged: false,
    prepare: async (paths) => {
      await setSkillTag(paths, 'pdf', '1.0.0', 'latest');
    },
  },
];

describe('garbage collection', () => {
  it.each(PLAN_ROWS)('$title', async (row) => {
    const { paths } = await setup();

    const report = await planGc(paths, { maxAgeDays: row.maxAgeDays });

    expect(report.dryRun).toBe(true);
    expect(candidateNames(report)).toEqual(row.expected);
    expect(await pathExists(getSkillDir(paths, 'pdf', '1.0.0'))).toBe(true);
  });

  it.each(REFERENCE_ROWS)('$title', async (row) => {
    const { paths } = await setup();
    await row.prepare?.(paths);

    const report = await planGc(paths, { maxAgeDays: row.maxAgeDays, keepTagged: row.keepTagged });

    expect(candidateNames(report)).toEqual(row.expected);
  });

  it('deletes unreferenced skill versions and reports the now-dangling package', async () => {
    const { paths } = await setup();

    const report = await gc(paths, { dryRun: false, maxAgeDays: 0 });

    expect(report.dryRun).toBe(false);
    expect(report.removed).toHaveLength(3);
    expect(report.freedBytes).toBeGreaterThan(0);
    expect(await pathExists(path.join(paths.libraryDir, 'pdf'))).toBe(false);
    expect(await pathExists(path.join(paths.libraryDir, 'review'))).toBe(false);
    expect((await readSkillFile(paths)).skills).toEqual({});
    expect((await readPackageFile(paths)).packages.frontend).toBeDefined();
    expect((await doctor({ paths })).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'SKILL_NOT_FOUND', packageName: 'frontend' }),
      ]),
    );
  });
});
