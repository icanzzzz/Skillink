import { describe, expect, it } from 'vitest';
import {
  AddTargetRequestSchema,
  ApplyRequestSchema,
  CreatePackageRequestSchema,
  GcRequestSchema,
  ImportSkillRequestSchema,
  LanguageInstallRequestSchema,
  LanguageRemoveRequestSchema,
  LanguageUseRequestSchema,
  PackageRemoveRequestSchema,
  PackageTagRequestSchema,
  RouteAddRequestSchema,
  RouteEnableRequestSchema,
  RouteRemoveRequestSchema,
  ScanSkillsRequestSchema,
  SkillRemoveRequestSchema,
  SkillTagRequestSchema,
  TargetEnableRequestSchema,
  TargetModeRequestSchema,
  TargetRemoveRequestSchema,
} from './ipc-schemas.js';

interface Channel {
  readonly name: string;
  readonly schema: {
    parse: (value: unknown) => unknown;
    safeParse: (value: unknown) => { success: boolean };
  };
  readonly valid: Record<string, unknown>;
  readonly invalid: Record<string, unknown>;
  readonly expected?: Record<string, unknown>;
}

const channels: readonly Channel[] = [
  // 每个 channel 一行合法 payload + 一个非法 payload；不同错误码各自一行。
  {
    name: 'skill import', schema: ImportSkillRequestSchema,
    valid: { sourceDir: 'C:/Projects/example', name: 'example', version: '1.0.0' },
    invalid: { sourceDir: '' },
  },
  {
    name: 'skill scan', schema: ScanSkillsRequestSchema,
    valid: { sourceDir: 'C:/Projects/skills' }, invalid: { sourceDir: '' },
  },
  {
    name: 'target add', schema: AddTargetRequestSchema,
    valid: { path: 'C:/Projects/skills', mode: 'link' },
    invalid: { path: 'C:/Projects/skills', mode: 'hardlink' },
  },
  {
    name: 'route add', schema: RouteAddRequestSchema,
    valid: { targetId: 'project-a', name: 'frontend', requested: '^1.0.0' },
    invalid: { targetId: 'project-a', name: '', requested: '1.0.0' },
  },
  {
    name: 'route remove', schema: RouteRemoveRequestSchema,
    valid: { targetId: 'project-a', name: 'frontend' },
    invalid: { targetId: 'project-a', name: '' },
  },
  {
    name: 'route enable', schema: RouteEnableRequestSchema,
    valid: { targetId: 'project-a', name: 'frontend', enabled: true },
    invalid: { targetId: 'project-a', name: '', enabled: true },
  },
  {
    name: 'target remove', schema: TargetRemoveRequestSchema,
    valid: { id: 'project-a' }, invalid: { id: '' },
  },
  {
    name: 'target enable', schema: TargetEnableRequestSchema,
    valid: { id: 'project-a', enabled: false }, invalid: { id: 'project-a' },
  },
  {
    name: 'target mode', schema: TargetModeRequestSchema,
    valid: { id: 'project-a', mode: 'copy' },
    invalid: { id: 'project-a', mode: 'hardlink' },
  },
  {
    name: 'skill tag', schema: SkillTagRequestSchema,
    valid: { name: 'pdf', version: '1.0.0', tag: 'stable' },
    invalid: { name: 'pdf', version: '1.0.0', tag: '' },
  },
  {
    name: 'skill remove', schema: SkillRemoveRequestSchema,
    valid: { name: 'pdf', version: '1.0.0' }, invalid: { name: 'pdf' },
  },
  {
    name: 'package tag', schema: PackageTagRequestSchema,
    valid: { name: 'frontend', version: '1.0.0', tag: 'latest' },
    invalid: { name: 'frontend', version: '1.0.0', tag: '' },
  },
  {
    name: 'package remove', schema: PackageRemoveRequestSchema,
    valid: { name: 'frontend', version: '1.0.0' }, invalid: { name: 'frontend' },
  },
  {
    name: 'package create', schema: CreatePackageRequestSchema,
    valid: { name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' } },
    expected: { name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' }, packages: {} },
    invalid: { name: 'frontend', version: '1.0.0' },
  },
  {
    name: 'gc', schema: GcRequestSchema,
    valid: { dryRun: true, keepTagged: false, maxAgeDays: 0 },
    invalid: { maxAgeDays: -1 },
  },
  {
    name: 'apply', schema: ApplyRequestSchema,
    valid: { dryRun: true }, invalid: { unknown: true },
  },
  {
    name: 'language install', schema: LanguageInstallRequestSchema,
    valid: { path: 'C:/packs/zh-CN.json', use: true, force: true },
    invalid: { path: '' },
  },
  {
    name: 'language use', schema: LanguageUseRequestSchema,
    valid: { locale: 'zh-CN' }, invalid: { locale: '' },
  },
  {
    name: 'language remove', schema: LanguageRemoveRequestSchema,
    valid: { locale: 'zh-CN' }, invalid: { locale: '' },
  },
];

describe('IPC request schemas', () => {
  it.each(channels)('accepts a valid $name request', ({ schema, valid, expected }) => {
    expect(schema.parse(valid)).toEqual(expected ?? valid);
  });

  it.each(channels)('rejects an invalid $name request', ({ schema, invalid }) => {
    expect(schema.safeParse(invalid).success).toBe(false);
  });

  it('rejects language locale path traversal', () => {
    expect(LanguageRemoveRequestSchema.safeParse({ locale: '../route' }).success).toBe(false);
    expect(LanguageUseRequestSchema.safeParse({ locale: '..\\route' }).success).toBe(false);
  });
});
