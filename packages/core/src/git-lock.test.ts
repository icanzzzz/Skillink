import { readFile, utimes, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { pathExists, tempDir } from '@test-support';
import { withHomeLock } from './git-lock.js';

describe('home lock', () => {
  it('runs the task and releases the lock', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const order: string[] = [];

    const result = await withHomeLock(paths, async () => {
      order.push('task');
      expect(await pathExists(paths.lockFile)).toBe(true);
      const lock = JSON.parse(await readFile(paths.lockFile, 'utf8')) as {
        pid: number;
        startedAt: string;
      };
      expect(lock.pid).toBe(process.pid);
      expect(Date.parse(lock.startedAt)).not.toBeNaN();
      return 'done';
    });

    expect(result).toBe('done');
    expect(order).toEqual(['task']);
    expect(await pathExists(paths.lockFile)).toBe(false);
  });

  it('serializes concurrent writers', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const runs: string[] = [];
    let active = 0;
    let maxActive = 0;

    const task = (name: string) => async () => {
      runs.push(name);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 80));
      active -= 1;
    };

    await Promise.all([
      withHomeLock(paths, task('first'), {
        retryMs: 10,
        timeoutMs: 5000,
      }),
      withHomeLock(paths, task('second'), {
        retryMs: 10,
        timeoutMs: 5000,
      }),
    ]);

    expect(maxActive).toBe(1);
    expect(runs.sort()).toEqual(['first', 'second']);
  });

  it('clears stale locks, times out on a held lock, and releases after failures', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    await writeFile(
      paths.lockFile,
      JSON.stringify({ pid: 999999, startedAt: '2020-01-01T00:00:00.000Z' }),
      'utf8',
    );
    const old = new Date(Date.now() - 60 * 60 * 1000);
    await utimes(paths.lockFile, old, old);

    await expect(
      withHomeLock(paths, async () => 'ran', {
        staleMs: 1000,
        retryMs: 10,
        timeoutMs: 5000,
      }),
    ).resolves.toBe('ran');
    expect(await pathExists(paths.lockFile)).toBe(false);

    await withHomeLock(paths, async () => {
      await expect(
        withHomeLock(paths, async () => 'never', {
          staleMs: 60_000,
          retryMs: 10,
          timeoutMs: 100,
        }),
      ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    });

    await expect(
      withHomeLock(paths, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await pathExists(paths.lockFile)).toBe(false);
  });

  it('reclaims a fresh lock whose owner process is gone', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));

    // 999999 is deliberately far above the pid range of a normal dev or CI machine, so
    // `process.kill(999999, 0)` reports ESRCH. Probe it first: if that pid ever is alive
    // the test should fail here with a clear reason instead of hanging out the timeout.
    const deadPid = 999999;
    const isGone = (() => {
      try {
        process.kill(deadPid, 0);
        return false;
      } catch {
        return true;
      }
    })();
    expect(isGone, `pid ${deadPid} must not be running for this test`).toBe(true);

    await writeFile(
      paths.lockFile,
      JSON.stringify({ pid: deadPid, startedAt: new Date().toISOString() }),
      'utf8',
    );

    // Regression: with mtime-only staleness this waited out the 5 s acquire timeout
    // and threw LOCK_TIMEOUT even though the file had just been written.
    const startedAt = Date.now();
    await expect(withHomeLock(paths, async () => 'ran')).resolves.toBe('ran');
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(await pathExists(paths.lockFile)).toBe(false);
  });

  it('keeps waiting on a lock owned by this process', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    await writeFile(
      paths.lockFile,
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
      'utf8',
    );

    // Same process (re-entrant case): unchanged behaviour is to time out, not hang
    // and not reclaim a lock whose owner is still alive.
    await expect(
      withHomeLock(paths, async () => 'never', { retryMs: 10, timeoutMs: 150 }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect(await pathExists(paths.lockFile)).toBe(true);
  });

  it('reclaims an old lock whose pid was recycled by a live process', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));

    // pid recycling: the recorded owner is dead, but that pid now belongs to an
    // unrelated live process. process.ppid is guaranteed to be running here.
    expect(() => process.kill(process.ppid, 0)).not.toThrow();
    await writeFile(
      paths.lockFile,
      JSON.stringify({ pid: process.ppid, startedAt: '2020-01-01T00:00:00.000Z' }),
      'utf8',
    );
    const old = new Date(Date.now() - 60 * 60 * 1000);
    await utimes(paths.lockFile, old, old);

    // A live but unrelated holder must not pin the lock past the mtime ceiling.
    await expect(
      withHomeLock(paths, async () => 'ran', { retryMs: 10, timeoutMs: 1000, staleMs: 1000 }),
    ).resolves.toBe('ran');
    expect(await pathExists(paths.lockFile)).toBe(false);
  });

  it('treats unparsable or pid-less lock content as untrusted and uses mtime', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const old = new Date(Date.now() - 60 * 60 * 1000);

    await writeFile(paths.lockFile, 'not-json{', 'utf8');
    await utimes(paths.lockFile, old, old);
    await expect(
      withHomeLock(paths, async () => 'ran', { staleMs: 1000 }),
    ).resolves.toBe('ran');
    expect(await pathExists(paths.lockFile)).toBe(false);

    await writeFile(paths.lockFile, JSON.stringify({ startedAt: old.toISOString() }), 'utf8');
    await utimes(paths.lockFile, old, old);
    await expect(
      withHomeLock(paths, async () => 'ran', { staleMs: 1000 }),
    ).resolves.toBe('ran');

    // Fresh unparsable content has no owner to probe, so the mtime rule keeps it.
    await writeFile(paths.lockFile, 'not-json{', 'utf8');
    await expect(
      withHomeLock(paths, async () => 'never', { retryMs: 10, timeoutMs: 150 }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect(await pathExists(paths.lockFile)).toBe(true);
  });
});
