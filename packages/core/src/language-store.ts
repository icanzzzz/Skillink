import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import {
  EN_MESSAGES,
  LOCALE_PATTERN,
  LanguagePackSchema,
  MAX_LANGUAGE_PACK_BYTES,
  SkillinkError,
  matchLocale,
  summarizeLanguagePack,
  EN_LANGUAGE_SUMMARY,
  type LanguagePack,
  type LanguagePackSummary,
  type LanguageState,
  type LocaleInstallReport,
  type MessageCatalog,
  type SettingsFile,
  type SkillinkPaths,
} from '@skillink/shared';
import { writeJsonAtomic } from './json-store.js';
import { isNodeError } from './node-error.js';
import { readSettingsFile, writeSettingsFile } from './settings-store.js';

export interface InstallLanguagePackOptions {
  sourcePath: string;
  use?: boolean;
  force?: boolean;
}

export interface LanguageStateOptions {
  env?: NodeJS.ProcessEnv;
  systemLocale?: string;
}

export interface RemoveLanguagePackResult {
  removed: string;
  current: string;
}

function invalidPack(
  message: string,
  details?: Record<string, unknown>,
  cause?: unknown,
): SkillinkError {
  return new SkillinkError(
    'LANGUAGE_PACK_INVALID',
    message,
    details,
    cause === undefined ? undefined : { cause },
  );
}

function packPath(paths: SkillinkPaths, locale: string): string {
  return path.join(paths.localesDir, `${locale.toLowerCase()}.json`);
}

export interface InvalidLanguagePack {
  /** Pack file that could not be used. */
  path: string;
  /** Why the pack was rejected (read error, bad JSON, schema mismatch). */
  reason: string;
}

export interface LanguagePackDiagnostics {
  /**
   * §4.4: a pack that exists but cannot be used falls back to `en` and must be
   * reported (path + reason), never skipped silently.
   */
  onInvalidPack?: (pack: InvalidLanguagePack) => void;
}

type PackReadResult = { pack: LanguagePack } | { reason: string };

async function readPackFile(filePath: string): Promise<PackReadResult> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    return {
      reason: `cannot read the file: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      reason: `not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  const parsed = LanguagePackSchema.safeParse(raw);
  if (!parsed.success) {
    return { reason: `does not match the language pack schema: ${parsed.error.issues[0]?.message ?? 'unknown issue'}` };
  }

  return { pack: parsed.data };
}

/** Read a pack without diagnostics; `undefined` means "unusable". */
async function readPackSafely(filePath: string): Promise<LanguagePack | undefined> {
  const result = await readPackFile(filePath);
  return 'pack' in result ? result.pack : undefined;
}

export async function listLanguagePacks(
  paths: SkillinkPaths,
  options: LanguagePackDiagnostics = {},
): Promise<LanguagePackSummary[]> {
  const packs: LanguagePackSummary[] = [{ ...EN_LANGUAGE_SUMMARY }];
  let entries;

  try {
    entries = await readdir(paths.localesDir, { withFileTypes: true });
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      return packs;
    }
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to read ${paths.localesDir}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { directory: paths.localesDir },
      { cause: error },
    );
  }

  const seen = new Set(['en']);
  const installed: LanguagePackSummary[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) {
      continue;
    }

    const filePath = path.join(paths.localesDir, entry.name);
    const result = await readPackFile(filePath);
    if (!('pack' in result)) {
      options.onInvalidPack?.({ path: filePath, reason: result.reason });
      continue;
    }

    const pack = result.pack;
    const key = pack.locale.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    installed.push(summarizeLanguagePack(pack));
  }

  installed.sort((left, right) => {
    const a = left.locale.toLowerCase();
    const b = right.locale.toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  });

  packs.push(...installed);
  return packs;
}

