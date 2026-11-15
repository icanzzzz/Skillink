import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { isGitAvailable } from '@skillink/core';
import { getControlPlaneRegistryPath, getSkillinkPaths } from '@skillink/shared';
import { cliContext, tempDir } from '@test-support';
import { runCli } from './run.js';

const gitReady = await isGitAvailable();

function registryEnv(root: string): void {
  if (process.platform === 'win32') {
    vi.stubEnv('APPDATA', path.join(root, 'appdata'));
  } else {
    vi.stubEnv('XDG_CONFIG_HOME', path.join(root, 'config'));
  }
  vi.stubEnv('SKILLINK_HOME', '');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it('starts empty and requires a control plane for commands that need one', async () => {
  const root = await tempDir('skillink-control-plane-');
  registryEnv(root);

  const listCtx = cliContext();
  expect(await runCli(['control-plane', 'list', '--json'], listCtx)).toBe(0);
  expect(JSON.parse(listCtx.out.join('\n'))).toEqual({
    active: null,
    activeSource: null,
    controlPlanes: [],
  });

  const snapshotCtx = cliContext();
  expect(await runCli(['snapshot', '--json'], snapshotCtx)).toBe(1);
  expect(snapshotCtx.err.join('\n')).toContain('CONTROL_PLANE_REQUIRED');
});

it('adds, switches, and resolves the active home from the registry, deleted paths, and SKILLINK_HOME', async () => {
  const root = await tempDir('skillink-control-plane-');
  registryEnv(root);
  const first = path.join(root, 'planes', 'a');
  const second = path.join(root, 'planes', 'b');

  expect(await runCli(['control-plane', 'add', first, '--json'], cliContext())).toBe(0);
  expect(await runCli(['control-plane', 'add', second, '--json'], cliContext())).toBe(0);

  const useCtx = cliContext();
  expect(await runCli(['control-plane', 'use', second, '--json'], useCtx)).toBe(0);
  expect(JSON.parse(useCtx.out.join('\n'))).toMatchObject({
    active: path.resolve(second),
    activeSource: 'registry',
  });

  const snapshotCtx = cliContext();
  expect(await runCli(['snapshot', '--json'], snapshotCtx)).toBe(0);
  expect(JSON.parse(snapshotCtx.out.join('\n'))).toMatchObject({ home: path.resolve(second) });
  await stat(second);

  const deleted = path.join(root, 'planes', 'deleted');
  expect(await runCli(['control-plane', 'add', deleted, '--json'], cliContext())).toBe(0);
  await rm(deleted, { recursive: true, force: true });
  expect(await runCli(['control-plane', 'use', deleted, '--json'], cliContext())).toBe(0);
  const deletedCtx = cliContext();
  expect(await runCli(['snapshot', '--json'], deletedCtx)).toBe(0);
  expect(JSON.parse(deletedCtx.out.join('\n'))).toMatchObject({ home: path.resolve(deleted) });

  const override = path.join(root, 'planes', 'override');
  vi.stubEnv('SKILLINK_HOME', override);
  const envCtx = cliContext();
  expect(await runCli(['control-plane', 'list', '--json'], envCtx)).toBe(0);
  expect(JSON.parse(envCtx.out.join('\n'))).toMatchObject({
    active: path.resolve(override),
    activeSource: 'env',
  });
});

it('keeps help and env working when the registry is corrupt', async () => {
  const root = await tempDir('skillink-control-plane-');
  registryEnv(root);
  const registryFile = getControlPlaneRegistryPath();
  await mkdir(path.dirname(registryFile), { recursive: true });
  await writeFile(registryFile, '{ broken', 'utf8');

  expect(await runCli(['--help'], cliContext())).toBe(0);
  expect(await runCli(['env', '--json'], cliContext())).toBe(0);

  const listCtx = cliContext();
  expect(await runCli(['control-plane', 'list', '--json'], listCtx)).toBe(1);
  expect(listCtx.err.join('\n')).toContain('IO_ERROR');
});

it.skipIf(!gitReady)(
  'imports into the active registry home, not the omitted context home',
  async () => {
    const root = await tempDir('skillink-control-plane-');
    registryEnv(root);
    const home = path.join(root, 'planes', 'active');
    await runCli(['control-plane', 'add', home], cliContext());

    const source = path.join(root, 'source');
    await mkdir(source, { recursive: true });
    await writeFile(path.join(source, 'SKILL.md'), '# demo', 'utf8');

    const ctx = cliContext();
    expect(
      await runCli(
        ['skill', 'add', source, '--name', 'demo', '--version', '1.0.0', '--json'],
        ctx,
      ),
    ).toBe(0);

    const skillFile = getSkillinkPaths(home).skillFile;
    const skill = JSON.parse(await readFile(skillFile, 'utf8'));
    expect(skill.skills.demo.versions['1.0.0']).toBeDefined();
  },
);
