import { cp, lstat, mkdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkillDir, getSkillinkPaths, type SkillinkPaths, type TargetRoute } from '@skillink/shared';
import { makeSkillSource, tempDir } from '@test-support';
import { apply } from './apply.js';
import { importSkill } from './import-skill.js';
import { createDirectoryLink } from './links.js';
import { computePackageIntegrity } from './package-graph.js';
import { createPackageVersion, readPackageFile } from './package-store.js';
import { addRouteEntry, readRouteFile, writeRouteFile } from './route.js';
import { addTarget } from './target.js';

type TargetMode = TargetRoute['mode'];
type LinkKind = 'create-link' | 'create-copy';

const SKILLS = [['pdf', '1.0.0'], ['pdf', '1.1.0'], ['review', '1.0.0'], ['docs', '1.0.0']] as const;
const MODES: TargetMode[] = ['link', 'copy'];

interface SeedPackage {
  name: string;
  version: string;
  skills: Record<string, string>;
  packages?: Record<string, string>;
}

const PACKAGES: SeedPackage[] = [
  { name: 'pdf-pack', version: '1.0.0', skills: { pdf: '1.0.0' } },
  { name: 'pdf-pack', version: '1.1.0', skills: { pdf: '1.1.0' } },
  { name: 'pdf-new', version: '1.0.0', skills: { pdf: '1.1.0' } },
  { name: 'pdf-old', version: '1.0.0', skills: { pdf: '1.0.0' } },
  { name: 'combo', version: '1.0.0', skills: { pdf: '1.0.0', review: '1.0.0' } },
  { name: 'base', version: '1.0.0', skills: { review: '1.0.0' } },
  { name: 'docs-pack', version: '1.0.0', skills: { docs: '1.0.0', review: '1.0.0' } },
  { name: 'same', version: '1.0.0', skills: { pdf: '1.0.0' } },
  { name: 'frontend', version: '1.0.0', packages: { base: '1.0.0' }, skills: { pdf: '1.0.0' } },
];

interface MatrixRow {
  title: string;
  entries: Array<{ name: string; requested: string }>;
  expected: Record<string, string>;
  creates?: Record<string, number>;
}

const MATRIX: MatrixRow[] = [
  { title: 'pdf-pack resolves pdf 1.0.0', entries: [{ name: 'pdf-pack', requested: '1.0.0' }], expected: { pdf: '1.0.0' } },
  { title: 'pdf-pack resolves pdf 1.1.0', entries: [{ name: 'pdf-pack', requested: '1.1.0' }], expected: { pdf: '1.1.0' } },
  { title: 'pdf-new pins pdf 1.1.0', entries: [{ name: 'pdf-new', requested: '1.0.0' }], expected: { pdf: '1.1.0' } },
  { title: 'pdf-old pins pdf 1.0.0', entries: [{ name: 'pdf-old', requested: '1.0.0' }], expected: { pdf: '1.0.0' } },
  { title: 'combo projects every skill in the composition', entries: [{ name: 'combo', requested: '1.0.0' }], expected: { pdf: '1.0.0', review: '1.0.0' } },
  { title: 'base projects the shared review skill', entries: [{ name: 'base', requested: '1.0.0' }], expected: { review: '1.0.0' } },
  { title: 'docs-pack projects docs and review', entries: [{ name: 'docs-pack', requested: '1.0.0' }], expected: { docs: '1.0.0', review: '1.0.0' } },
  { title: 'same projects pdf 1.0.0', entries: [{ name: 'same', requested: '1.0.0' }], expected: { pdf: '1.0.0' } },
  { title: 'frontend projects through its nested base package', entries: [{ name: 'frontend', requested: '1.0.0' }], expected: { pdf: '1.0.0', review: '1.0.0' } },
  { title: 'deduplicates one skill version required by two packages', entries: [{ name: 'pdf-pack', requested: '1.0.0' }, { name: 'same', requested: '1.0.0' }], expected: { pdf: '1.0.0' }, creates: { pdf: 1 } },
];

