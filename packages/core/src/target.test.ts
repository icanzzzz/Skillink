import { lstat, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillDir, getSkillinkPaths, type TargetMode } from '@skillink/shared';
import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { importSkill } from './import-skill.js';
import { createDirectoryLink } from './links.js';
import { createPackageVersion } from './package-store.js';
import { addRouteEntry, readRouteFile, setPackageEnabled, writeRouteFile } from './route.js';
import { addTarget, removeTarget, setTargetEnabled, setTargetMode } from './target.js';

async function setup() {
  const root = await tempDir('skillink-target-');
  const paths = getSkillinkPaths(path.join(root, 'home'));
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  return { root, paths, targetPath };
}

async function createTargetWithPackage() {
  const { root, paths, targetPath } = await setup();
  await importSkill({
    sourceDir: await makeSkillSource({ skillMd: '# pdf' }),
    name: 'pdf',
    version: '1.0.0',
    home: paths.home,
  });
  await createPackageVersion({ paths, name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' } });
  await addTarget({ paths, id: 'project-a', path: targetPath });
  await addRouteEntry({ paths, targetId: 'project-a', name: 'frontend', requested: '1.0.0' });
  return { root, paths, targetPath };
}

describe('targets', () => {
  it.each([
    { mode: 'link' as TargetMode, id: 'project-a' },
    { mode: 'copy' as TargetMode, id: 'copy-target' },
  ])('adds a $mode target with an empty package route', async ({ mode, id }) => {
    const { paths, targetPath } = await setup();
    const target = await addTarget({ paths, id, label: 'Project A', path: targetPath, mode });
    expect(target).toMatchObject({ id, path: targetPath, mode, packages: {} });
    expect(target.label).toBe('Project A');
    expect((await lstat(targetPath)).isDirectory()).toBe(true);
    expect((await readRouteFile(paths)).targets).toEqual([
      expect.objectContaining({ id, mode, packages: {} }),
    ]);
  });

  it.each([
    { entry: 'add', expected: [] as string[] },
    { entry: 'switch', expected: ['link'] },
  ])('rejects an unknown target mode via $entry', async ({ entry, expected }) => {
    const { paths, targetPath } = await setup();
    let before: string | undefined;
    if (entry === 'switch') {
      await addTarget({ paths, id: 'project-a', path: targetPath });
      before = await readFile(paths.routeFile, 'utf8');
      await expect(setTargetMode(paths, 'project-a', 'zip' as TargetMode)).rejects.toMatchObject({
        code: 'ROUTE_INVALID',
      });
    } else {
      await expect(
        addTarget({ paths, id: 'bad-target', path: targetPath, mode: 'zip' as TargetMode }),
      ).rejects.toMatchObject({ code: 'ROUTE_INVALID' });
    }
    expect((await readRouteFile(paths)).targets.map((target) => target.mode)).toEqual(expected);
    if (before !== undefined) expect(await readFile(paths.routeFile, 'utf8')).toBe(before);
  });

  it('expands tildes and environment variables in a target path', async () => {
    const { root, paths } = await setup();
    const home = await addTarget({ paths, id: 'home-target', path: '~/skillink-target-expansion' });
    expect(home.path).toBe(path.join(os.homedir(), 'skillink-target-expansion'));
    const previous = process.env.SKILLINK_TARGET_TEST;
    process.env.SKILLINK_TARGET_TEST = root;
    try {
      const env = await addTarget({
        paths,
        id: 'env-target',
        path: '%SKILLINK_TARGET_TEST%/env-target',
      });
      expect(env.path).toBe(path.join(root, 'env-target'));
    } finally {
      if (previous === undefined) delete process.env.SKILLINK_TARGET_TEST;
      else process.env.SKILLINK_TARGET_TEST = previous;
    }
    const route = await readRouteFile(paths);
    expect(route.targets.map((target) => target.path)).toEqual([home.path, path.join(root, 'env-target')]);
    expect(route.targets.map((target) => target.id)).toEqual(['home-target', 'env-target']);
  });

  it('generates a target id when omitted', async () => {
    const { root, paths, targetPath } = await setup();
    const target = await addTarget({ paths, label: 'My Project', path: targetPath });
    expect(target.id).toMatch(/^my-project/);
    await expect(
      addTarget({ paths, label: 'My Project', path: path.join(root, 'second-target') }),
    ).rejects.toMatchObject({ code: 'TARGET_EXISTS' });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
  });

  it('rejects target ids that collide case-insensitively', async () => {
    const { paths, targetPath } = await setup();
    await addTarget({ paths, id: 'Project-A', path: targetPath });
    for (const id of ['project-a', 'Project-A']) {
      await expect(
        addTarget({ paths, id, path: path.join(path.dirname(targetPath), `other-${id}`) }),
      ).rejects.toMatchObject({ code: 'TARGET_EXISTS' });
    }
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
  });

  it('rejects duplicate and nested target paths', async () => {
    const { paths, targetPath } = await setup();
    await addTarget({ paths, id: 'project-a', path: targetPath });
    for (const candidate of [targetPath, path.join(targetPath, 'nested'), path.dirname(targetPath)]) {
      await expect(
        addTarget({ paths, id: `project-${candidate.length}`, path: candidate }),
      ).rejects.toMatchObject({ code: 'TARGET_EXISTS' });
    }
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
  });

  it('rejects a target inside the control plane', async () => {
    const { paths } = await setup();
    await expect(
      addTarget({ paths, id: 'bad', path: path.join(paths.home, 'target') }),
    ).rejects.toThrow(/control plane/i);
    expect((await readRouteFile(paths)).targets).toEqual([]);
  });

  it('cleans resolved entries when disabling a target and rejects a missing target', async () => {
    const { paths, targetPath } = await createTargetWithPackage();
    const linkPath = path.join(targetPath, 'pdf');
    await createDirectoryLink(getSkillDir(paths, 'pdf', '1.0.0'), linkPath);
    const disabled = await setTargetEnabled(paths, 'project-a', false);
    expect(disabled.enabled).toBe(false);
    expect(await pathExists(linkPath)).toBe(false);
    expect(await pathExists(targetPath)).toBe(true);
    expect(await readdir(targetPath)).toEqual([]);
    expect((await readRouteFile(paths)).targets[0]?.enabled).toBe(false);
    expect((await setTargetEnabled(paths, 'project-a', true)).enabled).toBe(true);
    expect(await readdir(targetPath)).toEqual([]);
    const enabled = await readRouteFile(paths);
    expect(enabled.targets[0]?.enabled).toBe(true);
    expect(enabled.targets[0]?.path).toBe(targetPath);
    await expect(setTargetEnabled(paths, 'missing', false)).rejects.toMatchObject({
      code: 'TARGET_NOT_FOUND',
    });
  });

  it('switches a target mode between link and copy', async () => {
    const { paths, targetPath } = await setup();
    await addTarget({ paths, id: 'project-a', path: targetPath });
    const copied = await setTargetMode(paths, 'project-a', 'copy');
    expect(copied.mode).toBe('copy');
    expect((await readRouteFile(paths)).targets[0]?.mode).toBe('copy');
    const linked = await setTargetMode(paths, 'project-a', 'link');
    expect(linked.mode).toBe('link');
    expect((await readRouteFile(paths)).targets[0]?.mode).toBe('link');
    expect((await setTargetMode(paths, 'project-a', 'link')).mode).toBe('link');
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
  });

  it('rejects switching the mode of a missing target', async () => {
    const { paths } = await setup();
    await expect(setTargetMode(paths, 'missing', 'copy')).rejects.toMatchObject({
      code: 'TARGET_NOT_FOUND',
    });
  });

  it.each([
    { state: 'link', entry: 'link', targetEnabled: true, packageEnabled: true, copyTarget: false },
    { state: 'copied-dir', entry: 'dir', targetEnabled: true, packageEnabled: true, copyTarget: false },
    { state: 'copy-target', entry: 'dir', targetEnabled: true, packageEnabled: true, copyTarget: true },
    { state: 'disabled-target', entry: 'dir', targetEnabled: false, packageEnabled: true, copyTarget: false },
    { state: 'disabled-lock', entry: 'dir', targetEnabled: true, packageEnabled: false, copyTarget: false },
  ])('removes resolved skills but keeps unrelated entries for a $state target', async (fixture) => {
    const { paths, targetPath } = await createTargetWithPackage();
    if (!fixture.targetEnabled) await setTargetEnabled(paths, 'project-a', false);
    if (!fixture.packageEnabled) await setPackageEnabled(paths, 'project-a', 'frontend', false);
    if (fixture.copyTarget) await setTargetMode(paths, 'project-a', 'copy');
    const entry = path.join(targetPath, 'pdf');
    if (fixture.entry === 'link') {
      await createDirectoryLink(getSkillDir(paths, 'pdf', '1.0.0'), entry);
    } else {
      await mkdir(entry, { recursive: true });
      await writeFile(path.join(entry, 'note.txt'), 'copy', 'utf8');
    }
    await mkdir(path.join(targetPath, 'extra'), { recursive: true });
    await writeFile(path.join(targetPath, 'extra', 'note.txt'), 'keep', 'utf8');
    await writeFile(path.join(targetPath, 'keep.txt'), 'keep', 'utf8');

    await expect(removeTarget({ paths, id: 'project-a' })).resolves.toMatchObject({ id: 'project-a' });

    expect(await pathExists(entry)).toBe(false);
    expect(await readFile(path.join(targetPath, 'extra', 'note.txt'), 'utf8')).toBe('keep');
    expect(await readFile(path.join(targetPath, 'keep.txt'), 'utf8')).toBe('keep');
    expect(await pathExists(targetPath)).toBe(true);
    expect(await pathExists(getSkillDir(paths, 'pdf', '1.0.0'))).toBe(true);
    expect((await readRouteFile(paths)).targets).toEqual([]);
    expect((await readdir(targetPath)).sort()).toEqual(['extra', 'keep.txt']);
  });

  it('does not remove the target when route packages cannot be resolved', async () => {
    const { paths, targetPath } = await createTargetWithPackage();
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.frontend!.resolved = '9.9.9';
    await writeRouteFile(paths, route);
    await mkdir(path.join(targetPath, 'pdf'), { recursive: true });
    await expect(removeTarget({ paths, id: 'project-a' })).rejects.toMatchObject({
      code: 'VERSION_NOT_FOUND',
    });
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(true);
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.resolved).toBe('9.9.9');
  });
});
