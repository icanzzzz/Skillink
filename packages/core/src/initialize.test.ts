import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { ensureHome } from './initialize.js';

describe('ensureHome', () => {
  it('creates missing control files without rewriting existing files', async () => {
    const paths = getSkillinkPaths(await tempDir());

    await ensureHome(paths);
    const before = await readFile(paths.routeFile, 'utf8');
    await ensureHome(paths);

    expect(await readFile(paths.routeFile, 'utf8')).toBe(before);
  });

  it('refuses a v1 home until init or migrate runs', async () => {
    const paths = getSkillinkPaths(await tempDir());
    await writeFile(paths.skillsFile, '{"schemaVersion":1,"packages":{}}');

    await expect(ensureHome(paths)).rejects.toMatchObject({ code: 'IO_ERROR' });
  });
});
