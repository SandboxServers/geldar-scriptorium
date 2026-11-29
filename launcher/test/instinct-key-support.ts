// Shared by the instinct-key tests: the key sentinel and the keys the verb and the delivery script must refuse.
export const KEY = 'LAUNCHER-KEY-SENTINEL-0123456789abcdef';
export const a = (n: number, c = 'a') => c.repeat(n);
/** Keys the verb must refuse, with the rule it names. */
export const BAD: [string, Buffer, RegExp][] = [
  ['31 characters', Buffer.from(`${a(31)}\n`), /too short/],
  ['empty', Buffer.from(''), /too short/],
  ['only a newline', Buffer.from('\n'), /too short/],
  ['a leading space', Buffer.from(` ${a(40)}\n`), /space at the start or the end/],
  ['a trailing space', Buffer.from(`${a(40)} \n`), /space at the start or the end/],
  ['a trailing space, no newline', Buffer.from(`${a(40)} `), /space at the start or the end/],
  ['a space inside', Buffer.from(`${a(20)} ${a(20)}\n`), /not printable ASCII/],
  ['a tab inside', Buffer.from(`${a(20)}\t${a(20)}\n`), /not printable ASCII/],
  ['CRLF line end', Buffer.from(`${a(40)}\r\n`), /not printable ASCII/],
  ['two trailing newlines', Buffer.from(`${a(40)}\n\n`), /not printable ASCII/],
  ['non-ASCII', Buffer.from(`${a(40)}é\n`), /not printable ASCII/],
  ['DEL', Buffer.from(`${a(20)}\x7f${a(20)}\n`), /not printable ASCII/],
  ['257 bytes', Buffer.from(a(257)), /larger than 256 bytes/],
  ['a NUL byte', Buffer.from(`${a(20)}\0${a(20)}\n`), /NUL byte/],
  ['a byte order mark', Buffer.from(`﻿${a(40)}\n`), /byte order mark/],
];
