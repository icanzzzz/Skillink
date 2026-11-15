import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LanguageState, LocaleInstallReport } from '@skillink/shared';
import type { DesktopApi } from '../../shared.js';
import { I18nProvider, createLanguageActions, installPickedLanguage, useI18n } from './i18n.js';

const englishState: LanguageState = { current: 'en', direction: 'ltr', packs: [], messages: {} };
const chineseState: LanguageState = { current: 'zh-CN', direction: 'ltr', packs: [], messages: {} };
const installReport: LocaleInstallReport = {
  pack: { locale: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文', version: '1.0.0', direction: 'ltr', messageCount: 1, coverage: 1, builtIn: false },
  missingKeys: [],
  extraKeys: [],
  active: true,
};

function Probe() {
  const { t } = useI18n();
  return <span>{t('app.nav.overview')}</span>;
}

describe('I18nProvider', () => {
  it('uses the provided language state messages and falls back to English otherwise', () => {
    const state: LanguageState = { ...englishState, messages: { 'app.nav.overview': '测试概览' } };

    expect(renderToStaticMarkup(<I18nProvider state={state}><Probe /></I18nProvider>)).toContain('测试概览');
    expect(renderToStaticMarkup(<Probe />)).toContain('Overview');
    expect(renderToStaticMarkup(<I18nProvider state={{ ...englishState, current: 'fr' }}><Probe /></I18nProvider>)).toContain('Overview');
  });

  it('refreshes language state after install, use, and remove', async () => {
    let current = chineseState;
    const calls: string[] = [];
    const api = {
      getLanguageState: async () => current,
      chooseLanguagePack: async () => {
        calls.push('choose');
        return 'C:/packs/zh-CN.json';
      },
      installLanguagePack: async (input: { path: string; use?: boolean; force?: boolean }) => {
        calls.push(`install:${input.use}:${input.force}`);
        current = chineseState;
        return installReport;
      },
      useLanguage: async (locale: string) => {
        calls.push(`use:${locale}`);
        current = chineseState;
      },
      removeLanguage: async (locale: string) => {
        calls.push(`remove:${locale}`);
        current = englishState;
      },
    } as unknown as DesktopApi;
    const updates: string[] = [];
    const actions = createLanguageActions(api, (next) => {
      updates.push(next.current);
    });

    expect(await installPickedLanguage(actions)).toEqual(installReport);
    await actions.useLanguage('zh-CN');
    await actions.removeLanguage('zh-CN');

    expect(calls).toEqual(['choose', 'install:true:true', 'use:zh-CN', 'remove:zh-CN']);
    expect(updates).toEqual(['zh-CN', 'zh-CN', 'en']);

    // Cancelling the picker must never reach the installer.
    const cancelledApi = {
      chooseLanguagePack: vi.fn(async () => null),
      installLanguagePack: vi.fn(async () => installReport),
    };
    expect(await installPickedLanguage(cancelledApi)).toBeNull();
    expect(cancelledApi.installLanguagePack).not.toHaveBeenCalled();
  });

  it('refreshes language state even when the locale did not change', async () => {
    const refreshedState: LanguageState = { ...englishState, messages: { 'app.nav.overview': 'Refreshed' } };
    let calls = 0;
    const api = {
      getLanguageState: async () => {
        calls += 1;
        return refreshedState;
      },
    } as unknown as DesktopApi;
    const updates: LanguageState[] = [];
    const actions = createLanguageActions(api, (next) => updates.push(next));

    await actions.refreshLanguage();

    expect(calls).toBe(1);
    expect(updates).toEqual([refreshedState]);
  });
});
