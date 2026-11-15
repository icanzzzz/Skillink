import { describe, expect, it } from 'vitest';
import {
  PackageFileSchema, PackageVersionSchema, RouteFileSchema, SkillFileSchema,
  TargetModeSchema, createEmptyPackageFile, createEmptyRouteFile,
  createEmptySkillFile,
} from './schemas.js';

const skillVersion = { integrity: 'sha512-abc', fileCount: 2, size: 12 };

function packageFile(version: unknown) {
  return {
    schemaVersion: 2,
    packages: { frontend: { versions: { '1.0.0': version } } },
  };
}

function skillRoute(extra: Record<string, unknown>) {
  return {
    schemaVersion: 2,
    targets: [
      { id: 'project-a', path: 'C:/Projects/ProjectA/skills', mode: 'link', ...extra },
    ],
  };
}

const unsafeDocuments: Array<
  [string, { safeParse: (input: unknown) => { success: boolean } }, unknown]
> = [
  ['skill name', SkillFileSchema, { schemaVersion: 2, skills: { '../victim': { versions: {} } } }],
  [
    'skill version',
    SkillFileSchema,
    { schemaVersion: 2, skills: { pdf: { versions: { '..': skillVersion } } } },
  ],
  [
    'package dependency name',
    PackageFileSchema,
    packageFile({ packages: { '../victim': '1.0.0' } }),
  ],
  ['package dependency version', PackageFileSchema, packageFile({ packages: { lib: '..' } })],
];

const incompletePackages: Array<[string, unknown, string]> = [
  [
    'a package version with no package or skill dependency',
    packageFile({}),
    'at least one',
  ],
  [
    'a package entry with no versions',
    { schemaVersion: 2, packages: { frontend: { versions: {} } } },
    'at least one version',
  ],
];

describe('skill and package schemas', () => {
  it('parses a valid skill, package, and route document with defaults applied', () => {
    const skillFile = SkillFileSchema.parse({
      schemaVersion: 2,
      skills: { pdf: { versions: { '1.0.0': skillVersion } } },
    });
    expect(skillFile.skills.pdf?.versions['1.0.0']).toEqual({
      ...skillVersion,
      built: false,
    });

    expect(PackageFileSchema.parse(packageFile({ skills: { pdf: '1.0.0' } })).packages
      .frontend?.versions['1.0.0']).toEqual({ packages: {}, skills: { pdf: '1.0.0' } });
    expect(PackageVersionSchema.parse({ skills: { pdf: '1.0.0' } })).toEqual({
      packages: {},
      skills: { pdf: '1.0.0' },
    });
    expect(PackageVersionSchema.parse({ packages: { lib: '2.0.0' } })).toEqual({
      packages: { lib: '2.0.0' },
      skills: {},
    });
    expect(
      PackageVersionSchema.parse({
        packages: { lib: '2.0.0' },
        skills: { pdf: '1.0.0' },
      }),
    ).toEqual({ packages: { lib: '2.0.0' }, skills: { pdf: '1.0.0' } });

    const route = RouteFileSchema.parse(skillRoute({
      packages: {
        frontend: { requested: '^1.0.0', resolved: '1.0.0', integrity: 'sha256-abc' },
      },
    }));
    expect(route.targets[0]?.packages.frontend).toEqual({
      requested: '^1.0.0',
      resolved: '1.0.0',
      integrity: 'sha256-abc',
      enabled: true,
    });
  });

  it('rejects a skill version without integrity', () => {
    expect(SkillFileSchema.safeParse({
      schemaVersion: 2,
      skills: { pdf: { versions: { '1.0.0': { fileCount: 1, size: 2 } } } },
    }).success).toBe(false);
  });

  it.each(unsafeDocuments)('rejects an unsafe %s', (_label, schema, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });

  it.each(incompletePackages)('rejects %s', (_label, input, expectedMessage) => {
    const result = PackageFileSchema.safeParse(input);
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error('expected the package document to be rejected');
    }
    expect(result.error.issues[0]?.message).toContain(expectedMessage);
  });

  it.each([
    ['a legacy skills key without packages', { skills: { pdf: '1.0.0' } }],
    [
      'both packages and a legacy skills key',
      {
        packages: { frontend: { resolved: '1.0.0', integrity: 'sha256-abc' } },
        skills: { pdf: '1.0.0' },
      },
    ],
  ])('rejects a route target that carries %s', (_label, extra) => {
    expect(RouteFileSchema.safeParse(skillRoute(extra)).success).toBe(false);
  });

  it('rejects an unknown target mode', () => {
    expect(TargetModeSchema.safeParse('hardlink-everything').success).toBe(false);
  });

  it('creates empty v2 configs', () => {
    expect(createEmptySkillFile()).toEqual({ schemaVersion: 2, skills: {} });
    expect(createEmptyPackageFile()).toEqual({ schemaVersion: 2, packages: {} });
    expect(createEmptyRouteFile()).toEqual({ schemaVersion: 2, targets: [] });
  });
});
