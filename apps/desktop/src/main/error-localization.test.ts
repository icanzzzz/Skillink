import { describe, expect, it } from 'vitest';
import type { LanguageState } from '@skillink/shared';
import { z, ZodError } from 'zod';
import { CliCommandError } from './cli-adapter.js';
import {
  IpcError,
  localizeError,
  translateError,
} from './error-localization.js';

const state: LanguageState = {
  current: 'zh-CN',
  direction: 'ltr',
  packs: [],
  messages: { 'errors.LANGUAGE_PACK_INVALID': '语言包格式无效。' },
};

const englishState: LanguageState = {
  current: 'en',
  direction: 'ltr',
  packs: [],
  messages: {},
};

function cliError(code: string, message: string): CliCommandError {
  return new CliCommandError({ code, message, exitCode: 1 });
}

function zodError(
  schema: { parse: (input: unknown) => unknown },
  input: unknown,
): ZodError {
  try {
    schema.parse(input);
  } catch (error) {
    if (error instanceof ZodError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the schema to reject the input.');
}

const fallbackCases: ReadonlyArray<[string, string, string, LanguageState, string]> = [
  ['keeps the original message in English', 'LANGUAGE_PACK_INVALID', 'Invalid language pack.', { ...state, current: 'en' }, 'Invalid language pack.'],
  ['keeps the original message when the pack has no translation', 'PACKAGE_NOT_FOUND', 'Package "demo" is not defined.', state, 'Package "demo" is not defined.'],
  ['keeps the original message for unknown error codes', 'UNKNOWN_CODE', 'Unknown failure.', state, 'Unknown failure.'],
];

describe('CLI error localization', () => {
  it('translates known errors with the error code', () => {
    expect(translateError(cliError('LANGUAGE_PACK_INVALID', 'Invalid language pack.'), state).message).toBe(
      '语言包格式无效。 (LANGUAGE_PACK_INVALID)',
    );
  });

  it.each(fallbackCases)('%s', (_label, code, message, languageState, expected) => {
    expect(translateError(cliError(code, message), languageState).message).toBe(expected);
  });

  it('keeps translating CLI errors when the language state cannot be loaded', async () => {
    const error = cliError('LANGUAGE_PACK_INVALID', 'Invalid language pack.');
    await expect(localizeError(error, () => Promise.reject(new Error('no state')))).resolves.toMatchObject({
      message: 'Invalid language pack.',
    });
  });

  it('translates with the loaded language state', async () => {
    const error = cliError('LANGUAGE_PACK_INVALID', 'Invalid language pack.');
    await expect(localizeError(error, async () => state)).resolves.toMatchObject({
      message: '语言包格式无效。 (LANGUAGE_PACK_INVALID)',
    });
  });

  it('keeps the CLI error code across the IPC boundary', () => {
    const error = cliError('GIT_DIRTY', 'The control plane has uncommitted changes.');
    const localized = translateError(error, state);

    expect(localized).toBeInstanceOf(IpcError);
    expect((localized as IpcError).code).toBe('GIT_DIRTY');
  });
});

describe('IPC error localization', () => {
  it('maps a schema failure to IPC_INVALID_ARGUMENT with the offending field', () => {
    const error = translateError(
      zodError(z.object({ requested: z.string().min(1) }), {}),
      englishState,
    );

    expect(error).toBeInstanceOf(IpcError);
    expect((error as IpcError).code).toBe('IPC_INVALID_ARGUMENT');
    expect(error.message).toBe(
      'Invalid argument: requested. (IPC_INVALID_ARGUMENT)',
    );
    expect((error as IpcError).details).toEqual({ field: 'requested' });
  });

  it('never puts the zod issues JSON into the message', () => {
    const error = translateError(
      zodError(z.object({ requested: z.string().min(1) }), {}),
      englishState,
    );

    expect(error.message).not.toMatch(/issues|"path"|"code"|\{/);
  });

  it('reports a nested field path', () => {
    const error = translateError(
      zodError(
        z.object({ skills: z.record(z.string(), z.string().min(1)) }),
        { skills: { demo: '' } },
      ),
      englishState,
    );

    expect((error as IpcError).details).toEqual({ field: 'skills.demo' });
    expect(error.message).toContain('skills.demo');
  });

  it('uses a language pack translation when the key exists', () => {
    const localized: LanguageState = {
      ...state,
      messages: {
        ...state.messages,
        'errors.IPC_INVALID_ARGUMENT': '参数不合法：{field}。',
      },
    };

    expect(
      translateError(
        zodError(z.object({ requested: z.string().min(1) }), {}),
        localized,
      ).message,
    ).toBe('参数不合法：requested。 (IPC_INVALID_ARGUMENT)');
  });

  it('maps unexpected failures to a generic UNKNOWN error without internals', () => {
    const internal = new Error('ENOENT: C:\\secret\\control-plane.json');
    const error = translateError(internal, englishState);

    expect(error).toBeInstanceOf(IpcError);
    expect((error as IpcError).code).toBe('UNKNOWN');
    expect(error.message).toBe('An unexpected error occurred. (UNKNOWN)');
    expect(error.message).not.toContain('ENOENT');
    expect(error.message).not.toContain('control-plane.json');
    expect((error as IpcError).details).toEqual({ name: 'Error' });
    expect((error as Error).cause).toBe(internal);
  });

  it('creates a structured error even for non-Error throwables', () => {
    const error = translateError('boom', englishState);

    expect(error).toBeInstanceOf(IpcError);
    expect((error as IpcError).code).toBe('UNKNOWN');
    expect((error as IpcError).details).toEqual({ name: 'string' });
  });

  it('keeps schema failures structured when the language state cannot load', async () => {
    const error = zodError(z.object({ requested: z.string().min(1) }), {});
    const localized = await localizeError(error, () =>
      Promise.reject(new Error('no state')),
    );

    expect(localized).toBeInstanceOf(IpcError);
    expect((localized as IpcError).code).toBe('IPC_INVALID_ARGUMENT');
    expect((localized as IpcError).details).toEqual({ field: 'requested' });
  });
});
