// The step's read of the instinct key: one regular file `key` in the instinct state folder, private to the step's uid.
// The key is the secret the world wants in the `x-geldar-instinct-key` header before it honours `peek`. Anything wrong
// with the file reads as no key (null), never as a throw, and no message ever carries the file's text.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The largest key file the step reads. */
export const KEY_MAX_BYTES = 256;
/** The shortest key the step accepts. */
export const KEY_MIN_CHARS = 32;

/** True when `text` is a usable key: at least KEY_MIN_CHARS characters, every one printable ASCII 0x21-0x7e. */
export function validKey(text: string): boolean {
  return text.length >= KEY_MIN_CHARS && /^[\x21-\x7e]+$/.test(text);
}

/**
 * The key in `dir`, or null when the file is missing, a link, not a regular file, over KEY_MAX_BYTES, any group or
 * other mode bit is set, its owner is not `uid`, or its text is not a valid key (one trailing LF is stripped first).
 * The mode and owner checks are POSIX only. `uid` is the process uid (undefined on Windows).
 */
export function readKeyFile(dir: string, uid: number | undefined): string | null {
  try {
    const file = join(dir, 'key');
    // lstat, not stat: a link is refused rather than followed.
    const st = lstatSync(file);
    if (!st.isFile()) return null;
    if (st.size > KEY_MAX_BYTES) return null;
    if (process.platform !== 'win32') {
      if ((st.mode & 0o077) !== 0) return null;
      if (uid === undefined || st.uid !== uid) return null;
    }
    const raw = readFileSync(file);
    if (raw.length > KEY_MAX_BYTES) return null;
    let text = raw.toString('latin1');
    if (text.endsWith('\n')) text = text.slice(0, -1);
    return validKey(text) ? text : null;
  } catch {
    return null;
  }
}
