import { randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { clearInterval as clearTimer, setInterval as setTimer } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { SkillinkError, type SkillinkPaths } from '@skillink/shared';
import { isNodeError } from './node-error.js';

/**
 * Cross-process lock primitives shared by every Skillink lock file.
 *
 * Two locks use them today: the home lock (`<home>/.skillink.lock`, held for the
 * whole write command and its commit) and the control-plane registry lock
 * (`<registry>.lock`, which serializes the read-modify-write of
 * `control-planes.json`). The implementation lives here rather than in a
 * dedicated module because `git-lock.ts` is where the home lock has always been
 * specified (ARCHITECTURE.md `:226`) and because the registry lock must not be a
 * second copy of the same protocol.
 *
 * ## Why the lock carries a holder token
 *
 * The previous format was `{ pid, startedAt }` plus an `mtime` age rule, and the
 * release path unconditionally removed the lock file. Two failure modes follow:
 *
 * 1. **Release races with takeover.** Process A holds the lock, a retry loop in
 *    process B judges it stale (e.g. A is running a legitimately long `apply`),
 *    B removes the file and creates its own. A's `finally` then removes the file
 *    again — B's lock this time — so a third process can enter while B is still
 *    writing. Every acquisition now stamps a `token` (`randomUUID`), and a
 *    release only removes the file after re-reading it and finding its own
 *    token. A lock that changed hands is left alone and reported on the debug
 *    channel.
 * 2. **`mtime` alone cannot decide staleness.** It cannot tell a crashed holder
 *    from one that is still working, and it says nothing about the pid: pids are
 *    recycled, so a stale lock's pid may belong to an unrelated live process
 *    (which makes the lock look healthy forever), while a live holder's pid may
 *    vanish between checks (which makes a running lock look dead). The record
 *    therefore keeps `pid` for a fast "owner is gone" check and `heartbeatAt`
 *    (mirrored by `mtime` for crash-window coverage) for a "owner stopped
 *    talking" check.
 *
 * ## Staleness rule
 *
 * A lock is stale when its owner pid is provably gone, **or** when the last
 * heartbeat evidence is older than three heartbeat periods. A live pid with a
 * fresh heartbeat is *never* stale. The holder refreshes the heartbeat every
 * `HEARTBEAT_MS` (60 s) while the task runs, so a legitimately long command
 * (a large `apply` can take minutes) keeps its lock, while a holder crash is
 * reclaimed within ~3 minutes instead of never.
 *
 * The 60 s period and the three-period window are chosen so that:
 * - the reclaim window (3 min) stays well below the 10 min that the old
 *   `STALE_LOCK_MS` used, so a crashed command no longer blocks the CLI for
 *   ten minutes;
 * - the period is far above the CLI's lock retry granularity (50 ms) so a
 *   healthy holder never looks silent to a waiter, and far below any realistic
 *   command duration so a long `apply` never looks dead;
 * - 3 missed beats absorb scheduler hiccups, GC pauses and a suspended laptop
 *   without declaring a live holder stale.
 *
 * Tests may override both (`staleMs`, `heartbeatMs`); the heartbeat is then
 * clamped to `staleMs / 3` so the "three periods" contract still holds.
 */

/** How often a holder refreshes the lock heartbeat. */
const HEARTBEAT_MS = 60_000;
/** A live holder is declared stale after this many missed heartbeats. */
const STALE_HEARTBEATS = 3;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_RETRY_MS = 50;
/** Diagnostic switch for lock takeover decisions; never part of the CLI contract. */
const DEBUG_ENV = 'SKILLINK_DEBUG_LOCK';

export interface FileLockOptions {
  /**
   * Age, measured from the last heartbeat, past which a live owner is declared
   * stale. Defaults to `3 * HEARTBEAT_MS` (three minutes).
   */
  staleMs?: number;
  /**
   * Heartbeat interval while the lock is held. Defaults to `HEARTBEAT_MS`,
   * clamped to `staleMs / 3` when a shorter `staleMs` is supplied.
   */
  heartbeatMs?: number;
  /** How long to wait for the lock before failing. Defaults to 5 s. */
  timeoutMs?: number;
  /** Delay between acquisition attempts. Defaults to 50 ms. */
  retryMs?: number;
  /**
   * Create the lock file's parent directory before acquiring. Defaults to true;
   * the home lock needs it because the home may not exist yet, callers that
   * already created their directory may skip the extra syscall.
   */
  ensureDirectory?: boolean;
  /** Diagnostic hook fired after a stale lock was moved aside and removed. */
  onStaleEvicted?: (details: { lockFile: string; movedTo: string }) => void;
}

/** The home lock accepts the general-purpose lock options unchanged. */
export type HomeLockOptions = FileLockOptions;

interface LockTiming {
  heartbeatMs: number;
  staleAfterMs: number;
}

interface LockRecord {
  pid?: number;
  startedAt?: string;
  token?: string;
  heartbeatAt?: number;
}

interface LockObservation {
  exists: boolean;
  stale: boolean;
  record?: LockRecord;
}

function resolveTiming(options: FileLockOptions): LockTiming {
  const staleAfterMs = options.staleMs ?? STALE_HEARTBEATS * HEARTBEAT_MS;
  const heartbeatCeiling = Math.max(10, Math.floor(staleAfterMs / STALE_HEARTBEATS));
  const requested = options.heartbeatMs ?? HEARTBEAT_MS;
  return {
    staleAfterMs,
    heartbeatMs: Math.max(10, Math.min(requested, heartbeatCeiling)),
  };
}

function debugLock(message: string): void {
  try {
    if (process.env[DEBUG_ENV]) {
      process.stderr.write(`[skillink:lock] ${message}\n`);
    }
  } catch {
    // Diagnostics must never disturb the command.
  }
}

async function readLockRecord(lockFile: string): Promise<LockRecord | undefined> {
  try {
    const raw = await readFile(lockFile, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const value = parsed as Record<string, unknown>;
    const record: LockRecord = {};
    if (typeof value.pid === 'number' && Number.isInteger(value.pid)) {
      record.pid = value.pid;
    }
    if (typeof value.startedAt === 'string') {
      record.startedAt = value.startedAt;
    }
    if (typeof value.token === 'string' && value.token.length > 0) {
      record.token = value.token;
    }
    if (typeof value.heartbeatAt === 'number' && Number.isFinite(value.heartbeatAt)) {
      record.heartbeatAt = value.heartbeatAt;
    }
    return record;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return undefined;
    }
    // Unparsable content is treated as an untrusted lock: the caller falls back
    // to the file's mtime.
    return undefined;
  }
}

/**
 * Whether a pid is still running. Only a confirmed `ESRCH` counts as dead: any
 * other failure (permissions, unsupported signal) is assumed alive so a lock is
 * never stolen on a guess.
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(isNodeError(error) && error.code === 'ESRCH');
  }
}

async function observeLock(
  lockFile: string,
  staleAfterMs: number,
): Promise<LockObservation> {
  let mtimeMs: number;
  try {
    mtimeMs = (await stat(lockFile)).mtimeMs;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return { exists: false, stale: false };
    }
    throw error;
  }

  const record = await readLockRecord(lockFile);
  // `mtime` is the heartbeat transport (refreshed with `utimes` while the holder
  // runs), while `heartbeatAt` records the same fact in the content so a file
  // whose mtime was rewritten by a copy/restore still has a trustworthy stamp.
  const lastHeartbeatMs = Math.max(mtimeMs, record?.heartbeatAt ?? 0);
  const ownerGone = record?.pid !== undefined && !isProcessAlive(record.pid);
  const heartbeatExpired = Date.now() - lastHeartbeatMs > staleAfterMs;
  return { exists: true, stale: ownerGone || heartbeatExpired, record };
}

/**
 * Create the lock file atomically. `wx` fails when the file exists, which is the
 * mutual-exclusion step; the content is written through that same handle so no
 * waiter can observe an empty lock.
 */
async function tryAcquire(lockFile: string): Promise<string | undefined> {
  const token = randomUUID();
  const startedAt = new Date().toISOString();
  let handle;
  try {
    handle = await open(lockFile, 'wx');
  } catch (error) {
    if (isNodeError(error) && error.code === 'EEXIST') {
      return undefined;
    }
    throw error;
  }
  try {
    await handle.writeFile(
      JSON.stringify({ pid: process.pid, startedAt, token, heartbeatAt: Date.now() }),
      'utf8',
    );
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(lockFile, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close().catch(() => undefined);
  return token;
}

/**
 * Refresh the heartbeat of a lock we still own. The token check keeps a holder
 * whose lock was taken over from refreshing the new owner's file (or recreating
 * it after the new owner released it).
 */
async function refreshHeartbeat(lockFile: string, token: string): Promise<void> {
  const record = await readLockRecord(lockFile);
  if (record?.token !== token) {
    return;
  }
  const now = new Date();
  await utimes(lockFile, now, now).catch(() => undefined);
  const beat: LockRecord = {
    pid: process.pid,
    startedAt: record.startedAt ?? now.toISOString(),
    token,
    heartbeatAt: now.getTime(),
  };
  await writeFile(lockFile, JSON.stringify(beat), 'utf8').catch(() => undefined);
}

function startHeartbeat(lockFile: string, token: string, intervalMs: number): NodeJS.Timeout {
  const timer = setTimer(() => {
    void refreshHeartbeat(lockFile, token);
  }, intervalMs);
  timer.unref();
  return timer;
}

async function restoreDisplacedLock(movedTo: string, lockFile: string): Promise<void> {
  try {
    await rename(movedTo, lockFile);
    debugLock(`lock ${lockFile} became fresh again; restored it from ${movedTo}`);
  } catch {
    // Never drop a lock we could not put back.
  }
}

/**
 * Remove a stale lock by moving it aside first.
 *
 * `rename` is atomic on the destination check for files on Windows and POSIX: if
 * two processes race to reclaim the same stale lock, only one rename succeeds,
 * the loser gets `ENOENT` and simply retries the acquisition loop. Deleting the
 * old file with `rm` would let both processes delete a *freshly created*
 * successor lock, so the stale file is never removed in place.
 *
 * `prepared` lets a caller that is not about to acquire (the release path) hand in
 * an already-observed stale lock instead of racing with a second look.
 */
async function evictStaleLock(
  lockFile: string,
  options: FileLockOptions,
  prepared?: LockObservation,
): Promise<boolean> {
  const observation = prepared ?? (await observeLock(lockFile, resolveTiming(options).staleAfterMs));
  if (!observation.exists) {
    return true;
  }
  if (!observation.stale) {
    return false;
  }
  const movedTo = `${lockFile}.stale.${randomUUID()}`;
  try {
    await rename(lockFile, movedTo);
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return true;
    }
    // A permission error means the lock is real and we cannot move it.
    return false;
  }
  // Re-check the moved file: between observing and renaming, a live holder may
  // have refreshed its heartbeat, in which case the lock must be put back intact
  // rather than evicted.
  const moved = await observeLock(movedTo, resolveTiming(options).staleAfterMs);
  if (moved.exists && !moved.stale) {
    await restoreDisplacedLock(movedTo, lockFile);
    return false;
  }
  await rm(movedTo, { force: true }).catch(() => undefined);
  debugLock(
    `evicted stale lock ${lockFile} (owner pid ${observation.record?.pid ?? 'unknown'}); moved to ${movedTo}`,
  );
  options.onStaleEvicted?.({ lockFile, movedTo });
  return true;
}

/**
 * Release a lock, but only while the caller still owns it.
 *
 * The lock file is re-read first: if its token belongs to someone else (the
 * holder was reclaimed while the task ran, or a `staleMs` that was too short was
 * configured) the file is left untouched, because deleting it would publish a
 * bare lock that lets two processes write at once.
 */
export async function releaseFileLock(lockFile: string, token: string): Promise<boolean> {
  const record = await readLockRecord(lockFile);
  if (record === undefined) {
    return true;
  }
  if (record.token !== token) {
    debugLock(
      `lock ${lockFile} is now owned by another holder (token ${record.token ?? 'unknown'}); leaving it in place`,
    );
    return false;
  }
  try {
    await rm(lockFile, { force: true });
    return true;
  } catch (error) {
    debugLock(`failed to release lock ${lockFile}: ${String(error)}`);
    return false;
  }
}

/**
 * Run `task` while holding an exclusive cross-process lock on `lockFile`.
 *
 * Acquisition retries until `timeoutMs`, evicting stale locks along the way;
 * the holder releases in `finally` through `releaseFileLock`, so a takeover that
 * happened mid-task cannot be undone by the previous holder.
 */
export async function withFileLock<T>(
  lockFile: string,
  task: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const timing = resolveTiming(options);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  if (options.ensureDirectory ?? true) {
    await mkdir(path.dirname(lockFile), { recursive: true });
  }

  const startedAt = Date.now();
  let token: string | undefined;
  while (token === undefined) {
    token = await tryAcquire(lockFile);
    if (token !== undefined) {
      break;
    }
    const observation = await observeLock(lockFile, timing.staleAfterMs);
    if (observation.stale && (await evictStaleLock(lockFile, options, observation))) {
      debugLock(`retrying acquisition of ${lockFile} after clearing a stale holder`);
      continue;
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new SkillinkError(
        'LOCK_TIMEOUT',
        `Another Skillink process is holding ${lockFile}.`,
        { lockFile, timeoutMs },
      );
    }
    await delay(retryMs);
  }

  const heartbeat = startHeartbeat(lockFile, token, timing.heartbeatMs);
  try {
    return await task();
  } finally {
    clearTimer(heartbeat);
    await releaseFileLock(lockFile, token);
  }
}

/**
 * The home lock: one lock per control-plane home, held for the whole write
 * command and its commit (ARCHITECTURE.md `:757`).
 */
export async function withHomeLock<T>(
  paths: SkillinkPaths,
  task: () => Promise<T>,
  options: HomeLockOptions = {},
): Promise<T> {
  return withFileLock(paths.lockFile, task, options);
}