async function setup(): Promise<{ paths: SkillinkPaths; targetPath: string }> {
  const root = await tempDir('skillink-apply-');
  const targetPath = path.join(root, 'project', 'skills');
  await mkdir(targetPath, { recursive: true });
  const paths = getSkillinkPaths(path.join(root, 'home'));

  for (const [name, version] of SKILLS) {
    const source = await makeSkillSource({
      skillMd: `# ${name} ${version}`,
      files: { 'content.txt': `${name}@${version}` },
      prefix: `skillink-apply-source-${name}-${version}-`,
    });
    await importSkill({ sourceDir: source, name, version, home: paths.home });
  }
  for (const entry of PACKAGES) {
    await createPackageVersion({
      paths,
      name: entry.name,
      version: entry.version,
      skills: entry.skills,
      packages: entry.packages ?? {},
    });
  }
  await addTarget({ paths, id: 'project-a', path: targetPath, mode: 'link' });
  return { paths, targetPath };
}

async function linkTarget(linkPath: string): Promise<string> {
  return path.resolve(path.dirname(linkPath), await readlink(linkPath));
}

function kindOf(mode: TargetMode): LinkKind {
  return mode === 'link' ? 'create-link' : 'create-copy';
}

async function setTargetMode(paths: SkillinkPaths, mode: TargetMode): Promise<void> {
  const route = await readRouteFile(paths);
  route.targets.find((target) => target.id === 'project-a')!.mode = mode;
  await writeRouteFile(paths, route);
}

async function addPdfPack(paths: SkillinkPaths, requested = '1.0.0') {
  await addRouteEntry({ paths, targetId: 'project-a', name: 'pdf-pack', requested });
}

async function addCombo(paths: SkillinkPaths) {
  await addRouteEntry({ paths, targetId: 'project-a', name: 'combo', requested: '1.0.0' });
}

async function rejectsMissing(targetPath: string, name: string): Promise<void> {
  await expect(lstat(path.join(targetPath, name))).rejects.toMatchObject({ code: 'ENOENT' });
}

