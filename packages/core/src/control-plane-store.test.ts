import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ControlPlanePathOptions } from '@skillink/shared';
import { tempDir } from '@test-support';
import {
  addControlPlane,
  listControlPlanes,
  resolveControlPlaneHome,
  useControlPlane,
} from './control-plane-store.js';

function registryOptions(root: string): ControlPlanePathOptions {
  return process.platform === 'win32'
    ? { env: { ...process.env, APPDATA: path.join(root, 'appdata'), SKILLINK_HOME: '' } }
    : { env: { ...process.env, XDG_CONFIG_HOME: path.join(root, 'config'), SKILLINK_HOME: '' } };
}

async function setup(): Promise<{ root: string; options: ControlPlanePathOptions }> {
  const root = await tempDir('skillink-control-plane-');
  return { root, options: registryOptions(root) };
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
