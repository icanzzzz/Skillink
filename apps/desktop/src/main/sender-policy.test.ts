import { describe, expect, it } from 'vitest';
import { assertTrustedSender, isTrustedSenderUrl } from './sender-policy.js';

const appUrl = 'file:///C:/Skillink/out/renderer/index.html';
const devPolicy = { isPackaged: false, appUrl, devServerUrl: 'http://localhost:5173' };
type Policy = Parameters<typeof isTrustedSenderUrl>[1];

const rejectedUrls: ReadonlyArray<[string, string, Policy]> = [
  ['another file URL', 'file:///C:/Skillink/out/renderer/other.html', { isPackaged: true, appUrl }],
  ['the dev server under a different port', 'http://localhost:5174/', devPolicy],
  ['the dev server in a packaged app', 'http://localhost:5173/', { ...devPolicy, isPackaged: true }],
  ['an opaque dev server URL', 'file:///C:/tmp/renderer.html', { isPackaged: false, appUrl, devServerUrl: 'file:///C:/tmp/renderer.html' }],
  ['a malformed URL', 'not a url', { isPackaged: true, appUrl }],
];

describe('isTrustedSenderUrl', () => {
  it('accepts the packaged renderer URL', () => {
    expect(isTrustedSenderUrl(appUrl, { isPackaged: true, appUrl })).toBe(true);
  });

  it('accepts the configured dev server origin', () => {
    expect(isTrustedSenderUrl('http://localhost:5173/', devPolicy)).toBe(true);
  });

  it('rejects remote HTTP URLs in packaged mode', () => {
    expect(isTrustedSenderUrl('https://evil.example/', { isPackaged: true, appUrl })).toBe(false);
  });

  it.each(rejectedUrls)('rejects %s', (_label, url, policy) => {
    expect(isTrustedSenderUrl(url, policy)).toBe(false);
  });
});

describe('assertTrustedSender', () => {
  const policy = { isPackaged: true, appUrl };
  const webContents = {};
  const event = { sender: webContents, senderFrame: { url: appUrl, parent: null } };

  it('accepts the main window top frame', () => {
    expect(() => assertTrustedSender(event, { webContents }, policy)).not.toThrow();
  });

  it('rejects a missing or different sender', () => {
    expect(() => assertTrustedSender(event, null, policy)).toThrowError(/sender/i);
    expect(() => assertTrustedSender(event, { webContents: {} }, policy)).toThrowError(/sender/i);
  });

  it('rejects a subframe', () => {
    expect(() =>
      assertTrustedSender({ ...event, senderFrame: { url: appUrl, parent: {} } }, { webContents }, policy),
    ).toThrowError(/sender/i);
  });
});
