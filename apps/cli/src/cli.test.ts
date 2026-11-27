import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gitAddAll, gitCommit, isGitAvailable, stableStringify } from '@skillink/core';
import { getSkillinkPaths } from '@skillink/shared';
import {
  cliContext,
  makeSkillSource,
  pathExists,
  readJson,
  tempDir,
  writeJson,
  type CapturedCliContext,
} from '@test-support';
import { runCli } from './run.js';

const runner =
  (ctx: CapturedCliContext) =>
  (argv: string[]): Promise<number> =>
    runCli(argv, ctx);

const gitReady = await isGitAvailable();

interface SkillVersion {
  source?: string;
  [key: string]: unknown;
}

interface SkillStore {
  skills: Record<
    string,
    { versions: Record<string, SkillVersion>; tags?: Record<string, string> }
  >;
}

interface PackageVersion {
  skills?: Record<string, string>;
  packages?: Record<string, string>;
  [key: string]: unknown;
}

interface PackageStore {
  packages: Record<
    string,
    { versions: Record<string, PackageVersion>; tags?: Record<string, string> }
  >;
}

interface RouteTarget {
  mode?: string;
  packages: Record<string, Record<string, unknown>>;
}

interface RouteStore {
  targets: RouteTarget[];
}

interface SeededProject {
  home: string;
  targetPath: string;
  ctx: CapturedCliContext;
}

/**
 * One fully routed project: skill `pdf@1.0.0` -> package `demo@1.0.0` ->
 * target `project-a`. Callers run `apply` themselves.
 */
async function seedProject(prefix = 'skillink-cli-'): Promise<SeededProject> {
  const root = await tempDir(prefix);
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'target');
  await mkdir(targetPath, { recursive: true });
  const ctx = cliContext(home);

  const run = runner(ctx);
  await run(['init']);
  await run(['skill', 'add', await makeSkillSource(), '--name', 'pdf', '--version', '1.0.0']);
  await run(['package', 'create', 'demo@1.0.0', '--skill', 'pdf@1.0.0']);
  await run(['target', 'add', targetPath, '--id', 'project-a']);
  await run(['route', 'add', 'project-a', 'demo@1.0.0']);
  return { home, targetPath, ctx };
}

