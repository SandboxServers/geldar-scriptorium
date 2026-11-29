import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstErrLine } from './stderr.ts';

describe('firstErrLine', () => {
  const dir = mkdtempSync(join(tmpdir(), 'err-'));
  it('gives the first non-empty line', () => {
    const f = join(dir, 'a');
    writeFileSync(f, '\nCopilot is not connected.\nsecond\n');
    expect(firstErrLine(f)).toBe('Copilot is not connected.');
  });
  it('cuts to 200 characters and removes control characters', () => {
    const f = join(dir, 'b');
    writeFileSync(f, `${'x'.repeat(500)}\u001b[31m\n`);
    expect(firstErrLine(f)).toHaveLength(200);
    writeFileSync(f, 'a\u001b[31mb\n');
    expect(firstErrLine(f)).toBe('a [31mb');
  });
  it('gives an empty string for a missing or empty file', () => {
    expect(firstErrLine(join(dir, 'none'))).toBe('');
    const f = join(dir, 'c');
    writeFileSync(f, '');
    expect(firstErrLine(f)).toBe('');
  });
});