export async function installLanguagePack(
  paths: SkillinkPaths,
  options: InstallLanguagePackOptions,
): Promise<LocaleInstallReport> {
  let fileStat;
  try {
    fileStat = await stat(options.sourcePath);
  } catch (error) {
    throw invalidPack(
      `Failed to read language pack ${options.sourcePath}.`,
      { sourcePath: options.sourcePath },
      error,
    );
  }

  if (!fileStat.isFile()) {
    throw invalidPack('Language pack must be a regular JSON file.', {
      sourcePath: options.sourcePath,
    });
  }

  if (fileStat.size > MAX_LANGUAGE_PACK_BYTES) {
    throw invalidPack(
      `Language pack exceeds the ${MAX_LANGUAGE_PACK_BYTES} byte limit.`,
      { sourcePath: options.sourcePath, size: fileStat.size },
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(options.sourcePath, 'utf8'));
  } catch (error) {
    throw invalidPack(
      `Language pack ${options.sourcePath} is not valid JSON.`,
      { sourcePath: options.sourcePath },
      error,
    );
  }

  let pack: LanguagePack;
  try {
    pack = LanguagePackSchema.parse(raw);
  } catch (error) {
    throw invalidPack(
      `Language pack ${options.sourcePath} does not match the schema.`,
      { sourcePath: options.sourcePath },
      error,
    );
  }

  if (pack.locale.toLowerCase() === 'en') {
    throw new SkillinkError(
      'LANGUAGE_PACK_BUILTIN',
      'The built-in English language pack cannot be replaced.',
      { locale: pack.locale },
    );
  }

  const target = packPath(paths, pack.locale);
  let exists = false;
  try {
    await stat(target);
    exists = true;
  } catch (error) {
    if (!isNodeError(error) || error.code !== 'ENOENT') {
      throw new SkillinkError(
        'IO_ERROR',
        `Failed to inspect ${target}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { filePath: target },
        { cause: error },
      );
    }
  }

  if (exists && !options.force) {
    throw new SkillinkError(
      'LANGUAGE_PACK_EXISTS',
      `Language pack ${pack.locale} is already installed.`,
      { locale: pack.locale },
    );
  }

  const missingKeys = Object.keys(EN_MESSAGES).filter(
    (key) => !Object.prototype.hasOwnProperty.call(pack.messages, key),
  );
  const extraKeys = Object.keys(pack.messages).filter(
    (key) => !Object.prototype.hasOwnProperty.call(EN_MESSAGES, key),
  );

  await writeJsonAtomic(target, pack, LanguagePackSchema);

  if (options.use) {
    await writeSettingsFile(paths, {
      schemaVersion: 1,
      locale: pack.locale,
    });
  }

  const state = await getLanguageState(paths);

  return {
    pack: summarizeLanguagePack(pack),
    missingKeys,
    extraKeys,
    active: state.current.toLowerCase() === pack.locale.toLowerCase(),
  };
}

export async function setActiveLocale(
  paths: SkillinkPaths,
  locale: string,
): Promise<void> {
  const requested = locale.trim();
  if (!requested) {
    throw new SkillinkError(
      'LANGUAGE_PACK_NOT_FOUND',
      'A locale is required.',
    );
  }

  if (requested.toLowerCase() === 'en') {
    await writeSettingsFile(paths, { schemaVersion: 1, locale: 'en' });
    return;
  }

  const packs = await listLanguagePacks(paths);
  const pack = packs.find(
    (candidate) =>
      !candidate.builtIn &&
      candidate.locale.toLowerCase() === requested.toLowerCase(),
  );

  if (!pack) {
    throw new SkillinkError(
      'LANGUAGE_PACK_NOT_FOUND',
      `Language pack ${requested} is not installed.`,
      {
        locale: requested,
        available: packs.map((candidate) => candidate.locale),
      },
    );
  }

  await writeSettingsFile(paths, {
    schemaVersion: 1,
    locale: pack.locale,
  });
}

export async function removeLanguagePack(
  paths: SkillinkPaths,
  locale: string,
): Promise<RemoveLanguagePackResult> {
  const requested = locale.trim();
  if (!LOCALE_PATTERN.test(requested)) {
    throw new SkillinkError(
      'LANGUAGE_PACK_NOT_FOUND',
      `Language pack ${requested || locale} is not installed.`,
      { locale: requested },
    );
  }
  if (requested.toLowerCase() === 'en') {
    throw new SkillinkError(
      'LANGUAGE_PACK_BUILTIN',
      'The built-in English language pack cannot be removed.',
      { locale: 'en' },
    );
  }

  const target = packPath(paths, requested);
  if (
    path.resolve(path.dirname(target)).toLowerCase() !==
    path.resolve(paths.localesDir).toLowerCase()
  ) {
    throw new SkillinkError(
      'LANGUAGE_PACK_NOT_FOUND',
      `Language pack ${requested} is not installed.`,
      { locale: requested },
    );
  }

  try {
    await stat(target);
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      throw new SkillinkError(
        'LANGUAGE_PACK_NOT_FOUND',
        `Language pack ${requested} is not installed.`,
        { locale: requested },
      );
    }
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to inspect ${target}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { filePath: target },
      { cause: error },
    );
  }

  const pack = await readPackSafely(target);
  const removed = pack?.locale ?? requested;
  const before = await getLanguageState(paths);
  let settings: SettingsFile | undefined;
  try {
    settings = await readSettingsFile(paths);
  } catch {
    settings = undefined;
  }

  const isCurrent =
    before.current.toLowerCase() === requested.toLowerCase();
  const isSelected =
    settings?.locale?.toLowerCase() === requested.toLowerCase();

  try {
    await rm(target, { force: false });
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      throw new SkillinkError(
        'LANGUAGE_PACK_NOT_FOUND',
        `Language pack ${requested} is not installed.`,
        { locale: requested },
      );
    }
    throw new SkillinkError(
      'IO_ERROR',
      `Failed to remove ${target}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { filePath: target },
      { cause: error },
    );
  }

  if (isCurrent || isSelected) {
    await writeSettingsFile(paths, { schemaVersion: 1, locale: 'en' });
  }

  const after = await getLanguageState(paths);

  return { removed, current: after.current };
}

export async function getLanguageState(
  paths: SkillinkPaths,
  options: LanguageStateOptions & LanguagePackDiagnostics = {},
): Promise<LanguageState> {
  const packs = await listLanguagePacks(paths, {
    onInvalidPack: options.onInvalidPack,
  });
  const available = packs.map((pack) => pack.locale);

  let settings: SettingsFile | undefined;
  let settingsInvalid = false;
  try {
    settings = await readSettingsFile(paths);
  } catch {
    settings = undefined;
    settingsInvalid = true;
  }

  const env = options.env ?? process.env;
  const requestedEnv = env.SKILLINK_LOCALE?.trim();
  let current = 'en';

  if (requestedEnv) {
    current = matchLocale(requestedEnv, available) ?? 'en';
  } else if (settings?.locale) {
    current = matchLocale(settings.locale, available) ?? 'en';
  } else if (settingsInvalid) {
    current = 'en';
  } else {
    const systemLocale =
      options.systemLocale ??
      Intl.DateTimeFormat().resolvedOptions().locale ??
      undefined;
    if (systemLocale) {
      current = matchLocale(systemLocale, available) ?? 'en';
    }
  }

  let direction: 'ltr' | 'rtl' = 'ltr';
  let messages: MessageCatalog = EN_MESSAGES;

  if (current.toLowerCase() !== 'en') {
    const filePath = packPath(paths, current);
    const result = await readPackFile(filePath);
    if ('pack' in result) {
      const pack = result.pack;
      current = pack.locale;
      direction = pack.direction;
      messages = pack.messages;
    } else {
      // §4.4: a pack that stopped parsing must be reported before falling back.
      options.onInvalidPack?.({ path: filePath, reason: result.reason });
      current = 'en';
    }
  }

  return { current, direction, packs, messages };
}

/** Ensures the locales directory exists, matching the rest of the control plane. */
export async function ensureLocalesDir(paths: SkillinkPaths): Promise<void> {
  await mkdir(paths.localesDir, { recursive: true });
}
