import { describe, expect, it } from 'vitest';
import { AppVersion } from './AppVersion.js';
import { renderWithMessages } from './i18n.test-utils.js';

describe('AppVersion', () => {
  it('shows the version with accessible English labels', () => {
    const html = renderWithMessages(<AppVersion version="1.1.0" />, {});

    expect(html).toContain('v1.1.0');
    expect(html).toContain('title="Skillink version 1.1.0"');
    expect(html).toContain('aria-label="Skillink version 1.1.0"');
  });

  it('falls back to an em dash when the version is unavailable', () => {
    const html = renderWithMessages(<AppVersion version={null} />, {});

    expect(html).toContain('v—');
    expect(html).toContain('title="Skillink version is unavailable"');
    expect(html).toContain('aria-label="Skillink version is unavailable"');
  });

  it('uses the zh-CN available label from the message catalog', () => {
    const html = renderWithMessages(<AppVersion version="1.1.0" />, {
      'app.version.title': 'Skillink 版本 {version}',
      'app.version.unavailable': '无法获取 Skillink 版本',
    });

    expect(html).toContain('v1.1.0');
    expect(html).toContain('title="Skillink 版本 1.1.0"');
    expect(html).toContain('aria-label="Skillink 版本 1.1.0"');
  });

  it('uses the zh-CN unavailable label from the message catalog', () => {
    const html = renderWithMessages(<AppVersion version={null} />, {
      'app.version.title': 'Skillink 版本 {version}',
      'app.version.unavailable': '无法获取 Skillink 版本',
    });

    expect(html).toContain('v—');
    expect(html).toContain('title="无法获取 Skillink 版本"');
    expect(html).toContain('aria-label="无法获取 Skillink 版本"');
  });
});
