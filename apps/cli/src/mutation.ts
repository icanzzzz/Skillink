import { SkillinkError, type SkillinkPaths } from '@skillink/shared';
import {
  commitRepoChanges,
  ensureCleanOrBootstrap,
  gitHead,
  withHomeLock,
  type HomeLockOptions,
} from '@skillink/core';
import { buildCliCommitMessage } from './commit-message.js';

export interface CliMutationOptions<T> {
  paths: SkillinkPaths;
  commandPath: string;
  argv: string[];
  action?: string;
  summary: string | ((result: T) => string);
  /** Commit the skills repository too. Defaults to false. */
  skills?: boolean;
  /**
   * Paths this command touched inside the skills repository. Required when
   * `skills` is true: Skillink never stages the whole skills repository, so a
   * commit without a pathspec would sweep in files the user keeps in `skills/`
   * by hand. Entries may be library-relative (`pdf/1.0.0`), home-relative
   * (`skills/pdf/1.0.0`) or absolute paths inside the library, and may be
   * derived from the command result for commands that discover the changed
   * skills while running. Resolving to an empty list means the command touched
   * no skills content, so no skills commit is made.
   */
  skillsPathspec?: string[] | ((result: T) => string[]);
  /** Set false for lock-only mutations such as apply. Defaults to true. */
  commit?: boolean;
  lockOptions?: HomeLockOptions;
}

function assertSkillsPathspec(commandPath: string, pathspec: unknown): void {
  if (pathspec !== undefined) {
    return;
  }

  throw new SkillinkError(
    'IO_ERROR',
    `"${commandPath}" commits the skills repository but did not pass skillsPathspec. ` +
      'Pass the skills/<name> or skills/<name>/<version> paths this command touched; ' +
      'Skillink never stages the whole skills repository.',
    { commandPath, repo: 'skills', reason: 'empty-pathspec' },
  );
}

/**
 * Run one CLI mutation under the home lock, then auto-commit the skills
 * repository (when requested) before the control plane. If the control-plane
 * commit fails, the skills commit is rolled back with `git reset --soft` so the
 * two repositories never drift apart.
 */
export async function withCliMutation<T>(
  options: CliMutationOptions<T>,
  task: () => Promise<T>,
): Promise<T> {
  const commitsSkills = options.skills === true && options.commit !== false;

  if (commitsSkills) {
    assertSkillsPathspec(options.commandPath, options.skillsPathspec);
  }

  return withHomeLock(
    options.paths,
    async () => {
      if (options.commit === false) {
        return task();
      }

      await ensureCleanOrBootstrap(options.paths);

      const result = await task();
      const summary =
        typeof options.summary === 'function'
          ? options.summary(result)
          : options.summary;

      let skillsCompensation: { preHead?: string; commit?: string } | undefined;

      if (options.skills) {
        const pathspec =
          typeof options.skillsPathspec === 'function'
            ? options.skillsPathspec(result)
            : options.skillsPathspec!;

        // An explicitly empty list means the command touched no skills content
        // (for example `gc --apply` that removed nothing): skip the skills
        // commit instead of staging the whole library. A *missing* pathspec is
        // rejected above, so this branch is always deliberate.
        if (pathspec.length > 0) {
          // Remember where the skills repository pointed before this command so
          // a failed control-plane commit can restore it (content is kept).
          const preHead = await gitHead(options.paths, 'skills');
          const commit = await commitRepoChanges({
            paths: options.paths,
            repo: 'skills',
            pathspec,
            buildMessage: (changedFiles) =>
              buildCliCommitMessage({
                repo: 'skills',
                commandPath: options.commandPath,
                argv: options.argv,
                action: options.action,
                summary,
                changedFiles,
              }),
          });

          if (commit) {
            skillsCompensation = { preHead, commit };
          }
        }
      }

      await commitRepoChanges({
        paths: options.paths,
        repo: 'control',
        skillsCompensation,
        buildMessage: (changedFiles) =>
          buildCliCommitMessage({
            repo: 'control',
            commandPath: options.commandPath,
            argv: options.argv,
            action: options.action,
            summary,
            changedFiles,
          }),
      });

      return result;
    },
    options.lockOptions,
  );
}
