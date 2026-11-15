import { execFile } from 'node:child_process';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitHead, gitLog, gitShowFile, gitStatus, isGitAvailable } from '@skillink/core';
import { getSkillinkPaths, type SkillinkPaths } from '@skillink/shared';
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

const execFileAsync = promisify(execFile);

async function seededCli(
  prefix = 'skillink-cli-',
): Promise<{ home: string; ctx: CapturedCliContext; paths: SkillinkPaths }> {
  const home = await tempDir(prefix);
  const ctx = cliContext(home);
  const run = runner(ctx);
  const paths = getSkillinkPaths(home);
  await run(['init']);
  await run(['skill', 'add', await makeSkillSource(), '--name', 'demo', '--version', '1.0.0']);
  return { home, ctx, paths };
}

function dirtyRoute(home: string): string {
  return JSON.stringify({
    schemaVersion: 2,
    targets: [
      {
        id: 'dirty',
        path: path.join(home, 'dirty-target'),
        mode: 'link',
        enabled: true,
        packages: {},
      },
    ],
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.skipIf(!(await isGitAvailable()))('CLI git integration', () => {
  it('initializes both repositories and baselines an existing home', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    const paths = getSkillinkPaths(home);

    expect(await run(['init'])).toBe(0);

    expect(await pathExists(path.join(home, '.git'))).toBe(true);
    expect(await pathExists(path.join(home, 'skills', '.git'))).toBe(true);

    const gitignore = await readFile(path.join(home, '.gitignore'), 'utf8');
    expect(gitignore.split(/\r?\n/)).toEqual(
      expect.arrayContaining([
        '/skills/',
        '/trash/',
        '/history/',
        '/settings.json',
        '.skillink.lock',
      ]),
    );
    expect(await readFile(path.join(home, '.gitattributes'), 'utf8')).toContain(
      '* -text',
    );

    expect(await gitLog(paths, 'control')).toEqual([
      expect.objectContaining({ reason: 'skillink(init): initialize control plane' }),
    ]);
    expect(await gitLog(paths, 'skills')).toEqual([
      expect.objectContaining({ reason: 'skillink(skills): initialize skills' }),
    ]);

    const existing = await tempDir('skillink-cli-');
    await writeJson(path.join(existing, 'route.json'), { schemaVersion: 2, targets: [] });
    expect(await runCli(['init'], cliContext(existing))).toBe(0);

    const existingLog = await gitLog(getSkillinkPaths(existing), 'control');
    expect(existingLog).toHaveLength(1);
    expect(existingLog[0]?.reason).toBe('skillink(init): initialize control plane');
  });

  it('commits skill, package, target, and route mutations', async () => {
    const { home, ctx, paths } = await seededCli();
    const run = runner(ctx);
    await writeFile(path.join(home, 'notes.txt'), 'private', 'utf8');

    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(skill): add demo@1.0.0');
    expect((await gitLog(paths, 'skills'))[0]?.reason).toBe('skillink(skills): add demo@1.0.0');

    const head = await gitHead(paths, 'control');
    await expect(gitShowFile(paths, 'control', head!, 'notes.txt')).rejects.toBeInstanceOf(Error);
    expect((await gitStatus(paths, 'control')).some((line) => line.includes('notes.txt'))).toBe(true);

    const skillsBefore = await gitLog(paths, 'skills');
    expect(await run(['skill', 'tag', 'demo@1.0.0', 'stable'])).toBe(0);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(skill): tag demo@1.0.0 as stable');
    expect(await gitLog(paths, 'skills')).toHaveLength(skillsBefore.length);

    expect(await run(['package', 'create', 'bundle@1.0.0', '--skill', 'demo@1.0.0'])).toBe(0);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(package): create bundle@1.0.0');

    const targetDir = await tempDir('skillink-target-');
    expect(await run(['target', 'add', targetDir, '--id', 'project-a'])).toBe(0);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(target): add project-a');

    expect(await run(['route', 'add', 'project-a', 'bundle@1.0.0'])).toBe(0);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(route): add project-a bundle@1.0.0');

    const steps: Array<{ args: string[]; subject: string }> = [
      { args: ['target', 'disable', 'project-a'], subject: 'skillink(target): disable project-a' },
      { args: ['target', 'enable', 'project-a'], subject: 'skillink(target): enable project-a' },
      {
        args: ['route', 'disable', 'project-a', 'bundle'],
        subject: 'skillink(route): disable project-a/bundle',
      },
      {
        args: ['route', 'enable', 'project-a', 'bundle'],
        subject: 'skillink(route): enable project-a/bundle',
      },
      {
        args: [
          'package',
          'create',
          'bundle@1.1.0',
          '--skill',
          'demo@1.0.0',
        ],
        subject: 'skillink(package): create bundle@1.1.0',
      },
      {
        args: ['package', 'tag', 'bundle@1.1.0', 'stable'],
        subject: 'skillink(package): tag bundle@1.1.0 as stable',
      },
      {
        args: ['package', 'remove', 'bundle@1.1.0'],
        subject: 'skillink(package): remove bundle@1.1.0',
      },
      {
        args: ['route', 'remove', 'project-a', 'bundle'],
        subject: 'skillink(route): remove project-a/bundle',
      },
      { args: ['target', 'remove', 'project-a'], subject: 'skillink(target): remove project-a' },
    ];

    for (const step of steps) {
      expect(await run(step.args)).toBe(0);
      expect((await gitLog(paths, 'control'))[0]?.reason).toBe(step.subject);
    }
  });

  it('does not commit for read-only commands or unchanged state', async () => {
    const { ctx, paths } = await seededCli();
    const run = runner(ctx);
    const before = await gitLog(paths, 'control');

    expect(await run(['skill', 'list'])).toBe(0);
    expect(await run(['apply'])).toBe(0);
    expect(await run(['package', 'check'])).toBe(0);
    expect(await run(['gc'])).toBe(0);

    expect(await gitLog(paths, 'control')).toHaveLength(before.length);

    expect(await run(['skill', 'tag', 'demo@1.0.0', 'stable'])).toBe(0);
    const afterTag = await gitLog(paths, 'control');
    expect(await run(['skill', 'tag', 'demo@1.0.0', 'stable'])).toBe(0);
    expect(await gitLog(paths, 'control')).toHaveLength(afterTag.length);
  });

  it('commits gc apply to both repositories', async () => {
    const { home, ctx, paths } = await seededCli();
    const run = runner(ctx);
    const skillDir = path.join(home, 'skills', 'demo', '1.0.0');
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await utimes(skillDir, old, old);
    const skillsBefore = await gitLog(paths, 'skills');

    expect(await run(['gc', '--apply'])).toBe(0);

    expect((await gitLog(paths, 'control'))[0]?.reason).toBe(
      'skillink(gc): remove 1 unreferenced skill version',
    );
    expect((await gitLog(paths, 'skills'))[0]?.reason).toBe(
      'skillink(skills): remove 1 unreferenced skill version',
    );
    expect(await gitLog(paths, 'skills')).toHaveLength(skillsBefore.length + 1);
  });

  it('rejects writes and leaves the control plane untouched when it is dirty', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    await run(['init']);
    const routePath = path.join(home, 'route.json');
    const dirty = dirtyRoute(home);
    await writeFile(routePath, dirty, 'utf8');

    expect(await run(['skill', 'tag', 'demo@1.0.0', 'stable'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('GIT_DIRTY');

    expect(await run(['init'])).toBe(1);
    expect(ctx.err.join('\n')).toContain('GIT_DIRTY');
    expect(await readFile(routePath, 'utf8')).toBe(dirty);
  });

  it('reuses a clean hand-initialized control repository', async () => {
    const home = await tempDir('skillink-cli-');
    const paths = getSkillinkPaths(home);
    await execFileAsync('git', ['init'], { cwd: home });
    await writeJson(paths.routeFile, { schemaVersion: 2, targets: [] });
    await writeJson(paths.packageFile, { schemaVersion: 2, packages: {} });
    await writeJson(paths.skillFile, { schemaVersion: 2, skills: {} });
    await execFileAsync('git', ['add', '-A'], { cwd: home });
    await execFileAsync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'hand init'],
      { cwd: home },
    );

    const ctx = cliContext(home);

    const run = runner(ctx);
    expect(await run(['init'])).toBe(0);
    expect(await gitStatus(paths, 'control')).toEqual([]);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe(
      'skillink(init): initialize control plane',
    );
  });

  it('does not print a success result when auto-commit fails', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    await run(['init']);
    await writeFile(path.join(home, '.git', 'index.lock'), '', 'utf8');
    ctx.out.length = 0;
    ctx.err.length = 0;

    const code = await run([
      'skill', 'add', await makeSkillSource(), '--name', 'demo', '--version', '1.0.0', '--json',
    ]);

    expect(code).toBe(1);
    expect(ctx.out.join('\n')).toBe('');
    expect(ctx.err.join('\n')).toMatch(/GIT_COMMAND_FAILED|GIT_COMMIT_FAILED/);
  });

  it('migrates a v1 home without git in one commit', async () => {
    const home = await tempDir('skillink-cli-');
    const paths = getSkillinkPaths(home);
    await mkdir(path.join(home, 'skills', 'demo', '1.0.0'), { recursive: true });
    await writeFile(
      path.join(home, 'skills', 'demo', '1.0.0', 'SKILL.md'),
      '# demo',
      'utf8',
    );
    await writeJson(path.join(home, 'skills.json'), {
      schemaVersion: 1,
      packages: {
        demo: {
          versions: {
            '1.0.0': { integrity: 'sha512-demo', source: 'skills/demo/1.0.0', fileCount: 1, size: 5 },
          },
        },
      },
    });

    expect(await runCli(['migrate'], cliContext(home))).toBe(0);

    expect(await pathExists(path.join(home, 'skill.json'))).toBe(true);
    expect(await pathExists(path.join(home, 'package.json'))).toBe(true);
    expect(await pathExists(path.join(home, 'skills.json'))).toBe(false);
    const log = await gitLog(paths, 'control');
    expect(log).toHaveLength(1);
    expect(log[0]?.reason).toBe('skillink(migrate): migrate 1 skills, 1 packages, 0 targets');
    expect(await gitStatus(paths, 'control')).toEqual([]);
  });

  it('reports runtime capabilities and lists git history as text and JSON', async () => {
    const envCtx = cliContext(await tempDir('skillink-cli-'));
    expect(await runCli(['env', '--json'], envCtx)).toBe(0);
    expect(JSON.parse(envCtx.out.join('\n'))).toEqual({ gitAvailable: true });

    const { ctx } = await seededCli();

    const run = runner(ctx);
    expect(await run(['history'])).toBe(0);
    expect(ctx.out.join('\n')).toContain('skillink(skill): add demo@1.0.0');

    ctx.out.length = 0;
    expect(await run(['history', '--json'])).toBe(0);
    const entries = JSON.parse(ctx.out.join('\n')) as Array<{
      id: string;
      createdAt: string;
      reason: string;
    }>;
    expect(entries[0]).toEqual(expect.objectContaining({ reason: 'skillink(skill): add demo@1.0.0' }));
    expect(entries[0]!.id).toMatch(/^[0-9a-f]{40}$/);

    const root = await tempDir('skillink-cli-init-register-');
    const registerHome = path.join(root, 'planes', 'init');
    if (process.platform === 'win32') {
      vi.stubEnv('APPDATA', path.join(root, 'appdata'));
    } else {
      vi.stubEnv('XDG_CONFIG_HOME', path.join(root, 'config'));
    }
    vi.stubEnv('SKILLINK_HOME', registerHome);
    expect(await runCli(['init'], cliContext())).toBe(0);

    vi.stubEnv('SKILLINK_HOME', '');
    const listCtx = cliContext();
    expect(await runCli(['control-plane', 'list', '--json'], listCtx)).toBe(0);
    expect(JSON.parse(listCtx.out.join('\n'))).toMatchObject({
      active: path.resolve(registerHome),
      controlPlanes: [path.resolve(registerHome)],
    });
  });

  it('rolls back to an earlier commit and cleans current targets', async () => {
    const home = await tempDir('skillink-cli-');
    const ctx = cliContext(home);
    const run = runner(ctx);
    const paths = getSkillinkPaths(home);
    await run(['init']);
    await run(['skill', 'add', await makeSkillSource(), '--name', 'demo', '--version', '1.0.0']);
    const revision = await gitHead(paths, 'control');
    const targetDir = await tempDir('skillink-target-');

    expect(await run(['package', 'create', 'bundle@1.0.0', '--skill', 'demo@1.0.0'])).toBe(0);
    expect(await run(['target', 'add', targetDir, '--id', 'project-a'])).toBe(0);
    expect(await run(['route', 'add', 'project-a', 'bundle@1.0.0'])).toBe(0);
    expect(await run(['apply'])).toBe(0);
    expect(await pathExists(path.join(targetDir, 'demo'))).toBe(true);

    expect(await run(['rollback', revision!])).toBe(0);

    expect(ctx.out.join('\n')).toContain(`Restored ${revision!.slice(0, 7)}`);
    expect(await pathExists(path.join(targetDir, 'demo'))).toBe(false);
    const route = await readJson<{ targets: unknown[] }>(path.join(home, 'route.json'));
    expect(route.targets).toEqual([]);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe(
      `skillink(rollback): restore ${revision!.slice(0, 7)}`,
    );
  });
});
