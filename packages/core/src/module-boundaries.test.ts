import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'out', 'dist', 'release']);

async function listSourceFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listSourceFiles(full)));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

function importSpecifiers(source: string): string[] {
  return [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}

function isPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

function resolvesInto(file: string, specifier: string, directory: string): boolean {
  if (!specifier.startsWith('.')) return false;
  const resolved = path.resolve(path.dirname(file), specifier);
  return resolved === directory || resolved.startsWith(`${directory}${path.sep}`);
}

function relative(file: string): string {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

type Rule = [name: string, matches: (specifier: string, file: string) => boolean];

const packageRule = (name: string, pkg: string): Rule => [name, (specifier) => isPackage(specifier, pkg)];
const nodeRule = (name: string): Rule => [name, (specifier) => specifier.startsWith('node:')];
const dirRule = (name: string, directory: string): Rule => [
  name,
  (specifier, file) => resolvesInto(file, specifier, path.join(repoRoot, directory)),
];

async function directFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name)).map((entry) => path.join(dir, entry.name));
}

async function findViolations(scope: string, rules: Rule[], recursive = true): Promise<string[]> {
  const root = path.join(repoRoot, scope);
  const violations: string[] = [];
  for (const file of recursive ? await listSourceFiles(root) : await directFiles(root)) {
    for (const specifier of importSpecifiers(await readFile(file, 'utf8'))) {
      for (const [rule, matches] of rules) {
        if (matches(specifier, file)) violations.push(`${relative(file)}: ${specifier} (${rule})`);
      }
    }
  }
  return violations;
}

interface Layer {
  name: string;
  scopes: string[];
  rules: Rule[];
  recursive?: boolean;
}

const LAYERS: Layer[] = [
  { name: 'desktop main and preload free of core', scopes: ['apps/desktop/src/main', 'apps/desktop/src/preload'], rules: [packageRule('desktop-core', '@skillink/core')] },
  { name: 'core free of CLI, Electron, and React', scopes: ['packages/core/src'], rules: [packageRule('core-cli', '@skillink/cli'), packageRule('core-desktop', '@skillink/desktop'), packageRule('core-electron', 'electron'), packageRule('core-react', 'react'), packageRule('core-react', 'react-dom')] },
  { name: 'shared free of application packages', scopes: ['packages/shared/src'], rules: [packageRule('shared-core', '@skillink/core'), packageRule('shared-cli', '@skillink/cli'), packageRule('shared-desktop', '@skillink/desktop')] },
  { name: 'CLI free of Electron and React', scopes: ['apps/cli/src'], rules: [packageRule('cli-electron', 'electron'), packageRule('cli-react', 'react'), packageRule('cli-react', 'react-dom')] },
  { name: 'renderer free of Node, Electron, core, and privileged entries', scopes: ['apps/desktop/src/renderer'], rules: [packageRule('renderer-core', '@skillink/core'), packageRule('renderer-electron', 'electron'), nodeRule('renderer-node'), dirRule('renderer-main', 'apps/desktop/src/main'), dirRule('renderer-preload', 'apps/desktop/src/preload')] },
  { name: 'desktop shared modules free of platform-only imports', scopes: ['apps/desktop/src'], recursive: false, rules: [packageRule('desktop-core', '@skillink/core'), packageRule('desktop-electron', 'electron'), nodeRule('desktop-node')] },
];

describe('module boundaries', () => {
  it.each(LAYERS)('keeps $name', async ({ scopes, rules, recursive }) => {
    const violations: string[] = [];
    for (const scope of scopes) violations.push(...(await findViolations(scope, rules, recursive ?? true)));
    expect(violations).toEqual([]);
  });

  it('detects renderer imports that escape into main or preload', () => {
    const rendererFile = path.join(repoRoot, 'apps/desktop/src/renderer/src/example.tsx');
    const mainDir = path.join(repoRoot, 'apps/desktop/src/main');
    const preloadDir = path.join(repoRoot, 'apps/desktop/src/preload');
    expect(resolvesInto(rendererFile, '../../main/ipc.js', mainDir)).toBe(true);
    expect(resolvesInto(rendererFile, '../../preload/index.js', preloadDir)).toBe(true);
    expect(resolvesInto(rendererFile, './local.js', mainDir)).toBe(false);
  });

  it('declares every workspace cross-package import', async () => {
    const violations: string[] = [];
    for (const workspace of ['apps/cli', 'apps/desktop', 'packages/core', 'packages/shared']) {
      const manifest = JSON.parse(await readFile(path.join(repoRoot, workspace, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
      const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);
      for (const file of await listSourceFiles(path.join(repoRoot, workspace, 'src'))) {
        for (const specifier of importSpecifiers(await readFile(file, 'utf8'))) {
          if (!specifier.startsWith('@skillink/')) continue;
          if (!declared.has(specifier.split('/').slice(0, 2).join('/'))) violations.push(`${relative(file)}: ${specifier} (undeclared)`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
