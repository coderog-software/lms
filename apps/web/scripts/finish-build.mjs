// Compresses the built files once, so the server never spends CPU on it, and fails
// the build when the first page needs more than 200 KB of compressed scripts and styles.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const LIMIT_KB = 200;
const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8');
const sizes = new Map();

for (const name of readdirSync(new URL('assets/', dist))) {
  if (!/\.(js|css|svg)$/.test(name)) continue;
  const file = new URL(`assets/${name}`, dist);
  const content = readFileSync(file);
  const gzip = gzipSync(content, { level: 9 });
  writeFileSync(`${file.pathname}.gz`, gzip);
  writeFileSync(`${file.pathname}.br`, brotliCompressSync(content));
  sizes.set(name, gzip.length / 1024);
}

const read = (name) => readFileSync(new URL(`assets/${name}`, dist), 'utf8');
/** A script with everything it always loads. Parts that load on demand are not included. */
function withImports(name, found = new Set()) {
  if (found.has(name)) return found;
  found.add(name);
  if (name.endsWith('.js')) {
    for (const [, next] of read(name).matchAll(/(?:from|import)\s*["']\.\/([\w-]+\.js)["']/g)) {
      withImports(next, found);
    }
  }
  return found;
}
// The page itself, and the interface of an organization, which it always loads next.
const app = [...sizes.keys()].find((name) => /^App-.*\.js$/.test(name));
const names = [...sizes.keys()].filter((name) => html.includes(`/assets/${name}"`));
const all = new Set([...names, app].flatMap((name) => [...withImports(name)]));
const first = [...sizes].filter(([name]) => all.has(name));
// Translations load on demand: count the largest one.
const locales = [...sizes].filter(([name]) => /^[a-z]{2}-.*\.js$/.test(name));
const total =
  first.reduce((sum, [, size]) => sum + size, 0) + Math.max(0, ...locales.map(([, size]) => size));

console.log(`First page: ${total.toFixed(1)} KB compressed (limit ${LIMIT_KB} KB)`);
if (first.length === 0 || total > LIMIT_KB) process.exit(1);
