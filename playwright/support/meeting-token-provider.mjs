// Local stand-in for AssemblyAI's token endpoint. Cloud and Gateway still
// authenticate, arbitrate ownership and apply their real quota rules.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');

  if (request.method !== 'GET' || pathname !== '/v3/token') return response.writeHead(404).end();
  if (request.headers.authorization !== 'local-disposable-key') return response.writeHead(401).end();

  const expires = Number(searchParams.get('expires_in_seconds'));
  const allowed = ['expires_in_seconds', 'max_session_duration_seconds'];

  if (!Number.isInteger(expires) || expires <= 0 || [...searchParams.keys()].some((key) => !allowed.includes(key))) {
    return response.writeHead(400).end();
  }

  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ token: 'meeting-test-' + randomUUID(), expires_in_seconds: expires }));
});

server.listen(Number(process.argv[2] ?? 19817), '127.0.0.1', () => {
  console.log(`Local ASSEMBLYAI_STREAMING_API_BASE=http://127.0.0.1:${server.address().port}/v3`);
});
