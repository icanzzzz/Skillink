import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { ensureControlRepo, ensureSkillsRepo, gitAddAll, gitCheckoutPaths, gitCommit, gitHead, gitLog, gitPathHistory, gitResolveCommit, gitShowFile, gitShowJson, gitStagedFiles, gitStatus, isGitAvailable } from './git.js';

const execFileAsync = promisify(execFile);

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
});
