// Run after Vite copies public/ and again against each directory served by a release image.
// No project dependencies: the exact same file runs under Node and the Bun runtime.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

const roots = process.argv.slice(2);
const canary = process.env.BROWSER_BUILD_CANARY;
const sourceMap = /(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/;
const developmentCode = /\b__coverage__\b|\/@vite\/client\b|\/@react-refresh\b/;
const privateFile = /^(?:\.git|\.npmrc|\.env(?:\..*)?|.*\.env|.*\.(?:pem|key|p12|pfx))$/i;

if (canary === '') throw new Error('BROWSER_BUILD_CANARY must be nonempty when configured');

function checkFile(path, name, relative) {
  // A hidden map has no directive in the JS. Precompressed copies are also deliverable assets.
  const asset = name.replace(/\.(?:br|gz)$/i, '');

  if (/\.map$/i.test(asset) || asset.toLowerCase() === 'stats.html' || privateFile.test(asset)) {
    throw new Error(`Development or private file in browser build: ${relative}`);
  }

  const code = /\.(?:[cm]?js|css|html?|svg)$/i.test(asset);
  if (!code && !canary) return;

  let bytes = readFileSync(path);
  if (asset !== name) {
    const decompress = /\.br$/i.test(name) ? brotliDecompressSync : gunzipSync;
    bytes = decompress(bytes, { maxOutputLength: 64 * 1024 * 1024 });
  }

  // CI supplies a synthetic marker. Never read server credentials or print matching content.
  if (canary && bytes.includes(canary)) throw new Error(`Server-only test value in browser build: ${relative}`);
  if (!code) return;

  const text = bytes.toString('utf8');
  if (sourceMap.test(text)) throw new Error(`Source map directive in browser build: ${relative}`);
  if (developmentCode.test(text)) throw new Error(`Development code in browser build: ${relative}`);
}

function checkDirectory(root, directory = '') {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const relative = join(directory, entry.name);

    if (canary && entry.name.includes(canary)) throw new Error('Server-only test value in browser file name');
    if (entry.isDirectory()) {
      if (privateFile.test(entry.name)) throw new Error(`Private directory in browser build: ${relative}`);
      checkDirectory(root, relative);
    } else if (entry.isFile()) {
      checkFile(join(root, relative), entry.name, relative);
    } else {
      throw new Error(`Expected a regular browser asset: ${relative}`);
    }
  }
}

for (const root of roots.length ? roots : ['dist']) {
  if (!lstatSync(root).isDirectory() || !lstatSync(join(root, 'index.html')).isFile()) {
    throw new Error(`Expected browser root with index.html: ${root}`);
  }
  checkDirectory(root);
}
