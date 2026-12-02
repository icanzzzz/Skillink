import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliContext, tempDir } from '@test-support';
import { APP_VERSION, APP_VERSION_REPORT } from './app-version.js';
import { createCommandRuntime } from './command-runtime.js';
import { runCli } from './run.js';

describe('CLI command layer', () => {
  it('runs commands without the executable entry guard', async () => {
    const home = await tempDir('skillink-run-');
    const ctx = cliContext(home);

    expect(await runCli(['init'], ctx)).toBe(0);
    expect(ctx.out.join('\n')).toContain('Initialized');
  });

  it('exposes paths and home initialization through the command runtime', async () => {
    const home = await tempDir('skillink-runtime-');
    const context = cliContext(home);
    const runtime = createCommandRuntime(context, ['env'], () => undefined);

    expect(runtime.paths().home).toBe(path.resolve(home));
    await runtime.ensureHome();
    await expect(stat(runtime.paths().routeFile)).resolves.toBeDefined();
  });

  it('treats help subcommand output as success', async () => {
    const ctx = cliContext();
    expect(await runCli(['help', 'apply'], ctx)).toBe(0);
    expect(ctx.out.join('\n')).toContain('Usage');
    expect(ctx.err.join('\n')).toBe('');

    const jsonCtx = cliContext();
    expect(await runCli(['help', 'apply', '--json'], jsonCtx)).toBe(0);
    expect(jsonCtx.out.join('\n')).toContain('Usage');
    expect(jsonCtx.err.join('\n')).toBe('');
  });

  it('keeps the historical command order in help output', async () => {
    const ctx = cliContext();

    expect(await runCli(['--help'], ctx)).toBe(0);
    expect(ctx.out.join('\n')).toContain('Usage');

    const text = ctx.out.join('\n');
    let previous = -1;
    for (const name of [
      'init',
      'env',
      'version',
      'locale',
      'migrate',
      'snapshot',
      'skill',
      'add',
      'package',
      'target',
      'route',
      'gc',
      'apply',
      'history',
      'rollback',
      'status',
      'doctor',
    ]) {
      const index = text.indexOf(`\n  ${name}`);
      expect(index, `${name} should be listed after the previous command`).toBeGreaterThan(
        previous,
      );
      previous = index;
    }
  });

  it('reports the same version from -V and version', async () => {
    const home = path.join(await tempDir('skillink-version-'), 'missing');
    const short = cliContext(home);
    const long = cliContext(home);

    expect(await runCli(['-V'], short)).toBe(0);
    expect(await runCli(['version'], long)).toBe(0);
    expect(short.out).toEqual([APP_VERSION]);
    expect(long.out).toEqual([APP_VERSION]);
    expect(short.out).toEqual(long.out);
    expect(short.err.join('\n')).toBe('');
    expect(long.err.join('\n')).toBe('');
  });

  it('prints the version report as JSON', async () => {
    const home = path.join(await tempDir('skillink-version-'), 'missing');
    const ctx = cliContext(home);

    expect(await runCli(['version', '--json'], ctx)).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toEqual(APP_VERSION_REPORT);
    expect(ctx.err.join('\n')).toBe('');
  });

  it('does not initialize a missing home', async () => {
    const home = path.join(await tempDir('skillink-version-'), 'missing');
    const ctx = cliContext(home);

    expect(await runCli(['version'], ctx)).toBe(0);
    await expect(stat(home)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
