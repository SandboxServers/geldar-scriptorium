import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const TAIL_BYTES = 2048;

/**
 * One line of a model child's stderr file for the cycle log, at most 200 characters. It is the LAST
 * non-empty line, because the Copilot driver prints its own plain refusal last and the runtime's warnings
 * (for example the proxy-agent notice) come first. Control characters are removed and every run of 20 or
 * more token-like characters is replaced by <redacted>, so a secret that slipped into a message cannot
 * reach the log. The read is bounded to the last 2 KiB. An absent or empty file gives ''.
 */
export function lastErrLine(path: string): string {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return '';
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    const n = readSync(fd, buf, 0, buf.length, start);
    const lines = buf
      .subarray(0, n)
      .toString('utf8')
      .split('\n')
      .filter((l) => l.trim() !== '');
    const line = lines[lines.length - 1] ?? '';
    let out = '';
    for (const ch of line) {
      const c = ch.codePointAt(0) ?? 0;
      out += c < 0x20 || c === 0x7f ? ' ' : ch;
    }
    return out
      .replace(/[A-Za-z0-9._~+=-]{20,}/g, '<redacted>')
      .trim()
      .slice(0, 200);
  } finally {
    closeSync(fd);
  }
}
