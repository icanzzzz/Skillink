import {
  chmod,
  lstat,
  mkdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillDir, getSkillinkPaths, type SkillinkPaths } from '@skillink/shared';
import { makeSkillSource, pathExists, tempDir } from '@test-support';
import { importSkill } from './import-skill.js';
import { verifySkillIntegrity } from './skill-integrity.js';
import { readSkillFile, writeSkillFile } from './skill-store.js';

const defaultSkillMd = '---\nname: demo\ndescription: Demo skill\n---\n';
const sourceFiles = {
  'notes.txt': 'hello world',
  '.hidden': 'secret',
  'nested/data.txt': 'nested',
};

async function makeSource(
  skillMd?: string | false,
): Promise<string> {
  return makeSkillSource({
    files: sourceFiles,
    dirs: ['empty'],
    ...(skillMd === undefined ? {} : { skillMd }),
  });
}

async function makeNamedSource(folderName: string): Promise<string> {
  const root = await tempDir('skillink-skill-named-');
  const source = path.join(root, folderName);
  await mkdir(source, { recursive: true });
  await writeFile(path.join(source, 'SKILL.md'), defaultSkillMd, 'utf8');
  return source;
}

async function setupHome(): Promise<{ home: string; paths: SkillinkPaths }> {
  const home = await tempDir('skillink-skill-home-');
  return { home, paths: getSkillinkPaths(home) };
}

/** Default import arguments for the demo@1.0.0 fixture. */
function opts(sourceDir: string, home: string) {
  return { sourceDir, name: 'demo', version: '1.0.0', home };
}

