import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliContext, tempDir } from '@test-support';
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
});
