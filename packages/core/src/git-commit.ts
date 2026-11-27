import path from 'node:path';
import { SkillinkError, type SkillinkPaths } from '@skillink/shared';
import {
  CONTROL_TRACKED_PATHS,
  ensureControlRepo,
  ensureSkillsRepo,
  gitAddAll,
  gitAddPaths,
  gitCommit,
  gitHead,
  gitRepoDir,
  gitRepoExists,
  gitResetSoft,
  gitStagedFiles,
  gitStatus,
  gitTrackedFiles,
  type GitRepo,
} from './git.js';
import { ensureControlFiles, pathExists } from './initialize.js';

const MAX_SUBJECT_LENGTH = 72;
const MAX_CHANGED_FILES = 20;

export interface BuildCommitMessageInput {
  scope: string;
  action: string;
  summary?: string;
  command?: string;
  changedFiles: string[];
}

function truncateList(files: string[], max = MAX_CHANGED_FILES): string[] {
  if (files.length <= max) {
    return files;
  }

  return [
    ...files.slice(0, max),
    `... and ${files.length - max} more`,
  ];
}

function truncateSubject(subject: string): string {
  if (subject.length <= MAX_SUBJECT_LENGTH) {
    return subject;
  }

  return `${subject.slice(0, MAX_SUBJECT_LENGTH - 3)}...`;
}

export function buildCommitMessage(input: BuildCommitMessageInput): string {
  const summary = input.summary?.trim() ?? '';
  const subject = truncateSubject(
    [`skillink(${input.scope}):`, input.action, summary].filter(Boolean).join(' '),
  );
  const visible = truncateList(input.changedFiles);

  const body = [
    ...(input.command ? [`Command: ${input.command}`, ''] : []),
    'Changed:',
    ...visible.map((file) => `- ${file}`),
  ];

  return `${subject}\n\n${body.join('\n')}`;
}

/**
 * Information needed to undo the skills commit when the control-plane commit
 * that follows it fails. Without it a failed control-plane commit would leave
 * the two repositories out of sync: skills advanced, the control plane dirty,
 * and every later write command rejected with GIT_DIRTY.
 */
export interface SkillsCommitCompensation {
  /** Skills HEAD before this command's skills commit (undefined when it had none). */
  preHead?: string;
  /** The skills commit this command created, kept for error details. */
  commit?: string;
}

export interface RepoCommitOptions {
  paths: SkillinkPaths;
  repo: GitRepo;
  message?: string;
  buildMessage?: (changedFiles: string[]) => string;
  /**
   * Explicit paths to stage.
   * - control: home-relative managed paths.
   * - skills: library-relative (`pdf/1.0.0`), home-relative (`skills/pdf/1.0.0`)
   *   and absolute paths inside the library are all accepted.
   */
  pathspec?: string[];
  /**
   * Allow staging the whole repository. Only the baseline commit of a
   * brand-new skills repository may do so; every incremental skills commit
   * must pass a pathspec, otherwise `git add -A` sweeps in files the user
   * keeps in `skills/` by hand. A skills repository that has no HEAD yet is
   * treated as a baseline automatically; set this flag to make that intent
   * explicit (bootstrap does).
   */
  allowFullRepoStage?: boolean;
  /** Roll the skills repository back if this (control-plane) commit fails. */
  skillsCompensation?: SkillsCommitCompensation;
}

const SKILLS_PREFIX = 'skills';

/**
 * Normalize one skills pathspec entry to a library-relative path. Callers may
 * pass `skills/<name>`, `<name>`, `skills/<name>/<version>` or an absolute path
 * inside the library; everything is reduced to `<name>[/<version>]`.
 */
