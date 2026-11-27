import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import {
  ensureControlRepo,
  ensureSkillsRepo,
  gitAddAll,
  gitCommit,
  gitHead,
  gitLog,
  gitStatus,
  isGitAvailable,
} from '@skillink/core';
import { tempDir } from '@test-support';
import { withCliMutation } from './mutation.js';

const gitReady = await isGitAvailable();

async function seededHome() {
  const paths = getSkillinkPaths(await tempDir('skillink-mutation-'));
  await ensureControlRepo(paths);
  await ensureSkillsRepo(paths);
  await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[]}', 'utf8');
  await writeFile(
    paths.packageFile,
    '{"schemaVersion":2,"packages":{}}',
    'utf8',
  );
  await writeFile(paths.skillFile, '{"schemaVersion":2,"skills":{}}', 'utf8');
  await gitAddAll(paths, 'control');
  await gitCommit(paths, 'control', 'skillink(init): initialize control plane');
  await gitAddAll(paths, 'skills');
  await gitCommit(paths, 'skills', 'skillink(skills): initialize skills');
  return paths;
}

describe.skipIf(!gitReady)('CLI mutations', () => {
  it('rejects a dirty control repository before a mutation', async () => {
    const paths = await seededHome();
    await writeFile(paths.routeFile, '{"schemaVersion":2,"targets":[9]}', 'utf8');

    await expect(
      withCliMutation(
        {
          paths,
          commandPath: 'skill tag',
          argv: ['skill', 'tag', 'pdf@1.0.0', 'latest'],
          action: 'tag',
          summary: 'pdf@1.0.0 as latest',
        },
        async () => 'never',
      ),
    ).rejects.toMatchObject({
      code: 'GIT_DIRTY',
      message: expect.stringMatching(/route\.json[\s\S]*git -C/),
    });
  });

  it('commits skills before the control plane', async () => {
    const paths = await seededHome();

    await withCliMutation(
      {
        paths,
        commandPath: 'skill add',
        argv: ['skill', 'add', 'pdf'],
        action: 'add',
        summary: 'pdf@1.0.0',
        skills: true,
        skillsPathspec: ['pdf/1.0.0'],
      },
      async () => {
        await mkdir(path.join(paths.libraryDir, 'pdf', '1.0.0'), { recursive: true });
        await writeFile(
          path.join(paths.libraryDir, 'pdf', '1.0.0', 'SKILL.md'),
          '# pdf',
          'utf8',
        );
        await writeFile(
          paths.skillFile,
          JSON.stringify({ schemaVersion: 2, skills: { pdf: { versions: {} } } }),
          'utf8',
        );
      },
    );

    const skillsLog = await gitLog(paths, 'skills');
    const controlLog = await gitLog(paths, 'control');
    expect(skillsLog[0]?.reason).toBe('skillink(skills): add pdf@1.0.0');
    expect(controlLog[0]?.reason).toBe('skillink(skill): add pdf@1.0.0');
    expect(await gitStatus(paths, 'control')).toEqual([]);
    expect(await gitStatus(paths, 'skills')).toEqual([]);
  });

  it('skips commits for read-only mutations but still locks', async () => {
    const paths = await seededHome();

    await withCliMutation(
      {
        paths,
        commandPath: 'apply',
        argv: ['apply'],
        action: 'apply',
        summary: '',
        commit: false,
      },
      async () => {
        await writeFile(
          paths.routeFile,
          '{"schemaVersion":2,"targets":[7]}',
          'utf8',
        );
      },
    );

    expect((await gitLog(paths, 'control'))[0]?.reason).toBe(
      'skillink(init): initialize control plane',
    );
    expect(await gitStatus(paths, 'control')).not.toEqual([]);
  });

  it('does not commit when the mutation fails', async () => {
    const paths = await seededHome();
    const before = await gitHead(paths, 'control');

    await expect(
      withCliMutation(
        {
          paths,
          commandPath: 'skill add',
          argv: ['skill', 'add', 'pdf'],
          action: 'add',
          summary: 'pdf@1.0.0',
          skills: true,
          skillsPathspec: ['pdf/1.0.0'],
        },
        async () => {
          await writeFile(
            paths.routeFile,
            '{"schemaVersion":2,"targets":[7]}',
            'utf8',
          );
          throw new Error('boom');
        },
      ),
    ).rejects.toThrow('boom');

    expect(await gitHead(paths, 'control')).toBe(before);
  });

  it('skips the skills commit when the resolved pathspec is empty', async () => {
    const paths = await seededHome();
    const beforeSkills = await gitHead(paths, 'skills');

    await withCliMutation(
      {
        paths,
        commandPath: 'gc',
        argv: ['gc', '--apply'],
        action: 'remove',
        summary: '0 unreferenced skill versions',
        skills: true,
        skillsPathspec: () => [],
      },
      async () => 'done',
    );

    expect(await gitHead(paths, 'skills')).toBe(beforeSkills);
  });

  it('refuses to commit the skills repository without a pathspec', async () => {
    const paths = await seededHome();
    const beforeSkills = await gitHead(paths, 'skills');
    const beforeControl = await gitHead(paths, 'control');
    let ran = false;

    await expect(
      withCliMutation(
        {
          paths,
          commandPath: 'skill add',
          argv: ['skill', 'add', 'pdf'],
          action: 'add',
          summary: 'pdf@1.0.0',
          skills: true,
        },
        async () => {
          ran = true;
          return 'never';
        },
      ),
    ).rejects.toMatchObject({
      code: 'IO_ERROR',
      message: expect.stringMatching(/skillsPathspec/),
    });

    expect(ran).toBe(false);
    expect(await gitHead(paths, 'skills')).toBe(beforeSkills);
    expect(await gitHead(paths, 'control')).toBe(beforeControl);
  });

  it('rolls the skills commit back when the control-plane commit fails', async () => {
    const paths = await seededHome();
    const preHead = await gitHead(paths, 'skills');
    const beforeControl = await gitHead(paths, 'control');
    // A leftover index.lock makes the control-plane `git add` fail without
    // touching any tracked content.
    const lockFile = path.join(paths.home, '.git', 'index.lock');
    await writeFile(lockFile, '', 'utf8');

    let failure: unknown;
    try {
      await withCliMutation(
        {
          paths,
          commandPath: 'skill add',
          argv: ['skill', 'add', 'pdf'],
          action: 'add',
          summary: 'pdf@1.0.0',
          skills: true,
          // Resolved from the task result on purpose: the command discovers the
          // skill directory while running.
          skillsPathspec: (result: string) => [result],
        },
        async () => {
          const skillDir = path.join(paths.libraryDir, 'pdf', '1.0.0');
          await mkdir(skillDir, { recursive: true });
          await writeFile(path.join(skillDir, 'SKILL.md'), '# pdf', 'utf8');
          await writeFile(
            paths.skillFile,
            JSON.stringify({ schemaVersion: 2, skills: { pdf: { versions: {} } } }),
            'utf8',
          );
          return 'skills/pdf/1.0.0';
        },
      );
    } catch (error) {
      failure = error;
    } finally {
      await rm(lockFile, { force: true });
    }

    expect(failure).toBeInstanceOf(Error);
    const details = (failure as { details?: Record<string, unknown> }).details ?? {};
    expect(details.skillsReset).toBe(true);
    expect(String(details.recoveryCommand)).toMatch(/reset --soft/);
    expect(String(details.skillsPreHead)).toBe(preHead);

    expect(await gitHead(paths, 'skills')).toBe(preHead);
    expect(await readFile(path.join(paths.libraryDir, 'pdf', '1.0.0', 'SKILL.md'), 'utf8')).toBe('# pdf');
    expect(await gitHead(paths, 'control')).toBe(beforeControl);
    expect(await gitStatus(paths, 'control')).toEqual(
      expect.arrayContaining([expect.stringContaining('skill.json')]),
    );
  });
});
