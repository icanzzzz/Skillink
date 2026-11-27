import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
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

  it('creates nothing with { create: false } on a missing home', async () => {
    const home = path.join(await tempDir(), 'home');
    const paths = getSkillinkPaths(home);

    await expect(ensureHome(paths, { create: false })).resolves.toBeUndefined();

    await expect(readdir(home)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps the v1 guard with { create: false } and writes nothing', async () => {
    const paths = getSkillinkPaths(await tempDir());
    await writeFile(paths.skillsFile, '{"schemaVersion":1,"packages":{}}');

    await expect(ensureHome(paths, { create: false })).rejects.toMatchObject({
      code: 'IO_ERROR',
      message:
        'Found v1 skills.json. Run "skillink init" or "skillink migrate" first.',
      details: { home: paths.home },
    });
    expect(await readdir(paths.home)).toEqual(['skills.json']);
  });
});
