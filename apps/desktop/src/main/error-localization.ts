import {
  createTranslator,
  formatErrorMessage,
  type LanguageState,
  type Translator,
} from '@skillink/shared';
import { ZodError } from 'zod';
import { CliCommandError } from './cli-adapter.js';

/** Used when the current language state cannot be loaded. */
const ENGLISH_FALLBACK_STATE: LanguageState = {
  current: 'en',
  direction: 'ltr',
  packs: [],
  messages: {},
};

/**
 * Structured IPC error. Electron only transports `message` (and the stack)
 * across the IPC boundary, so the stable `code` is also appended to the
 * message as ` (CODE)`. In-process callers and tests can read `code` and
 * `details` directly.
 */
export class IpcError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(input: {
    code: string;
    message: string;
    details?: unknown;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = 'IpcError';
    this.code = input.code;
    this.details = input.details;
  }
}

function translatorFor(languageState: LanguageState): Translator {
  return createTranslator(languageState.current, languageState.messages);
}

/** Appends the stable error code to a user-visible message exactly once. */
function withCode(text: string, code: string): string {
  const suffix = ` (${code})`;
  return text.endsWith(suffix) ? text : `${text}${suffix}`;
}

/**
 * Accepts both real ZodError instances and structurally compatible errors
 * (a second copy of zod would otherwise bypass the `instanceof` check).
 */
function isZodError(error: unknown): error is ZodError {
  return (
    error instanceof ZodError ||
    (error instanceof Error &&
      error.name === 'ZodError' &&
      Array.isArray((error as { issues?: unknown }).issues))
  );
}

/** Field path of the first issue, e.g. `requested` or `skills.demo`. */
function firstField(error: ZodError): string | undefined {
  const issue = error.issues[0];
  if (!issue) {
    return undefined;
  }

  const field = issue.path.map((segment) => String(segment)).join('.');
  return field || undefined;
}

/**
 * Converts any error thrown by an IPC handler into a structured, localizable
 * error. The raw error object is never passed through: schema failures expose
 * only the offending field, and unexpected failures expose a generic text so
 * internal JSON/paths never reach the renderer.
 */
export function translateError(
  error: unknown,
  languageState: LanguageState,
): Error {
  const translator = translatorFor(languageState);

  if (error instanceof CliCommandError) {
    // §7.3: the CLI error code is part of the IPC contract, so it must survive
    // the boundary (Electron strips custom properties from plain Errors).
    return new IpcError({
      code: error.code,
      message: formatErrorMessage(error.code, translator, error.message),
      details: error.details,
      cause: error,
    });
  }

  if (isZodError(error)) {
    const field = firstField(error);
    const text = field
      ? translator.t(
          'errors.IPC_INVALID_ARGUMENT',
          { field },
          `Invalid argument: ${field}.`,
        )
      : translator.t(
          'errors.IPC_INVALID_ARGUMENT_UNSPECIFIED',
          {},
          'Invalid argument.',
        );

    return new IpcError({
      code: 'IPC_INVALID_ARGUMENT',
      message: withCode(text, 'IPC_INVALID_ARGUMENT'),
      details: field ? { field } : undefined,
      cause: error,
    });
  }

  const text = translator.t(
    'errors.UNKNOWN',
    {},
    'An unexpected error occurred.',
  );

  return new IpcError({
    code: 'UNKNOWN',
    message: withCode(text, 'UNKNOWN'),
    details: { name: error instanceof Error ? error.name : typeof error },
    cause: error,
  });
}

/**
 * Loads the current language state before translating. Failures to load the
 * state fall back to English instead of leaking the raw error object.
 */
export async function localizeError(
  error: unknown,
  loadLanguageState: () => Promise<LanguageState>,
): Promise<Error> {
  try {
    return translateError(error, await loadLanguageState());
  } catch {
    return translateError(error, ENGLISH_FALLBACK_STATE);
  }
}
