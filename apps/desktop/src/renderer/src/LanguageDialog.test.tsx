import { describe, expect, it } from 'vitest';
import type { LanguageState } from '@skillink/shared';
import { LanguageDialog } from './LanguageDialog.js';
import { renderWithLanguageState } from './i18n.test-utils.js';

const pack = (locale: string, name: string, nativeName: string, builtIn: boolean) => ({
  locale,
  name,
  nativeName,
  version: '1.0.0',
  direction: 'ltr' as const,
  messageCount: 1,
  coverage: 1,
  builtIn,
});

const state: LanguageState = {
  current: 'zh-CN',
  direction: 'ltr',
  messages: {
    'language.title': '语言',
    'language.install': '安装语言包…',
    'language.current': '当前',
  },
  packs: [pack('en', 'English', 'English', true), pack('zh-CN', 'Chinese (Simplified)', '简体中文', false)],
};

describe('LanguageDialog', () => {
  it('lists installed languages and the current selection', () => {
    const html = renderWithLanguageState(<LanguageDialog open onClose={() => undefined} />, state);

    expect(html).toContain('语言');
    expect(html).toContain('安装语言包…');
    expect(html).toContain('简体中文');
    expect(html).toContain('当前');
  });
});
