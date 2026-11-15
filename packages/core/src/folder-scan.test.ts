import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '@test-support';
import { scanFolder } from './folder-scan.js';

describe('scanFolder limits', () => {
  it('rejects a folder that exceeds the byte or depth limit', async () => {
    const bytesRoot = await tempDir('skillink-scan-bytes-');
    await writeFile(path.join(bytesRoot, 'SKILL.md'), '12345', 'utf8');

    await expect(scanFolder(bytesRoot, { maxBytes: 4 })).rejects.toMatchObject({
      code: 'IMPORT_LIMIT_EXCEEDED',
      details: expect.objectContaining({ maxBytes: 4 }),
    });

    const depthRoot = await tempDir('skillink-scan-depth-');
    await mkdir(path.join(depthRoot, 'one', 'two'), { recursive: true });
    await writeFile(path.join(depthRoot, 'SKILL.md'), '# demo', 'utf8');

    await expect(scanFolder(depthRoot, { maxDepth: 1 })).rejects.toMatchObject({
      code: 'IMPORT_LIMIT_EXCEEDED',
      details: expect.objectContaining({ maxDepth: 1 }),
    });
  });
});
