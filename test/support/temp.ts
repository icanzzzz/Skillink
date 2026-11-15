import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const registered: string[] = [];

export async function tempDir(prefix = 'skillink-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  registered.push(dir);
  return dir;
}

export async function cleanupTempDirs(): Promise<void> {
  const dirs = registered.splice(0);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}
