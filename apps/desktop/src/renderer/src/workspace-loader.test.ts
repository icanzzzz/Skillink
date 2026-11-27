import { describe, expect, it, vi } from 'vitest';
import type { ControlPlaneState } from '@skillink/shared';
import type { DesktopSnapshot } from '../../shared.js';
import {
  loadWorkspace,
  StaleWorkspaceLoadError,
} from './workspace-loader.js';

const activeState: ControlPlaneState = {
  active: 'C:/planes/a',
  activeSource: 'registry',
  controlPlanes: ['C:/planes/a'],
};

const emptyState: ControlPlaneState = {
  active: null,
  activeSource: null,
  controlPlanes: [],
};

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason?: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('loadWorkspace', () => {
  it('returns no snapshot and skips getSnapshot when there is no active control plane', async () => {
    const getSnapshot = vi.fn();
    const result = await loadWorkspace({
      getControlPlanes: async () => emptyState,
      getSnapshot,
    });

    expect(result).toEqual({
      controlPlanes: emptyState,
      snapshot: null,
      error: null,
    });
    expect(getSnapshot).not.toHaveBeenCalled();
  });

  it('returns the snapshot when an active control plane loads successfully', async () => {
    const snapshot = { marker: 'snapshot' } as unknown as DesktopSnapshot;
    const result = await loadWorkspace({
      getControlPlanes: async () => activeState,
      getSnapshot: async () => snapshot,
    });

    expect(result).toEqual({
      controlPlanes: activeState,
      snapshot,
      error: null,
    });
  });

  it('returns a null snapshot and the error message when the snapshot fails', async () => {
    const result = await loadWorkspace({
      getControlPlanes: async () => activeState,
      getSnapshot: async () => {
        throw new Error('snapshot exploded');
      },
    });

    expect(result).toEqual({
      controlPlanes: activeState,
      snapshot: null,
      error: 'snapshot exploded',
    });
  });

  it('stops before the snapshot IPC when the control plane switched during the first call', async () => {
    let stale = false;
    const getSnapshot = vi.fn();

    const pending = loadWorkspace(
      {
        getControlPlanes: async () => {
          // The user switches control plane while the list request is in flight.
          stale = true;
          return activeState;
        },
        getSnapshot,
      },
      { isStale: () => stale },
    );

    await expect(pending).rejects.toBeInstanceOf(StaleWorkspaceLoadError);
    expect(getSnapshot).not.toHaveBeenCalled();
  });

  it('drops a snapshot that resolves after the load was superseded', async () => {
    let stale = false;
    const snapshot = deferred<DesktopSnapshot>();

    const pending = loadWorkspace(
      {
        getControlPlanes: async () => activeState,
        getSnapshot: () => snapshot.promise,
      },
      { isStale: () => stale },
    );

    await flush();
    stale = true;
    snapshot.resolve({ marker: 'old-control-plane' } as unknown as DesktopSnapshot);

    await expect(pending).rejects.toBeInstanceOf(StaleWorkspaceLoadError);
  });

  it('does not report a snapshot failure that belongs to a superseded load', async () => {
    let stale = false;
    const snapshot = deferred<DesktopSnapshot>();

    const pending = loadWorkspace(
      {
        getControlPlanes: async () => activeState,
        getSnapshot: () => snapshot.promise,
      },
      { isStale: () => stale },
    );

    await flush();
    stale = true;
    snapshot.reject(new Error('late failure'));

    await expect(pending).rejects.toBeInstanceOf(StaleWorkspaceLoadError);
  });
});