function normalizeSkillsPathspecEntry(
  paths: SkillinkPaths,
  entry: string,
): string {
  const libraryDir = paths.libraryDir;
  const raw = entry.trim();

  if (raw === '') {
    throw new SkillinkError('IO_ERROR', 'Skills pathspec entries must not be empty.', {
      repo: 'skills',
      entry,
      libraryDir,
    });
  }

  let value = raw.replace(/\\/g, '/');

  if (path.isAbsolute(value)) {
    const relative = path.relative(libraryDir, path.resolve(value));
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new SkillinkError(
        'INVALID_PATH',
        `Skills pathspec entry must stay inside ${libraryDir}: "${entry}".`,
        { repo: 'skills', entry, libraryDir },
      );
    }
    value = relative.split(path.sep).join('/');
  }

  value = value.replace(/^\.\/+/, '').replace(/\/+$/, '');

  if (value === SKILLS_PREFIX) {
    throw new SkillinkError(
      'IO_ERROR',
      `Refusing to stage the whole skills repository (pathspec "${entry}"). ` +
        'Pass the skills/<name> or skills/<name>/<version> paths this command touched.',
      { repo: 'skills', entry, libraryDir, reason: 'empty-pathspec' },
    );
  }

  if (value.startsWith(`${SKILLS_PREFIX}/`)) {
    value = value.slice(SKILLS_PREFIX.length + 1);
  }

  const segments = value.split('/');
  const invalid =
    value === '' ||
    value.startsWith('-') ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..');

  if (invalid) {
    throw new SkillinkError(
      'INVALID_PATH',
      `Invalid skills pathspec entry "${entry}": paths must stay inside ${libraryDir} ` +
        'and name a skill or a skill version.',
      { repo: 'skills', entry, libraryDir },
    );
  }

  return value;
}

function normalizeSkillsPathspec(
  paths: SkillinkPaths,
  entries: readonly string[],
): string[] {
  return [
    ...new Set(entries.map((entry) => normalizeSkillsPathspecEntry(paths, entry))),
  ].sort();
}

/**
 * A skills pathspec is only sufficient when every path the command touched is
 * either on disk or still recorded in the index (deletions). Anything else is
 * almost always a typo or a missing path, and `git add` would fail on it with a
 * raw git error; reject it up front with a structured error instead.
 */
async function assertSkillsPathspecMatches(
  paths: SkillinkPaths,
  pathspec: readonly string[],
): Promise<void> {
  const tracked = await gitTrackedFiles(paths, 'skills');
  const unmatched: string[] = [];

  for (const entry of pathspec) {
    if (await pathExists(path.join(paths.libraryDir, entry))) {
      continue;
    }

    if (tracked.some((file) => file === entry || file.startsWith(`${entry}/`))) {
      continue;
    }

    unmatched.push(entry);
  }

  if (unmatched.length > 0) {
    throw new SkillinkError(
      'IO_ERROR',
      `Skills pathspec does not match any file or tracked path in ${paths.libraryDir}: ` +
        `${unmatched.join(', ')}. Pass the paths this command actually changed.`,
      { repo: 'skills', pathspec: [...pathspec], unmatched, cwd: paths.libraryDir },
    );
  }
}

/**
 * Undo the skills commit that preceded a failed control-plane commit. The reset
 * is `--soft`, so the working tree keeps the content Skillink just wrote.
 * Returns the enriched error instead of throwing so the caller can `throw` it
 * in a single place; a failed reset is surfaced, never swallowed.
 */
