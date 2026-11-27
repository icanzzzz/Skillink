import { readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { pathExists, tempDir } from '@test-support';
import { releaseFileLock, withFileLock, withHomeLock } from './git-lock.js';

interface LockContent {
  pid?: number;
  startedAt?: string;
  token?: string;
  heartbeatAt?: number;
}

async function readLock(lockFile: string): Promise<LockContent> {
  return JSON.parse(await readFile(lockFile, 'utf8')) as LockContent;
}

function uuidPattern(): RegExp {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
}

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

describe('home lock holder identity', () => {
  it('stamps a unique token on every acquisition', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const tokens: string[] = [];

    for (const name of ['first', 'second']) {
      await withHomeLock(paths, async () => {
        const lock = await readLock(paths.lockFile);
        expect(lock.pid).toBe(process.pid);
        expect(lock.token, `${name} acquisition must carry a token`).toBeDefined();
        tokens.push(lock.token ?? `${name}:missing`);
      });
    }

    expect(tokens).toHaveLength(2);
    for (const token of tokens) {
      expect(token).toMatch(uuidPattern());
    }
    expect(new Set(tokens).size, 'tokens must differ between holdings').toBe(2);
  });

  it('does not delete a lock that changed hands while the task ran', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));

    await withHomeLock(paths, async () => {
      // Simulate a takeover: another holder now owns the file (B3 scenario — the
      // reclaim raced with the task, or staleMs was configured too short).
      await writeFile(
        paths.lockFile,
        JSON.stringify({
          pid: process.ppid,
          startedAt: new Date().toISOString(),
          token: 'taken-over',
          heartbeatAt: Date.now(),
        }),
        'utf8',
      );
    });

    // The previous holder's release must be a no-op for someone else's lock.
    expect(await pathExists(paths.lockFile)).toBe(true);
    expect((await readLock(paths.lockFile)).token).toBe('taken-over');

    expect(await releaseFileLock(paths.lockFile, 'not-the-owner')).toBe(false);
    expect(await pathExists(paths.lockFile)).toBe(true);
    await rm(paths.lockFile, { force: true });
  });

  it('never reclaims a live holder whose heartbeat is fresh', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);

    // pid is alive (process.ppid) and the content heartbeat is current, while the
    // mtime is an hour old: mtime alone would steal this lock from a running
    // command, the heartbeat must win.
    await writeFile(
      paths.lockFile,
      JSON.stringify({
        pid: process.ppid,
        startedAt: hourAgo.toISOString(),
        token: 'live-holder',
        heartbeatAt: Date.now(),
      }),
      'utf8',
    );
    await utimes(paths.lockFile, hourAgo, hourAgo);

    await expect(
      withHomeLock(paths, async () => 'never', {
        staleMs: 1000,
        retryMs: 10,
        timeoutMs: 200,
      }),
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect((await readLock(paths.lockFile)).token).toBe('live-holder');
    await rm(paths.lockFile, { force: true });
  });

  it('reclaims a hung holder by renaming, and the hung holder cannot release the new lock', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));
    const stale = new Date(Date.now() - 60 * 60 * 1000);
    const evicted: { lockFile: string; movedTo: string }[] = [];

    // Live pid, but the heartbeat stopped three periods ago: the owner hangs.
    await writeFile(
      paths.lockFile,
      JSON.stringify({
        pid: process.ppid,
        startedAt: stale.toISOString(),
        token: 'hung-holder',
        heartbeatAt: stale.getTime(),
      }),
      'utf8',
    );
    await utimes(paths.lockFile, stale, stale);

    await expect(
      withHomeLock(
        paths,
        async () => {
          const mine = await readLock(paths.lockFile);
          expect(mine.token).toMatch(uuidPattern());
          expect(mine.token).not.toBe('hung-holder');
          expect(mine.pid).toBe(process.pid);

          // The hung holder waking up and releasing must not delete our lock.
          expect(await releaseFileLock(paths.lockFile, 'hung-holder')).toBe(false);
          expect(await pathExists(paths.lockFile)).toBe(true);
          return 'ran';
        },
        {
          staleMs: 1000,
          retryMs: 10,
          timeoutMs: 3000,
          onStaleEvicted: (details) => evicted.push(details),
        },
      ),
    ).resolves.toBe('ran');

    // Evidence that the takeover went through `rename`: exactly one displaced file
    // named `<lock>.stale.<uuid>`, cleaned up after the eviction.
    expect(evicted).toHaveLength(1);
    const lockName = path
      .basename(paths.lockFile)
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const movedTo = evicted[0]?.movedTo ?? '';
    expect(path.basename(movedTo)).toMatch(new RegExp(`^${lockName}\\.stale\\.[0-9a-f-]{36}$`));
    expect(await pathExists(movedTo)).toBe(false);
    expect(await pathExists(paths.lockFile)).toBe(false);
    expect(await readdir(paths.home)).toEqual([]);
  });

  it('refreshes the heartbeat while a long task runs', async () => {
    const paths = getSkillinkPaths(await tempDir('skillink-lock-'));

    const beats = await withHomeLock(
      paths,
      async () => {
        const before = await stat(paths.lockFile);
        const firstBeat = (await readLock(paths.lockFile)).heartbeatAt ?? 0;
        await delay(450);
        const after = await stat(paths.lockFile);
        const lastBeat = (await readLock(paths.lockFile)).heartbeatAt ?? 0;
        return { before: before.mtimeMs, after: after.mtimeMs, firstBeat, lastBeat };
      },
      { heartbeatMs: 100, staleMs: 300 },
    );

    // A long command keeps proving it is alive: the reclaim window never expires
    // under a holder that is still working.
    expect(beats.after).toBeGreaterThan(beats.before);
    expect(beats.lastBeat).toBeGreaterThan(beats.firstBeat);
  });

  it('creates the lock directory and serializes an arbitrary lock file', async () => {
    const home = await tempDir('skillink-lock-');
    const lockFile = path.join(home, 'config', 'control-planes.json.lock');
    let active = 0;
    let maxActive = 0;

    const task = async (): Promise<void> => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await delay(60);
      active -= 1;
    };

    // The registry lock (control-planes.json.lock) is not inside a control-plane
    // home, so the primitive has to create its directory itself.
    await Promise.all([
      withFileLock(lockFile, task, { retryMs: 10 }),
      withFileLock(lockFile, task, { retryMs: 10 }),
    ]);

    expect(maxActive).toBe(1);
    expect(await pathExists(lockFile)).toBe(false);
  });
});
