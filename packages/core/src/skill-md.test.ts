import { describe, expect, it } from 'vitest';
import { parseSkillFrontmatter } from './skill-md.js';

describe('parseSkillFrontmatter', () => {
  it('parses the description and scalar metadata', () => {
    const result = parseSkillFrontmatter(`---
name: pdf
description: PDF tools
metadata:
  author: Skillink
  featured: true
  count: 3
---

# PDF tools
`);

    expect(result).toEqual({
      name: 'pdf',
      description: 'PDF tools',
      metadata: {
        author: 'Skillink',
        featured: 'true',
        count: '3',
      },
    });
  });

  it.each([
    ['a document without frontmatter', '# Plain skill\n'],
    ['malformed YAML frontmatter', '---\ndescription: [unterminated\n---\n'],
  ])('returns undefined for %s', (_label, source) => {
    expect(parseSkillFrontmatter(source)).toBeUndefined();
  });

  it('handles YAML block scalars and drops non-scalar metadata', () => {
    const block = parseSkillFrontmatter(`---
description: |
  first line
  ---
  second line
metadata:
  author: Skillink
---
`);

    expect(block?.description).toBe('first line\n---\nsecond line\n');
    expect(block?.metadata).toEqual({ author: 'Skillink' });

    const nested = parseSkillFrontmatter(`---
description: Demo
metadata:
  tags:
    - one
  nested:
    key: value
  scalar: kept
---
`);

    expect(nested?.metadata).toEqual({ scalar: 'kept' });
  });
});
