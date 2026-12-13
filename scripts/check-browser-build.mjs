// Run after Vite has copied public/ as well as written its own output. Source maps with
// 'hidden' mode have no marker in the JS, so check file names and inline directives.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const output = 'dist';
const sourceMap = /(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/;

for (const file of readdirSync(output, { recursive: true })) {
  if (/\.map$/i.test(file) || basename(file) === 'stats.html') {
    throw new Error(`Development artifact in browser build: ${file}`);
  }

  if (/\.(?:m?js|css|html)$/i.test(file) && sourceMap.test(readFileSync(join(output, file), 'utf8'))) {
    throw new Error(`Source map directive in browser build: ${file}`);
  }
}
