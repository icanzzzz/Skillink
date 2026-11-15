import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SkillFileSchema, getSkillinkPaths, type SkillinkPaths } from '@skillink/shared';
import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { apply } from './apply.js';
import { doctor } from './doctor/index.js';
import {
  ensureControlRepo,
  ensureSkillsRepo,
  gitAddAll,
  gitCommit,
  gitHead,
  gitLog,
  isGitAvailable,
} from './git.js';
import { withHomeLock } from './git-lock.js';
import { importSkill } from './import-skill.js';
import { createPackageVersion } from './package-store.js';
import { rollbackTo } from './rollback.js';
import { addRouteEntry, readRouteFile, removeRouteEntry, writeRouteFile } from './route.js';
import { addTarget, removeTarget } from './target.js';

interface Seed {
  paths: SkillinkPaths;
  targetA: string;
  targetB: string;
  revision: string;
}

async function seed(): Promise<Seed> {
  const home = await tempDir('skillink-rollback-home-');
  const paths = getSkillinkPaths(home);
  await ensureControlRepo(paths);
  await ensureSkillsRepo(paths);

  const source = await makeSkillSource({ skillMd: '# demo', prefix: 'skillink-rollback-source-' });
  await importSkill({ sourceDir: source, name: 'demo', version: '1.0.0', home });
  await createPackageVersion({ paths, name: 'bundle', version: '1.0.0', skills: { demo: '1.0.0' } });

  const targetA = await tempDir('skillink-rollback-target-a-');
  const targetB = await tempDir('skillink-rollback-target-b-');
  await addTarget({ paths, id: 'project-a', path: targetA });
  await addTarget({ paths, id: 'project-b', path: targetB });
  for (const targetId of ['project-a', 'project-b']) {
    await addRouteEntry({ paths, targetId, name: 'bundle', requested: '1.0.0' });
  }
  await apply({ paths });

  await writeFile(path.join(targetA, 'keep.txt'), 'keep', 'utf8');
  await mkdir(path.join(targetA, 'unknown-dir'), { recursive: true });
  await mkdir(path.join(targetA, '.git'), { recursive: true });

  await gitAddAll(paths, 'control');
  const revision = await gitCommit(paths, 'control', 'skillink(init): initialize control plane');
  await gitAddAll(paths, 'skills');
  await gitCommit(paths, 'skills', 'skillink(skills): add demo@1.0.0');

  return { paths, targetA, targetB, revision };
}

interface ReapplyRow {
  title: string;
  apply: boolean;
  demo: { targetA: boolean; targetB: boolean };
}

const REAPPLY_ROWS: ReapplyRow[] = [
  {
    title: 'restores config and re-applies every target in one commit',
    apply: true,
    demo: { targetA: true, targetB: true },
  },
  {
    title: 'restores config only when apply is false',
    apply: false,
    demo: { targetA: false, targetB: false },
  },
];

interface SkillReconcileRow {
  title: string;
  mutate: 'remove-content' | 'add-version';
  restored: string | null;
  removed: string | null;
  versions: Record<string, boolean>;
  doctorOk?: boolean;
}

const SKILL_ROWS: SkillReconcileRow[] = [
  {
    title: 'restores missing skill content from the skills repository',
    mutate: 'remove-content',
    restored: '1.0.0',
    removed: null,
    versions: { '1.0.0': true, '1.1.0': false },
  },
  {
    title: 'removes skill versions added after the target commit',
    mutate: 'add-version',
    restored: null,
    removed: '1.1.0',
    versions: { '1.0.0': true, '1.1.0': false },
    doctorOk: true,
  },
];

