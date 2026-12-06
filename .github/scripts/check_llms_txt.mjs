#!/usr/bin/env node
// Checks the /llms.txt a running Docker image serves, for every request host
// in deploy/llms-txt-hosts.json. Both images must answer alike: the nginx-only
// image renders the file in nginx, the SSR image in the Bun server behind it.
//
// Usage: node .github/scripts/check_llms_txt.mjs http://localhost:8080

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const baseUrl = new URL(process.argv[2] ?? 'http://localhost:8080');
const deployDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'deploy');
const { served, refused } = JSON.parse(fs.readFileSync(path.join(deployDir, 'llms-txt-hosts.json'), 'utf8'));

/** Requests /llms.txt as if the site were reached at `host`. */
const request = (host, method = 'GET', pathname = '/llms.txt') =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: baseUrl.hostname, port: baseUrl.port || 80, path: pathname, method, headers: { Host: host }, timeout: 10_000 },
      (res) => {
        const chunks = [];

        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );

    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end();
  });

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

for (const { host, origin, file } of served) {
  const expected = fs.readFileSync(path.join(deployDir, file), 'utf8').replaceAll('{{origin}}', origin);
  const response = await request(host);
  const name = `Host "${host}"`;

  check(response.status === 200, `${name}: answered ${response.status}, not 200`);
  check(response.headers['content-type'] === 'text/plain; charset=utf-8', `${name}: is ${response.headers['content-type']}, not plain text`);
  check(response.headers['cache-control'] === 'public, max-age=3600', `${name}: Cache-Control is ${response.headers['cache-control']}`);
  check(response.body === expected, `${name}: body is not ${file} with ${origin} filled in:\n${response.body.slice(0, 400)}`);
  check(!response.body.includes('{{'), `${name}: a placeholder is left in the body`);

  const head = await request(host, 'HEAD');

  check(head.status === 200 && head.body === '', `${name}: HEAD answered ${head.status} with ${head.body.length} bytes`);
}

for (const host of refused) {
  const response = await request(host);
  const name = `Host "${host}"`;

  // nginx turns away a host it cannot parse (400) before the 404 of the llms.txt rules.
  check(response.status === 404 || response.status === 400, `${name}: answered ${response.status}, not 404 or 400`);
  check(!response.body.includes('# AppFlowy') && !response.body.includes('{{origin}}'), `${name}: served the file`);
}

// The address comes from the Host header alone. A request line may hold a
// full URL with another host: that host must never reach the file.
const full = await request('wiki.example.org:8443', 'GET', 'http://other.example/llms.txt');

check(full.status === 200 || full.status === 404, `A full URL in the request line answered ${full.status}`);
check(!full.body.includes('other.example'), 'A full URL in the request line put its own host into the file');

// The rules apply to this one path: the app's other pages are untouched.
const app = await request('wiki.example.org', 'GET', '/app');

check(app.status === 200 && /text\/html/.test(app.headers['content-type'] ?? ''), `/app answered ${app.status} ${app.headers['content-type']}`);

if (failures.length > 0) {
  console.error(`llms.txt: ${failures.length} check(s) failed\n- ${failures.join('\n- ')}`);
  process.exit(1);
}

console.log(`llms.txt: ${served.length} served and ${refused.length} refused request hosts answered as expected`);
