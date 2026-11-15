import { describe, expect, it } from 'vitest';
import type { PackageFile, SkillFile } from '@skillink/shared';
import { packageOptions, skillOptions } from '../library.js';
import {
  copyPackageDraft, createPackageDraft, packageDraftIssues, setDraftDescription, setDraftName,
  setDraftNameMode, setDraftPackageVersion, setDraftSkillVersion, setDraftVersion,
  toCreatePackageInput, toggleDraftPackage, toggleDraftSkill, type PackageDraft,
} from './package-draft.js';

const packages: PackageFile = {
  schemaVersion: 2,
  packages: {
    base: { versions: { '2.0.0': { skills: { pdf: '1.0.0' }, packages: {} } } },
    frontend: {
      description: 'Frontend baseline',
      tags: { latest: '1.1.0' },
      versions: {
        '1.0.0': { skills: { pdf: '1.0.0' }, packages: { base: '2.0.0' } },
        '1.1.0': { skills: { pdf: '1.1.0' }, packages: {} },
      },
    },
  },
};

const skills: SkillFile = {
  schemaVersion: 2,
  skills: {
    pdf: {
      description: 'PDF toolkit',
      tags: { latest: '1.1.0' },
      versions: {
        '1.0.0': { integrity: 'sha512-a', fileCount: 1, size: 1, built: false },
        '1.1.0': { integrity: 'sha512-b', fileCount: 1, size: 1, built: false },
      },
    },
  },
};

function validDraft(): PackageDraft {
  return { ...createPackageDraft(packages), name: 'frontend', version: '1.2.0', skills: { pdf: '1.0.0' } };
}

describe('package draft', () => {
  it('starts with defaults and updates scalar fields immutably', () => {
    const draft = createPackageDraft(packages);
    expect(draft).toEqual({ nameMode: 'new', name: '', version: '1.0.0', description: '', skills: {}, packages: {} });

    expect(setDraftNameMode(draft, 'existing').nameMode).toBe('existing');
    expect(setDraftName(draft, 'frontend').name).toBe('frontend');
    expect(setDraftVersion(draft, '2.0.0').version).toBe('2.0.0');
    expect(setDraftDescription(draft, 'notes').description).toBe('notes');
    expect(draft.nameMode).toBe('new');
    expect(draft.name).toBe('');
  });

  it('copies description and dependencies and falls back when the source version is unknown', () => {
    expect(copyPackageDraft(packages, 'frontend', '1.0.0')).toEqual({
      nameMode: 'existing',
      name: 'frontend',
      version: '1.1.1',
      description: 'Frontend baseline',
      skills: { pdf: '1.0.0' },
      packages: { base: '2.0.0' },
    });

    const unknown = copyPackageDraft(packages, 'frontend', '9.9.9');
    expect(unknown.skills).toEqual({});
    expect(unknown.packages).toEqual({});
    expect(unknown.version).toBe('1.1.1');
  });

  it('toggles dependencies and pins their exact versions', () => {
    const pdf = skillOptions(skills)[0]!;
    const added = toggleDraftSkill(createPackageDraft(packages), pdf);

    expect(added.skills).toEqual({ pdf: '1.1.0' });
    expect(toggleDraftSkill(added, pdf).skills).toEqual({});
    expect(setDraftSkillVersion(added, 'pdf', '1.0.0').skills).toEqual({ pdf: '1.0.0' });

    const base = packageOptions(packages).find((option) => option.name === 'base')!;
    const withPackage = toggleDraftPackage(createPackageDraft(packages), base);

    expect(withPackage.packages).toEqual({ base: '2.0.0' });
    expect(setDraftPackageVersion(withPackage, 'base', '2.0.1').packages).toEqual({ base: '2.0.1' });
    expect(toggleDraftPackage(withPackage, base).packages).toEqual({});
  });

  it.each<[string, PackageDraft, string[]]>([
    ['a complete draft', validDraft(), []],
    ['a missing name', { ...validDraft(), name: '   ' }, ['name-missing']],
    ['a missing version', { ...validDraft(), version: '' }, ['version-missing']],
    ['a version that already exists', { ...validDraft(), version: '1.0.0' }, ['version-taken']],
    ['an empty dependency set', { ...validDraft(), skills: {}, packages: {} }, ['no-dependencies']],
  ])('reports %s', (_label, draft, codes) => {
    expect(packageDraftIssues(draft, packages).map((issue) => issue.code)).toEqual(codes);
  });

  it('trims strings and omits a blank description', () => {
    const input = toCreatePackageInput(
      { ...validDraft(), name: ' frontend ', version: ' 1.2.0 ', description: '   ' },
      packages,
    );
    expect(input).toEqual({
      name: 'frontend',
      version: '1.2.0',
      description: undefined,
      skills: { pdf: '1.0.0' },
      packages: {},
    });
  });

  it.each<[string, PackageDraft]>([
    ['the name is missing', { ...validDraft(), name: '' }],
    ['no dependency is selected', { ...validDraft(), skills: {}, packages: {} }],
  ])('returns null when %s', (_label, draft) => {
    expect(toCreatePackageInput(draft, packages)).toBeNull();
  });
});
