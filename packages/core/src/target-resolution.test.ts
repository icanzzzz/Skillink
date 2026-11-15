import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillinkPaths, type SkillinkPaths } from '@skillink/shared';
import { makeSkillSource, tempDir } from '@test-support';
import { importSkill } from './import-skill.js';
import { computePackageIntegrity } from './package-graph.js';
import { createPackageVersion, readPackageFile } from './package-store.js';
import { addRouteEntry, readRouteFile, writeRouteFile } from './route.js';
import { summarizeTargetSkills } from './target-resolution.js';
import { addTarget } from './target.js';

async function setup(): Promise<{ paths: SkillinkPaths; targetPath: string }> {
  const root = await tempDir('skillink-summary-');
  const home = path.join(root, 'home');
  const targetPath = path.join(root, 'target');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(home);
  for (const [name, skillMd] of [
    ['pdf', '# pdf 1.0.0'],
    ['review', '# review 1.0.0'],
  ]) {
    await importSkill({ sourceDir: await makeSkillSource({ skillMd }), name, version: '1.0.0', home });
  }
  await createPackageVersion({ paths, name: 'frontend', version: '1.0.0', skills: { pdf: '1.0.0', review: '1.0.0' } });
  await addTarget({ paths, id: 'project-a', path: targetPath, mode: 'link' });
  await addRouteEntry({ paths, targetId: 'project-a', name: 'frontend', requested: '1.0.0' });
  return { paths, targetPath };
}

describe('summarizeTargetSkills', () => {
  it.each([
    {
      disabled: false,
      skills: [
        { name: 'pdf', version: '1.0.0' },
        { name: 'review', version: '1.0.0' },
      ],
    },
    { disabled: true, skills: [] },
  ])('resolves the skills for a target with disabled lock: $disabled', async ({ disabled, skills }) => {
    const { paths } = await setup();
    if (disabled) {
      const route = await readRouteFile(paths);
      route.targets[0]!.packages.frontend!.enabled = false;
      await writeRouteFile(paths, route);
    }
    await expect(summarizeTargetSkills({ paths })).resolves.toEqual([{ targetId: 'project-a', skills }]);
    const [summary] = await summarizeTargetSkills({ paths });
    expect(summary?.targetId).toBe('project-a');
    expect(summary?.error).toBeUndefined();
  });

  it('reports stale route lock integrity', async () => {
    const { paths } = await setup();
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.frontend!.integrity = 'sha256-stale';
    await writeRouteFile(paths, route);
    const result = await summarizeTargetSkills({ paths });
    expect(result[0]?.skills).toEqual([]);
    expect(result[0]?.error).toContain('PACKAGE_INTEGRITY_MISMATCH');
    expect(result).toHaveLength(1);
    await addTarget({ paths, id: 'project-b', path: path.join(paths.home, '..', 'second-target') });
    const withSecond = await summarizeTargetSkills({ paths });
    expect(withSecond).toHaveLength(2);
    expect(withSecond[1]).toEqual({ targetId: 'project-b', skills: [] });
  });

  it('reports resolution errors instead of throwing', async () => {
    const { paths } = await setup();
    await importSkill({
      sourceDir: await makeSkillSource({ skillMd: '# pdf 2.0.0' }),
      name: 'pdf',
      version: '2.0.0',
      home: paths.home,
    });
    await createPackageVersion({ paths, name: 'docs', version: '1.0.0', skills: { pdf: '2.0.0' } });
    const packageFile = await readPackageFile(paths);
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.docs = {
      requested: '1.0.0',
      resolved: '1.0.0',
      integrity: computePackageIntegrity(packageFile, [{ name: 'docs', version: '1.0.0' }]),
      enabled: true,
    };
    await writeRouteFile(paths, route);
    const result = await summarizeTargetSkills({ paths });
    expect(result[0]?.skills).toEqual([]);
    expect(result[0]?.error).toMatch(/^SKILL_VERSION_CONFLICT/);
  });
});
