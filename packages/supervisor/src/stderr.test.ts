import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lastErrLine } from './stderr.ts';

describe('lastErrLine', () => {
  const dir = mkdtempSync(join(tmpdir(), 'err-'));
  const put = (name: string, text: string): string => {
    const f = join(dir, name);
    writeFileSync(f, text);
    return f;
  };
  it('gives the last non-empty line, not a leading runtime warning', () => {
    const f = put(
      'a',
      '(node:26) [UNDICI-EHPA] Warning: experimental\nCopilot is not connected.\n\n',
    );
    expect(lastErrLine(f)).toBe('Copilot is not connected.');
  });
  it('cuts to 200 characters and removes control characters', () => {
    expect(lastErrLine(put('b', `${'word '.repeat(100)}\n`))).toHaveLength(200);
    expect(lastErrLine(put('c', 'a\u001b[31mb\n'))).toBe('a [31mb');
  });
  it('replaces token-like runs of 20 or more characters', () => {
    const secret = 'ghu_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const out = lastErrLine(put('d', `The run failed with ${secret} in it\n`));
    expect(out).toBe('The run failed with <redacted> in it');
    expect(out).not.toContain('ABCDEFGH');
  });
  it('reads only the tail of a large file', () => {
    expect(lastErrLine(put('e', `${'x\n'.repeat(5000)}last line\n`))).toBe('last line');
  });
  it('gives an empty string for a missing or empty file', () => {
    expect(lastErrLine(join(dir, 'none'))).toBe('');
    expect(lastErrLine(put('f', ''))).toBe('');
  });
});
