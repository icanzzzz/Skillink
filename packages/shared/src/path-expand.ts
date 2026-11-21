import os from 'node:os';
import path from 'node:path';
import { SkillinkError } from './errors.js';

export interface ExpandPathOptions {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  home?: string;
  caseInsensitiveEnv?: boolean;
}

const ENV_TOKEN = /%([^%]+)%|\$\{([^}]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;
const HOME_VARIABLE = 'HOME';

function lookupEnv(
  env: ExpandPathOptions['env'],
  name: string,
  caseInsensitive: boolean,
): string | undefined {
  if (!env) {
    return undefined;
  }

  if (!caseInsensitive) {
    return env[name];
  }

  const key = Object.keys(env).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key ? env[key] : undefined;
}

function isHomeVariable(name: string, caseInsensitive: boolean): boolean {
  return caseInsensitive
    ? name.toUpperCase() === HOME_VARIABLE
    : name === HOME_VARIABLE;
}

/**
 * `$HOME` and `${HOME}` also consult `process.env.HOME` and finally the
 * platform home directory, because Windows only exposes `USERPROFILE`
 * (already covered by `os.homedir()`). The `%HOME%` form keeps env-only
 * semantics.
 */
function resolveDollarHome(
  name: string,
  caseInsensitive: boolean,
  fallbackHome: string,
): string | undefined {
  if (!isHomeVariable(name, caseInsensitive)) {
    return undefined;
  }

  return process.env.HOME || fallbackHome;
}

function assertExpandablePath(input: string): void {
  if (input.length === 0) {
    throw new SkillinkError('INVALID_PATH', 'Path is empty.', { path: input });
  }

  if (input.includes('\0')) {
    throw new SkillinkError('INVALID_PATH', 'Path contains a NUL byte.', {
      path: input,
    });
  }
}

export function expandPath(
  input: string,
  options: ExpandPathOptions = {},
): string {
  assertExpandablePath(input);

  const home = options.home ?? os.homedir();
  let expanded = input;

  if (expanded === '~') {
    expanded = home;
  } else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(home, expanded.slice(2));
  }

  const env = options.env ?? process.env;
  const caseInsensitiveEnv =
    options.caseInsensitiveEnv ?? process.platform === 'win32';

  return expanded.replace(
    ENV_TOKEN,
    (
      match,
      percentName: string | undefined,
      bracedName: string | undefined,
      bareName: string | undefined,
    ) => {
      const name = percentName ?? bracedName ?? bareName;
      if (!name) {
        return match;
      }

      const value =
        lookupEnv(env, name, caseInsensitiveEnv) ??
        (percentName === undefined
          ? resolveDollarHome(name, caseInsensitiveEnv, home)
          : undefined);

      // Variables that cannot be resolved stay verbatim: `C:\$Recycle.Bin`
      // and `C:\work\$foo` are legal literal path segments, not errors.
      return value ?? match;
    },
  );
}
