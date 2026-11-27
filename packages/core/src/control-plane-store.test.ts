import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getControlPlaneRegistryPath } from '@skillink/shared';
import { pathExists, readJson, tempDir } from '@test-support';
import {
  addControlPlane,
  listControlPlanes,
  resolveControlPlaneHome,
  useControlPlane,
  type ControlPlaneWriteOptions,
} from './control-plane-store.js';

function registryOptions(root: string): ControlPlaneWriteOptions {
  return process.platform === 'win32'
    ? { env: { ...process.env, APPDATA: path.join(root, 'appdata'), SKILLINK_HOME: '' } }
    : { env: { ...process.env, XDG_CONFIG_HOME: path.join(root, 'config'), SKILLINK_HOME: '' } };
}

async function setup(): Promise<{ root: string; options: ControlPlaneWriteOptions }> {
  const root = await tempDir('skillink-control-plane-');
  return { root, options: registryOptions(root) };
}

/** `<registry>.lock`, the file the store must hold for every read-modify-write. */
function lockPathOf(options: ControlPlaneWriteOptions): string {
  return `${path.resolve(getControlPlaneRegistryPath(options))}.lock`;
}

function registryPathOf(options: ControlPlaneWriteOptions): string {
  return path.resolve(getControlPlaneRegistryPath(options));
}

interface AddRow {
  title: string;
  target: (root: string) => string;
  before: (root: string) => string[];
}

const ADD_ROWS: AddRow[] = [
  { title: 'creates the first added directory and activates it', target: (root) => path.join(root, 'planes with space', 'a'), before: () => [] },
  { title: 'adds later control planes without changing the active one', target: (root) => path.join(root, 'planes', 'b'), before: (root) => [path.join(root, 'planes', 'a')] },
];

describe('control plane store', () => {
  it('returns an empty registry and no active home when nothing is configured', async () => {
    const { options } = await setup();

    await expect(listControlPlanes(options)).resolves.toEqual({
      active: null,
      activeSource: null,
      controlPlanes: [],
    });
    await expect(resolveControlPlaneHome(options)).resolves.toEqual({ home: null, source: null });
  });

  it.each(ADD_ROWS)('$title', async (row) => {
    const { root, options } = await setup();
    const prior = row.before(root);
    for (const home of prior) {
      await addControlPlane(home, options);
    }
    const home = row.target(root);

    const state = await addControlPlane(home, options);

    if (prior.length > 0) {
      expect(state.active).toBe(path.resolve(prior[0]!));
      expect(state.controlPlanes).toEqual([...prior, home].map((entry) => path.resolve(entry)));
    } else {
      expect(state.active).toBe(path.resolve(home));
      expect(state.controlPlanes).toEqual([path.resolve(home)]);
      await expect(stat(home)).resolves.toMatchObject({});
    }
  });

  it('switches only to a registered control plane', async () => {
    const { root, options } = await setup();
    const first = path.join(root, 'planes', 'a');
    const second = path.join(root, 'planes', 'b');
    await addControlPlane(first, options);
    await addControlPlane(second, options);

    await expect(useControlPlane(second, options)).resolves.toMatchObject({
      active: path.resolve(second),
    });
    await expect(useControlPlane(path.join(root, 'planes', 'missing'), options)).rejects.toMatchObject(
      { code: 'CONTROL_PLANE_NOT_FOUND' },
    );
  });

  it('rejects a file at the control plane path', async () => {
    const { root, options } = await setup();
    const file = path.join(root, 'planes', 'file');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'x', 'utf8');

    await expect(addControlPlane(file, options)).rejects.toMatchObject({
      code: 'CONTROL_PLANE_NOT_FOUND',
    });
  });

  it('lets SKILLINK_HOME override the registry active path', async () => {
    const { root, options } = await setup();
    await addControlPlane(path.join(root, 'planes', 'a'), options);
    const env = { ...options.env, SKILLINK_HOME: path.join(root, 'env-home') };

    await expect(listControlPlanes({ ...options, env })).resolves.toMatchObject({
      active: path.resolve(path.join(root, 'env-home')),
      activeSource: 'env',
    });
    await expect(resolveControlPlaneHome({ ...options, env })).resolves.toMatchObject({
      home: path.resolve(path.join(root, 'env-home')),
      source: 'env',
    });
  });
});

