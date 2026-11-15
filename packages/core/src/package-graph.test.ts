import { describe, expect, it } from 'vitest';
import type {
  PackageFile,
  PackageVersion,
  SkillFile,
  SkillVersion,
} from '@skillink/shared';
import {
  collectPackageSkillRefs,
  computePackageIntegrity,
  resolvePackageGraph,
  validateAllPackages,
  type PackageRef,
} from './package-graph.js';

type Deps = { packages?: Record<string, string>; skills?: Record<string, string> };

function skillVersion(integrity = 'sha512-default'): SkillVersion {
  return { integrity, fileCount: 1, size: 1, built: false };
}

function skills(entries: Record<string, Record<string, SkillVersion>>): SkillFile {
  return {
    schemaVersion: 2,
    skills: Object.fromEntries(
      Object.entries(entries).map(([name, versions]) => [name, { versions }]),
    ),
  };
}

function packages(entries: Record<string, Record<string, Deps>>): PackageFile {
  const mapped = Object.entries(entries).map(([name, versions]) => [
    name,
    {
      versions: Object.fromEntries(
        Object.entries(versions).map(([version, deps]) => [
          version,
          {
            packages: deps.packages ?? {},
            skills: deps.skills ?? {},
          } satisfies PackageVersion,
        ]),
      ),
    },
  ]);
  return { schemaVersion: 2, packages: Object.fromEntries(mapped) };
}

/** Asserts a thrown SkillinkError by its code without loosening the check. */
function codeOf(code: string): Error {
  return expect.objectContaining({ code }) as unknown as Error;
}

describe('resolvePackageGraph', () => {
  it('resolves nested packages and coexisting versions', () => {
    const file = packages({
      frontend: {
        '1.0.0': { packages: { base: '1.0.0' }, skills: { pdf: '1.0.0' } },
        '2.0.0': { packages: { base: '2.0.0' }, skills: { pdf: '1.0.0' } },
      },
      base: {
        '1.0.0': { skills: { review: '1.0.0' } },
        '2.0.0': { skills: { review: '1.0.0' } },
      },
    });
    const catalog = skills({
      pdf: { '1.0.0': skillVersion() },
      review: { '1.0.0': skillVersion() },
    });

    const resolution = resolvePackageGraph(file, catalog, [
      { name: 'frontend', version: '1.0.0' },
      { name: 'frontend', version: '2.0.0' },
    ]);

    expect([...resolution.packages.keys()].sort()).toEqual(['base@1.0.0', 'base@2.0.0', 'frontend@1.0.0', 'frontend@2.0.0']);
    expect([...resolution.skills.keys()].sort()).toEqual(['pdf', 'review']);
  });

  it('deduplicates the same skill version required by multiple packages', () => {
    const file = packages({
      a: { '1.0.0': { skills: { pdf: '1.0.0' } } },
      b: { '1.0.0': { skills: { pdf: '1.0.0' } } },
    });

    const resolution = resolvePackageGraph(
      file,
      skills({ pdf: { '1.0.0': skillVersion() } }),
      [
        { name: 'a', version: '1.0.0' },
        { name: 'b', version: '1.0.0' },
      ],
    );

    expect(resolution.skills.size).toBe(1);
    expect(resolution.skills.get('pdf')?.requiredBy).toEqual(['a@1.0.0', 'b@1.0.0']);
  });

  it('rejects the same skill at different versions', () => {
    const file = packages({
      a: { '1.0.0': { skills: { pdf: '1.0.0' } } },
      b: { '1.0.0': { skills: { pdf: '2.0.0' } } },
    });
    const catalog = skills({
      pdf: { '1.0.0': skillVersion(), '2.0.0': skillVersion() },
    });
    const roots = [
      { name: 'a', version: '1.0.0' },
      { name: 'b', version: '1.0.0' },
    ];

    expect(() => resolvePackageGraph(file, catalog, roots)).toThrow(
      /pdf.*1\.0\.0.*2\.0\.0/i,
    );
    expect(() => resolvePackageGraph(file, catalog, roots)).toThrow(
      codeOf('SKILL_VERSION_CONFLICT'),
    );
  });

  interface CycleCase {
    label: string;
    file: PackageFile;
    message: RegExp;
  }

  const cycles: CycleCase[] = [
    {
      label: 'self-cycle',
      file: packages({
        a: { '1.0.0': { packages: { a: '1.0.0' } } },
      }),
      message: /a@1\.0\.0 -> a@1\.0\.0/,
    },
    {
      label: 'two-node cycle',
      file: packages({
        a: { '1.0.0': { packages: { b: '1.0.0' } } },
        b: { '1.0.0': { packages: { a: '1.0.0' } } },
      }),
      message: /a@1\.0\.0 -> b@1\.0\.0 -> a@1\.0\.0/,
    },
    {
      label: 'three-node cycle',
      file: packages({
        a: { '1.0.0': { packages: { b: '1.0.0' } } },
        b: { '1.0.0': { packages: { c: '1.0.0' } } },
        c: { '1.0.0': { packages: { a: '1.0.0' } } },
      }),
      message: /a@1\.0\.0 -> b@1\.0\.0 -> c@1\.0\.0 -> a@1\.0\.0/,
    },
    {
      label: 'cycle through two versions',
      file: packages({
        a: {
          '1.0.0': { packages: { a: '2.0.0' } },
          '2.0.0': { packages: { a: '1.0.0' } },
        },
      }),
      message: /a@1\.0\.0 -> a@2\.0\.0 -> a@1\.0\.0/,
    },
  ];

  it.each(cycles)('rejects a $label', ({ file, message }) => {
    const roots: PackageRef[] = [{ name: 'a', version: '1.0.0' }];
    expect(() => resolvePackageGraph(file, skills({}), roots)).toThrow(message);
    expect(() => resolvePackageGraph(file, skills({}), roots)).toThrow(
      codeOf('PACKAGE_CYCLE'),
    );
  });

  it('rejects a missing package, version, or skill', () => {
    const catalog = skills({ pdf: { '1.0.0': skillVersion() } });
    const danglingDep = packages({
      a: {
        '1.0.0': { skills: { pdf: '1.0.0' } },
        '2.0.0': { packages: { missing: '1.0.0' } },
      },
    });
    const danglingSkill = packages({
      a: { '1.0.0': { skills: { ghost: '1.0.0' } } },
    });

    expect(() =>
      resolvePackageGraph(danglingDep, catalog, [
        { name: 'nope', version: '1.0.0' },
      ]),
    ).toThrow(codeOf('PACKAGE_NOT_FOUND'));
    expect(() =>
      resolvePackageGraph(danglingDep, catalog, [
        { name: 'a', version: '9.9.9' },
      ]),
    ).toThrow(codeOf('VERSION_NOT_FOUND'));
    expect(() =>
      resolvePackageGraph(danglingDep, catalog, [
        { name: 'a', version: '2.0.0' },
      ]),
    ).toThrow(codeOf('PACKAGE_NOT_FOUND'));
    expect(() =>
      resolvePackageGraph(danglingSkill, catalog, [
        { name: 'a', version: '1.0.0' },
      ]),
    ).toThrow(codeOf('VERSION_NOT_FOUND'));
  });
});

