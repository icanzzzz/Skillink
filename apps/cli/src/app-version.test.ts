import { describe, expect, it } from 'vitest';
import rootManifest from '../../../package.json';
import cliManifest from '../package.json';
import desktopManifest from '../../desktop/package.json';
import { APP_VERSION, APP_VERSION_REPORT } from './app-version.js';

describe('application version', () => {
  it('derives the version from the root manifest', () => {
    expect(rootManifest.name).toBe('skillink');
    expect(APP_VERSION).toBe(rootManifest.version);
  });

  it('keeps the cli and desktop manifests in step with the root version', () => {
    expect(cliManifest.name).toBe('@skillink/cli');
    expect(cliManifest.version).toBe(rootManifest.version);
    expect(desktopManifest.name).toBe('@skillink/desktop');
    expect(desktopManifest.version).toBe(rootManifest.version);
  });

  it('exposes the shared version report shape', () => {
    expect(APP_VERSION_REPORT).toEqual({
      name: rootManifest.name,
      version: rootManifest.version,
    });
  });
});
