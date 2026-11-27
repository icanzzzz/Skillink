import { describe, expect, it, vi } from 'vitest';
import type { ControlPlaneState } from '@skillink/shared';
import type { DesktopSnapshot } from '../../shared.js';
import { runRefresh, type RefreshSink } from './App.js';
import type { WorkspaceLoad } from './workspace-loader.js';

const planeA: ControlPlaneState = {
  active: 'C:/planes/a',
  activeSource: 'registry',
  controlPlanes: ['C:/planes/a'],
};

const planeB: ControlPlaneState = {
  active: 'C:/planes/b',
  activeSource: 'registry',
  controlPlanes: ['C:/planes/a', 'C:/planes/b'],
};

const snapshotA = { marker: 'snapshot-a' } as unknown as DesktopSnapshot;
const snapshotB = { marker: 'snapshot-b' } as unknown as DesktopSnapshot;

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

function pending<T>(queue: Array<Deferred<T>>, index: number): Deferred<T> {
  const entry = queue[index];
  if (!entry) {
    throw new Error(`no pending call at index ${index}`);
  }
  return entry;
}

function createScriptedApi(): {
  api: {
    getControlPlanes: () => Promise<ControlPlaneState>;
    getSnapshot: () => Promise<DesktopSnapshot>;
  };
  controlPlanes: Array<Deferred<ControlPlaneState>>;
  snapshots: Array<Deferred<DesktopSnapshot>>;
} {
  const controlPlanes: Array<Deferred<ControlPlaneState>> = [];
  const snapshots: Array<Deferred<DesktopSnapshot>> = [];

  return {
    controlPlanes,
    snapshots,
    api: {
      getControlPlanes: () => {
        const call = deferred<ControlPlaneState>();
        controlPlanes.push(call);
        return call.promise;
      },
      getSnapshot: () => {
        const call = deferred<DesktopSnapshot>();
        snapshots.push(call);
        return call.promise;
      },
    },
  };
}

function createSink(): {
  sink: RefreshSink;
  commit: ReturnType<typeof vi.fn>;
  fail: ReturnType<typeof vi.fn>;
} {
  const commit = vi.fn();
  const fail = vi.fn();
  return {
    commit,
    fail,
    sink: {
      commit: (load: WorkspaceLoad) => commit(load),
      fail: (message: string, options: { clearSnapshot: boolean }) =>
        fail(message, options),
    },
  };
}

describe('runRefresh', () => {
  it('keeps the newer control plane when the previous snapshot arrives late', async () => {
    const { api, controlPlanes, snapshots } = createScriptedApi();
    const generation = { current: 0 };
    const { sink, commit, fail } = createSink();

    const first = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });
    pending(controlPlanes, 0).resolve(planeA);
    await flush();
    expect(snapshots).toHaveLength(1);

    // Control-plane switch: invalidate in-flight work, then refresh again.
    generation.current += 1;
    const second = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });

    pending(controlPlanes, 1).resolve(planeB);
    await flush();
    pending(snapshots, 1).resolve(snapshotB);
    await second;

    // The old snapshot for control plane A resolves after B is on screen.
    pending(snapshots, 0).resolve(snapshotA);
    await first;

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({
      controlPlanes: planeB,
      snapshot: snapshotB,
      error: null,
    });
    expect(fail).not.toHaveBeenCalled();
  });

  it('drops an error from a superseded refresh instead of writing snapshotError', async () => {
    const { api, controlPlanes, snapshots } = createScriptedApi();
    const generation = { current: 0 };
    const { sink, commit, fail } = createSink();

    const first = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });
    pending(controlPlanes, 0).resolve(planeA);
    await flush();

    generation.current += 1;
    const second = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });
    pending(controlPlanes, 1).resolve(planeB);
    await flush();
    pending(snapshots, 1).resolve(snapshotB);
    await second;

    pending(snapshots, 0).reject(new Error('slow snapshot failed'));
    await first;

    expect(fail).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({
      controlPlanes: planeB,
      snapshot: snapshotB,
      error: null,
    });
  });

  it('stops a superseded refresh before it requests the snapshot', async () => {
    const { api, controlPlanes, snapshots } = createScriptedApi();
    const generation = { current: 0 };
    const { sink, commit } = createSink();

    const first = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });

    // The control-plane list for A is still pending when the user switches.
    generation.current += 1;
    const second = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });

    pending(controlPlanes, 1).resolve(planeB);
    await flush();
    pending(snapshots, 0).resolve(snapshotB);
    await second;

    pending(controlPlanes, 0).resolve(planeA);
    await first;

    expect(snapshots).toHaveLength(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({
      controlPlanes: planeB,
      snapshot: snapshotB,
      error: null,
    });
  });

  it('lets only the latest manual refresh write state', async () => {
    const { api, controlPlanes, snapshots } = createScriptedApi();
    const generation = { current: 0 };
    const { sink, commit } = createSink();

    const first = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });
    pending(controlPlanes, 0).resolve(planeA);
    await flush();

    // A second refresh starts without a control-plane switch; it still wins.
    const second = runRefresh({
      api,
      generation,
      bridgeUnavailableMessage: 'bridge unavailable',
      sink,
    });
    pending(controlPlanes, 1).resolve(planeA);
    await flush();
    pending(snapshots, 1).resolve(snapshotB);
    await second;

    pending(snapshots, 0).resolve(snapshotA);
    await first;

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({
      controlPlanes: planeA,
      snapshot: snapshotB,
      error: null,
    });
  });
});
