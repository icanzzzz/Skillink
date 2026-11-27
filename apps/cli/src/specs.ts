import { SkillinkError, parseNameVersionSpec } from '@skillink/shared';

/**
 * `CLI_USAGE` is the code `run.ts` already reports for Commander argument
 * failures (exit code 1, see ARCHITECTURE.md §7.1). Sharing the code keeps one
 * contract for "the user typed something we cannot parse": text mode prints
 * `error [CLI_USAGE]: ...`, JSON mode prints
 * `{ ok: false, error: { code, message, details } }`, and the exit code is 1.
 */
export function cliUsageError(
  message: string,
  details?: Record<string, unknown>,
): SkillinkError {
  return new SkillinkError('CLI_USAGE', message, details);
}

/** Full semver 2.0.0 shape, including prerelease and build metadata. */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

export function parseSpec(spec: string): { name: string; version: string } {
  const parsed = parseNameVersionSpec(spec);
  if (!parsed) {
    throw cliUsageError('Invalid spec; expected name@version.', { spec });
  }

  if (!SEMVER.test(parsed.version)) {
    throw cliUsageError(
      'Invalid version in spec; expected name@semver (for example pdf@1.2.3).',
      { spec, name: parsed.name, version: parsed.version },
    );
  }

  return parsed;
}

export function asArray(value: string[] | string | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * Collect `name@version` specs into a map, keeping first-seen order.
 *
 * Repeating the same name with the same version is idempotent; repeating a name
 * with a different version is a usage error instead of silently overwriting the
 * earlier version, which would make dependency graphs depend on flag order.
 */
export function collectSpecs(
  specs: string[] | string | undefined,
): Record<string, string> {
  const collected = new Map<string, string>();

  for (const spec of asArray(specs)) {
    const parsed = parseSpec(spec);
    const existing = collected.get(parsed.name);

    if (existing !== undefined && existing !== parsed.version) {
      throw cliUsageError(
        `Spec "${parsed.name}" is given more than once with different versions ` +
          `(${existing}, ${parsed.version}).`,
        { name: parsed.name, versions: [existing, parsed.version] },
      );
    }

    if (existing === undefined) {
      collected.set(parsed.name, parsed.version);
    }
  }

  return Object.fromEntries(collected);
}
