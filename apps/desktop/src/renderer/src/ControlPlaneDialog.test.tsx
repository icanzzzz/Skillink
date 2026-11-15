import { describe, expect, it } from 'vitest';
import { EN_MESSAGES, type ControlPlaneState } from '@skillink/shared';
import { ControlPlaneDialog } from './ControlPlaneDialog.js';
import { renderWithMessages } from './i18n.test-utils.js';

const state: ControlPlaneState = {
  active: 'C:/planes/a',
  activeSource: 'registry',
  controlPlanes: ['C:/planes/a', 'C:/planes/b'],
};

function render(dialogState: ControlPlaneState): string {
  return renderWithMessages(
    <ControlPlaneDialog open state={dialogState} onClose={() => undefined} onChanged={async () => undefined} />,
    EN_MESSAGES,
  );
}

describe('ControlPlaneDialog', () => {
  it('lists every control plane, marks the current one and makes only other rows clickable', () => {
    const html = render(state);

    expect(html).toContain('C:/planes/a');
    expect(html).toContain('C:/planes/b');
    expect(html).toContain(EN_MESSAGES['controlPlane.current']);
    expect(html).toContain(EN_MESSAGES['controlPlane.add']);
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');

    // The active control plane alone must not be switchable again.
    const activeOnly = render({ ...state, controlPlanes: ['C:/planes/a'] });
    expect(activeOnly).not.toContain('role="button"');
    expect(activeOnly).toContain('tabindex="-1"');
  });

  it('explains the env override and keeps every row inert', () => {
    const html = render({ ...state, active: 'C:/env', activeSource: 'env' });

    expect(html).toContain(EN_MESSAGES['controlPlane.envOverride']);
    expect(html).toContain('disabled');
    expect(html).not.toContain('role="button"');
    expect(html).not.toContain('tabindex="0"');
  });
});
