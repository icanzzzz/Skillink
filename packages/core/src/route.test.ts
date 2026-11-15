import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type SkillFile,
  type SkillinkPaths,
} from '@skillink/shared';
import { pathExists, tempDir } from '@test-support';
import { createDirectoryLink } from './links.js';
import { computePackageIntegrity } from './package-graph.js';
import {
  createPackageVersion,
  readPackageFile,
  setPackageTag,
  writePackageFile,
} from './package-store.js';
import {
  addRouteEntry,
  readRouteFile,
  removeRouteEntry,
  setPackageEnabled,
  writeRouteFile,
} from './route.js';
import { writeSkillFile } from './skill-store.js';
import { addTarget } from './target.js';

async function seedSkills(paths: SkillinkPaths, versions: Record<string, string[]>): Promise<void> {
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

async function setup(): Promise<{ paths: SkillinkPaths; targetPath: string }> {
  const root = await tempDir('skillink-route-');
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(path.join(root, 'home'));
  await seedSkills(paths, { pdf: ['1.0.0', '1.1.0', '1.2.0'], review: ['1.0.0'] });
  await createPackageVersion({ paths, name: 'base', version: '2.0.0', skills: { review: '1.0.0' } });
  for (const version of ['1.0.0', '1.1.0', '1.2.0']) {
    await createPackageVersion({
      paths,
      name: 'frontend',
      version,
      packages: { base: '2.0.0' },
      skills: { pdf: version },
    });
  }
  await setPackageTag(paths, 'frontend', '1.2.0', 'latest');
  await createPackageVersion({ paths, name: 'docs', version: '1.0.0', skills: { pdf: '1.2.0' } });
  await createPackageVersion({ paths, name: 'legacy', version: '1.0.0', skills: { pdf: '1.0.0' } });
  await addTarget({ paths, id: 'project-a', label: 'Project A', path: targetPath, mode: 'link' });
  return { paths, targetPath };
}

function add(paths: SkillinkPaths, name: string, requested = '1.0.0') {
  return addRouteEntry({ paths, targetId: 'project-a', name, requested });
}

async function link(
  paths: SkillinkPaths,
  targetPath: string,
  name: string,
  version = '1.0.0',
): Promise<string> {
  const linkPath = path.join(targetPath, name);
  await createDirectoryLink(getSkillDir(paths, name, version), linkPath);
  return linkPath;
}

describe('route entries', () => {
  it('records an exact lock with the closure integrity', async () => {
    const { paths } = await setup();
    const packageFile = await readPackageFile(paths);
    const integrity = computePackageIntegrity(packageFile, [{ name: 'frontend', version: '1.0.0' }]);
    const lock = await add(paths, 'frontend', '1.0.0');
    expect(lock).toMatchObject({ requested: '1.0.0', resolved: '1.0.0', enabled: true });
    expect(lock.integrity).toBe(integrity);
    const route = await readRouteFile(paths);
    expect(route.targets[0]).toMatchObject({
      id: 'project-a',
      packages: { frontend: { resolved: '1.0.0', integrity } },
    });
    expect(route.targets[0]).not.toHaveProperty('skills');
    expect(route.schemaVersion).toBe(2);
    expect(route.targets[0]).toMatchObject({ label: 'Project A', mode: 'link', enabled: true });
    expect(JSON.parse(await readFile(paths.routeFile, 'utf8'))).toEqual(route);
  });

  it.each([
    { requested: '1.1.0', resolved: '1.1.0' },
    { requested: '^1.1.0', resolved: '1.2.0' },
    { requested: '~1.0.0', resolved: '1.0.0' },
    { requested: 'latest', resolved: '1.2.0' },
  ])('resolves $requested to $resolved', async ({ requested, resolved }) => {
    const { paths } = await setup();
    const lock = await add(paths, 'frontend', requested);
    expect(lock).toMatchObject({ requested, resolved });
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.resolved).toBe(resolved);
  });

  it('allows two packages to share the same skill version', async () => {
    const { paths } = await setup();
    await add(paths, 'frontend', '1.2.0');
    await add(paths, 'docs');
    const route = await readRouteFile(paths);
    expect(route.targets[0]?.packages.frontend?.resolved).toBe('1.2.0');
    expect(route.targets[0]?.packages.docs?.resolved).toBe('1.0.0');
    expect(route.targets[0]?.packages.frontend?.enabled).toBe(true);
    expect(route.targets[0]?.packages.docs?.enabled).toBe(true);
  });

  it('rejects a skill version conflict without writing the route', async () => {
    const { paths } = await setup();
    await add(paths, 'frontend', '1.2.0');
    await expect(add(paths, 'legacy')).rejects.toMatchObject({ code: 'SKILL_VERSION_CONFLICT' });
    const route = await readRouteFile(paths);
    expect(Object.keys(route.targets[0]?.packages ?? {})).toEqual(['frontend']);
    expect(route.targets[0]?.packages.frontend?.resolved).toBe('1.2.0');
  });

  it('rejects a package cycle without writing the route', async () => {
    const { paths } = await setup();
    await createPackageVersion({ paths, name: 'cycle-a', version: '1.0.0', skills: { review: '1.0.0' } });
    await createPackageVersion({ paths, name: 'cycle-b', version: '1.0.0', skills: { review: '1.0.0' } });
    const packageFile = await readPackageFile(paths);
    packageFile.packages['cycle-a']!.versions['1.0.0']!.packages = { 'cycle-b': '1.0.0' };
    packageFile.packages['cycle-b']!.versions['1.0.0']!.packages = { 'cycle-a': '1.0.0' };
    await writePackageFile(paths, packageFile);
    await expect(add(paths, 'cycle-a')).rejects.toMatchObject({ code: 'PACKAGE_CYCLE' });
    expect((await readRouteFile(paths)).targets[0]?.packages).toEqual({});
    expect((await readPackageFile(paths)).packages['cycle-a']).toBeDefined();
  });

  it('rejects missing packages and missing versions', async () => {
    const { paths } = await setup();
    const before = await readFile(paths.routeFile, 'utf8');
    await expect(add(paths, 'missing')).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
    await expect(add(paths, 'frontend', '9.9.9')).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    expect((await readRouteFile(paths)).targets[0]?.packages).toEqual({});
    expect(await readFile(paths.routeFile, 'utf8')).toBe(before);
  });

  it('rejects a remove that breaks the remaining graph unless forced', async () => {
    const { paths } = await setup();
    await add(paths, 'frontend', '1.2.0');
    await add(paths, 'docs');
    const packageFile = await readPackageFile(paths);
    packageFile.packages.base!.versions['2.0.0']!.skills = { pdf: '9.9.9' };
    await writePackageFile(paths, packageFile);
    await expect(removeRouteEntry({ paths, targetId: 'project-a', name: 'docs' })).rejects.toMatchObject({
      code: 'ROUTE_INVALID',
    });
    expect((await readRouteFile(paths)).targets[0]?.packages.docs).toBeDefined();
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.resolved).toBe('1.2.0');
    expect((await readRouteFile(paths)).targets[0]?.packages.docs?.enabled).toBe(true);
    await expect(
      removeRouteEntry({ paths, targetId: 'project-a', name: 'docs', force: true }),
    ).resolves.toBe(true);
    expect((await readRouteFile(paths)).targets[0]?.packages.docs).toBeUndefined();
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.resolved).toBe('1.2.0');
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
  });

  it('enables and disables a package lock', async () => {
    const { paths, targetPath } = await setup();
    await add(paths, 'frontend');
    const linkPath = await link(paths, targetPath, 'pdf');
    const disabled = await setPackageEnabled(paths, 'project-a', 'frontend', false);
    expect(disabled.enabled).toBe(false);
    expect(await pathExists(linkPath)).toBe(false);
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.enabled).toBe(false);
    expect((await setPackageEnabled(paths, 'project-a', 'frontend', true)).enabled).toBe(true);
    expect(await pathExists(linkPath)).toBe(false);
    await expect(setPackageEnabled(paths, 'project-a', 'missing', false)).rejects.toMatchObject({
      code: 'PACKAGE_NOT_FOUND',
    });
  });

  it('rejects enabling a package that would conflict', async () => {
    const { paths } = await setup();
    await createPackageVersion({ paths, name: 'old', version: '1.0.0', skills: { pdf: '1.0.0' } });
    await add(paths, 'frontend', '1.2.0');
    await setPackageEnabled(paths, 'project-a', 'frontend', false);
    await add(paths, 'old');
    await expect(setPackageEnabled(paths, 'project-a', 'frontend', true)).rejects.toMatchObject({
      code: 'SKILL_VERSION_CONFLICT',
    });
    const route = await readRouteFile(paths);
    expect(route.targets[0]?.packages.frontend?.enabled).toBe(false);
    expect(route.targets[0]?.packages.old?.enabled).toBe(true);
  });

  it('rejects prototype-like package names without polluting Object.prototype', async () => {
    const { paths } = await setup();
    await add(paths, 'frontend');
    const invalid = { code: 'INVALID_NAME' };
    await expect(setPackageEnabled(paths, 'project-a', '__proto__', false)).rejects.toMatchObject(invalid);
    await expect(removeRouteEntry({ paths, targetId: 'project-a', name: '__proto__' })).rejects.toMatchObject(
      invalid,
    );
    await expect(add(paths, '__proto__')).rejects.toMatchObject(invalid);
    expect((Object.prototype as { enabled?: boolean }).enabled).toBeUndefined();
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend).toBeDefined();
  });

  it('cleans dropped skills on removal and keeps skills shared by another lock', async () => {
    const { paths, targetPath } = await setup();
    await add(paths, 'frontend', '1.2.0');
    await add(paths, 'docs');
    await link(paths, targetPath, 'pdf', '1.2.0');
    await link(paths, targetPath, 'review');
    await expect(removeRouteEntry({ paths, targetId: 'project-a', name: 'frontend' })).resolves.toBe(true);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(false);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(true);
    expect((await lstat(path.join(targetPath, 'pdf'))).isSymbolicLink()).toBe(true);
    expect(await readFile(path.join(targetPath, 'pdf', 'SKILL.md'), 'utf8')).toBe('# pdf 1.2.0');
    const route = await readRouteFile(paths);
    expect(Object.keys(route.targets[0]?.packages ?? {})).toEqual(['docs']);
    expect(route.targets[0]?.packages.docs?.resolved).toBe('1.0.0');
  });

  it('cleans removed skills on a disabled target without touching the target directory', async () => {
    const { paths, targetPath } = await setup();
    await add(paths, 'docs');
    await link(paths, targetPath, 'pdf', '1.2.0');
    const route = await readRouteFile(paths);
    route.targets[0]!.enabled = false;
    await writeRouteFile(paths, route);
    await expect(removeRouteEntry({ paths, targetId: 'project-a', name: 'docs' })).resolves.toBe(true);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(false);
    expect((await stat(targetPath)).isDirectory()).toBe(true);
    expect((await readRouteFile(paths)).targets[0]?.packages).toEqual({});
    expect((await readRouteFile(paths)).targets[0]?.enabled).toBe(false);
    expect((await readRouteFile(paths)).targets).toHaveLength(1);
    await expect(removeRouteEntry({ paths, targetId: 'project-a', name: 'docs' })).resolves.toBe(false);
  });

  it('cleans dropped skills when disabling a package and keeps shared ones', async () => {
    const { paths, targetPath } = await setup();
    await add(paths, 'frontend', '1.2.0');
    await add(paths, 'docs');
    await link(paths, targetPath, 'pdf', '1.2.0');
    await link(paths, targetPath, 'review');
    await setPackageEnabled(paths, 'project-a', 'frontend', false);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(false);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(true);
    expect((await readRouteFile(paths)).targets[0]?.packages.frontend?.enabled).toBe(false);
    await setPackageEnabled(paths, 'project-a', 'docs', false);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(false);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(false);
    expect((await readRouteFile(paths)).targets[0]?.packages.docs?.enabled).toBe(false);
  });

  it.each([
    { state: 'enabled', enabled: true },
    { state: 'disabled', enabled: false },
  ])('cleans dropped skills when a package changes version on a $state target', async ({ enabled }) => {
    const { paths, targetPath } = await setup();
    await createPackageVersion({ paths, name: 'docs', version: '1.1.0', skills: { review: '1.0.0' } });
    await add(paths, 'docs');
    const linkPath = await link(paths, targetPath, 'pdf', '1.2.0');
    if (!enabled) {
      const route = await readRouteFile(paths);
      route.targets[0]!.enabled = false;
      await writeRouteFile(paths, route);
    }
    await add(paths, 'docs', '1.1.0');
    expect(await pathExists(linkPath)).toBe(false);
    expect((await readRouteFile(paths)).targets[0]?.packages.docs?.resolved).toBe('1.1.0');
  });
});
