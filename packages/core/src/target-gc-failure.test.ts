import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSkillinkPaths, type SkillinkPaths } from '@skillink/shared';

const state = vi.hoisted(() => ({
  failRmPath: '',
  failRenameTo: '',
  failUnlinkPath: '',
  failStatPath: '',
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rm: async (target: Parameters<typeof actual.rm>[0], options?: Parameters<typeof actual.rm>[1]) => {
      if (state.failRmPath && String(target) === state.failRmPath) {
        throw Object.assign(new Error('EIO: simulated delete failure'), { code: 'EIO' });
      }
      return actual.rm(target, options);
    },
    rename: async (from: string, to: string) => {
      if (state.failRenameTo && to === state.failRenameTo) {
        throw Object.assign(new Error('EIO: simulated write failure'), { code: 'EIO' });
      }
      return actual.rename(from, to);
    },
    unlink: async (target: Parameters<typeof actual.unlink>[0]) => {
      if (state.failUnlinkPath && String(target) === state.failUnlinkPath) {
        throw Object.assign(new Error('EIO: simulated unlink failure'), { code: 'EIO' });
      }
      return actual.unlink(target);
    },
    stat: async (target: Parameters<typeof actual.stat>[0], options?: Parameters<typeof actual.stat>[1]) => {
      if (state.failStatPath && String(target) === state.failStatPath) {
        throw Object.assign(new Error('EIO: simulated stat failure'), { code: 'EIO' });
      }
      return actual.stat(target, options);
    },
  };
});

import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { getSkillDir } from '@skillink/shared';
import { importSkill } from './import-skill.js';
import { createDirectoryLink } from './links.js';
import { createPackageVersion } from './package-store.js';
import { addRouteEntry, readRouteFile, removeRouteEntry, setPackageEnabled } from './route.js';
import { addTarget, removeTarget, setTargetEnabled } from './target.js';

async function setup(): Promise<{ paths: SkillinkPaths; targetPath: string }> {
  const root = await tempDir('skillink-target-gc-failure-');
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'target');
  await mkdir(targetPath, { recursive: true });
  for (const name of ['pdf', 'review']) {
    await importSkill({
      sourceDir: await makeSkillSource({ skillMd: '# pdf' }),
      name,
      version: '1.0.0',
      home,
    });
  }
  const paths = getSkillinkPaths(home);
  await createPackageVersion({ paths, name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0', review: '1.0.0' } });
  await addTarget({ paths, id: 'project-a', path: targetPath });
  await addRouteEntry({ paths, targetId: 'project-a', name: 'frontend', requested: '1.0.0' });
  return { paths, targetPath };
}

afterEach(() => {
  state.failRmPath = '';
  state.failRenameTo = '';
  state.failUnlinkPath = '';
  state.failStatPath = '';
});

describe('target GC failure handling', () => {
  it.each([
    { name: 'removeTarget', operation: 'remove-target' },
    { name: 'package-disable', operation: 'package-disable' },
    { name: 'route-remove', operation: 'route-remove' },
    { name: 'route-add replacement', operation: 'route-add' },
    { name: 'target-disable', operation: 'target-disable' },
  ])('keeps the route unchanged when $name GC fails', async ({ operation }) => {
    const { paths, targetPath } = await setup();
    if (operation === 'route-add') {
      await createPackageVersion({ paths, name: 'frontend', version: '1.1.0', skills: { review: '1.0.0' } });
    }
    const skillPath = path.join(targetPath, 'pdf');
    await mkdir(skillPath, { recursive: true });
    state.failRmPath = skillPath;
    const routeBefore = await readFile(paths.routeFile, 'utf8');
    const failure = {
      code: 'IO_ERROR',
      details: { targetId: 'project-a', targetPath, skillName: 'pdf', path: skillPath },
    };

    if (operation === 'remove-target') {
      await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject(failure);
    } else if (operation === 'package-disable') {
      await expect(setPackageEnabled(paths, 'project-a', 'frontend', false)).rejects.toMatchObject(failure);
    } else if (operation === 'route-remove') {
      await expect(removeRouteEntry({ paths, targetId: 'project-a', name: 'frontend' })).rejects.toMatchObject(
        failure,
      );
    } else if (operation === 'route-add') {
      await expect(
        addRouteEntry({ paths, targetId: 'project-a', name: 'frontend', requested: '1.1.0' }),
      ).rejects.toMatchObject(failure);
    } else {
      await expect(setTargetEnabled(paths, 'project-a', false)).rejects.toMatchObject(failure);
    }

    const route = await readRouteFile(paths);
    switch (operation) {
      case 'remove-target':
        expect(route.targets).toHaveLength(1);
        break;
      case 'package-disable':
        expect(route.targets[0]?.packages.frontend?.enabled).not.toBe(false);
        break;
      case 'route-remove':
        expect(route.targets[0]?.packages.frontend).toBeDefined();
        break;
      case 'route-add':
        expect(route.targets[0]?.packages.frontend?.resolved).toBe('1.0.0');
        break;
      default:
        expect(route.targets[0]?.enabled).not.toBe(false);
    }
    expect(await pathExists(skillPath)).toBe(true);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });

  it('keeps already-deleted entries deleted when a later skill fails', async () => {
    const { paths, targetPath } = await setup();
    const routeBefore = await readFile(paths.routeFile, 'utf8');
    const pdfPath = path.join(targetPath, 'pdf');
    const reviewPath = path.join(targetPath, 'review');
    await mkdir(pdfPath, { recursive: true });
    await mkdir(reviewPath, { recursive: true });
    await writeFile(path.join(pdfPath, 'note.txt'), 'copy', 'utf8');
    await writeFile(path.join(reviewPath, 'note.txt'), 'copy', 'utf8');
    state.failRmPath = reviewPath;
    await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject({ code: 'IO_ERROR' });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    expect(await pathExists(pdfPath)).toBe(false);
    expect(await pathExists(reviewPath)).toBe(true);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });

  it('keeps the route unchanged when deleting a resolved link fails', async () => {
    const { paths, targetPath } = await setup();
    const routeBefore = await readFile(paths.routeFile, 'utf8');
    const linkPath = path.join(targetPath, 'pdf');
    await createDirectoryLink(getSkillDir(paths, 'pdf', '1.0.0'), linkPath);
    state.failUnlinkPath = linkPath;
    await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject({ code: 'IO_ERROR' });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    expect(await pathExists(linkPath)).toBe(true);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });

  it('reports the target path when inspecting the target directory fails', async () => {
    const { paths, targetPath } = await setup();
    const routeBefore = await readFile(paths.routeFile, 'utf8');
    state.failStatPath = targetPath;
    await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject({
      code: 'IO_ERROR',
      details: { targetId: 'project-a', targetPath, path: targetPath },
    });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });

  it('keeps the route unchanged when writing route fails after cleanup', async () => {
    const { paths, targetPath } = await setup();
    const routeBefore = await readFile(paths.routeFile, 'utf8');
    const skillPath = path.join(targetPath, 'pdf');
    await mkdir(skillPath, { recursive: true });
    await writeFile(path.join(skillPath, 'note.txt'), 'copy', 'utf8');
    state.failRenameTo = paths.routeFile;
    await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject({ code: 'IO_ERROR' });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    expect(await pathExists(skillPath)).toBe(false);
    expect(await readFile(paths.routeFile, 'utf8')).toBe(routeBefore);
  });
});
