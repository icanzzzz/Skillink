import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tempDir } from './temp.js';

export interface SkillSourceOptions {
  skillMd?: string | false;
  files?: Record<string, string>;
  dirs?: string[];
  prefix?: string;
}

const defaultSkillMd = '---\nname: demo\ndescription: Demo skill\n---\n';

export async function pathExists(target: string): Promise<boolean> {
  return stat(target)
    .then(() => true)
    .catch(() => false);
}

export async function readJson<T = Record<string, unknown>>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, 'utf8')) as T;
}

export async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2), 'utf8');
}

export async function makeSkillSource(options: SkillSourceOptions = {}): Promise<string> {
  const {
    skillMd = defaultSkillMd,
    files = { 'file.txt': 'hello' },
    dirs = [],
    prefix = 'skillink-skill-source-',
  } = options;
  const source = await tempDir(prefix);
  if (skillMd !== false) {
    await writeFile(path.join(source, 'SKILL.md'), skillMd, 'utf8');
  }
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(source, name);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, 'utf8');
  }
  for (const dir of dirs) {
    await mkdir(path.join(source, dir), { recursive: true });
  }
  return source;
}
