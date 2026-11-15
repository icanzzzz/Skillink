import { describe, expect, it } from 'vitest';
import type { PackageFile, SkillFile, TargetRoute } from '@skillink/shared';
import { checkTargetPackageLocks, resolveTarget, resolveTargetGraph } from './target-graph.js';
import { computePackageIntegrity } from './package-graph.js';

const skillFile: SkillFile = {
  schemaVersion: 2,
  skills: {
    pdf: {
      versions: {
        '1.0.0': { integrity: 'sha256-pdf-1', fileCount: 1, size: 1, built: false },
        '2.0.0': { integrity: 'sha256-pdf-2', fileCount: 1, size: 1, built: false },
      },
    },
    review: {
      versions: {
        '1.0.0': { integrity: 'sha256-review-1', fileCount: 1, size: 1, built: false },
      },
    },
  },
};

const packageFile: PackageFile = {
  schemaVersion: 2,
  packages: {
    base: { versions: { '1.0.0': { packages: {}, skills: { pdf: '1.0.0' } } } },
    ui: { versions: { '1.0.0': { packages: {}, skills: { review: '1.0.0' } } } },
    conflicting: { versions: { '1.0.0': { packages: {}, skills: { pdf: '2.0.0' } } } },
  },
};

const target: TargetRoute = {
  id: 'project-a',
  path: 'C:/Projects/ProjectA/skills',
  mode: 'link',
  enabled: true,
  packages: {
    base: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-stale', enabled: true },
    ui: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-stale', enabled: false },
  },
};

const conflictingTarget: TargetRoute = {
  ...target,
  packages: {
    base: { ...target.packages.base! },
    conflicting: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-stale', enabled: true },
  },
};

describe('target graph', () => {
  it('reports invalid locks, accepts valid locks and refuses to resolve them', () => {
    const checks = checkTargetPackageLocks(packageFile, target, { includeDisabled: true });
    expect(checks.map((check) => check.name)).toEqual(['base', 'ui']);
    expect(checks.map((check) => check.lock?.integrity)).toEqual(['sha256-stale', 'sha256-stale']);
    expect(checks.map((check) => check.lock?.requested)).toEqual(['1.0.0', '1.0.0']);
    expect(checkTargetPackageLocks(packageFile, target).map((check) => check.name)).toEqual(['base']);
    expect(checks.map((check) => check.error?.code)).toEqual([
      'PACKAGE_INTEGRITY_MISMATCH',
      'PACKAGE_INTEGRITY_MISMATCH',
    ]);
    expect(() => resolveTarget(packageFile, skillFile, target)).toThrowError(
      expect.objectContaining({ code: 'PACKAGE_INTEGRITY_MISMATCH' }),
    );

    const validTarget: TargetRoute = {
      ...target,
      packages: {
        base: {
          ...target.packages.base!,
          integrity: computePackageIntegrity(packageFile, [{ name: 'base', version: '1.0.0' }]),
        },
      },
    };
    const validChecks = checkTargetPackageLocks(packageFile, validTarget);
    expect(validChecks.map((check) => check.name)).toEqual(['base']);
    expect(validChecks[0]?.error).toBeUndefined();
    expect(validChecks[0]?.lock?.resolved).toBe('1.0.0');
    expect(validChecks[0]?.lock?.enabled).toBe(true);
    const resolution = resolveTarget(packageFile, skillFile, validTarget);
    expect([...resolution.skills.keys()]).toEqual(['pdf']);
    expect(resolution.skills.get('pdf')).toMatchObject({ version: '1.0.0' });
  });

  it('excludes disabled packages by default and includes them on request', () => {
    const enabled = resolveTargetGraph(packageFile, skillFile, target);
    expect([...enabled.skills.keys()]).toEqual(['pdf']);
    const included = resolveTargetGraph(packageFile, skillFile, target, { includeDisabledPackages: true });
    expect([...included.skills.keys()]).toEqual(['pdf', 'review']);
    expect(included.skills.get('review')).toMatchObject({ version: '1.0.0' });
    expect(enabled.skills.has('review')).toBe(false);
  });

  it('propagates skill version conflicts from the target graph', () => {
    expect(checkTargetPackageLocks(packageFile, conflictingTarget).map((check) => check.name)).toEqual([
      'base',
      'conflicting',
    ]);
    expect(() => resolveTargetGraph(packageFile, skillFile, conflictingTarget)).toThrowError(
      expect.objectContaining({ code: 'SKILL_VERSION_CONFLICT' }),
    );
  });
});
