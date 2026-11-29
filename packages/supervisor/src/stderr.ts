import { closeSync, openSync, readSync } from 'node:fs';

/**
 * The first line of a model child's stderr file for the cycle log: at most 200 characters, control
 * characters removed. The Copilot driver prints plain refusals only (never a URL, token or body), and the
 * read is bounded, so this is safe to log. An absent or empty file gives ''.
 */
export function firstErrLine(path: string): string {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return '';
  }
  try {
    const buf = Buffer.alloc(1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8');
    const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
    let out = '';
    for (const ch of line) {
      const c = ch.codePointAt(0) ?? 0;
      out += c < 0x20 || c === 0x7f ? ' ' : ch;
    }
    return out.trim().slice(0, 200);
  } finally {
    closeSync(fd);
  }
}