describe.skipIf(!(await isGitAvailable()))('rollback', () => {
  it.each(REAPPLY_ROWS)('$title', async (row) => {
    const { paths, targetA, targetB, revision } = await seed();
    await removeRouteEntry({ paths, targetId: 'project-a', name: 'bundle' });
    await removeTarget({ paths, id: 'project-b' });
    const targetC = await tempDir('skillink-rollback-target-c-');
    await addTarget({ paths, id: 'project-c', path: targetC });
    await addRouteEntry({ paths, targetId: 'project-c', name: 'bundle', requested: '1.0.0' });
    await apply({ paths });
    await gitAddAll(paths, 'control');
    await gitCommit(paths, 'control', 'skillink(target): add project-c');
    const before = await gitLog(paths, 'control');

    const result = await rollbackTo({ paths, revision, apply: row.apply });

    const route = await readRouteFile(paths);
    expect(route.targets.map((target) => target.id)).toEqual(['project-a', 'project-b']);
    expect(await pathExists(path.join(targetA, 'demo'))).toBe(row.demo.targetA);
    expect(await pathExists(path.join(targetB, 'demo'))).toBe(row.demo.targetB);
    expect(await pathExists(path.join(targetC, 'demo'))).toBe(false);
    expect(await pathExists(path.join(targetA, 'keep.txt'))).toBe(true);
    expect(await pathExists(path.join(targetA, 'unknown-dir'))).toBe(true);
    expect(await pathExists(path.join(targetA, '.git'))).toBe(true);

    const after = await gitLog(paths, 'control');
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]?.reason).toBe(`skillink(rollback): restore ${revision.slice(0, 7)}`);
    expect(result.commit).toBe(after[0]?.id);
    expect(result.removedTargets).toEqual(['project-a', 'project-c']);
  });

  it.each(SKILL_ROWS)('$title', async (row) => {
    const { paths, revision } = await seed();
    if (row.mutate === 'remove-content') {
      await rm(path.join(paths.libraryDir, 'demo', '1.0.0'), { recursive: true, force: true });
      await gitAddAll(paths, 'skills');
      await gitCommit(paths, 'skills', 'skillink(skills): remove demo');
    } else {
      const source = await makeSkillSource({ skillMd: '# demo newer', prefix: 'skillink-rollback-source-newer-' });
      await importSkill({ sourceDir: source, name: 'demo', version: '1.1.0', home: paths.home });
      await gitAddAll(paths, 'control');
      await gitCommit(paths, 'control', 'skillink(skill): add demo@1.1.0');
      await gitAddAll(paths, 'skills');
      await gitCommit(paths, 'skills', 'skillink(skills): add demo@1.1.0');
    }

    const result = await rollbackTo({ paths, revision });

    for (const [version, present] of Object.entries(row.versions)) {
      expect(await pathExists(path.join(paths.libraryDir, 'demo', version, 'SKILL.md'))).toBe(present);
    }
    expect(result.restoredSkills).toEqual(
      row.restored ? [expect.objectContaining({ name: 'demo', version: row.restored })] : [],
    );
    expect(result.removedSkills).toEqual(row.removed ? [{ name: 'demo', version: row.removed }] : []);
    if (row.doctorOk) {
      expect((await doctor({ paths })).ok).toBe(true);
    }
    expect((await gitLog(paths, 'skills'))[0]?.reason).toBe(
      `skillink(skills): restore ${revision.slice(0, 7)}`,
    );
  });

  it('reports SKILL_CONTENT_NOT_IN_GIT when content is unavailable', async () => {
    const { paths } = await seed();
    const revision = await gitHead(paths, 'control');
    await rm(path.join(paths.libraryDir, 'demo'), { recursive: true, force: true });
    await rm(path.join(paths.libraryDir, '.git'), { recursive: true, force: true });
    await ensureSkillsRepo(paths);
    await gitAddAll(paths, 'skills');
    await gitCommit(paths, 'skills', 'skillink(skills): reset');

    await expect(rollbackTo({ paths, revision: revision! })).rejects.toMatchObject({
      code: 'SKILL_CONTENT_NOT_IN_GIT',
    });
  });

  it('restores the control plane to its starting commit on failure', async () => {
    const { paths, revision } = await seed();
    const route = await readRouteFile(paths);
    const brokenTarget = await tempDir('skillink-rollback-target-broken-');
    route.targets.push({
      id: 'broken',
      path: brokenTarget,
      mode: 'link',
      enabled: true,
      packages: {
        ghost: { requested: 'ghost@1.0.0', resolved: '1.0.0', integrity: 'missing', enabled: true },
      },
    });
    await writeRouteFile(paths, route);
    await gitAddAll(paths, 'control');
    const startHead = await gitCommit(paths, 'control', 'skillink(target): add broken');
    const startRoute = await readFile(paths.routeFile, 'utf8');

    await expect(rollbackTo({ paths, revision })).rejects.toBeInstanceOf(Error);

    expect(await gitHead(paths, 'control')).toBe(startHead);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(startRoute);
    expect(SkillFileSchema.parse(JSON.parse(await readFile(paths.skillFile, 'utf8')))).toBeDefined();
  });

  it('rejects a revision that does not contain the full control plane', async () => {
    const { paths } = await seed();
    await rm(paths.skillFile);
    await gitAddAll(paths, 'control');
    const head = await gitCommit(paths, 'control', 'test: delete skill.json');
    const routeBefore = await readFile(paths.routeFile, 'utf8');

    await expect(rollbackTo({ paths, revision: head })).rejects.toMatchObject({
      code: 'HISTORY_NOT_FOUND',
      message: expect.stringContaining('skill.json'),
    });
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });

  it('rejects a dirty control plane before touching targets', async () => {
    const { paths, revision } = await seed();
    await writeFile(paths.routeFile, JSON.stringify({ schemaVersion: 2, targets: [] }), 'utf8');

    await expect(rollbackTo({ paths, revision })).rejects.toMatchObject({ code: 'GIT_DIRTY' });
  });

  it('acquires the home lock itself', async () => {
    const { paths, revision } = await seed();

    await withHomeLock(paths, async () => {
      await expect(
        rollbackTo({ paths, revision, lockOptions: { retryMs: 10, timeoutMs: 50, staleMs: 60_000 } }),
      ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    });
  });
});
