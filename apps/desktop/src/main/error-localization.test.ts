import { describe, expect, it } from 'vitest';
import type { LanguageState } from '@skillink/shared';
import { CliCommandError } from './cli-adapter.js';
import { localizeError, translateCliError } from './error-localization.js';

const state: LanguageState = {
  current: 'zh-CN',
  direction: 'ltr',
  packs: [],
  messages: { 'errors.LANGUAGE_PACK_INVALID': '语言包格式无效。' },
};

function cliError(code: string, message: string): CliCommandError {
  return new CliCommandError({ code, message, exitCode: 1 });
}

const fallbackCases: ReadonlyArray<[string, string, string, LanguageState, string]> = [
  ['keeps the original message in English', 'LANGUAGE_PACK_INVALID', 'Invalid language pack.', { ...state, current: 'en' }, 'Invalid language pack.'],
  ['keeps the original message when the pack has no translation', 'PACKAGE_NOT_FOUND', 'Package "demo" is not defined.', state, 'Package "demo" is not defined.'],
  ['keeps the original message for unknown error codes', 'UNKNOWN_CODE', 'Unknown failure.', state, 'Unknown failure.'],
];

describe('CLI error localization', () => {
  it('translates known errors with the error code', () => {
    expect(translateCliError(cliError('LANGUAGE_PACK_INVALID', 'Invalid language pack.'), state).message).toBe(
      '语言包格式无效。 (LANGUAGE_PACK_INVALID)',
    );
  });

  it.each(fallbackCases)('%s', (_label, code, message, languageState, expected) => {
    expect(translateCliError(cliError(code, message), languageState).message).toBe(expected);
  });

  it('passes through non-CLI errors', () => {
    const error = new Error('boom');
    expect(translateCliError(error, state)).toBe(error);
    expect(translateCliError('boom', state).message).toBe('boom');
  });

  it('keeps the original message when language state loading fails', async () => {
    const error = cliError('LANGUAGE_PACK_INVALID', 'Invalid language pack.');
    await expect(localizeError(error, () => Promise.reject(new Error('no state')))).resolves.toBe(error);
  });
});
