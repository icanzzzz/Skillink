import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths, type TargetRoute } from '@skillink/shared';
import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { importSkill } from './import-skill.js';
import { createDirectoryLink } from './links.js';
import { createPackageVersion } from './package-store.js';
import {
  gcTargetEntries,
  removeObsoleteTargetSkills,
  resolvePackageSkillNames,
  resolveTargetActiveSkillNames,
  resolveTargetSkillNames,
} from './target-gc.js';

async function importSkillFrom(name: string, home: string): Promise<void> {
  await importSkill({
    sourceDir: await makeSkillSource({ skillMd: `# ${name}` }),
    name,
    version: '1.0.0',
    home,
  });
}

async function setup() {
  const root = await tempDir('skillink-target-gc-');
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'target');
  await mkdir(targetPath, { recursive: true });
  await importSkillFrom('pdf', home);
  const paths = getSkillinkPaths(home);
  await createPackageVersion({ paths, name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' } });
  const target: TargetRoute = {
    id: 'project-a',
    path: targetPath,
    mode: 'link',
    enabled: true,
    packages: {
      frontend: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-test', enabled: false },
    },
  };
  return { root, paths, target, targetPath };
}

describe('target GC', () => {
  it('resolves all-lock skills separately from active target skills', async () => {
    const { paths, target } = await setup();
    await expect(resolveTargetSkillNames({ paths, target })).resolves.toEqual(['pdf']);
    const enabledTarget: TargetRoute = {
      ...target,
      packages: { frontend: { ...target.packages.frontend!, enabled: true } },
    };
    await expect(resolveTargetActiveSkillNames({ paths, target })).resolves.toEqual([]);
    await expect(resolveTargetActiveSkillNames({ paths, target: enabledTarget })).resolves.toEqual(['pdf']);
    await expect(
      resolveTargetActiveSkillNames({ paths, target: { ...enabledTarget, enabled: false } }),
    ).resolves.toEqual([]);
    await expect(
      resolveTargetActiveSkillNames({ paths, target: { ...enabledTarget, packages: {} } }),
    ).resolves.toEqual([]);
    await expect(resolveTargetSkillNames({ paths, target: { ...enabledTarget, packages: {} } })).resolves.toEqual(
      [],
    );
  });

  it('resolves one package closure for route-change cleanup', async () => {
    const { paths, target } = await setup();
    await createPackageVersion({ paths, name: 'nested', version: '1.0.0', packages: { frontend: '1.0.0' } });
    await expect(
      resolvePackageSkillNames({ paths, packageRef: { name: 'frontend', version: '1.0.0' } }),
    ).resolves.toEqual(['pdf']);
    await expect(
      resolvePackageSkillNames({ paths, packageRef: { name: 'nested', version: '1.0.0' } }),
    ).resolves.toEqual(['pdf']);
    await expect(
      resolvePackageSkillNames({ paths, packageRef: { name: 'missing', version: '1.0.0' } }),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
    expect(target.packages.frontend?.enabled).toBe(false);
  });

  it('deletes resolved links and directories but skips files', async () => {
    const { paths, target, targetPath } = await setup();
    const librarySkill = path.join(paths.libraryDir, 'pdf', '1.0.0');
    await createDirectoryLink(librarySkill, path.join(targetPath, 'pdf'));
    await mkdir(path.join(targetPath, 'review'), { recursive: true });
    await writeFile(path.join(targetPath, 'review', 'note.txt'), 'delete', 'utf8');
    await writeFile(path.join(targetPath, 'review-note'), 'keep', 'utf8');
    await createDirectoryLink(librarySkill, path.join(targetPath, 'extra-link'));
    await mkdir(path.join(targetPath, 'extra'), { recursive: true });
    await writeFile(path.join(targetPath, 'extra', 'note.txt'), 'keep', 'utf8');

    const removed = await gcTargetEntries({
      paths,
      target: { ...target, mode: 'copy' },
      skillNames: ['pdf', 'review', 'review-note'],
    });

    expect(removed).toEqual(['pdf', 'review']);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(false);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(false);
    expect(await pathExists(path.join(targetPath, 'extra-link'))).toBe(true);
    expect(await readFile(path.join(targetPath, 'review-note'), 'utf8')).toBe('keep');
    expect(await readFile(path.join(targetPath, 'extra', 'note.txt'), 'utf8')).toBe('keep');
    expect(await pathExists(path.join(librarySkill, 'SKILL.md'))).toBe(true);
    expect(await pathExists(targetPath)).toBe(true);
    expect((await readdir(targetPath)).sort()).toEqual(['extra', 'extra-link', 'review-note']);

    await rm(targetPath, { recursive: true, force: true });
    await expect(gcTargetEntries({ paths, target, skillNames: ['pdf'] })).resolves.toEqual([]);
    await writeFile(targetPath, 'not a directory', 'utf8');
    await expect(gcTargetEntries({ paths, target, skillNames: ['pdf'] })).resolves.toEqual([]);
    expect(await readFile(targetPath, 'utf8')).toBe('not a directory');
  });

  it('does not traverse links inside a real skill directory', async () => {
    const { paths, target, targetPath } = await setup();
    const librarySkill = path.join(paths.libraryDir, 'pdf', '1.0.0');
    await mkdir(path.join(targetPath, 'review'), { recursive: true });
    await createDirectoryLink(librarySkill, path.join(targetPath, 'review', 'pdf-link'));
    await expect(gcTargetEntries({ paths, target, skillNames: ['review'] })).resolves.toEqual(['review']);
    expect(await pathExists(path.join(librarySkill, 'SKILL.md'))).toBe(true);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(false);
  });

  it.each([
    { state: 'enabled', enabled: true, removed: ['pdf'] },
    { state: 'disabled', enabled: false, removed: ['pdf', 'review'] },
  ])('removes only skills no longer required on a $state target', async ({ enabled, removed }) => {
    const { paths, target, targetPath } = await setup();
    const librarySkill = path.join(paths.libraryDir, 'pdf', '1.0.0');
    await createDirectoryLink(librarySkill, path.join(targetPath, 'pdf'));
    await createDirectoryLink(librarySkill, path.join(targetPath, 'review'));
    let activeTarget: TargetRoute = target;
    if (enabled) {
      await importSkillFrom('review', paths.home);
      await createPackageVersion({ paths, name: 'ui', version: '1.0.0', skills: { review: '1.0.0' } });
      activeTarget = {
        ...target,
        packages: {
          ...target.packages,
          ui: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-test', enabled: true },
        },
      };
    }
    const result = await removeObsoleteTargetSkills({
      paths,
      target: activeTarget,
      previousSkillNames: ['pdf', 'review'],
    });
    expect(result).toEqual(removed);
    expect(await pathExists(path.join(targetPath, 'review'))).toBe(enabled);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(false);
  });

  it('skips projection deletion when the remaining graph cannot resolve', async () => {
    const { paths, target, targetPath } = await setup();
    const brokenTarget: TargetRoute = {
      ...target,
      packages: {
        frontend: { ...target.packages.frontend!, resolved: '9.9.9', enabled: true },
      },
    };
    await createDirectoryLink(path.join(paths.libraryDir, 'pdf', '1.0.0'), path.join(targetPath, 'pdf'));
    const removed = await removeObsoleteTargetSkills({
      paths,
      target: brokenTarget,
      previousSkillNames: ['pdf'],
    });
    expect(removed).toEqual([]);
    expect(await pathExists(path.join(targetPath, 'pdf'))).toBe(true);
    await expect(resolveTargetActiveSkillNames({ paths, target: brokenTarget })).rejects.toMatchObject({
      code: 'VERSION_NOT_FOUND',
    });
  });
});
