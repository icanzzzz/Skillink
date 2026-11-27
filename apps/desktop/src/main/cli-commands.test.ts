import { describe, expect, it } from 'vitest';
import {
  buildAddTargetArgs,
  buildApplyArgs,
  buildControlPlaneAddArgs,
  buildControlPlaneListArgs,
  buildControlPlaneUseArgs,
  buildCreatePackageArgs,
  buildGcArgs,
  buildImportSkillArgs,
  buildLanguageInstallArgs,
  buildLanguageRemoveArgs,
  buildLanguageUseArgs,
  buildRouteAddArgs,
  buildRouteRemoveArgs,
  buildScanSkillsArgs,
  buildTargetModeArgs,
} from './cli-commands.js';

type BuilderCase = readonly [label: string, expected: readonly string[], build: () => string[]];

const builderCases: readonly BuilderCase[] = [
  [
    'a Windows path with spaces as one add-target argument',
    ['target', 'add', 'C:/Users/Test User/Project Skills', '--id', 'project-a', '--mode', 'link', '--json'],
    () => buildAddTargetArgs({ path: 'C:/Users/Test User/Project Skills', id: 'project-a', mode: 'link' }),
  ],
  [
    'a target mode request',
    ['target', 'mode', 'project-a', 'copy', '--json'],
    () => buildTargetModeArgs({ id: 'project-a', mode: 'copy' }),
  ],
  [
    'apply options',
    ['apply', '--dry-run', '--target', 'project-a', '--json'],
    () => buildApplyArgs({ dryRun: true, targetId: 'project-a' }),
  ],
  ['apply defaults', ['apply', '--json'], () => buildApplyArgs({})],
  [
    'package dependencies as variadic options',
    ['package', 'create', 'frontend@1.0.0', '--skill', 'pdf@1.0.0', 'review@2.0.0', '--package', 'base@2.0.0', '--json'],
    () => buildCreatePackageArgs({ name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0', review: '2.0.0' }, packages: { base: '2.0.0' } }),
  ],
  [
    'skill import options',
    ['skill', 'add', 'C:/Skills/pdf', '--name', 'pdf', '--version', '1.0.0', '--json'],
    () => buildImportSkillArgs({ sourceDir: 'C:/Skills/pdf', name: 'pdf', version: '1.0.0' }),
  ],
  [
    'skill scan options',
    ['skill', 'scan', 'C:/Skills/collection', '--json'],
    () => buildScanSkillsArgs({ sourceDir: 'C:/Skills/collection' }),
  ],
  [
    'route add options',
    ['route', 'add', 'project-a', 'demo@^1.0.0', '--json'],
    () => buildRouteAddArgs({ targetId: 'project-a', name: 'demo', requested: '^1.0.0' }),
  ],
  [
    'route remove options',
    ['route', 'remove', 'project-a', 'frontend', '--json'],
    () => buildRouteRemoveArgs({ targetId: 'project-a', name: 'frontend' }),
  ],
  [
    'route remove without an explicit force flag',
    ['route', 'remove', 'project-a', 'frontend', '--json'],
    () => buildRouteRemoveArgs({ targetId: 'project-a', name: 'frontend', force: false }),
  ],
  [
    'route remove force options',
    ['route', 'remove', 'project-a', 'frontend', '--force', '--json'],
    () => buildRouteRemoveArgs({ targetId: 'project-a', name: 'frontend', force: true }),
  ],
  [
    'gc options',
    ['gc', '--apply', '--max-age-days', '30', '--no-keep-tagged', '--json'],
    () => buildGcArgs({ dryRun: false, maxAgeDays: 30, keepTagged: false }),
  ],
  [
    'language install options',
    ['locale', 'install', 'C:/packs/zh-CN.json', '--force', '--use'],
    () => buildLanguageInstallArgs({ path: 'C:/packs/zh-CN.json', use: true, force: true }),
  ],
  ['language use options', ['locale', 'use', 'zh-CN'], () => buildLanguageUseArgs('zh-CN')],
  ['language remove options', ['locale', 'remove', 'zh-CN'], () => buildLanguageRemoveArgs('zh-CN')],
  ['control plane list options', ['control-plane', 'list', '--json'], () => buildControlPlaneListArgs()],
  [
    'control plane add options',
    ['control-plane', 'add', 'C:/Users/Test User/plane', '--json'],
    () => buildControlPlaneAddArgs({ path: 'C:/Users/Test User/plane' }),
  ],
  [
    'control plane use options',
    ['control-plane', 'use', 'C:/Users/Test User/plane', '--json'],
    () => buildControlPlaneUseArgs({ path: 'C:/Users/Test User/plane' }),
  ],
];

describe('CLI argv builders', () => {
  it.each(builderCases)('builds %s', (_label, expected, build) => {
    expect(build()).toEqual(expected);
  });
});
