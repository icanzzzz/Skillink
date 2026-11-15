import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths } from '@skillink/shared';
import { tempDir } from '@test-support';
import { readRouteConfig } from './config-store.js';

describe('config store', () => {
  it('returns an empty route when the file is missing', async () => {
    const paths = getSkillinkPaths(await tempDir());

    await expect(readRouteConfig(paths)).resolves.toEqual({
      schemaVersion: 2,
      targets: [],
    });
  });

  it('rejects invalid route JSON with IO_ERROR', async () => {
    const paths = getSkillinkPaths(await tempDir());
    await writeFile(paths.routeFile, '{', 'utf8');

    await expect(readRouteConfig(paths)).rejects.toMatchObject({
      code: 'IO_ERROR',
    });
  });
});
