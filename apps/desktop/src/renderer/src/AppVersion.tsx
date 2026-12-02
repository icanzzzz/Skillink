import type { ReactNode } from 'react';
import { useI18n } from './i18n.js';

export interface AppVersionProps {
  version: string | null;
}

export function AppVersion({ version }: AppVersionProps): ReactNode {
  const { t } = useI18n();
  const available = typeof version === 'string' && version.length > 0;
  const label = available
    ? t('app.version.title', { version })
    : t('app.version.unavailable');

  return (
    <p className="app-version" title={label} aria-label={label}>
      {available ? `v${version}` : 'v—'}
    </p>
  );
}