describe.skipIf(!gitReady)('CLI', () => {
  it('initializes the global config files and reports init/migrate JSON', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);

    const run = runner(ctx);
    expect(await run(['init', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({
      ok: true,
      home: path.resolve(home),
      migrated: false,
    });

    for (const name of ['route.json', 'package.json', 'skill.json']) {
      expect(await pathExists(path.join(home, name))).toBe(true);
    }
    expect(await readJson(path.join(home, 'route.json'))).toEqual({ schemaVersion: 2, targets: [] });
    expect(await readJson(path.join(home, 'settings.json'))).toEqual({ schemaVersion: 1 });

    await writeFile(
      path.join(home, 'settings.json'),
      JSON.stringify({ schemaVersion: 1, locale: 'en' }),
      'utf8',
    );
    expect(await run(['init'])).toBe(0);
    expect(await readJson(path.join(home, 'settings.json'))).toEqual({
      schemaVersion: 1,
      locale: 'en',
    });

    ctx.out.length = 0;
    expect(await run(['migrate', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({
      ok: true,
      home: path.resolve(home),
      migrated: false,
      skillCount: 0,
      packageCount: 0,
      targetCount: 0,
    });
  });

  it('reports a SKILL.md failure in text and JSON modes', async () => {
    const home = await tempDir('skillink-cli-');
    const source = await makeSkillSource({ skillMd: false });
    const ctx = cliContext(home);
    const run = runner(ctx);
    await run(['init']);

    expect(await run(['skill', 'add', source, '--name', 'demo', '--version', '1.0.0'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('SKILL_MD_REQUIRED');

    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['skill', 'add', source, '--name', 'broken', '--json'])).toBe(1);
    expect(ctx.out.join('\n')).toBe('');
    const error = JSON.parse(ctx.err.join('\n')) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(error.ok).toBe(false);
    expect(error.error.code).toBe('SKILL_MD_REQUIRED');
    expect(error.error.message).toContain('SKILL.md');
  });

  it('imports skills from explicit, folder-derived, and generated specs and scans folders', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    await run(['init']);

    expect(
      await run(['add', await makeSkillSource(), '--name', 'demo', '--version', '1.0.0']),
    ).toBe(0);
    const skillFile = await readJson<SkillStore>(path.join(home, 'skill.json'));
    expect(skillFile.skills.demo!.versions['1.0.0']).toBeDefined();
    expect(skillFile.skills.demo!.versions['1.0.0']!.source).toBeUndefined();

    const root = await tempDir('skillink-cli-source-');
    const derived = path.join(root, 'demo@1.2.0');
    await mkdir(derived, { recursive: true });
    await writeFile(path.join(derived, 'SKILL.md'), '# demo', 'utf8');
    ctx.out.length = 0;
    expect(await run(['skill', 'add', derived])).toBe(0);
    expect(ctx.out.join('\n')).toContain('demo@1.2.0');
    const derivedStore = await readJson<SkillStore>(path.join(home, 'skill.json'));
    expect(derivedStore.skills.demo!.versions['1.2.0']).toBeDefined();

    ctx.out.length = 0;
    expect(await run(['skill', 'add', await makeSkillSource(), '--name', 'auto'])).toBe(0);
    const autoStore = await readJson<SkillStore>(path.join(home, 'skill.json'));
    const versions = Object.keys(autoStore.skills.auto!.versions);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatch(/^1\.0\.0\+[0-9a-f]{8}$/);

    const scanRoot = await tempDir('skillink-cli-scan-');
    const alpha = path.join(scanRoot, 'alpha@1.0.0');
    const beta = path.join(scanRoot, 'nested', 'beta');
    await mkdir(alpha, { recursive: true });
    await mkdir(beta, { recursive: true });
    await mkdir(path.join(scanRoot, 'plain'));
    await writeFile(path.join(alpha, 'SKILL.md'), '# alpha', 'utf8');
    await writeFile(path.join(beta, 'SKILL.md'), '# beta', 'utf8');

    ctx.out.length = 0;
    expect(await run(['skill', 'scan', scanRoot, '--json'])).toBe(0);
    const report = JSON.parse(ctx.out.join('\n'));
    expect(report.rootDir).toBe(path.resolve(scanRoot));
    expect(report.packages).toEqual([
      { sourceDir: alpha, name: 'alpha', version: '1.0.0', directoryLinks: [] },
      { sourceDir: beta, name: 'beta', directoryLinks: [] },
    ]);
  });

  it('applies, reports status, and switches target projection modes', async () => {
    const { home, ctx, targetPath } = await seedProject('skillink-cli-mode-');
    const run = runner(ctx);
    const entryPath = path.join(targetPath, 'pdf');
    expect(await run(['apply'])).toBe(0);
    expect((await lstat(entryPath)).isSymbolicLink()).toBe(true);
    await expect(lstat(path.join(targetPath, 'demo'))).rejects.toMatchObject({ code: 'ENOENT' });

    ctx.out.length = 0;
    expect(await run(['status', '--json'])).toBe(0);
    const status = JSON.parse(ctx.out.join('\n')) as {
      entries: Array<{ name: string; state: string }>;
    };
    expect(status.entries).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'pdf', state: 'ok' })]),
    );

    ctx.out.length = 0;
    expect(await run(['target', 'mode', 'project-a', 'copy', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ id: 'project-a', mode: 'copy' });
    expect((await readJson<RouteStore>(path.join(home, 'route.json'))).targets[0]!.mode).toBe('copy');

    expect(await run(['apply'])).toBe(0);
    expect((await lstat(entryPath)).isSymbolicLink()).toBe(false);
    expect((await lstat(entryPath)).isDirectory()).toBe(true);

    ctx.out.length = 0;
    expect(await run(['target', 'list', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toEqual([expect.objectContaining({ mode: 'copy' })]);
    ctx.out.length = 0;
    expect(await run(['target', 'list'])).toBe(0);
    expect(ctx.out.join('\n')).toContain('copy');

    ctx.out.length = 0;
    expect(await run(['target', 'mode', 'project-a', 'link'])).toBe(0);
    expect(await run(['apply'])).toBe(0);
    expect((await lstat(entryPath)).isSymbolicLink()).toBe(true);
    expect(ctx.out.join('\n')).toContain('Set target project-a mode to link');

    const unknownCtx = cliContext(await tempDir('skillink-cli-'));
    expect(await runCli(['init'], unknownCtx)).toBe(0);
    expect(await runCli(['target', 'add', targetPath, '--mode', 'zip', '--json'], unknownCtx)).toBe(1);
    expect(JSON.parse(unknownCtx.err.join('\n'))).toMatchObject({ error: { code: 'ROUTE_INVALID' } });

    await rm(path.join(home, 'skills', 'pdf', '1.0.0'), { recursive: true, force: true });
    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['status', '--json'])).toBe(1);
    const unhealthy = JSON.parse(ctx.out.join('\n')) as {
      healthy: boolean;
      entries: Array<{ name: string; state: string }>;
    };
    expect(unhealthy.healthy).toBe(false);
    expect(unhealthy.entries).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'pdf', state: 'missing' })]),
    );
    expect(ctx.err.join('\n')).toBe('');
  });

  it('cleans target projections on target remove and package check', async () => {
    const removed = await seedProject();
    const removedRun = runner(removed.ctx);
    await removedRun(['apply']);
    const removedEntry = path.join(removed.targetPath, 'pdf');
    await unlink(removedEntry);
    await mkdir(removedEntry, { recursive: true });
    await writeFile(path.join(removedEntry, 'unmanaged.txt'), 'keep', 'utf8');
    await writeFile(path.join(removed.targetPath, 'keep.txt'), 'keep', 'utf8');

    removed.ctx.out.length = 0;
    removed.ctx.err.length = 0;
    expect(await removedRun(['apply', '--json'])).toBe(0);
    const applied = JSON.parse(removed.ctx.out.join('\n')) as { ok: boolean };
    expect(applied.ok).toBe(true);
    expect(applied).not.toHaveProperty('conflicts');
    expect(removed.ctx.err.join('\n')).toBe('');
    expect((await lstat(removedEntry)).isSymbolicLink()).toBe(true);
    await expect(readFile(path.join(removedEntry, 'unmanaged.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    await unlink(removedEntry);
    await mkdir(removedEntry, { recursive: true });
    await writeFile(path.join(removedEntry, 'note.txt'), 'copy', 'utf8');
    expect(await removedRun(['target', 'remove', 'project-a'])).toBe(0);
    expect(await pathExists(removedEntry)).toBe(false);
    expect(await readFile(path.join(removed.targetPath, 'keep.txt'), 'utf8')).toBe('keep');
    expect(await pathExists(path.join(removed.home, 'skills', 'pdf', '1.0.0'))).toBe(true);
    expect(await pathExists(removed.targetPath)).toBe(true);
    expect((await readJson(path.join(removed.home, 'route.json'))).targets).toEqual([]);
    expect(removed.ctx.out.join('\n')).toContain('Removed target project-a');

    const checked = await seedProject('skillink-cli-check-');
    await runCli(['apply'], checked.ctx);
    await rm(path.join(checked.home, 'skills', 'pdf', '1.0.0'), {
      recursive: true,
      force: true,
    });

    checked.ctx.out.length = 0;
    expect(await runCli(['package', 'check', '--json'], checked.ctx)).toBe(0);
    const report = JSON.parse(checked.ctx.out.join('\n')) as {
      brokenReferences: unknown[];
      targets: Array<{ targetId: string; removed: string[] }>;
    };
    expect(report.brokenReferences).toHaveLength(1);
    expect(report.targets).toEqual([
      { targetId: 'project-a', skillNames: ['pdf'], removed: ['pdf'] },
    ]);
    expect(await pathExists(path.join(checked.targetPath, 'pdf'))).toBe(false);
  });

  it('rejects a skill version conflict at route add', async () => {
    const root = await tempDir('skillink-cli-');
    const home = path.join(root, 'home');
    const targetPath = path.join(root, 'target');
    await mkdir(targetPath, { recursive: true });
    const source = await makeSkillSource();
    const ctx = cliContext(home);

    const run = runner(ctx);
    await run(['init']);
    for (const version of ['1.0.0', '1.1.0']) {
      await run(['skill', 'add', source, '--name', 'pdf', '--version', version]);
    }
    await run(['package', 'create', 'old@1.0.0', '--skill', 'pdf@1.0.0']);
    await run(['package', 'create', 'new@1.0.0', '--skill', 'pdf@1.1.0']);
    await run(['target', 'add', targetPath, '--id', 'project-a']);
    await run(['route', 'add', 'project-a', 'old@1.0.0']);

    expect(await run(['route', 'add', 'project-a', 'new@1.0.0'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('SKILL_VERSION_CONFLICT');

    const routeFile = await readJson<RouteStore>(path.join(home, 'route.json'));
    expect(routeFile.targets[0]!.packages.old).toBeDefined();
    expect(routeFile.targets[0]!.packages.new).toBeUndefined();
  });

  it('rejects route remove when the remaining graph is invalid unless --force is used', async () => {
    const root = await tempDir('skillink-cli-');
    const home = path.join(root, 'home');
    const source = await makeSkillSource();
    const targetPath = path.join(root, 'target');
    await mkdir(targetPath, { recursive: true });
    const ctx = cliContext(home);

    const run = runner(ctx);
    await run(['init']);
    await run(['skill', 'add', source, '--name', 'pdf', '--version', '1.0.0']);
    await run(['package', 'create', 'old@1.0.0', '--skill', 'pdf@1.0.0']);
    await run(['package', 'create', 'new@1.0.0', '--skill', 'pdf@1.0.0']);
    await run(['target', 'add', targetPath, '--id', 'project-a']);
    await run(['route', 'add', 'project-a', 'old@1.0.0']);
    await run(['route', 'add', 'project-a', 'new@1.0.0']);

    const packagePath = path.join(home, 'package.json');
    const packageFile = await readJson<PackageStore>(packagePath);
    packageFile.packages.old!.versions['1.0.0']!.skills!.pdf = '9.9.9';
    await writeFile(packagePath, stableStringify(packageFile), 'utf8');
    const paths = getSkillinkPaths(home);
    await gitAddAll(paths, 'control');
    await gitCommit(paths, 'control', 'test: corrupt package graph');

    expect(await run(['route', 'remove', 'project-a', 'new'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('ROUTE_INVALID');
    await expect(
      readJson(path.join(home, 'route.json')),
    ).resolves.toMatchObject({
      targets: [
        {
          packages: {
            new: expect.anything(),
          },
        },
      ],
    });

    ctx.err.length = 0;
    expect(await run(['route', 'remove', 'project-a', 'new', '--force'])).toBe(0);
    const routeFile = await readJson<RouteStore>(path.join(home, 'route.json'));
    expect(routeFile.targets[0]!.packages.new).toBeUndefined();
  });

  it('fails route remove when the assignment does not exist', async () => {
    const { ctx } = await seedProject('skillink-cli-remove-missing-');
    const run = runner(ctx);

    expect(await run(['route', 'remove', 'project-a', 'ghost'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('PACKAGE_NOT_FOUND');

    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['route', 'remove', 'project-a', 'ghost', '--json'])).toBe(1);
    expect(JSON.parse(ctx.err.join('\n'))).toMatchObject({
      ok: false,
      error: {
        code: 'PACKAGE_NOT_FOUND',
        message: 'Package "ghost" is not assigned to target "project-a".',
        details: { targetId: 'project-a', packageName: 'ghost' },
      },
    });
    expect(ctx.out.join('\n')).toBe('');

    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['route', 'remove', 'project-a', 'demo', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toBe(true);
    expect(ctx.err.join('\n')).toBe('');
  });

  it('rejects status for an unknown target id', async () => {
    const { ctx } = await seedProject('skillink-cli-status-target-');
    const run = runner(ctx);
    await run(['apply']);

    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['status', '--target', 'nope', '--json'])).toBe(1);
    expect(JSON.parse(ctx.err.join('\n'))).toMatchObject({
      ok: false,
      error: {
        code: 'TARGET_NOT_FOUND',
        message: 'Target "nope" does not exist.',
        details: { targetId: 'nope' },
      },
    });
    expect(ctx.out.join('\n')).toBe('');

    ctx.out.length = 0;
    ctx.err.length = 0;
    expect(await run(['status', '--target', 'project-a', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ healthy: true });
    expect(ctx.err.join('\n')).toBe('');
  });

  it('tags and removes skill and package versions', async () => {
    const home = await tempDir('skillink-cli-');
    const source = await makeSkillSource();
    const ctx = cliContext(home);

    const run = runner(ctx);
    await run(['init']);
    for (const version of ['1.0.0', '1.1.0']) {
      await run(['skill', 'add', source, '--name', 'demo', '--version', version]);
    }
    expect(await run(['skill', 'tag', 'demo@1.1.0', 'latest'])).toBe(0);
    expect(await run(['skill', 'remove', 'demo@1.0.0'])).toBe(0);

    const skillFile = await readJson<SkillStore>(path.join(home, 'skill.json'));
    expect(skillFile.skills.demo!.versions['1.0.0']).toBeUndefined();
    expect(skillFile.skills.demo!.tags!.latest).toBe('1.1.0');

    await run(['package', 'create', 'demo-pack@1.0.0', '--skill', 'demo@1.1.0']);
    await run(['package', 'create', 'demo-pack@1.1.0', '--skill', 'demo@1.1.0']);
    expect(await run(['package', 'tag', 'demo-pack@1.0.0', 'stable'])).toBe(0);
    expect(await run(['package', 'remove', 'demo-pack@1.0.0'])).toBe(0);

    const packageFile = await readJson<PackageStore>(path.join(home, 'package.json'));
    expect(packageFile.packages['demo-pack']!.versions['1.0.0']).toBeUndefined();
    expect(packageFile.packages['demo-pack']!.tags?.stable).toBeUndefined();
  });

  it('runs gc as a dry run by default and applies with --apply', async () => {
    const home = await tempDir('skillink-cli-');
    const source = await makeSkillSource();
    const ctx = cliContext(home);

    const run = runner(ctx);
    await run(['init']);
    await run(['skill', 'add', source, '--name', 'demo', '--version', '1.0.0']);

    ctx.out.length = 0;
    expect(await run(['gc', '--max-age-days', '0', '--json'])).toBe(0);
    const dryRun = JSON.parse(ctx.out.join('\n')) as {
      dryRun: boolean;
      candidates: Array<{ name: string }>;
    };
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.candidates).toEqual([
      expect.objectContaining({ name: 'demo' }),
    ]);

    ctx.out.length = 0;
    expect(await run(['gc', '--apply', '--max-age-days', '0', '--json'])).toBe(0);
    const applied = JSON.parse(ctx.out.join('\n')) as {
      removed: Array<{ name: string }>;
    };
    expect(applied.removed).toEqual([expect.objectContaining({ name: 'demo' })]);
    await expect(lstat(path.join(home, 'skills', 'demo', '1.0.0'))).rejects.toThrow();
  });

  it('refuses to migrate a v1 entry without SKILL.md', async () => {
    const home = await tempDir('skillink-cli-');
    await mkdir(path.join(home, 'skills', 'demo', '1.0.0'), { recursive: true });
    await writeJson(path.join(home, 'skills.json'), {
      schemaVersion: 1,
      packages: {
        demo: {
          versions: {
            '1.0.0': { integrity: 'sha512-demo', source: 'skills/demo/1.0.0', fileCount: 1, size: 1 },
          },
        },
      },
    });

    const ctx = cliContext(home);

    const run = runner(ctx);
    expect(await run(['migrate'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('demo');
    expect(await pathExists(path.join(home, 'skills.json'))).toBe(true);
    expect(await pathExists(path.join(home, 'skill.json'))).toBe(false);
  });

  it('returns a read-only snapshot and does not create files for a missing home', async () => {
    const { home, ctx } = await seedProject();
    const run = runner(ctx);
    await run(['apply']);

    ctx.out.length = 0;
    expect(await run(['snapshot', '--json'])).toBe(0);
    const snapshot = JSON.parse(ctx.out.join('\n')) as {
      home: string;
      skills: { skills: Record<string, unknown> };
      packages: { packages: Record<string, unknown> };
      status: { entries: Array<{ name: string; state: string }> };
      doctor: { ok: boolean };
      targetSkills: Array<{
        targetId: string;
        skills: Array<{ name: string; version: string }>;
      }>;
    };
    expect(snapshot.home).toBe(path.resolve(home));
    expect(snapshot.skills.skills.pdf).toBeDefined();
    expect(snapshot.packages.packages.demo).toBeDefined();
    expect(snapshot.status.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'pdf', state: 'ok' }),
      ]),
    );
    expect(snapshot.doctor.ok).toBe(true);
    expect(snapshot.targetSkills).toEqual([
      { targetId: 'project-a', skills: [{ name: 'pdf', version: '1.0.0' }] },
    ]);

    const missingHome = path.join(await tempDir('skillink-cli-'), 'missing-home');
    const missingCtx = cliContext(missingHome);
    expect(await runCli(['snapshot', '--json'], missingCtx)).toBe(0);
    expect(await pathExists(missingHome)).toBe(false);
    for (const name of ['route.json', 'package.json', 'skill.json']) {
      expect(await pathExists(path.join(missingHome, name))).toBe(false);
    }
  });

  it('prints import, package, target, and route mutation results as JSON', async () => {
    const root = await tempDir('skillink-cli-');
    const home = path.join(root, 'home');
    const targetPath = path.join(root, 'target');
    await mkdir(targetPath, { recursive: true });
    const ctx = cliContext(home);
    const run = runner(ctx);
    const source = await makeSkillSource();

    await run(['init']);

    ctx.out.length = 0;
    expect(
      await run(['skill', 'add', source, '--name', 'pdf', '--version', '1.0.0', '--json']),
    ).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({
      name: 'pdf',
      version: '1.0.0',
      created: true,
    });

    await run(['skill', 'add', source, '--name', 'review', '--version', '1.0.0']);
    await run(['package', 'create', 'base@1.0.0', '--skill', 'review@1.0.0']);

    ctx.out.length = 0;
    expect(
      await run([
        'package', 'create', 'demo@1.0.0',
        '--skill', 'pdf@1.0.0', '--skill', 'review@1.0.0',
        '--package', 'base@1.0.0', '--json',
      ]),
    ).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({
      skills: { pdf: '1.0.0', review: '1.0.0' },
      packages: { base: '1.0.0' },
    });
    const packageFile = await readJson<PackageStore>(path.join(home, 'package.json'));
    expect(packageFile.packages.demo!.versions['1.0.0']).toEqual({
      packages: { base: '1.0.0' },
      skills: { pdf: '1.0.0', review: '1.0.0' },
    });

    ctx.out.length = 0;
    expect(await run(['target', 'add', targetPath, '--id', 'project-a', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ id: 'project-a', enabled: true });

    ctx.out.length = 0;
    expect(await run(['route', 'add', 'project-a', 'demo@1.0.0', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ resolved: '1.0.0', enabled: true });
  });

  it('rejects unknown commands and unknown options with a usage error', async () => {
    const commandCtx = cliContext(await tempDir('skillink-cli-'));
    expect(await runCli(['bogus'], commandCtx)).toBe(1);
    expect(commandCtx.err.join('\n')).toContain('unknown command');
    expect(commandCtx.out.join('\n')).toBe('');

    const optionCtx = cliContext(await tempDir('skillink-cli-'));
    expect(await runCli(['init', '--bogus', '--json'], optionCtx)).toBe(1);
    expect(optionCtx.out.join('\n')).toBe('');
    expect(JSON.parse(optionCtx.err.join('\n'))).toMatchObject({
      ok: false,
      error: { code: 'CLI_USAGE' },
    });
  });

  it('installs, lists, selects, and removes the bundled language pack', async () => {
    const packPath = fileURLToPath(new URL('../../../locales/zh-CN.json', import.meta.url));

    const textHome = await tempDir('skillink-cli-');
    const textCtx = cliContext(textHome);
    await runCli(['init'], textCtx);
    expect(await runCli(['locale', 'install', packPath], textCtx)).toBe(0);
    expect(textCtx.out.join('\n')).toContain('Installed');
    expect(textCtx.out.join('\n')).toContain('Chinese (Simplified)');

    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    await run(['init']);

    ctx.out.length = 0;
    expect(await run(['locale', 'install', packPath, '--use', '--json'])).toBe(0);
    const installed = JSON.parse(ctx.out.join('\n')) as {
      pack: { locale: string; nativeName: string; coverage: number };
      active: boolean;
    };
    expect(installed.pack).toMatchObject({ locale: 'zh-CN', nativeName: '简体中文', coverage: 1 });
    expect(installed.active).toBe(true);
    expect(await pathExists(path.join(home, 'locales', 'zh-cn.json'))).toBe(true);
    expect(await readJson(path.join(home, 'settings.json'))).toEqual({
      schemaVersion: 1,
      locale: 'zh-CN',
    });

    ctx.out.length = 0;
    expect(await run(['locale', 'list', '--json'])).toBe(0);
    const state = JSON.parse(ctx.out.join('\n')) as {
      current: string;
      messages: Record<string, string>;
    };
    expect(state.current).toBe('zh-CN');
    expect(state.messages['app.nav.overview']).toBe('概览');

    ctx.out.length = 0;
    expect(await run(['locale', 'use', 'en', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ current: 'en' });

    ctx.out.length = 0;
    expect(await run(['locale', 'remove', 'zh-CN', '--json'])).toBe(0);
    expect(JSON.parse(ctx.out.join('\n'))).toMatchObject({ removed: 'zh-CN', current: 'en' });

    const invalidPack = path.join(await tempDir('skillink-lang-'), 'invalid.json');
    await writeFile(invalidPack, '{not json', 'utf8');
    ctx.err.length = 0;
    expect(await run(['locale', 'install', invalidPack])).toBe(1);
    expect(ctx.err.join('\n')).toContain('LANGUAGE_PACK_INVALID');
  });
});

interface ReadOnlyCommandCase {
  name: string;
  argv: string[];
  json: unknown;
  text: string;
}

const readOnlyCommands: ReadOnlyCommandCase[] = [
  {
    name: 'skill list',
    argv: ['skill', 'list'],
    json: { schemaVersion: 2, skills: {} },
    text: 'No skills.',
  },
  {
    name: 'package list',
    argv: ['package', 'list'],
    json: { schemaVersion: 2, packages: {} },
    text: 'No packages.',
  },
  {
    name: 'target list',
    argv: ['target', 'list'],
    json: [],
    text: 'No targets.',
  },
  {
    name: 'route list',
    argv: ['route', 'list'],
    json: { schemaVersion: 2, targets: [] },
    text: 'No routes.',
  },
  {
    name: 'status',
    argv: ['status'],
    json: { healthy: true, entries: [] },
    text: 'No routes.\nhealthy',
  },
  {
    name: 'doctor',
    argv: ['doctor'],
    json: { ok: true, issues: [] },
    text: 'healthy',
  },
];

// §7.1: a read-only command must not produce side effects, so none of these may
// create the control-plane layout on a home that does not exist yet.
describe('read-only commands never initialize the control plane', () => {
  it.each(readOnlyCommands)(
    '$name prints empty human output on a missing home and creates nothing',
    async (command) => {
      const home = path.join(await tempDir('skillink-readonly-'), 'home');
      const ctx = cliContext(home);

      expect(await runCli([...command.argv], ctx)).toBe(0);
      expect(ctx.out.join('\n')).toBe(command.text);
      expect(ctx.err.join('\n')).toBe('');
      await expect(readdir(home)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it.each(readOnlyCommands)(
    '$name prints empty JSON on a missing home and creates nothing',
    async (command) => {
      const home = path.join(await tempDir('skillink-readonly-'), 'home');
      const ctx = cliContext(home);

      expect(await runCli([...command.argv, '--json'], ctx)).toBe(0);
      expect(JSON.parse(ctx.out.join('\n'))).toEqual(command.json);
      expect(ctx.err.join('\n')).toBe('');
      await expect(readdir(home)).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it.each(readOnlyCommands)(
    '$name reports empty results in an existing empty home without adding files',
    async (command) => {
      const home = await tempDir('skillink-readonly-');
      const ctx = cliContext(home);

      expect(await runCli([...command.argv], ctx)).toBe(0);
      expect(ctx.out.join('\n')).toBe(command.text);
      expect(await readdir(home)).toEqual([]);
    },
  );

  it('still rejects a v1 home instead of reading it as empty', async () => {
    const home = await tempDir('skillink-readonly-');
    await writeJson(path.join(home, 'skills.json'), {
      schemaVersion: 1,
      skills: {},
    });
    const ctx = cliContext(home);

    expect(await runCli(['skill', 'list', '--json'], ctx)).toBe(1);
    expect(JSON.parse(ctx.err.join('\n'))).toEqual({
      ok: false,
      error: {
        code: 'IO_ERROR',
        message:
          'Found v1 skills.json. Run "skillink init" or "skillink migrate" first.',
        details: { home },
      },
    });
    expect(await readdir(home)).toEqual(['skills.json']);
  });

  it.skipIf(!gitReady)(
    'creates the control plane only once a write command runs',
    async () => {
      const home = path.join(await tempDir('skillink-readonly-'), 'home');
      const ctx = cliContext(home);
      const run = runner(ctx);

      expect(await run(['skill', 'list'])).toBe(0);
      await expect(readdir(home)).rejects.toMatchObject({ code: 'ENOENT' });

      expect(await run(['init'])).toBe(0);
      for (const file of ['route.json', 'package.json', 'skill.json']) {
        expect(await pathExists(path.join(home, file))).toBe(true);
      }
    },
  );
});
