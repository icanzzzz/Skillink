import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EN_MESSAGES, createTranslator, getSkillinkPaths, type LanguagePack, type SkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { getLanguageState, installLanguagePack, listLanguagePacks, removeLanguagePack, setActiveLocale } from './language-store.js';
import { readSettingsFile, writeSettingsFile } from './settings-store.js';

type LanguageOptions = Parameters<typeof getLanguageState>[1];

async function setup(): Promise<SkillinkPaths> {
  return getSkillinkPaths(path.join(await tempDir('skillink-language-store-'), 'home'));
}

async function packFile(contents: string): Promise<string> {
  const file = path.join(await tempDir('skillink-pack-'), 'pack.json');
  await writeFile(file, contents, 'utf8');
  return file;
}

function writePackSource(pack: LanguagePack): Promise<string> {
  return packFile(JSON.stringify(pack));
}

function fullMessages(): LanguagePack['messages'] {
  return Object.fromEntries(Object.keys(EN_MESSAGES).map((key) => [key, `translated ${key}`]));
}

function languagePack(overrides: Partial<LanguagePack> = {}): LanguagePack {
  return { schemaVersion: 1, locale: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文', version: '1.0.0', direction: 'ltr', messages: fullMessages(), ...overrides };
}

async function current(paths: SkillinkPaths, options: LanguageOptions = {}): Promise<string> {
  return (await getLanguageState(paths, options)).current;
}

describe('language store', () => {
  it('defaults to English when no settings or packs exist', async () => {
    const state = await getLanguageState(await setup(), { systemLocale: 'en-US' });
    expect(state.current).toBe('en');
    expect(state.direction).toBe('ltr');
    expect(state.messages).toEqual(EN_MESSAGES);
    expect(state.packs).toMatchObject([{ locale: 'en', builtIn: true, coverage: 1 }]);
  });

  it('installs and lists a complete pack under one lowercase locale file', async () => {
    const paths = await setup();
    const report = await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()) });
    expect(report.pack).toMatchObject({ locale: 'zh-CN', nativeName: '简体中文', coverage: 1, builtIn: false });
    expect(report.missingKeys).toEqual([]);
    expect(report.extraKeys).toEqual([]);
    expect((await listLanguagePacks(paths)).map((pack) => pack.locale)).toEqual(['en', 'zh-CN']);
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack({ locale: 'zh-cn' })), force: true });
    expect(await readdir(paths.localesDir)).toEqual(['zh-cn.json']);
    expect((await listLanguagePacks(paths)).filter((pack) => !pack.builtIn)).toHaveLength(1);
  });

  it('falls back to English for keys missing from a partial pack', async () => {
    const paths = await setup();
    const report = await installLanguagePack(paths, {
      sourcePath: await writePackSource(languagePack({ messages: { 'app.nav.overview': '概览' } })),
      use: true,
    });
    expect(report.pack.coverage).toBeGreaterThan(0);
    expect(report.pack.coverage).toBeLessThan(1);
    expect(report.missingKeys).toContain('app.nav.skills');
    const state = await getLanguageState(paths, { systemLocale: 'en-US' });
    expect(state.current).toBe('zh-CN');
    expect(state.messages).not.toHaveProperty('app.nav.skills');
    expect(createTranslator(state.current, state.messages).t('app.nav.overview')).toBe('概览');
    expect(createTranslator(state.current, state.messages).t('app.nav.skills')).toBe('Skills');
  });

  it('requires force to replace an installed pack and keeps the selection', async () => {
    const paths = await setup();
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()), use: true });
    const duplicate = await writePackSource(languagePack({ version: '1.0.1' }));
    await expect(installLanguagePack(paths, { sourcePath: duplicate })).rejects.toMatchObject({ code: 'LANGUAGE_PACK_EXISTS' });
    const replaced = await installLanguagePack(paths, { sourcePath: duplicate, force: true });
    expect(replaced.pack.version).toBe('1.0.1');
    expect(replaced.active).toBe(true);
    expect((await readSettingsFile(paths)).locale).toBe('zh-CN');
    expect((await listLanguagePacks(paths)).filter((pack) => pack.locale.toLowerCase() === 'zh-cn')).toMatchObject([{ version: '1.0.1' }]);
  });

  it.each([
    { label: 'invalid JSON', code: 'LANGUAGE_PACK_INVALID', build: () => packFile('{not json') },
    { label: 'oversized packs', code: 'LANGUAGE_PACK_INVALID', build: () => packFile('a'.repeat(512 * 1024 + 1)) },
    { label: 'wrong-version packs', code: 'LANGUAGE_PACK_INVALID', build: () => writePackSource({ ...languagePack(), schemaVersion: 2 } as unknown as LanguagePack) },
    { label: 'packs with empty messages', code: 'LANGUAGE_PACK_INVALID', build: () => writePackSource(languagePack({ messages: { 'app.nav.overview': '' } })) },
    { label: 'installing a built-in locale', code: 'LANGUAGE_PACK_BUILTIN', build: () => writePackSource(languagePack({ locale: 'en', name: 'English', nativeName: 'English' })) },
  ])('rejects $label', async ({ code, build }) => {
    const paths = await setup();
    await expect(installLanguagePack(paths, { sourcePath: await build() })).rejects.toMatchObject({ code });
  });

  it('falls back to English for damaged settings and resolves env before settings before system', async () => {
    const paths = await setup();
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()), use: true });
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack({ locale: 'ja', name: 'Japanese', nativeName: '日本語' })) });
    expect(await current(paths, { env: { SKILLINK_LOCALE: 'ja' }, systemLocale: 'fr-FR' })).toBe('ja');
    expect(await current(paths, { env: {}, systemLocale: 'fr-FR' })).toBe('zh-CN');
    await writeSettingsFile(paths, { schemaVersion: 1 });
    expect(await current(paths, { env: {}, systemLocale: 'ja-JP' })).toBe('ja');
    await writeSettingsFile(paths, { schemaVersion: 1, locale: 'fr' });
    expect(await current(paths, { env: {}, systemLocale: 'zh-CN' })).toBe('en');
    await writeSettingsFile(paths, { schemaVersion: 1, locale: 'zh-CN' });
    await writeFile(path.join(paths.localesDir, 'zh-cn.json'), '{broken');
    expect(await current(paths, { env: {}, systemLocale: 'en-US' })).toBe('en');
    await writeFile(paths.settingsFile, '{broken', 'utf8');
    expect(await current(paths, { env: {}, systemLocale: 'en-US' })).toBe('en');
    expect(await current(paths, { env: {}, systemLocale: 'zh-CN' })).toBe('en');
  });

  it('reports unusable packs instead of skipping them silently', async () => {
    const paths = await setup();
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()), use: true });
    const packPath = path.join(paths.localesDir, 'zh-cn.json');
    await writeFile(packPath, '{broken', 'utf8');

    const listed: Array<{ path: string; reason: string }> = [];
    expect(
      (await listLanguagePacks(paths, { onInvalidPack: (pack) => listed.push(pack) })).map(
        (pack) => pack.locale,
      ),
    ).toEqual(['en']);
    expect(listed).toHaveLength(1);
    expect(listed.at(0)).toMatchObject({ path: packPath });
    expect(listed.at(0)?.reason).toMatch(/not valid JSON/i);

    const resolved: Array<{ path: string; reason: string }> = [];
    const state = await getLanguageState(paths, {
      env: {},
      systemLocale: 'en-US',
      onInvalidPack: (pack) => resolved.push(pack),
    });
    expect(state.current).toBe('en');
    expect(resolved.map((pack) => pack.path)).toContain(packPath);
  });

  it('removes packs safely and keeps the selected locale consistent', async () => {
    const paths = await setup();
    await mkdir(paths.home, { recursive: true });
    await writeFile(paths.routeFile, JSON.stringify({ schemaVersion: 2, targets: [] }), 'utf8');
    for (const locale of ['../route', '..\\route', '../../victim', '']) {
      await expect(removeLanguagePack(paths, locale)).rejects.toMatchObject({ code: 'LANGUAGE_PACK_NOT_FOUND' });
    }
    expect(await readFile(paths.routeFile, 'utf8')).toContain('schemaVersion');
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()), use: true });
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack({ locale: 'ja', name: 'Japanese', nativeName: '日本語' })) });
    const nonCurrent = await removeLanguagePack(paths, 'ja');
    expect(nonCurrent.current).toBe('zh-CN');
    expect(await readSettingsFile(paths)).toEqual({ schemaVersion: 1, locale: 'zh-CN' });
    const removedCurrent = await removeLanguagePack(paths, 'zh-CN');
    expect(removedCurrent).toEqual({ removed: 'zh-CN', current: 'en' });
    expect(await readSettingsFile(paths)).toEqual({ schemaVersion: 1, locale: 'en' });
    expect((await listLanguagePacks(paths)).map((pack) => pack.locale)).toEqual(['en']);
    await mkdir(paths.localesDir, { recursive: true });
    await writeFile(path.join(paths.localesDir, 'zh-cn.json'), '{broken', 'utf8');
    expect((await removeLanguagePack(paths, 'zh-CN')).current).toBe('en');
    expect(await readdir(paths.localesDir)).toEqual([]);
  });

  it('writes the canonical locale when selecting a pack', async () => {
    const paths = await setup();
    await installLanguagePack(paths, { sourcePath: await writePackSource(languagePack()) });
    await setActiveLocale(paths, 'ZH-cn');
    expect(await readFile(paths.settingsFile, 'utf8')).toContain('"locale": "zh-CN"');
    await expect(setActiveLocale(paths, 'fr')).rejects.toMatchObject({ code: 'LANGUAGE_PACK_NOT_FOUND' });
    await expect(setActiveLocale(paths, 'en')).resolves.toBeUndefined();
  });
});