async function rollbackSkillsCommit(
  paths: SkillinkPaths,
  compensation: SkillsCommitCompensation,
  cause: unknown,
): Promise<SkillinkError> {
  const cwd = gitRepoDir(paths, 'skills');
  const original = cause instanceof SkillinkError ? cause : undefined;
  const code = original?.code ?? 'GIT_COMMIT_FAILED';
  const causeMessage = cause instanceof Error ? cause.message : String(cause);
  const baseMessage =
    original?.message ?? `The control plane commit failed: ${causeMessage}`;
  const details: Record<string, unknown> = { ...(original?.details ?? {}) };
  const skillsHead = compensation.commit ?? null;

  if (!compensation.preHead) {
    const recoveryCommand = `git -C "${cwd}" log --oneline -5`;

    return new SkillinkError(
      code,
      `${baseMessage} The skills repository had no earlier commit, so the skills commit ` +
        `${skillsHead ?? '(unknown)'} could not be rolled back automatically. ` +
        `Inspect it with: ${recoveryCommand}`,
      {
        ...details,
        skillsReset: false,
        skillsPreHead: null,
        skillsHead,
        recoveryCommand,
      },
      { cause },
    );
  }

  const preHead = compensation.preHead;
  const recoveryCommand = `git -C "${cwd}" reset --soft ${preHead}`;

  try {
    await gitResetSoft(paths, 'skills', preHead);
  } catch (resetError) {
    const resetMessage =
      resetError instanceof Error ? resetError.message : String(resetError);

    return new SkillinkError(
      code,
      `${baseMessage} The skills repository was NOT rolled back to ${preHead} ` +
        `(${resetMessage}). Restore it with: ${recoveryCommand}`,
      {
        ...details,
        skillsReset: false,
        skillsPreHead: preHead,
        skillsHead,
        skillsResetError: resetMessage,
        recoveryCommand,
      },
      { cause },
    );
  }

  return new SkillinkError(
    code,
    `${baseMessage} The skills commit was rolled back with "${recoveryCommand}" ` +
      'and its content is still on disk.',
    {
      ...details,
      skillsReset: true,
      skillsPreHead: preHead,
      skillsHead,
      recoveryCommand,
    },
    { cause },
  );
}

/**
 * Stage and commit the changes of one repository. Returns the commit hash, or
 * undefined when the repository is absent or has no changes.
 *
 * M29: a skills commit without a pathspec is refused — `git add -A` would stage
 * every hand edit and untracked file in `skills/`. M30: when
 * `skillsCompensation` is supplied and this commit fails, the skills commit is
 * rolled back with `git reset --soft` before the error propagates.
 */
export async function commitRepoChanges(
  options: RepoCommitOptions,
): Promise<string | undefined> {
  if (options.message === undefined && options.buildMessage === undefined) {
    throw new SkillinkError(
      'IO_ERROR',
      'commitRepoChanges requires a message or buildMessage.',
      { repo: options.repo },
    );
  }

  if (!(await gitRepoExists(options.paths, options.repo))) {
    return undefined;
  }

  const isControl = options.repo === 'control';
  const pathspec =
    options.pathspec !== undefined
      ? isControl
        ? [...options.pathspec]
        : normalizeSkillsPathspec(options.paths, options.pathspec)
      : isControl
        ? await controlPathspec(options.paths)
        : [];

  if (isControl) {
    if (pathspec.length === 0) {
      // Nothing managed exists and nothing managed is tracked, so there is
      // nothing to record. Staging the whole home would capture the user's own
      // untracked files (ARCHITECTURE.md §6.10: managed paths only).
      return undefined;
    }
  } else if (pathspec.length === 0) {
    // A skills repository without HEAD only ever holds content the init that
    // created it produced, so its first commit is a legitimate whole-repository
    // baseline (same rule as `gitAddAll`). Every later commit is an incremental
    // write and must name the paths it touched.
    const isBaseline =
      options.allowFullRepoStage === true ||
      (await gitHead(options.paths, 'skills')) === undefined;

    if (!isBaseline) {
      // No changes means nothing to record, and the command is allowed to
      // succeed without a pathspec (ARCHITECTURE.md §6.10: no change, no
      // commit). An idempotent `init` lands here: the baseline commit already
      // exists and the library is untouched.
      if ((await gitStatus(options.paths, 'skills')).length === 0) {
        return undefined;
      }

      throw new SkillinkError(
        'IO_ERROR',
        `Refusing to commit the skills repository in ${options.paths.libraryDir}: no ` +
          'pathspec was supplied, so "git add -A" would stage every file the user keeps ' +
          'in skills/ (hand edits and untracked files included). Pass the skills/<name> ' +
          'or skills/<name>/<version> paths this command touched.',
        {
          repo: 'skills',
          cwd: options.paths.libraryDir,
          reason: 'empty-pathspec',
          hint: 'pathspec: ["skills/<name>/<version>"]',
        },
      );
    }
  } else {
    await assertSkillsPathspecMatches(options.paths, pathspec);
  }

  const stageAndCommit = async (): Promise<string | undefined> => {
    if ((await gitStatus(options.paths, options.repo, pathspec)).length === 0) {
      return undefined;
    }

    if (pathspec.length === 0) {
      await gitAddAll(options.paths, options.repo);
    } else {
      await gitAddPaths(options.paths, options.repo, pathspec);
    }

    const changedFiles = await gitStagedFiles(
      options.paths,
      options.repo,
      pathspec,
    );

    if (changedFiles.length === 0) {
      return undefined;
    }

    const message =
      options.message ??
      (options.buildMessage
        ? options.buildMessage(changedFiles)
        : undefined);

    return gitCommit(options.paths, options.repo, message!, {
      files: changedFiles,
    });
  };

  try {
    return await stageAndCommit();
  } catch (error) {
    if (!options.skillsCompensation) {
      throw error;
    }

    throw await rollbackSkillsCommit(options.paths, options.skillsCompensation, error);
  }
}

