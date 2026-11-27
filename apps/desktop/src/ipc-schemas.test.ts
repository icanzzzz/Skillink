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

interface ValidFixture {
  readonly input: Record<string, unknown>;
  readonly expected?: Record<string, unknown>;
}

interface Channel {
  readonly name: string;
  readonly schema: {
    parse: (value: unknown) => unknown;
    safeParse: (value: unknown) => { success: boolean };
  };
  readonly valid: readonly ValidFixture[];
  readonly invalid: readonly Record<string, unknown>[];
}

// 每行一个 channel；字段级校验各占一条 fixture，不跨 channel 借用同类错误。
const channels: readonly Channel[] = [
  {
    name: 'skill import', schema: ImportSkillRequestSchema,
    valid: [{ input: { sourceDir: 'C:/Projects/example', name: 'example', version: '1.0.0' } }],
    invalid: [{ sourceDir: '' }, { name: 'example' }],
  },
  {
    name: 'skill scan', schema: ScanSkillsRequestSchema,
    valid: [{ input: { sourceDir: 'C:/Projects/skills' } }],
    invalid: [{ sourceDir: '' }, { sourceDir: 'C:/skills', extra: true }],
  },
  {
    name: 'target add', schema: AddTargetRequestSchema,
    valid: [{ input: { path: 'C:/Projects/skills', mode: 'link' } }],
    invalid: [{ path: 'C:/Projects/skills', mode: 'hardlink' }],
  },
  {
    name: 'route add', schema: RouteAddRequestSchema,
    valid: [{ input: { targetId: 'project-a', name: 'frontend', requested: '^1.0.0' } }],
    invalid: [
      { targetId: 'project-a', name: '', requested: '1.0.0' },
      { targetId: 'project-a', name: 'frontend', requested: '' },
    ],
  },
  {
    name: 'route remove', schema: RouteRemoveRequestSchema,
    valid: [
      { input: { targetId: 'project-a', name: 'frontend' } },
      { input: { targetId: 'project-a', name: 'frontend', force: true } },
      { input: { targetId: 'project-a', name: 'frontend', force: false } },
    ],
    invalid: [
      { targetId: 'project-a', name: '' },
      { targetId: 'project-a', name: 'frontend', force: 'yes' },
      { targetId: 'project-a', name: 'frontend', force: null },
    ],
  },
  {
    name: 'route enable', schema: RouteEnableRequestSchema,
    valid: [{ input: { targetId: 'project-a', name: 'frontend', enabled: true } }],
    invalid: [{ targetId: 'project-a', name: '', enabled: true }],
  },
  {
    name: 'target remove', schema: TargetRemoveRequestSchema,
    valid: [{ input: { id: 'project-a' } }], invalid: [{ id: '' }],
  },
  {
    name: 'target enable', schema: TargetEnableRequestSchema,
    valid: [{ input: { id: 'project-a', enabled: false } }], invalid: [{ id: 'project-a' }],
  },
  {
    name: 'target mode', schema: TargetModeRequestSchema,
    valid: [{ input: { id: 'project-a', mode: 'copy' } }],
    invalid: [{ id: 'project-a', mode: 'hardlink' }],
  },
  {
    name: 'skill tag', schema: SkillTagRequestSchema,
    valid: [{ input: { name: 'pdf', version: '1.0.0', tag: 'stable' } }],
    invalid: [{ name: 'pdf', version: '1.0.0', tag: '' }],
  },
  {
    name: 'skill remove', schema: SkillRemoveRequestSchema,
    valid: [{ input: { name: 'pdf', version: '1.0.0' } }], invalid: [{ name: 'pdf' }],
  },
  {
    name: 'package tag', schema: PackageTagRequestSchema,
    valid: [{ input: { name: 'frontend', version: '1.0.0', tag: 'latest' } }],
    invalid: [{ name: 'frontend', version: '1.0.0', tag: '' }],
  },
  {
    name: 'package remove', schema: PackageRemoveRequestSchema,
    valid: [{ input: { name: 'frontend', version: '1.0.0' } }], invalid: [{ name: 'frontend' }],
  },
  {
    name: 'package create', schema: CreatePackageRequestSchema,
    valid: [{ input: { name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' } }, expected: { name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0' }, packages: {} } }],
    invalid: [{ name: 'frontend', version: '1.0.0' }, { name: 'frontend', version: '1.0.0', skills: { pdf: '' } }],
  },
  {
    name: 'gc', schema: GcRequestSchema,
    valid: [{ input: { dryRun: true, keepTagged: false, maxAgeDays: 0 } }, { input: {} }],
    invalid: [{ maxAgeDays: -1 }],
  },
  {
    name: 'apply', schema: ApplyRequestSchema,
    valid: [{ input: { dryRun: true } }],
    invalid: [{ unknown: true }, { prune: true }],
  },
  {
    name: 'language install', schema: LanguageInstallRequestSchema,
    valid: [
      { input: { path: 'C:/packs/zh-CN.json', use: true, force: true } },
      { input: { path: 'C:/packs/zh-CN.json' } },
    ],
    invalid: [{ path: '' }],
  },
  {
    name: 'language use', schema: LanguageUseRequestSchema,
    valid: [{ input: { locale: 'zh-CN' } }], invalid: [{ locale: '' }],
  },
  {
    name: 'language remove', schema: LanguageRemoveRequestSchema,
    valid: [{ input: { locale: 'zh-CN' } }], invalid: [{ locale: '' }],
  },
];

describe('IPC request schemas', () => {
  it.each(channels)('accepts a valid $name request', ({ schema, valid }) => {
    for (const { input, expected } of valid) {
      expect(schema.parse(input), JSON.stringify(input)).toEqual(expected ?? input);
    }
  });

  it.each(channels)('rejects an invalid $name request', ({ schema, invalid }) => {
    for (const payload of invalid) {
      expect(schema.safeParse(payload).success, JSON.stringify(payload)).toBe(false);
    }
  });

  it('rejects language locale path traversal', () => {
    expect(LanguageRemoveRequestSchema.safeParse({ locale: '../route' }).success).toBe(false);
    expect(LanguageUseRequestSchema.safeParse({ locale: '..\\route' }).success).toBe(false);
  });
});
