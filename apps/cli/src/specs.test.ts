import { describe, expect, it } from 'vitest';
import { SkillinkError } from '@skillink/shared';
import { asArray, cliUsageError, collectSpecs, parseSpec } from './specs.js';

/**
 * Read the error code through a widened type so the assertion stays about the
 * runtime contract `run.ts` relies on, independent of the union's exact members.
 */
function codeOf(error: unknown): string {
  return (error as { code?: string }).code ?? '';
}

function detailsOf(error: unknown): Record<string, unknown> | undefined {
  return (error as { details?: Record<string, unknown> }).details;
}

describe('parseSpec', () => {
  it('splits name and version on the last @', () => {
    expect(parseSpec('pdf@1.0.0')).toEqual({ name: 'pdf', version: '1.0.0' });
    expect(parseSpec('demo@1.0.0+abcdef12')).toEqual({
      name: 'demo',
      version: '1.0.0+abcdef12',
    });
    expect(parseSpec('demo@2.0.0-beta.1')).toEqual({
      name: 'demo',
      version: '2.0.0-beta.1',
    });
  });

  it('reports a missing name or version as CLI_USAGE', () => {
    for (const spec of ['pdf', '@1.0.0', 'pdf@', '']) {
      let caught: unknown;
      try {
        parseSpec(spec);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SkillinkError);
      expect(codeOf(caught)).toBe('CLI_USAGE');
      expect(detailsOf(caught)).toEqual({ spec });
    }
  });

  it('reports a non-semver version as CLI_USAGE', () => {
    for (const spec of ['pdf@1.0', 'pdf@latest', 'pdf@v1.0.0', 'pdf@01.0.0', 'pdf@1.0.0.0']) {
      let caught: unknown;
      try {
        parseSpec(spec);
      } catch (error) {
        caught = error;
      }
      expect(codeOf(caught)).toBe('CLI_USAGE');
      expect(caught).toMatchObject({
        details: { spec, name: 'pdf' },
      });
    }
  });
});

describe('cliUsageError', () => {
  it('is a SkillinkError carrying the CLI_USAGE code and details', () => {
    const error = cliUsageError('bad flag', { flag: '--max-age-days', value: '' });
    expect(error).toBeInstanceOf(SkillinkError);
    expect(codeOf(error)).toBe('CLI_USAGE');
    expect(error.message).toBe('bad flag');
    expect(detailsOf(error)).toEqual({ flag: '--max-age-days', value: '' });
  });
});

describe('collectSpecs', () => {
  it('returns an empty record for no specs', () => {
    expect(collectSpecs(undefined)).toEqual({});
  });

  it('accepts a single spec as well as an array', () => {
    expect(collectSpecs('pdf@1.0.0')).toEqual({ pdf: '1.0.0' });
    expect(collectSpecs(['pdf@1.0.0'])).toEqual({ pdf: '1.0.0' });
  });

  it('keeps first-seen order', () => {
    const collected = collectSpecs([
      'pdf@1.0.0',
      'docx@1.0.0',
      'pdf@1.0.0',
      'slides@2.0.0',
    ]);
    expect(Object.keys(collected)).toEqual(['pdf', 'docx', 'slides']);
    expect(collected).toEqual({
      pdf: '1.0.0',
      docx: '1.0.0',
      slides: '2.0.0',
    });
  });

  it('deduplicates an identical repeated spec', () => {
    expect(collectSpecs(['pdf@1.0.0', 'pdf@1.0.0'])).toEqual({ pdf: '1.0.0' });
  });

  it('rejects the same name with different versions instead of overwriting', () => {
    let caught: unknown;
    try {
      collectSpecs(['pdf@1.0.0', 'pdf@2.0.0']);
    } catch (error) {
      caught = error;
    }
    expect(codeOf(caught)).toBe('CLI_USAGE');
    expect(detailsOf(caught)).toEqual({ name: 'pdf', versions: ['1.0.0', '2.0.0'] });
    expect((caught as Error).message).toContain('different versions');
  });
});

describe('asArray', () => {
  it('normalizes undefined, a single string, and arrays', () => {
    expect(asArray(undefined)).toEqual([]);
    expect(asArray('pdf@1.0.0')).toEqual(['pdf@1.0.0']);
    expect(asArray(['a@1.0.0', 'b@1.0.0'])).toEqual(['a@1.0.0', 'b@1.0.0']);
  });
});