export async function assertCleanControlRepo(
  paths: SkillinkPaths,
): Promise<void> {
  const status = await gitStatus(
    paths,
    'control',
    await controlPathspec(paths),
  );

  if (status.length > 0) {
    const files = status.join(', ');
    throw new SkillinkError(
      'GIT_DIRTY',
      `The control plane has uncommitted changes in ${paths.home}: ${files}. ` +
        `Commit or restore them first: git -C "${paths.home}" status.`,
      {
        home: paths.home,
        files: status,
        hint: `git -C "${paths.home}" status`,
      },
    );
  }
}

function isManagedControlFile(file: string): boolean {
  return CONTROL_TRACKED_PATHS.some(
    (managed) => file === managed || file.startsWith(`${managed}/`),
  );
}

/**
 * Pathspec for control-repo operations: existing managed paths plus managed
 * paths already tracked (so deletions are staged). Nonexistent paths are
 * omitted because `git add` rejects unmatched pathspecs.
 */
export async function controlPathspec(
  paths: SkillinkPaths,
): Promise<string[]> {
  const result = new Set<string>();

  for (const managed of CONTROL_TRACKED_PATHS) {
    if (await pathExists(path.join(paths.home, managed))) {
      result.add(managed);
    }
  }

  for (const file of await gitTrackedFiles(paths, 'control')) {
    if (isManagedControlFile(file)) {
      result.add(file);
    }
  }

  return [...result].sort();
}

/**
 * Ensure both repositories exist and have a baseline commit. Existing dirty
 * control-plane changes are rejected instead of being folded into a command.
 */
export async function ensureCleanOrBootstrap(
  paths: SkillinkPaths,
): Promise<void> {
  const hadControlRepo = await gitRepoExists(paths, 'control');
  const controlHead = hadControlRepo
    ? await gitHead(paths, 'control')
    : undefined;

  if (controlHead) {
    await assertCleanControlRepo(paths);
  }

  await ensureControlRepo(paths);
  await ensureSkillsRepo(paths);

  const hasV1Data = await pathExists(paths.skillsFile);
  if (!hasV1Data) {
    await ensureControlFiles(paths);
  }

  // A v1 home has no v2 config yet; let the migrate command produce the first
  // complete commit instead of recording a half-empty baseline.
  if (!hasV1Data || controlHead) {
    await commitRepoChanges({
      paths,
      repo: 'control',
      buildMessage: (changedFiles) =>
        buildCommitMessage({
          scope: 'init',
          action: 'initialize',
          summary: 'control plane',
          changedFiles,
        }),
    });
  }

  if (!(await gitHead(paths, 'skills'))) {
    await commitRepoChanges({
      paths,
      repo: 'skills',
      // A brand-new skills repository has no history to protect yet: the
      // baseline records the whole (initially empty) library.
      allowFullRepoStage: true,
      buildMessage: (changedFiles) =>
        buildCommitMessage({
          scope: 'skills',
          action: 'initialize',
          summary: 'skills',
          changedFiles,
        }),
    });
  }
}
