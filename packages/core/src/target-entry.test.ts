import { cp, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SkillVersion } from '@skillink/shared';
import { tempDir } from '@test-support';
import { DEFAULT_IMPORT_LIMITS, scanFolder } from './folder-scan.js';
import { createDirectoryLink } from './links.js';
import { compareTargetEntry } from './target-entry.js';

async function sourceSkill(): Promise<{ sourcePath: string; expected: SkillVersion }> {
  const sourcePath = await tempDir('skillink-target-entry-source-');
  await writeFile(path.join(sourcePath, 'SKILL.md'), '# demo', 'utf8');
  await writeFile(path.join(sourcePath, 'content.txt'), 'original', 'utf8');
  const scan = await scanFolder(sourcePath, DEFAULT_IMPORT_LIMITS);
  return {
    sourcePath,
    expected: { integrity: scan.integrity, fileCount: scan.fileCount, size: scan.totalSize, built: false },
  };
}

function compare(destination: string, sourcePath: string, mode: 'link' | 'copy', expected: SkillVersion) {
  return compareTargetEntry({ destination, sourcePath, mode, expected });
}

describe('compareTargetEntry', () => {
  it('reports missing when the destination does not exist', async () => {
    const root = await tempDir('skillink-target-entry-missing-');
    const { sourcePath, expected } = await sourceSkill();
    const destination = path.join(root, 'demo');
    await expect(compare(destination, sourcePath, 'link', expected)).resolves.toEqual({
      kind: 'missing',
    });
    await expect(compare(destination, sourcePath, 'copy', expected)).resolves.toEqual({ kind: 'missing' });
    expect(await readFile(path.join(sourcePath, 'SKILL.md'), 'utf8')).toBe('# demo');
  });

  it.each([
    { variant: 'link to the source', mode: 'link' as const, kind: 'link' },
    { variant: 'link to an identical copy', mode: 'link' as const, kind: 'link' },
    { variant: 'copy directory', mode: 'copy' as const, kind: 'directory' },
  ])('accepts a $variant', async ({ variant, mode, kind }) => {
    const root = await tempDir('skillink-target-entry-ok-');
    const { sourcePath, expected } = await sourceSkill();
    const destination = path.join(root, 'demo');
    if (variant === 'copy directory') {
      await cp(sourcePath, destination, { recursive: true });
    } else if (variant === 'link to an identical copy') {
      const copyPath = path.join(root, 'copy');
      await cp(sourcePath, copyPath, { recursive: true });
      await createDirectoryLink(copyPath, destination);
    } else {
      await createDirectoryLink(sourcePath, destination);
    }
    await expect(compare(destination, sourcePath, mode, expected)).resolves.toMatchObject({
      kind: 'ok',
      actual: { kind },
    });
    expect((await lstat(destination)).isSymbolicLink()).toBe(kind === 'link');
    expect(await readFile(path.join(destination, 'content.txt'), 'utf8')).toBe('original');
  });

  it.each([
    { variant: 'link', mode: 'link' as const, kind: 'link' },
    { variant: 'copy', mode: 'copy' as const, kind: 'directory' },
    { variant: 'link with an extra file', mode: 'link' as const, kind: 'link' },
    { variant: 'copy with an extra file', mode: 'copy' as const, kind: 'directory' },
  ])('reports wrong-version when a $variant differs from the expected skill', async ({ variant, mode, kind }) => {
    const root = await tempDir('skillink-target-entry-different-');
    const { sourcePath, expected } = await sourceSkill();
    const destination = path.join(root, 'demo');
    const extra = variant.includes('extra file');
    if (variant.startsWith('link')) {
      const copyPath = path.join(root, 'copy');
      await cp(sourcePath, copyPath, { recursive: true });
      await writeFile(path.join(copyPath, extra ? 'extra.txt' : 'content.txt'), 'changed', 'utf8');
      await createDirectoryLink(copyPath, destination);
    } else {
      await cp(sourcePath, destination, { recursive: true });
      await writeFile(path.join(destination, extra ? 'extra.txt' : 'content.txt'), 'changed', 'utf8');
    }
    await expect(compare(destination, sourcePath, mode, expected)).resolves.toMatchObject({
      kind: 'wrong-version',
      actual: { kind },
    });
    expect((await lstat(destination)).isSymbolicLink()).toBe(kind === 'link');
    expect(await readFile(path.join(destination, extra ? 'extra.txt' : 'content.txt'), 'utf8')).toBe('changed');
  });

  it.each([{ kind: 'directory' as const }, { kind: 'file' as const }])(
    'rejects a real $kind in link mode',
    async ({ kind }) => {
      const root = await tempDir('skillink-target-entry-wrong-mode-');
      const { sourcePath, expected } = await sourceSkill();
      const destination = path.join(root, 'demo');
      if (kind === 'directory') await cp(sourcePath, destination, { recursive: true });
      else await writeFile(destination, 'not a skill', 'utf8');
      await expect(compare(destination, sourcePath, 'link', expected)).resolves.toMatchObject({
        kind: 'wrong-mode',
        actual: { kind },
      });
      expect((await lstat(destination)).isSymbolicLink()).toBe(false);
    },
  );

  it.each([{ variant: 'self-referential' }, { variant: 'dangling' }])(
    'reports a $variant link as broken',
    async ({ variant }) => {
      const root = await tempDir('skillink-target-entry-broken-');
      const { sourcePath, expected } = await sourceSkill();
      const destination = path.join(root, 'demo');
      if (variant === 'self-referential') {
        await createDirectoryLink(destination, destination);
      } else {
        const missingTarget = path.join(root, 'gone');
        await mkdir(missingTarget);
        await createDirectoryLink(missingTarget, destination);
        await rm(missingTarget, { recursive: true, force: true });
      }
      await expect(compare(destination, sourcePath, 'link', expected)).resolves.toMatchObject({
        kind: 'broken-link',
        actual: { kind: 'link' },
      });
      expect((await lstat(destination)).isSymbolicLink()).toBe(true);
    },
  );

  it.each([{ kind: 'link' as const }, { kind: 'file' as const }])(
    'reports wrong-mode for a $kind in copy mode',
    async ({ kind }) => {
      const root = await tempDir('skillink-target-entry-copy-mode-');
      const { sourcePath, expected } = await sourceSkill();
      const destination = path.join(root, 'demo');
      if (kind === 'link') await createDirectoryLink(sourcePath, destination);
      else await writeFile(destination, 'not a skill', 'utf8');
      await expect(compare(destination, sourcePath, 'copy', expected)).resolves.toMatchObject({
        kind: 'wrong-mode',
        actual: { kind },
      });
      expect((await lstat(destination)).isSymbolicLink()).toBe(kind === 'link');
    },
  );
});
