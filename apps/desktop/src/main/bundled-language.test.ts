import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LanguagePack } from '@skillink/shared';
import { tempDir } from '@test-support';
import { describe, expect, it, vi } from 'vitest';
import {
  bundledLanguagePackPath,
  shouldRefreshBundledLanguagePack,
  syncBundledLanguagePack,
} from './bundled-language.js';

function pack(overrides: Partial<LanguagePack> = {}): LanguagePack {
  return {
    schemaVersion: 1,
    locale: 'zh-CN',
    name: 'Chinese (Simplified)',
    nativeName: '简体中文',
    version: '1.0.0',
    direction: 'ltr',
    messages: { 'app.nav.skills': '技能', 'skills.import.heading': '安装技能包' },
    ...overrides,
  };
}

async function writePack(root: string, file: string, value?: LanguagePack): Promise<string> {
  const filePath = path.join(root, file);
  if (value) await writeFile(filePath, JSON.stringify(value), 'utf8');
  return filePath;
}

const refreshCases: ReadonlyArray<[string, LanguagePack, LanguagePack, boolean]> = [
  ['a missing bundled message', pack({ messages: { 'app.nav.skills': '技能' } }), pack(), true],
  ['an identical pack', pack(), pack(), false],
  ['an older version', pack({ version: '1.0.0' }), pack({ version: '1.0.1' }), true],
  ['a newer version', pack({ version: '1.1.0' }), pack({ version: '1.0.1' }), false],
  ['a renamed pack', pack({ name: 'Custom Chinese' }), pack(), false],
  ['a custom native name', pack({ nativeName: '自定义中文' }), pack(), false],
  ['another locale', pack({ locale: 'ja' }), pack(), false],
];

const reinstallCases: ReadonlyArray<[string, LanguagePack, LanguagePack]> = [
  ['an installed copy is missing messages', pack(), pack({ messages: { 'app.nav.skills': '技能' } })],
  ['the bundled version is newer', pack({ version: '1.0.1' }), pack()],
];

const noopCases: ReadonlyArray<[string, LanguagePack | undefined]> = [
  ['no installed copy exists', undefined],
  ['the installed copy is current', pack()],
  ['the installed pack is user-owned', pack({ name: 'Custom Chinese' })],
];

describe('bundled language pack', () => {
  it('resolves the bundled pack in development and packaged builds', () => {
    expect(
      bundledLanguagePackPath({
        isPackaged: false,
        appPath: 'C:/repo/apps/desktop',
        resourcesPath: 'C:/repo/apps/desktop/release/resources',
      }),
    ).toBe(path.resolve('C:/repo/apps/desktop', '../../locales/zh-CN.json'));
    expect(
      bundledLanguagePackPath({
        isPackaged: true,
        appPath: 'C:/Program Files/Skillink/app.asar',
        resourcesPath: 'C:/Program Files/Skillink/resources',
      }),
    ).toBe(path.join('C:/Program Files/Skillink/resources', 'locales', 'zh-CN.json'));
  });

  it.each(refreshCases)('refreshes %s only when it is outdated', (_label, installed, bundled, expected) => {
    expect(shouldRefreshBundledLanguagePack(installed, bundled)).toBe(expected);
  });

  it.each(reinstallCases)('reinstalls the bundled pack when %s', async (_label, bundled, installed) => {
    const root = await tempDir('skillink-bundled-language-');
    const bundledPath = await writePack(root, 'bundled.json', bundled);
    const installedPath = await writePack(root, 'zh-cn.json', installed);
    const install = vi.fn(async () => undefined);

    await expect(syncBundledLanguagePack({ bundledPath, installedPath, install })).resolves.toBe(true);
    expect(install).toHaveBeenCalledWith(bundledPath);
  });

  it.each(noopCases)('leaves the installation alone when %s', async (_label, installed) => {
    const root = await tempDir('skillink-bundled-language-');
    const bundledPath = await writePack(root, 'bundled.json', pack());
    const installedPath = await writePack(root, 'zh-cn.json', installed);
    const install = vi.fn(async () => undefined);

    await expect(syncBundledLanguagePack({ bundledPath, installedPath, install })).resolves.toBe(false);
    expect(install).not.toHaveBeenCalled();
  });

  it('does not fail startup when the bundled pack cannot be installed', async () => {
    const root = await tempDir('skillink-bundled-language-');
    const bundledPath = await writePack(root, 'bundled.json', pack());
    const installedPath = await writePack(root, 'zh-cn.json', pack({ messages: { 'app.nav.skills': '技能' } }));
    const log = vi.fn();

    await expect(
      syncBundledLanguagePack({
        bundledPath,
        installedPath,
        install: async () => {
          throw new Error('install failed');
        },
        log,
      }),
    ).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('install failed'));
  });
});
