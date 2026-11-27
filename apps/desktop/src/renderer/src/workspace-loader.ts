import type { ControlPlaneState } from '@skillink/shared';
import type { DesktopApi, DesktopSnapshot } from '../../shared.js';

export interface WorkspaceLoad {
  controlPlanes: ControlPlaneState;
  snapshot: DesktopSnapshot | null;
  error: string | null;
}

export interface WorkspaceLoadOptions {
  /**
   * Returns true once a newer refresh has superseded this load. It is checked
   * after every await so a response crossing a control-plane switch is dropped
   * instead of producing a mixed "control plane A + snapshot B" pair.
   */
  isStale?: () => boolean;
}

export class StaleWorkspaceLoadError extends Error {
  constructor() {
    super('workspace load superseded by a newer refresh');
    this.name = 'StaleWorkspaceLoadError';
  }
}

export async function loadWorkspace(
  api: Pick<DesktopApi, 'getControlPlanes' | 'getSnapshot'>,
  options: WorkspaceLoadOptions = {},
): Promise<WorkspaceLoad> {
  const isStale = (): boolean => options.isStale?.() === true;

  const controlPlanes = await api.getControlPlanes();
  if (isStale()) {
    throw new StaleWorkspaceLoadError();
  }

  if (!controlPlanes.active) {
    return { controlPlanes, snapshot: null, error: null };
  }

  let snapshot: DesktopSnapshot;
  try {
    snapshot = await api.getSnapshot();
  } catch (cause) {
    if (isStale()) {
      throw new StaleWorkspaceLoadError();
    }
    return {
      controlPlanes,
      snapshot: null,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }

  if (isStale()) {
    throw new StaleWorkspaceLoadError();
  }
  return { controlPlanes, snapshot, error: null };
}
