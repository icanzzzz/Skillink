import { chmod, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { tempDir } from '@test-support';
import { readJsonFile, writeJsonAtomic } from './json-store.js';

const NEW_CONTENT = '{\n  "schemaVersion": 1,\n  "value": "new"\n}\n';

async function leftovers(directory: string): Promise<string[]> {
  const entries = await readdir(directory);
  return entries.filter(
    (name) => name.endsWith('.tmp') || name.endsWith('.bak'),
  );
}

const TestSchema = z.object({
  schemaVersion: z.literal(1),
  value: z.string(),
});

const fallback = { schemaVersion: 1 as const, value: 'fallback' };

describe('atomic JSON store', () => {
  it('writes stable JSON atomically and creates parent directories', async () => {
    const file = path.join(await tempDir(), 'nested', 'data.json');

    await writeJsonAtomic(file, { value: 'hello', schemaVersion: 1 }, TestSchema);

    expect(await readFile(file, 'utf8')).toBe(
      '{\n  "schemaVersion": 1,\n  "value": "hello"\n}\n',
    );
  });

  it('reads an existing file and falls back when the file does not exist', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'data.json');
    await writeJsonAtomic(file, { schemaVersion: 1, value: 'hello' }, TestSchema);

    await expect(readJsonFile(file, TestSchema, fallback)).resolves.toEqual({
      schemaVersion: 1,
      value: 'hello',
    });
    await expect(
      readJsonFile(path.join(dir, 'missing.json'), TestSchema, fallback),
    ).resolves.toEqual({ schemaVersion: 1, value: 'fallback' });
  });

  it('rejects invalid values before writing', async () => {
    const file = path.join(await tempDir(), 'data.json');

    await expect(
      writeJsonAtomic(file, { schemaVersion: 1, value: 42 }, TestSchema as never),
    ).rejects.toThrow();
  });

  it('wraps schema-invalid JSON in an IO_ERROR', async () => {
    const file = path.join(await tempDir(), 'data.json');
    await writeFile(file, JSON.stringify({ n: 'x' }), 'utf8');

    await expect(
      readJsonFile(file, z.object({ n: z.number() }), { n: 0 }),
    ).rejects.toMatchObject({
      code: 'IO_ERROR',
      details: { filePath: file },
    });
  });

  it('leaves no temp or backup files behind for a new target', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'data.json');

    await writeJsonAtomic(file, { schemaVersion: 1, value: 'new' }, TestSchema);

    expect(await readFile(file, 'utf8')).toBe(NEW_CONTENT);
    expect(await leftovers(dir)).toEqual([]);
  });

  it('overwrites an existing target without leaving temp or backup files', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'data.json');
    await writeJsonAtomic(file, { schemaVersion: 1, value: 'old' }, TestSchema);

    await writeJsonAtomic(file, { schemaVersion: 1, value: 'new' }, TestSchema);

    expect(await readFile(file, 'utf8')).toBe(NEW_CONTENT);
    await expect(readJsonFile(file, TestSchema, fallback)).resolves.toEqual({
      schemaVersion: 1,
      value: 'new',
    });
    expect(await leftovers(dir)).toEqual([]);
  });

  it('reports the corrupt file path for non-JSON content', async () => {
    const file = path.join(await tempDir(), 'data.json');
    await writeFile(file, '{ this is not json', 'utf8');

    await expect(readJsonFile(file, TestSchema, fallback)).rejects.toMatchObject({
      code: 'IO_ERROR',
      message: `Invalid JSON in ${file}`,
      details: { filePath: file },
    });
  });

  it('wraps directory creation failures in an IO_ERROR with dirPath', async () => {
    const dir = await tempDir();
    const blocker = path.join(dir, 'blocked');
    await writeFile(blocker, 'not a directory', 'utf8');

    await expect(
      writeJsonAtomic(
        path.join(blocker, 'data.json'),
        { schemaVersion: 1, value: 'new' },
        TestSchema,
      ),
    ).rejects.toMatchObject({
      code: 'IO_ERROR',
      details: { dirPath: blocker },
    });
  });

  it('replaces a target that cannot be replaced in place, keeping no garbage', async () => {
    if (process.platform !== 'win32') {
      return; // POSIX rename() replaces read-only files, so the fallback never runs
    }

    const dir = await tempDir();
    const file = path.join(dir, 'data.json');
    await writeFile(file, JSON.stringify({ schemaVersion: 1, value: 'old' }), 'utf8');
    await chmod(file, 0o444);

    // Premise: a plain in-place replace is refused on Windows, which is exactly
    // what forces writeJsonAtomic through the move-aside fallback.
    const probe = path.join(dir, 'probe.tmp');
    await writeFile(probe, 'probe', 'utf8');
    await expect(rename(probe, file)).rejects.toMatchObject({ code: 'EPERM' });
    await rm(probe, { force: true });

    await writeJsonAtomic(file, { schemaVersion: 1, value: 'new' }, TestSchema);

    expect(await readFile(file, 'utf8')).toBe(NEW_CONTENT);
    expect(await leftovers(dir)).toEqual([]);
  });

  it('only reads the target file, never a stale backup', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'data.json');
    await writeJsonAtomic(file, { schemaVersion: 1, value: 'new' }, TestSchema);
    await writeFile(
      path.join(dir, `.data.json.${process.pid}.stale.bak`),
      '{ "schemaVersion": 1, "value": "stale" }',
      'utf8',
    );

    await expect(readJsonFile(file, TestSchema, fallback)).resolves.toEqual({
      schemaVersion: 1,
      value: 'new',
    });
  });

  it('never clobbers files that merely look like leftovers', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'data.json');
    const naiveBackup = `${file}.bak`;
    const otherBackup = path.join(dir, `.data.json.${process.pid}.old.bak`);
    await writeFile(naiveBackup, 'user data', 'utf8');
    await writeFile(otherBackup, 'older run', 'utf8');

    await writeJsonAtomic(file, { schemaVersion: 1, value: 'new' }, TestSchema);

    expect(await readFile(file, 'utf8')).toBe(NEW_CONTENT);
    expect(await readFile(naiveBackup, 'utf8')).toBe('user data');
    expect(await readFile(otherBackup, 'utf8')).toBe('older run');
  });
});
