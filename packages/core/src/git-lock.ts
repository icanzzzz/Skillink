import { mkdir, open, readFile, rm, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { SkillinkError, type SkillinkPaths } from '@skillink/shared';
import { isNodeError } from './node-error.js';

export interface HomeLockOptions {
  /**
   * Reclaim a lock whose owner pid is unknown or untrusted once it is older than
   * this. A lock whose owner pid is provably gone is reclaimed immediately.
   * Defaults to ten minutes.
   */
  staleMs?: number;
  /** Give up after this long. Defaults to five seconds. */
  timeoutMs?: number;
  /** Delay between attempts. Defaults to 50 ms. */
  retryMs?: number;
}

/** Age past which a lock with no trustworthy owner pid is considered stale. */
const STALE_LOCK_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_RETRY_MS = 50;

async function tryAcquire(paths: SkillinkPaths): Promise<boolean> {
  let handle;
  try {
    handle = await open(paths.lockFile, 'wx');
  } catch (error) {
    if (isNodeError(error) && error.code === 'EEXIST') {
      return false;
    }

    throw new SkillinkError(
      'IO_ERROR',
      `Failed to create the home lock ${paths.lockFile}.`,
      { lockFile: paths.lockFile },
      { cause: error },
    );
  }

  try {
    await handle.writeFile(
      `${JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
      })}\n`,
      'utf8',
    );
  } finally {
    await handle.close();
  }

  return true;
}

/**
 * Read the owner pid out of a lock file.
 * Untrustworthy content (unreadable file, invalid JSON, missing or non-integer pid)
 * yields `undefined`, which makes the caller fall back to the mtime rule instead of
 * throwing on a lock file that another process may be writing right now.
 */
async function readLockPid(lockFile: string): Promise<number | undefined> {
  let raw: string;
  try {
    raw = await readFile(lockFile, 'utf8');
  } catch {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }

    const { pid } = parsed as { pid?: unknown };
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
      return undefined;
    }

    return pid;
  } catch {
    return undefined;
  }
}

/**
 * Liveness probe for the process holding the lock.
 * Only `ESRCH` proves the holder is gone. `EPERM` means the process exists but is
 * not ours to signal, and any unexpected error is treated the same way: assume the
 * holder is alive so a healthy lock is never stolen.
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ESRCH') {
      return false;
    }

    return true;
  }
}

async function isStale(paths: SkillinkPaths, staleMs: number): Promise<boolean> {
  let mtimeMs: number;
  try {
    const info = await stat(paths.lockFile);
    mtimeMs = info.mtimeMs;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }

  const pid = await readLockPid(paths.lockFile);

  // Our own pid means this process holds the lock; probing it would always report
  // "alive" and a stale lock left by a reused pid must still be reclaimable, so the
  // historical mtime rule stays in charge for that case.
  if (pid !== undefined && pid !== process.pid) {
    const alive = isProcessAlive(pid);
    // A live pid is trusted only while the lock is younger than the stale window:
    // pids are recycled, so an unrelated long-lived process must not pin a lock
    // forever. The mtime ceiling stays as the backstop for that case.
    return !alive || Date.now() - mtimeMs > staleMs;
  }

  return Date.now() - mtimeMs > staleMs;
}

/**
 * Serialize Skillink writes across processes with a home-level lock file.
 * The lock is always released, including when the task throws.
 */
export async function withHomeLock<T>(
  paths: SkillinkPaths,
  task: () => Promise<T>,
  options: HomeLockOptions = {},
): Promise<T> {
  const staleMs = options.staleMs ?? STALE_LOCK_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  const deadline = Date.now() + timeoutMs;

  await mkdir(paths.home, { recursive: true });

  for (;;) {
    if (await tryAcquire(paths)) {
      break;
    }

    if (await isStale(paths, staleMs)) {
      // Read, judge, then delete: only a lock already proven stale is touched, and a
      // lost race with another reclaimer is harmless.
      await rm(paths.lockFile, { force: true }).catch(() => undefined);
      continue;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new SkillinkError(
        'LOCK_TIMEOUT',
        `Another Skillink process is holding ${paths.lockFile}.`,
        { lockFile: paths.lockFile, timeoutMs },
      );
    }

    await delay(Math.min(retryMs, remaining));
  }

  try {
    return await task();
  } finally {
    await rm(paths.lockFile, { force: true }).catch(() => undefined);
  }
}