describe('importSkill', () => {
  it('rejects a folder without a root SKILL.md and writes nothing', async () => {
    const source = await makeSource(false);
    const { home, paths } = await setupHome();

    await expect(importSkill(opts(source, home))).rejects.toMatchObject({ code: 'SKILL_MD_REQUIRED' });
    expect(await pathExists(paths.skillFile)).toBe(false);
    expect(await pathExists(getSkillDir(paths, 'demo', '1.0.0'))).toBe(false);
  });

  it('rejects an import that exceeds configured limits without writing content', async () => {
    const source = await makeSource();
    const { home, paths } = await setupHome();

    await expect(importSkill({ ...opts(source, home), limits: { maxFiles: 2 } })).rejects.toMatchObject(
      { code: 'IMPORT_LIMIT_EXCEEDED', details: expect.objectContaining({ maxFiles: 2 }) },
    );
    expect(await pathExists(paths.skillFile)).toBe(false);
    expect(await pathExists(getSkillDir(paths, 'demo', '1.0.0'))).toBe(false);
  });

  it('rejects skill names that collide case-insensitively', async () => {
    const source = await makeSource();
    const { home } = await setupHome();

    await importSkill({ ...opts(source, home), name: 'Demo' });
    await expect(importSkill(opts(source, home))).rejects.toMatchObject({ code: 'PACKAGE_EXISTS' });
  });

  it('copies the whole folder, records integrity, and touches no package/route state', async () => {
    const source = await makeSource();
    const { home, paths } = await setupHome();

    const result = await importSkill(opts(source, home));

    expect(result).toMatchObject({
      name: 'demo',
      version: '1.0.0',
      created: true,
      fileCount: 4,
    });
    expect(result.path).toBe(getSkillDir(paths, 'demo', '1.0.0'));
    expect(await pathExists(paths.packageFile)).toBe(false);
    expect(await pathExists(paths.routeFile)).toBe(false);

    const entry = (await readSkillFile(paths)).skills.demo?.versions['1.0.0'];
    expect(entry?.integrity).toMatch(/^sha512-/);
    expect(entry).not.toHaveProperty('source');
    await expect(readFile(path.join(result.path, 'notes.txt'), 'utf8')).resolves.toBe('hello world');
    await expect(readFile(path.join(result.path, '.hidden'), 'utf8')).resolves.toBe('secret');
    expect((await stat(path.join(result.path, 'empty'))).isDirectory()).toBe(true);
    expect((await lstat(result.path)).isDirectory()).toBe(true);
  });

  it('records frontmatter description and metadata', async () => {
    const source = await makeSkillSource({
      files: {},
      skillMd: '---\nname: pdf\ndescription: PDF tools\nmetadata:\n  author: Skillink\n  featured: true\n---\n\n# PDF tools\n',
    });
    const { home, paths } = await setupHome();

    await importSkill({ ...opts(source, home), name: 'pdf' });

    const entry = (await readSkillFile(paths)).skills.pdf;
    expect(entry?.description).toBe('PDF tools');
    expect(entry?.versions['1.0.0']?.metadata).toEqual({
      name: 'pdf',
      author: 'Skillink',
      featured: 'true',
    });
  });

  it('reuses unchanged content and backfills missing display metadata', async () => {
    const source = await makeSource();
    const { home, paths } = await setupHome();

    const first = await importSkill(opts(source, home));
    const second = await importSkill(opts(source, home));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.integrity).toBe(first.integrity);

    const skillFile = await readSkillFile(paths);
    delete skillFile.skills.demo?.description;
    await writeSkillFile(paths, skillFile);
    await importSkill(opts(source, home));
    expect((await readSkillFile(paths)).skills.demo?.description).toBe(
      'Demo skill',
    );
  });

  it('rejects re-import when the library copy was tampered with', async () => {
    const source = await makeSource();
    const { home, paths } = await setupHome();
    await importSkill(opts(source, home));
    await writeFile(
      path.join(getSkillDir(paths, 'demo', '1.0.0'), 'notes.txt'),
      'tampered',
      'utf8',
    );

    await expect(importSkill(opts(source, home))).rejects.toMatchObject({ code: 'SKILL_INTEGRITY_MISMATCH' });
  });

  it('preserves directory modes so imported content matches its integrity', async () => {
    const source = await makeSource();
    const nested = path.join(source, 'nested');
    await chmod(nested, 0o555);
    const { home, paths } = await setupHome();

    try {
      await importSkill(opts(source, home));
      const expected = (await readSkillFile(paths)).skills.demo?.versions['1.0.0'];
      expect(expected).toBeDefined();
      await expect(verifySkillIntegrity(paths, 'demo', '1.0.0', expected!)).resolves.toMatchObject({ ok: true });
    } finally {
      await chmod(nested, 0o755).catch(() => undefined);
    }
  });

  interface ReuseFailureCase {
    label: string;
    damage: (paths: SkillinkPaths) => Promise<void>;
    code: string;
  }

  const reuseFailures: ReuseFailureCase[] = [
    {
      label: 'missing content',
      damage: (paths) =>
        rm(getSkillDir(paths, 'demo', '1.0.0'), { recursive: true, force: true }),
      code: 'VERSION_NOT_FOUND',
    },
    {
      label: 'missing SKILL.md',
      damage: (paths) =>
        rm(path.join(getSkillDir(paths, 'demo', '1.0.0'), 'SKILL.md')),
      code: 'SKILL_MD_MISSING',
    },
  ];

  it.each(reuseFailures)(
    'rejects reuse when the library copy has $label',
    async ({ damage, code }) => {
      const source = await makeSource();
      const { home, paths } = await setupHome();
      await importSkill(opts(source, home));
      await damage(paths);

      await expect(importSkill(opts(source, home))).rejects.toMatchObject({
        code,
      });
    },
  );

  it('rejects a different content snapshot under the same version', async () => {
    const source = await makeSource();
    const { home } = await setupHome();
    await importSkill(opts(source, home));
    await writeFile(path.join(source, 'notes.txt'), 'changed', 'utf8');

    await expect(importSkill(opts(source, home))).rejects.toMatchObject({
      code: 'PACKAGE_EXISTS',
      details: expect.objectContaining({ name: 'demo', version: '1.0.0' }),
    });
  });

  interface FolderNameCase {
    label: string;
    folder: string;
    input?: { name?: string; version?: string };
    assert: (result: Awaited<ReturnType<typeof importSkill>>) => void;
  }

  const folderNameCases: FolderNameCase[] = [
    {
      label: 'name@version folder',
      folder: 'demo@1.2.0',
      assert: (result) =>
        expect(result).toMatchObject({
          name: 'demo',
          version: '1.2.0',
          created: true,
        }),
    },
    {
      label: 'explicit overrides',
      folder: 'demo@1.2.0',
      input: { name: 'pdf', version: '2.0.0' },
      assert: (result) =>
        expect(result).toMatchObject({ name: 'pdf', version: '2.0.0' }),
    },
    {
      label: 'name-only folder with auto version',
      folder: 'demo',
      assert: (result) => {
        expect(result.name).toBe('demo');
        expect(result.version).toMatch(/^1\.0\.0\+[0-9a-f]{8}$/);
      },
    },
    {
      label: 'version-only folder with supplied name',
      folder: '@1.2.0',
      input: { name: 'demo' },
      assert: (result) =>
        expect(result).toMatchObject({ name: 'demo', version: '1.2.0' }),
    },
  ];

  it.each(folderNameCases)(
    'derives name and version from a $label',
    async ({ folder, input, assert }) => {
      const source = await makeNamedSource(folder);
      const { home } = await setupHome();

      assert(await importSkill({ sourceDir: source, home, ...input }));
    },
  );

  it('expands environment variables in the source path', async () => {
    const source = await makeSource();
    const { home, paths } = await setupHome();
    const previous = process.env.SKILLINK_IMPORT_TEST;
    process.env.SKILLINK_IMPORT_TEST = source;
    try {
      const result = await importSkill({
        sourceDir: '%SKILLINK_IMPORT_TEST%',
        name: 'demo',
        version: '1.0.0',
        home,
      });

      expect(result.path).toBe(getSkillDir(paths, 'demo', '1.0.0'));
    } finally {
      if (previous === undefined) delete process.env.SKILLINK_IMPORT_TEST;
      else process.env.SKILLINK_IMPORT_TEST = previous;
    }
  });

  it('rejects directory links inside the source folder with their path', async () => {
    const source = await makeSource();
    const target = await tempDir('skillink-skill-symlink-target-');
    const linkPath = path.join(source, 'linked');
    await symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    const { home } = await setupHome();

    await expect(importSkill(opts(source, home))).rejects.toMatchObject({
      code: 'UNSAFE_PATH',
      details: { path: linkPath, relativePath: 'linked' },
    });
  });
});
