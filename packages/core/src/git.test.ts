import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { ensureControlRepo, ensureSkillsRepo, gitAddAll, gitAddPaths, gitCheckoutPaths, gitCommit, gitHead, gitLog, gitPathHistory, gitResetSoft, gitResolveCommit, gitShowFile, gitShowJson, gitStagedFiles, gitStatus, isGitAvailable } from './git.js';

const execFileAsync = promisify(execFile);

/** Runs git directly (bypassing the module) and returns trimmed stdout. */
async function gitOutput(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

describe.skipIf(!(await isGitAvailable()))('git module', () => {
  it('bootstraps both repos with ignore and attribute files and preserves existing entries', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await expect(gitStatus(paths, 'control')).rejects.toMatchObject({ code: 'GIT_NOT_REPOSITORY' });
    await ensureControlRepo(paths);
    await ensureSkillsRepo(paths);
    const gitignorePath = path.join(paths.home, '.gitignore');
    const gitignore = await readFile(gitignorePath, 'utf8');
    expect(gitignore.split(/\r?\n/)).toEqual(expect.arrayContaining(['/skills/', '/trash/', '/history/', '/cache/', '/logs/', '/tmp/', '/settings.json', '.skillink.lock']));
    expect((await readFile(path.join(paths.home, '.gitattributes'), 'utf8')).split(/\r?\n/)).toContain('* -text');
    await expect(gitStatus(paths, 'control').then(() => gitHead(paths, 'control'))).resolves.toBeUndefined();
    expect((await readFile(path.join(paths.libraryDir, '.gitattributes'), 'utf8')).split(/\r?\n/)).toContain('* -text');
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: paths.libraryDir });
    expect(stdout.trim()).toBe('true');
    await writeFile(gitignorePath, `# keep me\n/custom/\n${gitignore}`, 'utf8');
    await ensureControlRepo(paths);
    const next = await readFile(gitignorePath, 'utf8');
    expect(next).toContain('# keep me');
    expect(next).toContain('/custom/');
    expect(next.match(/\/skills\//g)).toHaveLength(1);
  });

  it('commits, reads history, and restores files', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, JSON.stringify({ schemaVersion: 2, targets: [] }), 'utf8');
    expect(await gitStatus(paths, 'control')).not.toHaveLength(0);
    await gitAddAll(paths, 'control');
    expect(await gitStagedFiles(paths, 'control')).toEqual(expect.arrayContaining(['route.json', '.gitignore', '.gitattributes']));
    const head = await gitCommit(paths, 'control', 'skillink(init): initialize control plane');
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    expect(await gitHead(paths, 'control')).toBe(head);
    expect(await gitStatus(paths, 'control')).toEqual([]);
    const log = await gitLog(paths, 'control');
    expect(log).toEqual([expect.objectContaining({ id: head, reason: 'skillink(init): initialize control plane' })]);
    expect(Date.parse(log[0]!.createdAt)).not.toBeNaN();
    expect(await gitResolveCommit(paths, 'control', 'HEAD')).toBe(head);
    expect(await gitShowFile(paths, 'control', head, 'route.json')).toContain('"schemaVersion":2');
    expect(await gitShowJson(paths, 'control', head, 'route.json')).toEqual({ schemaVersion: 2, targets: [] });
    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[1]}', 'utf8');
    await gitCheckoutPaths(paths, 'control', head, ['route.json']);
    expect(await readFile(paths.routeFile, 'utf8')).toContain('"targets":[]');
  });

  it('uses the Skillink identity and ignores hooks', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{}', 'utf8');
    await gitAddAll(paths, 'control');
    await gitCommit(paths, 'control', 'skillink(init): initialize control plane');

    const { stdout } = await execFileAsync(
      'git',
      ['log', '-1', '--format=%an <%ae>'],
      { cwd: paths.home },
    );
    expect(stdout.trim()).toBe('Skillink <skillink@local>');
  });

  it('keeps skills and settings out of the control repo and records skill path history', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await ensureSkillsRepo(paths);
    await writeFile(paths.settingsFile, '{}', 'utf8');
    await mkdir(path.join(paths.libraryDir, 'pdf', '1.0.0'), { recursive: true });
    await writeFile(path.join(paths.libraryDir, 'pdf', '1.0.0', 'SKILL.md'), '# pdf', 'utf8');
    await gitAddAll(paths, 'control');
    const staged = await gitStagedFiles(paths, 'control');
    expect(staged).not.toContain('settings.json');
    expect(staged.some((file) => file.startsWith('skills/'))).toBe(false);
    await gitAddAll(paths, 'skills');
    const commit = await gitCommit(paths, 'skills', 'skillink(skills): add pdf');
    expect(await gitPathHistory(paths, 'skills', 'pdf/1.0.0')).toBe(commit);
    expect(await gitPathHistory(paths, 'skills', 'unknown/1.0.0')).toBeUndefined();
  });

  it('keeps the Skillink identity when GIT_AUTHOR_* is hostile', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{}', 'utf8');
    await gitAddAll(paths, 'control');

    const savedName = process.env.GIT_AUTHOR_NAME;
    const savedEmail = process.env.GIT_AUTHOR_EMAIL;
    process.env.GIT_AUTHOR_NAME = 'Hook Bot';
    process.env.GIT_AUTHOR_EMAIL = 'hook@example.com';
    try {
      await gitCommit(paths, 'control', 'skillink(init): hostile identity env');
    } finally {
      if (savedName === undefined) delete process.env.GIT_AUTHOR_NAME;
      else process.env.GIT_AUTHOR_NAME = savedName;
      if (savedEmail === undefined) delete process.env.GIT_AUTHOR_EMAIL;
      else process.env.GIT_AUTHOR_EMAIL = savedEmail;
    }

    expect(
      await gitOutput(paths.home, ['log', '-1', '--pretty=%an <%ae>|%cn <%ce>']),
    ).toBe('Skillink <skillink@local>|Skillink <skillink@local>');
  });

  it('ignores inherited GIT_DIR and GIT_INDEX_FILE pointers', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[]}', 'utf8');
    await gitAddAll(paths, 'control');
    const first = await gitCommit(paths, 'control', 'skillink(init): control');

    const decoyHome = await tempDir('skillink-git-decoy-');
    await execFileAsync('git', ['init'], { cwd: decoyHome });

    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[1]}', 'utf8');
    await gitAddAll(paths, 'control');

    const savedDir = process.env.GIT_DIR;
    const savedIndex = process.env.GIT_INDEX_FILE;
    process.env.GIT_DIR = path.join(decoyHome, '.git');
    process.env.GIT_INDEX_FILE = path.join(decoyHome, '.git', 'index');
    let head: string;
    try {
      head = await gitCommit(paths, 'control', 'skillink(init): after pointer hijack');
    } finally {
      if (savedDir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = savedDir;
      if (savedIndex === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = savedIndex;
    }

    expect(await gitOutput(paths.home, ['rev-parse', 'HEAD'])).toBe(head);
    expect(head).not.toBe(first);
    await expect(
      execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: decoyHome }),
    ).rejects.toThrow();
  });

  it('does not let prepare-commit-msg hooks rewrite the message', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{}', 'utf8');

    const hookPath = path.join(paths.home, '.git', 'hooks', 'prepare-commit-msg');
    await mkdir(path.dirname(hookPath), { recursive: true });
    await writeFile(hookPath, '#!/bin/sh\nprintf \'HIJACKED\\n\' >> "$1"\n', 'utf8');
    // Executable bit is a no-op on Windows; ignore failures there.
    await chmod(hookPath, 0o755).catch(() => undefined);

    await gitAddAll(paths, 'control');
    const message = 'skillink(init): hooks cannot rewrite this';
    await gitCommit(paths, 'control', message);

    const body = await gitOutput(paths.home, ['log', '-1', '--pretty=%B']);
    expect(body).not.toContain('HIJACKED');
    expect(body).toBe(message);
  });

  it('stages only the requested paths and never falls back to git add -A', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[]}', 'utf8');
    await gitAddAll(paths, 'control');
    await gitCommit(paths, 'control', 'skillink(init): baseline');

    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[1]}', 'utf8');
    await writeFile(path.join(paths.home, 'notes.txt'), 'hand written', 'utf8');

    await gitAddPaths(paths, 'control', ['route.json']);

    expect(await gitStagedFiles(paths, 'control')).toEqual(['route.json']);
    expect(await gitStatus(paths, 'control', ['notes.txt'])).toEqual([
      '?? notes.txt',
    ]);
  });

  it('rejects gitAddPaths without a pathspec instead of staging everything', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureControlRepo(paths);
    await writeFile(paths.routeFile, '{}', 'utf8');

    await expect(gitAddPaths(paths, 'control', [])).rejects.toMatchObject({
      code: 'IO_ERROR',
      message: expect.stringMatching(/git add -A/),
    });
    expect(await gitStagedFiles(paths, 'control')).toEqual([]);
  });

  it('resets --soft to a previous commit and keeps the working tree', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureSkillsRepo(paths);
    const skillDir = path.join(paths.libraryDir, 'pdf', '1.0.0');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '# pdf v1', 'utf8');
    await gitAddAll(paths, 'skills');
    const first = await gitCommit(paths, 'skills', 'skillink(skills): add pdf');

    await writeFile(path.join(skillDir, 'SKILL.md'), '# pdf v2', 'utf8');
    await writeFile(path.join(skillDir, 'NOTES.md'), 'notes', 'utf8');
    await gitAddAll(paths, 'skills');
    const second = await gitCommit(
      paths,
      'skills',
      'skillink(skills): update pdf',
    );
    expect(second).not.toBe(first);

    await gitResetSoft(paths, 'skills', first);

    expect(await gitHead(paths, 'skills')).toBe(first);
    expect(await readFile(path.join(skillDir, 'SKILL.md'), 'utf8')).toBe(
      '# pdf v2',
    );
    expect(await readFile(path.join(skillDir, 'NOTES.md'), 'utf8')).toBe(
      'notes',
    );
    const staged = await gitStagedFiles(paths, 'skills');
    expect(staged).toHaveLength(2);
    expect(staged).toEqual(
      expect.arrayContaining(['pdf/1.0.0/NOTES.md', 'pdf/1.0.0/SKILL.md']),
    );
  });

  it('reports a failed soft reset with a recovery command', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-git-'));
    await ensureSkillsRepo(paths);
    await writeFile(path.join(paths.libraryDir, 'README.md'), 'x', 'utf8');
    await gitAddAll(paths, 'skills');
    const head = await gitCommit(paths, 'skills', 'skillink(skills): baseline');

    await expect(
      gitResetSoft(paths, 'skills', 'f'.repeat(40)),
    ).rejects.toMatchObject({
      code: 'GIT_COMMAND_FAILED',
      message: expect.stringContaining('reset --soft'),
    });
    expect(await gitHead(paths, 'skills')).toBe(head);
  });
});