describe('control plane registry locking', () => {
  it('keeps every entry when two adds overlap', async () => {
    const { root, options } = await setup();
    const first = path.join(root, 'planes', 'a');
    const second = path.join(root, 'planes', 'b');

    // Regression (M13): without a lock both calls read the empty registry and the
    // second write overwrites the first entry.
    await Promise.all([addControlPlane(first, options), addControlPlane(second, options)]);

    const state = await listControlPlanes(options);
    const expected = [first, second].map((entry) => path.resolve(entry)).sort();
    expect([...state.controlPlanes].sort()).toEqual(expected);
    expect(state.controlPlanes).toHaveLength(2);
  });

  it('keeps every entry across three sequential adds and leaves no lock behind', async () => {
    const { root, options } = await setup();
    const homes = ['a', 'b', 'c'].map((name) => path.join(root, 'planes', name));

    for (const home of homes) {
      await addControlPlane(home, options);
    }

    const state = await listControlPlanes(options);
    expect(state.controlPlanes).toEqual(homes.map((home) => path.resolve(home)));
    expect(state.active).toBe(path.resolve(homes[0]!));

    const lockPath = lockPathOf(options);
    expect(await pathExists(lockPath), 'the registry lock must be released').toBe(false);
  });

  it('keeps the active registry entry after a switch', async () => {
    const { root, options } = await setup();
    const first = path.join(root, 'planes', 'a');
    const second = path.join(root, 'planes', 'b');
    await addControlPlane(first, options);
    await addControlPlane(second, options);

    await expect(useControlPlane(second, options)).resolves.toMatchObject({
      active: path.resolve(second),
    });

    const state = await listControlPlanes(options);
    expect(state.active).toBe(path.resolve(second));
    expect(state.controlPlanes).toEqual([first, second].map((entry) => path.resolve(entry)));
    expect(await pathExists(lockPathOf(options))).toBe(false);
  });

  it('fails with LOCK_TIMEOUT while another process holds the registry lock', async () => {
    const { root, options } = await setup();
    const lockPath = lockPathOf(options);
    const registryPath = registryPathOf(options);
    await mkdir(path.dirname(lockPath), { recursive: true });

    // A live pid (process.ppid) with a fresh heartbeat: the lock is genuinely held
    // by a concurrent CLI, so this add must give up instead of writing unguarded.
    await writeFile(
      lockPath,
      JSON.stringify({
        pid: process.ppid,
        startedAt: new Date().toISOString(),
        token: 'other-cli',
        heartbeatAt: Date.now(),
      }),
      'utf8',
    );

    await expect(
      addControlPlane(path.join(root, 'planes', 'a'), {
        ...options,
        lock: { timeoutMs: 150, retryMs: 10 },
      }),
    ).rejects.toMatchObject({
      code: 'LOCK_TIMEOUT',
      details: { lockFile: lockPath },
    });

    // The other holder's lock survives, and the registry was not touched.
    expect((await readJson<{ token?: string }>(lockPath)).token).toBe('other-cli');
    expect(await pathExists(registryPath)).toBe(false);
  });

  it('releases the registry lock when a use is refused', async () => {
    const { root, options } = await setup();

    await expect(
      useControlPlane(path.join(root, 'planes', 'missing'), options),
    ).rejects.toMatchObject({ code: 'CONTROL_PLANE_NOT_FOUND' });

    // The lock is taken for the read-modify-write, so the error path must release it.
    expect(await pathExists(lockPathOf(options))).toBe(false);
    expect(await pathExists(registryPathOf(options))).toBe(false);
  });
});
