import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { ensureControlRepo, ensureSkillsRepo, gitAddAll, gitCommit, gitHead, gitLog, gitShowFile, gitStagedFiles, gitStatus, isGitAvailable } from './git.js';
import { buildCommitMessage, commitRepoChanges, ensureCleanOrBootstrap } from './git-commit.js';

const execFileAsync = promisify(execFile);
const gitReady = await isGitAvailable();

async function seededHome() {
  const paths = getSkillinkPaths(await tempDir('skillink-commit-'));
  await ensureControlRepo(paths);
  await ensureSkillsRepo(paths);
  await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[]}', 'utf8');
  await writeFile(paths.packageFile, '{"schemaVersion":2,"packages":{}}', 'utf8');
  await writeFile(paths.skillFile, '{"schemaVersion":2,"skills":{}}', 'utf8');
  await gitAddAll(paths, 'control');
  await gitCommit(paths, 'control', 'skillink(init): initialize control plane');
  await gitAddAll(paths, 'skills');
  await gitCommit(paths, 'skills', 'skillink(skills): initialize skills');
  return paths;
}

describe.skipIf(!gitReady)('repository commits', () => {
  it('commits a complete control plane when bootstrapping a fresh home', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-commit-'));
    await ensureCleanOrBootstrap(paths);
    const head = await gitHead(paths, 'control');
    expect(head).toBeDefined();
    for (const file of ['route.json', 'package.json', 'skill.json']) {
      expect(await gitShowFile(paths, 'control', head!, file)).toContain('"schemaVersion": 2');
    }
  });

  it('repairs and commits metadata on a clean hand-initialized repo', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-commit-'));
    await mkdir(paths.home, { recursive: true });
    await execFileAsync('git', ['init'], { cwd: paths.home });
    await writeFile(paths.routeFile, JSON.stringify({ schemaVersion: 2, targets: [] }), 'utf8');
    await writeFile(paths.packageFile, JSON.stringify({ schemaVersion: 2, packages: {} }), 'utf8');
    await writeFile(paths.skillFile, JSON.stringify({ schemaVersion: 2, skills: {} }), 'utf8');
    await execFileAsync('git', ['add', '-A'], { cwd: paths.home });
    await execFileAsync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'hand init'], { cwd: paths.home });
    await ensureCleanOrBootstrap(paths);
    expect(await gitStatus(paths, 'control')).toEqual([]);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(init): initialize control plane');
  });

  it('commits only tracked changes, ignores stray files, and rejects a missing message', async () => {
    const paths = await seededHome();
    await writeFile(path.join(paths.home, 'notes.txt'), 'private', 'utf8');
    await expect(ensureCleanOrBootstrap(paths)).resolves.toBeUndefined();
    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[1]}', 'utf8');
    const hash = await commitRepoChanges({
      paths,
      repo: 'control',
      buildMessage: (changedFiles) => buildCommitMessage({ scope: 'target', action: 'add', summary: 'a -> C:/targets/a', changedFiles }),
    });
    expect(hash).toMatch(/^[0-9a-f]{40}$/);
    expect((await gitLog(paths, 'control'))[0]?.reason).toBe('skillink(target): add a -> C:/targets/a');
    expect((await gitStatus(paths, 'control')).filter((line) => !line.includes('notes.txt'))).toEqual([]);
    expect(await gitStagedFiles(paths, 'control')).toEqual([]);
    const head = await gitHead(paths, 'control');
    await expect(gitShowFile(paths, 'control', head!, 'notes.txt')).rejects.toBeInstanceOf(Error);
    expect(await commitRepoChanges({ paths, repo: 'control', buildMessage: (changedFiles) => buildCommitMessage({ scope: 'target', action: 'update', changedFiles }) })).toBeUndefined();
    expect(await gitLog(paths, 'control')).toHaveLength(2);
    await expect(commitRepoChanges({ paths, repo: 'control' })).rejects.toMatchObject({ code: 'IO_ERROR' });
  });

  it('treats the first skills commit as a legitimate whole-repository baseline', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-commit-'));
    await ensureControlRepo(paths);
    await ensureSkillsRepo(paths);
    expect(await gitHead(paths, 'skills')).toBeUndefined();

    const hash = await commitRepoChanges({
      paths,
      repo: 'skills',
      buildMessage: (changedFiles) => buildCommitMessage({ scope: 'skills', action: 'initialize', summary: 'skills', changedFiles }),
    });

    expect(hash).toMatch(/^[0-9a-f]{40}$/);
    expect(await gitHead(paths, 'skills')).toBe(hash);
    expect(await gitStatus(paths, 'skills')).toEqual([]);
  });

  it('refuses an unscoped skills commit instead of staging the whole library', async () => {
    const paths = await seededHome();
    await mkdir(path.join(paths.libraryDir, 'pdf', '1.0.0'), { recursive: true });
    await writeFile(path.join(paths.libraryDir, 'pdf', '1.0.0', 'SKILL.md'), '# pdf', 'utf8');
    await writeFile(path.join(paths.libraryDir, 'handwritten.md'), 'mine', 'utf8');
    const before = await gitHead(paths, 'skills');

    await expect(
      commitRepoChanges({
        paths,
        repo: 'skills',
        buildMessage: (changedFiles) => buildCommitMessage({ scope: 'skills', action: 'add', summary: 'pdf@1.0.0', changedFiles }),
      }),
    ).rejects.toMatchObject({
      code: 'IO_ERROR',
      message: expect.stringMatching(/pathspec/),
    });

    expect(await gitHead(paths, 'skills')).toBe(before);
    const status = await gitStatus(paths, 'skills');
    expect(status).toContain('?? handwritten.md');
    expect(status.some((line) => line.includes('pdf/'))).toBe(true);
    expect(await gitStagedFiles(paths, 'skills')).toEqual([]);
  });

  it('commits only the supplied skills pathspec and stages deletions', async () => {
    const paths = await seededHome();
    const skillDir = path.join(paths.libraryDir, 'pdf', '1.0.0');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '# pdf', 'utf8');
    await writeFile(path.join(paths.libraryDir, 'handwritten.md'), 'mine', 'utf8');

    const added = await commitRepoChanges({
      paths,
      repo: 'skills',
      // Home-style prefix is normalized to the library-relative path.
      pathspec: ['skills/pdf/1.0.0'],
      buildMessage: (changedFiles) => buildCommitMessage({ scope: 'skills', action: 'add', summary: 'pdf@1.0.0', changedFiles }),
    });
    expect(added).toMatch(/^[0-9a-f]{40}$/);
    expect((await gitLog(paths, 'skills'))[0]?.reason).toBe('skillink(skills): add pdf@1.0.0');

    const shown = await execFileAsync('git', ['show', '--pretty=format:', '--name-only', added!], { cwd: paths.libraryDir });
    expect(shown.stdout.split(/\r?\n/).filter(Boolean)).toEqual(['pdf/1.0.0/SKILL.md']);
    expect(await gitStatus(paths, 'skills')).toEqual(['?? handwritten.md']);

    await rm(skillDir, { recursive: true, force: true });
    const removed = await commitRepoChanges({
      paths,
      repo: 'skills',
      pathspec: ['pdf/1.0.0'],
      buildMessage: (changedFiles) => buildCommitMessage({ scope: 'skills', action: 'remove', summary: 'pdf@1.0.0', changedFiles }),
    });
    expect(removed).toMatch(/^[0-9a-f]{40}$/);
    expect((await gitLog(paths, 'skills'))[0]?.reason).toBe('skillink(skills): remove pdf@1.0.0');
  });

  it('rejects a skills pathspec entry that matches nothing', async () => {
    const paths = await seededHome();
    await expect(
      commitRepoChanges({
        paths,
        repo: 'skills',
        pathspec: ['ghost/1.0.0'],
        buildMessage: (changedFiles) => buildCommitMessage({ scope: 'skills', action: 'remove', changedFiles }),
      }),
    ).rejects.toMatchObject({
      code: 'IO_ERROR',
      message: expect.stringContaining('ghost/1.0.0'),
    });
  });
});
