import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SkillinkError } from '@skillink/shared';
import { withFsRetry } from './fs-retry.js';
import { isNodeError } from './node-error.js';

export interface JsonSchema<T> {
  parse(value: unknown): T;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(object)
        .sort()
        .map((key) => [key, sortKeys(object[key])]),
    );
  }

  return value;
}

export function stableStringify(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

export async function readJsonFile<T>(
  filePath: string,
  schema: JsonSchema<T>,
  fallback: T,
): Promise<T> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return fallback;
    }

    throw new SkillinkError(
      'IO_ERROR',
      `Failed to read ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      { filePath },
      { cause: error },
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new SkillinkError(
      'IO_ERROR',
      `Invalid JSON in ${filePath}`,
      { filePath },
      { cause: error },
    );
  }

  try {
    return schema.parse(raw);
  } catch (error) {
    throw new SkillinkError(
      'IO_ERROR',
      `Invalid data in ${filePath}`,
      { filePath },
      { cause: error },
    );
  }
}

/**
 * Error codes that mean "the target path already exists / is in the way", where
 * a plain rename cannot replace it (typical on Windows). Only these trigger the
 * move-aside fallback; the original file is never deleted.
 */
const REPLACE_FALLBACK_CODES = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY']);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function removeQuietly(targetPath: string): Promise<void> {
  await withFsRetry(() => rm(targetPath, { force: true })).catch(() => undefined);
}

export async function writeJsonAtomic<T>(
  filePath: string,
  value: T,
  schema: JsonSchema<T>,
): Promise<void> {
  const parsed = schema.parse(value);
  const text = stableStringify(parsed);
  const directory = path.dirname(filePath);
  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  );

  try {
    await withFsRetry(() => mkdir(directory, { recursive: true }));
  } catch (error) {
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to create directory ${directory}: ${errorMessage(error)}`,
      { dirPath: directory },
      { cause: error },
    );
  }

  try {
    await withFsRetry(() => writeFile(tempPath, text, 'utf8'));
  } catch (error) {
    await removeQuietly(tempPath);
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to write ${filePath}: ${errorMessage(error)}`,
      { filePath, tempPath },
      { cause: error },
    );
  }

  try {
    await withFsRetry(() => rename(tempPath, filePath));
    return;
  } catch (error) {
    if (!isNodeError(error) || !REPLACE_FALLBACK_CODES.has(error.code ?? '')) {
      await removeQuietly(tempPath);
      throw new SkillinkError(
        'IO_ERROR',
        `Failed to replace ${filePath}: ${errorMessage(error)}`,
        { filePath, tempPath },
        { cause: error },
      );
    }
  }

  // The in-place replace was refused: move the original aside first so that a
  // failed second rename can never destroy it. A random suffix avoids clashing
  // with files the user (or an older run) may have left behind.
  const backupPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.bak`,
  );

  let movedAside = false;
  try {
    await withFsRetry(() => rename(filePath, backupPath));
    movedAside = true;
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) {
      await removeQuietly(tempPath);
      throw new SkillinkError(
        'IO_ERROR',
        `Failed to replace ${filePath}: ${errorMessage(error)}`,
        {
          filePath,
          tempPath,
          backupPath,
          movedAside: false,
          restored: false,
          originalIntact: true,
        },
        { cause: error },
      );
    }
    // Nothing existed at filePath, so there is nothing to preserve.
  }

  try {
    await withFsRetry(() => rename(tempPath, filePath));
  } catch (error) {
    let restored = false;
    if (movedAside) {
      restored = await withFsRetry(() => rename(backupPath, filePath)).then(
        () => true,
        () => false,
      );
    }
    await removeQuietly(tempPath);
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to replace ${filePath}: ${errorMessage(error)}`,
      { filePath, tempPath, backupPath, movedAside, restored },
      { cause: error },
    );
  }

  if (movedAside) {
    await removeQuietly(backupPath);
  }
}