describe('computePackageIntegrity', () => {
  it('is stable across key order and changes with the transitive closure', () => {
    const first = packages({
      frontend: {
        '1.0.0': { packages: { base: '1.0.0' }, skills: { pdf: '1.0.0' } },
        '2.0.0': { packages: { base: '1.0.0' }, skills: { pdf: '2.0.0' } },
      },
      base: { '1.0.0': { skills: { review: '1.0.0' } } },
    });
    const reordered = packages({
      base: { '1.0.0': { skills: { review: '1.0.0' } } },
      frontend: {
        '1.0.0': { skills: { pdf: '1.0.0' }, packages: { base: '1.0.0' } },
        '2.0.0': { skills: { pdf: '2.0.0' }, packages: { base: '1.0.0' } },
      },
    });
    const changedNested = packages({
      frontend: {
        '1.0.0': { packages: { base: '1.0.0' }, skills: { pdf: '1.0.0' } },
      },
      base: { '1.0.0': { skills: { review: '2.0.0' } } },
    });
    const roots: PackageRef[] = [{ name: 'frontend', version: '1.0.0' }];

    const integrity = computePackageIntegrity(first, roots);

    expect(integrity).toMatch(/^sha256-/);
    expect(computePackageIntegrity(reordered, roots)).toBe(integrity);
    expect(computePackageIntegrity(changedNested, roots)).not.toBe(integrity);
    expect(
      computePackageIntegrity(first, [{ name: 'frontend', version: '2.0.0' }]),
    ).not.toBe(integrity);
  });
});

describe('validateAllPackages', () => {
  it('finds a cycle in any package version and accepts a valid file', () => {
    const catalog = skills({ pdf: { '1.0.0': skillVersion() } });
    const cyclic = packages({
      healthy: { '1.0.0': { skills: { pdf: '1.0.0' } } },
      a: { '1.0.0': { packages: { b: '1.0.0' } } },
      b: { '1.0.0': { packages: { a: '1.0.0' } } },
    });
    const valid = packages({ a: { '1.0.0': { skills: { pdf: '1.0.0' } } } });

    expect(() => validateAllPackages(cyclic, catalog)).toThrow(
      /a@1\.0\.0 -> b@1\.0\.0 -> a@1\.0\.0/,
    );
    expect(validateAllPackages(valid, catalog)).toBeUndefined();
  });
});

describe('collectPackageSkillRefs', () => {
  it('collects skill refs through nested packages without needing skill.json', () => {
    const file = packages({
      frontend: {
        '1.0.0': { packages: { base: '2.0.0' }, skills: { pdf: '1.0.0' } },
      },
      base: { '2.0.0': { skills: { review: '1.0.0' } } },
    });

    expect(
      collectPackageSkillRefs(file, [{ name: 'frontend', version: '1.0.0' }]),
    ).toEqual(new Set(['pdf@1.0.0', 'review@1.0.0']));
  });

  it('rejects cycles while collecting skill refs', () => {
    const file = packages({
      a: { '1.0.0': { packages: { b: '1.0.0' } } },
      b: { '1.0.0': { packages: { a: '1.0.0' } } },
    });

    expect(() => collectPackageSkillRefs(file, [{ name: 'a', version: '1.0.0' }])).toThrow(
      codeOf('PACKAGE_CYCLE'),
    );
    expect(() => collectPackageSkillRefs(file, [{ name: 'a', version: '1.0.0' }])).toThrow(
      /a@1\.0\.0 -> b@1\.0\.0 -> a@1\.0\.0/,
    );
  });
});