describe('apply', () => {
  it.each(MATRIX)('projects $title', async (row) => {
    const { paths, targetPath } = await setup();
    for (const entry of row.entries) {
      await addRouteEntry({ paths, targetId: 'project-a', ...entry });
    }

    const report = await apply({ paths });

    expect(report.ok).toBe(true);
    for (const [name, version] of Object.entries(row.expected)) {
      const destination = path.join(targetPath, name);
      expect((await lstat(destination)).isSymbolicLink()).toBe(true);
      expect(await linkTarget(destination)).toBe(getSkillDir(paths, name, version));
    }
    for (const [name, count] of Object.entries(row.creates ?? {})) {
      const creates = report.operations.filter(
        (operation) => operation.kind === 'create-link' && operation.name === name,
      );
      expect(creates).toHaveLength(count);
    }
    for (const entry of row.entries) {
      await rejectsMissing(targetPath, entry.name);
    }
  });

  it('rejects different versions of the same skill without changing the target', async () => {
    const { paths, targetPath } = await setup();
    const packageFile = await readPackageFile(paths);
    const route = await readRouteFile(paths);
    const target = route.targets[0]!;
    for (const name of ['pdf-new', 'pdf-old']) {
      target.packages[name] = {
        requested: '1.0.0',
        resolved: '1.0.0',
        integrity: computePackageIntegrity(packageFile, [{ name, version: '1.0.0' }]),
        enabled: true,
      };
    }
    await writeRouteFile(paths, route);

    await expect(apply({ paths })).rejects.toMatchObject({ code: 'SKILL_VERSION_CONFLICT' });
    await rejectsMissing(targetPath, 'pdf');
  });

  it.each(MODES)('does not write the target on a dry run (%s mode)', async (mode) => {
    const { paths, targetPath } = await setup();
    await addCombo(paths);
    if (mode === 'copy') {
      await setTargetMode(paths, mode);
    }

    const report = await apply({ paths, dryRun: true });

    const kind = kindOf(mode);
    expect(report.dryRun).toBe(true);
    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind, name: 'pdf' }),
        expect.objectContaining({ kind, name: 'review' }),
      ]),
    );
    await rejectsMissing(targetPath, 'pdf');
    await rejectsMissing(targetPath, 'review');
  });

  it('does not delete a real directory on dry-run', async () => {
    const { paths, targetPath } = await setup();
    const destination = path.join(targetPath, 'pdf');
    await mkdir(destination);
    await writeFile(path.join(destination, 'keep.txt'), 'keep', 'utf8');
    await addPdfPack(paths);

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'replace-link', name: 'pdf' })]),
    );
    expect((await lstat(destination)).isDirectory()).toBe(true);
    await expect(readFile(path.join(destination, 'keep.txt'), 'utf8')).resolves.toBe('keep');
  });

  it('projects a copy target as real directories', async () => {
    const { paths, targetPath } = await setup();
    await addCombo(paths);
    await setTargetMode(paths, 'copy');

    const report = await apply({ paths });

    expect(report.ok).toBe(true);
    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'create-copy', name: 'pdf' }),
        expect.objectContaining({ kind: 'create-copy', name: 'review' }),
      ]),
    );
    const destination = path.join(targetPath, 'pdf');
    expect((await lstat(destination)).isDirectory()).toBe(true);
    expect((await lstat(destination)).isSymbolicLink()).toBe(false);
    await expect(readFile(path.join(destination, 'content.txt'), 'utf8')).resolves.toBe('pdf@1.0.0');
  });

  it.each(MODES)('skips entries that already match the skill (%s mode)', async (mode) => {
    const { paths, targetPath } = await setup();
    await addCombo(paths);
    if (mode === 'copy') {
      await setTargetMode(paths, mode);
    }
    await apply({ paths });

    const report = await apply({ paths });

    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'skip', name: 'pdf' }),
        expect.objectContaining({ kind: 'skip', name: 'review' }),
      ]),
    );
    expect(report.operations.filter((operation) => operation.kind === kindOf(mode))).toHaveLength(0);
    const destination = path.join(targetPath, 'pdf');
    expect((await lstat(destination)).isSymbolicLink()).toBe(mode === 'link');
    expect((await lstat(destination)).isDirectory()).toBe(mode === 'copy');
  });

  it('replaces a modified copy and removes extra files', async () => {
    const { paths, targetPath } = await setup();
    await addPdfPack(paths);
    await setTargetMode(paths, 'copy');
    await apply({ paths });
    const destination = path.join(targetPath, 'pdf');
    await writeFile(path.join(destination, 'content.txt'), 'changed', 'utf8');
    await writeFile(path.join(destination, 'extra.txt'), 'extra', 'utf8');

    const report = await apply({ paths });

    expect(report.operations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'replace-copy', name: 'pdf' })]),
    );
    await expect(readFile(path.join(destination, 'content.txt'), 'utf8')).resolves.toBe('pdf@1.0.0');
    await rejectsMissing(destination, 'extra.txt');
  });

  interface OccupiedRow {
    title: string;
    occupied: 'directory' | 'file' | 'link';
    mode: TargetMode;
    expectedKind: 'replace-link' | 'replace-copy';
  }

  it.each([
    { title: 'a real directory', occupied: 'directory', mode: 'link', expectedKind: 'replace-link' },
    { title: 'a regular file', occupied: 'file', mode: 'link', expectedKind: 'replace-link' },
    { title: 'a link in copy mode', occupied: 'link', mode: 'copy', expectedKind: 'replace-copy' },
  ] as OccupiedRow[])('replaces $title already present at the destination', async (row) => {
    const { paths, targetPath } = await setup();
    const destination = path.join(targetPath, 'pdf');
    if (row.occupied === 'directory') {
      await mkdir(destination);
      await writeFile(path.join(destination, 'keep.txt'), 'keep', 'utf8');
    } else if (row.occupied === 'file') {
      await writeFile(destination, 'not a skill', 'utf8');
    } else {
      await createDirectoryLink(getSkillDir(paths, 'pdf', '1.0.0'), destination);
    }
    await addPdfPack(paths);
    if (row.mode === 'copy') {
      await setTargetMode(paths, row.mode);
    }

    const report = await apply({ paths });

    expect(report.operations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: row.expectedKind, name: 'pdf' })]),
    );
    if (row.expectedKind === 'replace-copy') {
      expect((await lstat(destination)).isDirectory()).toBe(true);
      expect((await lstat(destination)).isSymbolicLink()).toBe(false);
    } else {
      expect((await lstat(destination)).isSymbolicLink()).toBe(true);
      expect(await linkTarget(destination)).toBe(getSkillDir(paths, 'pdf', '1.0.0'));
    }
    if (row.occupied === 'directory') {
      const replacement = report.operations.find((operation) => operation.kind === 'replace-link');
      expect(replacement).toMatchObject({ previousKind: 'directory', destructive: true });
      expect(replacement).not.toHaveProperty('previousSourcePath');
      expect(replacement).not.toHaveProperty('expected');
      await rejectsMissing(destination, 'keep.txt');
    }
  });

  it('replaces a managed skill link when the package version changes', async () => {
    const { paths, targetPath } = await setup();
    await addPdfPack(paths);
    await apply({ paths });
    await addPdfPack(paths, '1.1.0');

    const report = await apply({ paths });

    expect(report.ok).toBe(true);
    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'replace-link', name: 'pdf', version: '1.1.0' }),
      ]),
    );
    expect(await linkTarget(path.join(targetPath, 'pdf'))).toBe(getSkillDir(paths, 'pdf', '1.1.0'));
  });

  interface UnmanagedRow {
    title: string;
    external: 'identical' | 'different' | 'broken';
    expectedKind: 'skip' | 'replace-link';
  }

  it.each([
    { title: 'an unmanaged link whose content matches the skill', external: 'identical', expectedKind: 'skip' },
    { title: 'an unmanaged link whose content differs from the skill', external: 'different', expectedKind: 'replace-link' },
    { title: 'a broken link', external: 'broken', expectedKind: 'replace-link' },
  ] as UnmanagedRow[])('reconciles $title', async (row) => {
    const { paths, targetPath } = await setup();
    await addPdfPack(paths);
    const external = path.join(await tempDir('skillink-apply-external-'), 'pdf-copy');
    const destination = path.join(targetPath, 'pdf');
    if (row.external === 'broken') {
      await mkdir(external);
      await createDirectoryLink(external, destination);
      await rm(external, { recursive: true, force: true });
    } else {
      await cp(getSkillDir(paths, 'pdf', '1.0.0'), external, { recursive: true });
      if (row.external === 'different') {
        await writeFile(path.join(external, 'content.txt'), 'changed', 'utf8');
      }
      await createDirectoryLink(external, destination);
    }

    const report = await apply({ paths });

    expect(report.operations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: row.expectedKind, name: 'pdf' })]),
    );
    expect(await linkTarget(destination)).toBe(
      row.expectedKind === 'skip' ? path.resolve(external) : getSkillDir(paths, 'pdf', '1.0.0'),
    );
  });

  it('leaves entries outside the route untouched', async () => {
    const { paths, targetPath } = await setup();
    await addPdfPack(paths);
    await apply({ paths });
    const extraPath = path.join(targetPath, 'review');
    await createDirectoryLink(getSkillDir(paths, 'review', '1.0.0'), extraPath);

    const report = await apply({ paths });

    expect(report.ok).toBe(true);
    expect((await lstat(extraPath)).isSymbolicLink()).toBe(true);
    expect(await linkTarget(extraPath)).toBe(getSkillDir(paths, 'review', '1.0.0'));
  });

  it('does not create a missing target directory when validation fails', async () => {
    const { paths } = await setup();
    const missingTargetPath = path.join(paths.home, '..', 'not-created');
    await addTarget({ paths, id: 'missing-target', path: missingTargetPath, mode: 'link' });
    const route = await readRouteFile(paths);
    route.targets.find((target) => target.id === 'missing-target')!.packages = {
      broken: { requested: '1.0.0', resolved: '1.0.0', integrity: 'sha256-wrong', enabled: true },
    };
    await writeRouteFile(paths, route);

    await expect(apply({ paths })).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
    await expect(lstat(missingTargetPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not project earlier targets when a later target fails validation', async () => {
    const { paths, targetPath } = await setup();
    const secondTargetPath = path.join(await tempDir('skillink-apply-second-'), 'skills');
    await addTarget({ paths, id: 'project-b', path: secondTargetPath, mode: 'link' });
    await addRouteEntry({ paths, targetId: 'project-a', name: 'docs-pack', requested: '1.0.0' });
    await addRouteEntry({ paths, targetId: 'project-b', name: 'pdf-pack', requested: '1.0.0' });
    await rm(getSkillDir(paths, 'pdf', '1.0.0'), { recursive: true, force: true });

    await expect(apply({ paths })).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    await rejectsMissing(targetPath, 'docs');
    await expect(lstat(secondTargetPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  interface InvalidContentRow {
    title: string;
    mode: TargetMode;
    broken: 'skill-md' | 'content';
    code: 'SKILL_MD_MISSING' | 'SKILL_INTEGRITY_MISMATCH';
  }

  it.each([
    { title: 'SKILL.md missing in link mode', mode: 'link', broken: 'skill-md', code: 'SKILL_MD_MISSING' },
    { title: 'SKILL.md missing in copy mode', mode: 'copy', broken: 'skill-md', code: 'SKILL_MD_MISSING' },
    { title: 'content modified in link mode', mode: 'link', broken: 'content', code: 'SKILL_INTEGRITY_MISMATCH' },
    { title: 'content modified in copy mode', mode: 'copy', broken: 'content', code: 'SKILL_INTEGRITY_MISMATCH' },
  ] as InvalidContentRow[])('rejects $title before writing to the target', async (row) => {
    const { paths, targetPath } = await setup();
    await addPdfPack(paths);
    if (row.mode === 'copy') {
      await setTargetMode(paths, row.mode);
    }
    const skillDir = getSkillDir(paths, 'pdf', '1.0.0');
    if (row.broken === 'skill-md') {
      await rm(path.join(skillDir, 'SKILL.md'));
    } else {
      await writeFile(path.join(skillDir, 'content.txt'), 'tampered', 'utf8');
    }

    await expect(apply({ paths })).rejects.toMatchObject(
      row.code === 'SKILL_INTEGRITY_MISMATCH'
        ? { code: row.code, details: expect.objectContaining({ name: 'pdf', version: '1.0.0' }) }
        : { code: row.code },
    );
    await rejectsMissing(targetPath, 'pdf');
  });

  it('rejects unsafe skill references before writing outside the target', async () => {
    const { paths, targetPath } = await setup();
    const skillFile = {
      schemaVersion: 2,
      skills: { '../victim': { versions: { '1.0.0': { integrity: 'sha512-x', fileCount: 1, size: 1 } } } },
    };
    const packageFile = {
      schemaVersion: 2,
      packages: { frontend: { versions: { '1.0.0': { packages: {}, skills: { '../victim': '1.0.0' } } } } },
    };
    await writeFile(paths.skillFile, JSON.stringify(skillFile), 'utf8');
    await writeFile(paths.packageFile, JSON.stringify(packageFile), 'utf8');
    const route = await readRouteFile(paths);
    route.targets[0]!.packages.frontend = {
      requested: '1.0.0',
      resolved: '1.0.0',
      integrity: 'sha256-x',
      enabled: true,
    };
    await writeRouteFile(paths, route);

    await expect(apply({ paths })).rejects.toThrow();
    await expect(lstat(path.join(targetPath, '..', 'victim'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('apply destructive preview', () => {
  interface PreviewRow {
    title: string;
    requested?: string;
    previousKind: 'directory' | 'file' | 'link';
    destructive: boolean;
    arrange: (context: { paths: SkillinkPaths; destination: string }) => Promise<void>;
  }

  const PREVIEW_ROWS: PreviewRow[] = [
    {
      title: 'a real directory',
      previousKind: 'directory',
      destructive: true,
      arrange: async ({ destination }) => {
        await mkdir(destination);
        await writeFile(path.join(destination, 'notes.md'), 'hand written', 'utf8');
      },
    },
    {
      title: 'a regular file',
      previousKind: 'file',
      destructive: true,
      arrange: async ({ destination }) => {
        await writeFile(destination, 'not a skill', 'utf8');
      },
    },
    {
      title: 'a managed link',
      requested: '1.1.0',
      previousKind: 'link',
      destructive: false,
      arrange: async ({ paths, destination }) => {
        await createDirectoryLink(getSkillDir(paths, 'pdf', '1.0.0'), destination);
      },
    },
  ];

  it.each(PREVIEW_ROWS)('flags a dry-run replacement of $title as destructive=$destructive', async (row) => {
    const { paths, targetPath } = await setup();
    const destination = path.join(targetPath, 'pdf');
    await row.arrange({ paths, destination });
    await addPdfPack(paths, row.requested ?? '1.0.0');

    const report = await apply({ paths, dryRun: true });

    expect(report.dryRun).toBe(true);
    const replacement = report.operations.find((operation) => operation.name === 'pdf');
    expect(replacement).toMatchObject({
      kind: 'replace-link',
      previousKind: row.previousKind,
      destructive: row.destructive,
    });
    expect((await lstat(destination)).isSymbolicLink()).toBe(row.previousKind === 'link');
    if (row.previousKind === 'directory') {
      expect(await readFile(path.join(destination, 'notes.md'), 'utf8')).toBe('hand written');
    }
  });

  it('flags a dry-run replacement of a reproducible copy as non-destructive', async () => {
    const { paths, targetPath } = await setup();
    await setTargetMode(paths, 'copy');
    await addPdfPack(paths);
    await apply({ paths });
    await addPdfPack(paths, '1.1.0');

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'replace-copy',
          name: 'pdf',
          previousKind: 'copy',
          destructive: false,
        }),
      ]),
    );
    expect(await readFile(path.join(targetPath, 'pdf', 'content.txt'), 'utf8')).toBe('pdf@1.0.0');
  });

  it('does not treat copy mode itself as reproducible content', async () => {
    const { paths, targetPath } = await setup();
    await setTargetMode(paths, 'copy');
    const destination = path.join(targetPath, 'pdf');
    await mkdir(destination);
    await writeFile(path.join(destination, 'SKILL.md'), '# hand written', 'utf8');
    await addPdfPack(paths);

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'replace-copy',
          previousKind: 'directory',
          destructive: true,
        }),
      ]),
    );
  });

  it('reports fresh projections as non-destructive with previousKind missing', async () => {
    const { paths } = await setup();
    await addPdfPack(paths);

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual([
      expect.objectContaining({
        kind: 'create-link',
        name: 'pdf',
        previousKind: 'missing',
        destructive: false,
      }),
    ]);
  });

  it('reports a created target and its links with previousKind missing', async () => {
    const { paths } = await setup();
    const freshTargetPath = path.join(await tempDir('skillink-apply-fresh-'), 'skills');
    await addTarget({ paths, id: 'project-fresh', path: freshTargetPath, mode: 'link' });
    await addRouteEntry({ paths, targetId: 'project-fresh', name: 'pdf-pack', requested: '1.0.0' });

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'create-target',
          path: freshTargetPath,
          previousKind: 'missing',
          destructive: false,
        }),
        expect.objectContaining({
          kind: 'create-link',
          name: 'pdf',
          previousKind: 'missing',
          destructive: false,
        }),
      ]),
    );
  });

  it('keeps skip operations non-destructive and reports what they found', async () => {
    const { paths } = await setup();
    await setTargetMode(paths, 'copy');
    await addPdfPack(paths);
    await apply({ paths });

    const report = await apply({ paths, dryRun: true });

    expect(report.operations).toEqual([
      expect.objectContaining({
        kind: 'skip',
        name: 'pdf',
        previousKind: 'copy',
        destructive: false,
      }),
    ]);
  });

  it('serializes previousKind and destructive without leaking internal fields', async () => {
    const { paths, targetPath } = await setup();
    await mkdir(path.join(targetPath, 'pdf'));
    await writeFile(path.join(targetPath, 'pdf', 'notes.md'), 'hand written', 'utf8');
    await addPdfPack(paths);

    const report = await apply({ paths, dryRun: true });
    const serialized = JSON.stringify(report);
    const parsed = JSON.parse(serialized) as {
      operations: Array<Record<string, unknown>>;
    };

    expect(serialized).not.toContain('previousSourcePath');
    expect(serialized).not.toContain('"expected"');
    for (const operation of parsed.operations) {
      expect(operation).toHaveProperty('previousKind');
      expect(operation).toHaveProperty('destructive');
    }
    expect(serialized).toContain('"previousKind":"directory"');
    expect(serialized).toContain('"destructive":true');

    const replacement = report.operations.find((operation) => operation.kind === 'replace-link');
    expect(replacement).not.toHaveProperty('expected');
    expect(replacement).not.toHaveProperty('previousSourcePath');
  });
});
