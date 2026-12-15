import { createClient } from '@redis/client';

import { signer } from './proof.mjs';
import { webServer } from './server.mjs';
import { endpoint, privateTransport } from './transport.mjs';

async function start() {
  const web = endpoint(process.env.APPFLOWY_WEB_BFF_ORIGIN);
  const gateway = endpoint(process.env.APPFLOWY_WEB_BFF_GATEWAY_ORIGIN);
  const gotrue = endpoint(process.env.APPFLOWY_WEB_BFF_GOTRUE_URL, true).href.replace(/\/$/, '');
  const transport = privateTransport(process.env);
  const key = signer(process.env.APPFLOWY_WEB_BFF_SIGNING_KEY_FILE);
  const url = process.env.APPFLOWY_WEB_BFF_REDIS_URL;

  if (!url || !/^rediss?:\/\//.test(url)) throw new Error('Missing session store');
  const redis = createClient({
    url, disableOfflineQueue: true, commandsQueueMaxLength: 1000,
    commandOptions: { timeout: 2000 },
  });

  // Connection errors and HTTP exceptions may contain privileged endpoints.
  redis.on('error', () => {});
  await redis.connect();
  const server = webServer({ web, gateway, gotrue, signer: key, redis, transport });

  server.listen(Number(process.env.APPFLOWY_WEB_BFF_PORT || 3100), '0.0.0.0');
}

start().catch(() => {
  console.error('Web session service failed to start. Check HTTPS endpoints, Redis, mTLS and signing key mounts.');
  process.exit(1);
});
