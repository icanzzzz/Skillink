import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getSkillDir,
  getSkillinkPaths,
  type SkillVersion,
} from '@skillink/shared';
import { makeSkillSource, tempDir } from '@test-support';
import {
  assertSkillIntegrity,
  verifySkillIntegrity,
} from './skill-integrity.js';
import { importSkill } from './import-skill.js';
import { readSkillFile } from './skill-store.js';

async function setup(): Promise<{
  paths: ReturnType<typeof getSkillinkPaths>;
  expected: SkillVersion;
}> {
  const home = path.join(await tempDir('skillink-integrity-'), 'home');
  const source = await makeSkillSource({
    skillMd: '# demo\n',
    files: { 'content.txt': 'original' },
  });
  await importSkill({ sourceDir: source, name: 'demo', version: '1.0.0', home });
  const expected = (await readSkillFile(getSkillinkPaths(home))).skills.demo
    ?.versions['1.0.0'];
  if (!expected) {
    throw new Error('expected skill version was not imported');
  }
  return { paths: getSkillinkPaths(home), expected };
}

describe('skill integrity', () => {
  it('accepts untouched content and reports changed content', async () => {
    const { paths, expected } = await setup();

    const untouched = await verifySkillIntegrity(paths, 'demo', '1.0.0', expected);

    expect(untouched.ok).toBe(true);
    expect(untouched.actual).toEqual({
      integrity: expected.integrity,
      fileCount: expected.fileCount,
      size: expected.size,
    });
    await expect(
      assertSkillIntegrity(paths, 'demo', '1.0.0', expected),
    ).resolves.toBeUndefined();

    await writeFile(
      path.join(getSkillDir(paths, 'demo', '1.0.0'), 'content.txt'),
      'tampered',
      'utf8',
    );

    const changed = await verifySkillIntegrity(paths, 'demo', '1.0.0', expected);

    expect(changed.ok).toBe(false);
    expect(changed.actual.integrity).not.toBe(expected.integrity);
    await expect(
      assertSkillIntegrity(paths, 'demo', '1.0.0', expected),
    ).rejects.toMatchObject({
      code: 'SKILL_INTEGRITY_MISMATCH',
      details: expect.objectContaining({
        name: 'demo',
        version: '1.0.0',
        expected: expected.integrity,
      }),
    });
  });

  it('reports metadata mismatches even when content hashes match', async () => {
    const { paths, expected } = await setup();

    const result = await verifySkillIntegrity(paths, 'demo', '1.0.0', {
      ...expected,
      fileCount: expected.fileCount + 1,
    });

    expect(result.ok).toBe(false);
    expect(result.actual.integrity).toBe(expected.integrity);
  });
});
