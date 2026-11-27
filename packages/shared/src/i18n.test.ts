import { describe, expect, it } from 'vitest';
import zhCN from '../../../locales/zh-CN.json';
import { SKILLINK_ERROR_CODES } from './errors.js';
import {
  LanguagePackSchema, SettingsFileSchema, createTranslator, formatDoctorIssue,
  formatErrorMessage, matchLocale, summarizeLanguagePack,
} from './i18n.js';
import { EN_MESSAGES } from './i18n-en.js';
import { DOCTOR_ISSUE_CODES } from './reports.js';

const validManifest = { schemaVersion: 1, locale: 'zh-CN', name: 'Chinese', nativeName: '简体中文', version: '1.0.0' };

describe('language packs', () => {
  it('formats plural messages and falls back for missing or empty keys', () => {
    const translator = createTranslator('fr', {
      'overview.stats.skills': { one: '{count} compétence', other: '{count} compétences' },
      'app.nav.overview': '',
      'app.nav.targets': '   ',
    });

    expect(translator.t('overview.stats.skills', { count: 1 })).toBe('1 compétence');
    expect(translator.t('overview.stats.skills', { count: 3 })).toBe('3 compétences');
    expect(translator.t('app.nav.overview')).toBe('Overview');
    expect(translator.t('app.nav.targets')).toBe('Targets');
    expect(translator.has('app.nav.overview')).toBe(false);
    expect(translator.t('missing.key', {}, 'fallback')).toBe('fallback');
  });

  it.each([
    ['an unsupported schema version', { ...validManifest, schemaVersion: 2, messages: {} }],
    ['an empty message', { ...validManifest, messages: { 'app.nav.overview': '' } }],
    ['a whitespace-only message', { ...validManifest, messages: { 'app.nav.overview': '   ' } }],
    ['an empty plural variant', { ...validManifest, messages: { 'overview.stats.skills': { other: '' } } }],
  ])('rejects a language pack with %s', (_label, manifest) => {
    expect(LanguagePackSchema.safeParse(manifest).success).toBe(false);
  });

  it('matches locale subtags and en fallback', () => {
    expect(matchLocale('zh-Hant-TW', ['zh-CN', 'en'])).toBe('en');
    expect(matchLocale('zh', ['zh-CN', 'en'])).toBe('zh-CN');
    expect(matchLocale('ZH-cn', ['zh-CN', 'en'])).toBe('zh-CN');
    expect(matchLocale('ja-JP', ['en'])).toBe('en');
    expect(matchLocale('ja-JP', ['fr'])).toBeUndefined();
  });

  const codeCatalogs: Array<[string, string, readonly string[], readonly string[]]> = [
    ['skillink error', 'errors', SKILLINK_ERROR_CODES, [
      'INVALID_NAME', 'INVALID_VERSION', 'INVALID_PATH', 'UNSAFE_PATH', 'CLI_USAGE',
      'PACKAGE_EXISTS', 'PACKAGE_NOT_FOUND', 'PACKAGE_CYCLE', 'PACKAGE_IN_USE',
      'PACKAGE_EMPTY', 'PACKAGE_INTEGRITY_MISMATCH', 'SKILL_MD_REQUIRED', 'SKILL_MD_MISSING',
      'SKILL_INTEGRITY_MISMATCH', 'SKILL_VERSION_CONFLICT', 'IMPORT_LIMIT_EXCEEDED', 'VERSION_NOT_FOUND',
      'ROUTE_INVALID', 'TARGET_EXISTS', 'TARGET_NOT_FOUND', 'VERSION_IN_USE',
      'LINK_FAILED', 'IO_ERROR', 'IPC_FORBIDDEN', 'COPY_MODE_UNSUPPORTED',
      'LANGUAGE_PACK_INVALID', 'LANGUAGE_PACK_NOT_FOUND', 'LANGUAGE_PACK_EXISTS', 'LANGUAGE_PACK_BUILTIN',
      'GIT_UNAVAILABLE', 'GIT_NOT_REPOSITORY', 'GIT_COMMAND_FAILED', 'GIT_COMMIT_FAILED',
      'GIT_DIRTY', 'GIT_RESTORE_FAILED', 'LOCK_TIMEOUT', 'SKILL_CONTENT_NOT_IN_GIT',
      'HISTORY_NOT_FOUND', 'CONTROL_PLANE_REQUIRED', 'CONTROL_PLANE_NOT_FOUND',
    ]],
    ['doctor issue', 'doctorIssues', DOCTOR_ISSUE_CODES, [
      'MISSING_CONTENT', 'ORPHAN_CONTENT', 'ROUTE_MISSING_VERSION', 'PACKAGE_INTEGRITY_MISMATCH',
      'SKILL_NOT_FOUND', 'SKILL_MD_MISSING', 'SKILL_INTEGRITY_MISMATCH', 'SKILL_VERSION_CONFLICT',
      'UNSUPPORTED_MODE', 'PACKAGE_CYCLE', 'PACKAGE_MISSING_VERSION', 'UNUSED_PACKAGE_VERSION',
      'LINK_ISSUE', 'UNSAFE_PATH', 'INVALID_CONFIG',
    ]],
  ];

  it.each(codeCatalogs)('declares every %s code with an English message', (_label, prefix, codes, documented) => {
    expect([...codes]).toEqual([...documented]);
    for (const code of codes) {
      expect(Object.prototype.hasOwnProperty.call(EN_MESSAGES, `${prefix}.${code}`)).toBe(true);
    }
  });

  it('formats doctor issues and error messages with translations', () => {
    const issue = { code: 'MISSING_CONTENT' as const, message: 'Skill content is missing: demo@1.0.0', name: 'demo', version: '1.0.0' };
    const fallback = 'Package "demo" is not defined.';

    expect(formatDoctorIssue(issue, createTranslator('en', EN_MESSAGES))).toBe(issue.message);
    expect(formatDoctorIssue(issue, createTranslator('zh-CN', { 'doctorIssues.MISSING_CONTENT': '技能内容缺失：{name}@{version}' }))).toBe('技能内容缺失：demo@1.0.0');
    expect(formatErrorMessage('PACKAGE_NOT_FOUND', createTranslator('en', EN_MESSAGES), fallback)).toBe(fallback);
    expect(formatErrorMessage('LANGUAGE_PACK_INVALID', createTranslator('zh-CN', { 'errors.LANGUAGE_PACK_INVALID': '语言包格式无效。' }), 'Invalid language pack.')).toBe('语言包格式无效。 (LANGUAGE_PACK_INVALID)');
    expect(formatErrorMessage('PACKAGE_NOT_FOUND', createTranslator('zh-CN', {}), fallback)).toBe(fallback);
  });

  it('ships a complete Simplified Chinese language pack with matching placeholders', () => {
    const pack = LanguagePackSchema.parse(zhCN);

    expect(Object.keys(pack.messages).sort()).toEqual(Object.keys(EN_MESSAGES).sort());
    expect(pack.locale).toBe('zh-CN');
    expect(pack.nativeName).toBe('简体中文');
    expect(pack.messages['skills.form.versionPlaceholder']).toBe('1.0.0');

    const placeholders = (value: unknown): string =>
      [...JSON.stringify(value).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? '').sort().join(',');
    const mismatched = Object.entries(EN_MESSAGES)
      .filter(([key, value]) => placeholders(value) !== placeholders(pack.messages[key]))
      .map(([key]) => key);
    expect(mismatched).toEqual([]);

    for (const key of ['apply.kind.create_copy', 'apply.kind.replace_copy', 'targets.mode.copy']) {
      expect(EN_MESSAGES[key as keyof typeof EN_MESSAGES]).toBeTruthy();
      expect(pack.messages[key]).toBeTruthy();
    }
  });

  it('summarizes a language pack against the English catalog', () => {
    const summary = summarizeLanguagePack({
      schemaVersion: 1, locale: 'zh-CN', name: '简体中文', nativeName: '简体中文',
      version: '1.0.0', direction: 'ltr', messages: { 'app.brand': 'Skillink' },
    });

    expect(summary.coverage).toBeGreaterThan(0);
    expect(summary.coverage).toBeLessThan(1);
    expect(summary.builtIn).toBe(false);
  });

  it('ignores unknown settings keys instead of treating the file as damaged', () => {
    // §4.4: a newer Skillink may write extra keys; locale selection must survive.
    expect(SettingsFileSchema.parse({ schemaVersion: 1, locale: 'zh-CN', theme: 'dark' })).toMatchObject({
      schemaVersion: 1,
      locale: 'zh-CN',
    });
    expect(SettingsFileSchema.parse({ schemaVersion: 1 })).toEqual({ schemaVersion: 1 });
    expect(SettingsFileSchema.safeParse({ schemaVersion: 2 }).success).toBe(false);
  });
});
