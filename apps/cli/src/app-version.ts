import type { AppVersionReport } from '@skillink/shared';
import rootManifest from '../../../package.json';

export const APP_VERSION: string = rootManifest.version;

export const APP_VERSION_REPORT: AppVersionReport = {
  name: rootManifest.name,
  version: APP_VERSION,
};
