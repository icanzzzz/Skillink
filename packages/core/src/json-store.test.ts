import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { tempDir } from '@test-support';
import { readJsonFile, writeJsonAtomic } from './json-store.js';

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
});
