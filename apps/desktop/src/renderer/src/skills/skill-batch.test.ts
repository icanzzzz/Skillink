import { describe, expect, it } from 'vitest';
import { createEmptySkillFile } from '@skillink/shared';
import {
  isAlreadyInstalled,
  resetBatchName,
  resolveSkillBatchName,
  toSkillBatchItem,
  type SkillBatchItem,
} from './skill-batch.js';

describe('skill batch', () => {
  it('prefills the scanned name and version, stripping build metadata', () => {
    const scanned = toSkillBatchItem({
      sourceDir: 'C:/Skills/demo@1.2.0+abc',
      name: 'demo',
      version: '1.2.0+abc',
      description: 'Demo skill',
      directoryLinks: [],
    });

    expect(scanned.name).toBe('demo');
    expect(scanned.defaultVersion).toBe('1.2.0');
    expect(scanned.version).toBe('1.2.0');
    expect(scanned.defaultVersion).toBe(scanned.version);
    expect(scanned.status).toBe('pending');
    expect(scanned.description).toBe('Demo skill');

    const build = toSkillBatchItem({
      sourceDir: 'C:/Skills/build@2.0.0+sha.123',
      name: 'build',
      version: '2.0.0+sha.123',
      directoryLinks: ['C:/Skills/build@2.0.0+sha.123/assets'],
    });
    expect(build.version).toBe('2.0.0');
    expect(build.defaultVersion).toBe('2.0.0');
    expect(build.directoryLinks).toEqual(['C:/Skills/build@2.0.0+sha.123/assets']);

    const unnamed = toSkillBatchItem({
      sourceDir: 'C:\\Skills\\untitled',
      version: undefined,
      directoryLinks: [],
    });
    expect(unnamed.name).toBe('untitled');
    expect(unnamed.version).toBe('');
    expect(unnamed.defaultVersion).toBe('');
  });

  it('returns the visible name and ignores surrounding whitespace', () => {
    expect(resolveSkillBatchName({ name: ' demo ' })).toBe('demo');
    expect(resolveSkillBatchName({ name: '   ' })).toBe('');
  });

  it('keeps the visible name and version when the install succeeds', () => {
    const item: SkillBatchItem = {
      sourceDir: 'C:/Skills/demo@1.0.0',
      name: 'renamed',
      version: '1.0.0',
      defaultVersion: '1.0.0',
      directoryLinks: [],
      status: 'installing',
    };

    const next = resetBatchName(item);
    expect(next).not.toBe(item);
    expect(next.name).toBe('renamed');
    expect(next.version).toBe('1.0.0');
    expect(next.status).toBe('installed');
  });

  it('detects an installed name and version pair', () => {
    const skills = createEmptySkillFile();
    skills.skills.demo = {
      versions: { '1.0.0': { integrity: 'sha512-abc', fileCount: 1, size: 10, built: false } },
    };

    expect(isAlreadyInstalled(skills, 'demo', '1.0.0')).toBe(true);
    expect(isAlreadyInstalled(skills, 'demo', '2.0.0')).toBe(false);
    expect(isAlreadyInstalled(skills, 'other', '1.0.0')).toBe(false);
  });
});
