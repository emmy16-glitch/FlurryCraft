// Single source of truth for the cache-bust version (round 23).
//
// The round-22 failure: the fix bumped the source pins to ?v=22 but
// left 86 hard-coded `?v=21` assertions in 21 test files, so CI's
// `npm test` failed and Pages never deployed for ~1 hour. The version
// is now DERIVED from index.html (the entry pin) and every cache-bust
// assertion reads it from here instead of hard-coding ?v=N — so a
// future bump touches index.html + js/*.js and nothing else, and the
// tests still verify the pins match the entry pin.
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(dir, '..', 'index.html'), 'utf8');
const m = html.match(/js\/main\.js\?v=(\d+)/);
if (!m) throw new Error('cache-bust version: no js/main.js?v=N pin in index.html');
export const CACHE_BUST_VERSION = m[1];
export const cacheBustQuery = `?v=${CACHE_BUST_VERSION}`;

// Build a RegExp matching a literal import path at the current version:
// pinRegex('js/main.js') matches `js/main.js?v=23`;
// pinRegex("from './flurry.js'", "'") matches `from './flurry.js?v=23'`.
// `before` is the literal source text before `?v=N`, `after` (optional)
// the literal source text after it.
export function pinRegex(before, after = '') {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(esc(before) + `\\?v=${CACHE_BUST_VERSION}` + esc(after));
}

// Count occurrences of the current cache-bust query in a source string.
export function countPins(src) {
  return src.split(cacheBustQuery).length - 1;
}
