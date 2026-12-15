# Hosted Web session service

This optional backend for the official Web app owns the GoTrue tokens and the private
key that authenticates Web requests at Gateway. Leaving `APPFLOWY_WEB_BFF_ENABLED`
unset keeps the existing direct client and self-hosted behavior.

## Deployment

1. Build `docker build -t appflowy-web-bff deploy/bff`. Run the container privately in the
   Web pod. Its HTTP listener defaults to port 3100. `GET /health` checks Redis readiness.
2. Provision a dedicated P-256 key with a secrets manager. For a local test key, run
   the commands below outside the source tree. Set the Gateway
   `APPFLOWY_OFFICIAL_CLIENT_KEYS` list to include the printed public entry and its
   `APPFLOWY_OFFICIAL_CLIENT_ORIGIN` to match the public HTTPS Gateway origin.
   For rotation, register both public keys before switching the Web key and retire
   the old entry after all Web replicas are serving with the new key.

   ```sh
   umask 077
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out key.pem
   APPFLOWY_WEB_BFF_SIGNING_KEY_FILE="$PWD/key.pem" node /path/to/deploy/bff/public-key.mjs
   ```

3. Set the following **only on the sidecar**. Mount the private key read-only and
   supply the Redis credential as a Secret. Keep both outside the SPA image and
   build configuration.

   | Variable | Example or purpose |
   |---|---|
   | `APPFLOWY_WEB_BFF_ORIGIN` | `https://app.example.test` |
   | `APPFLOWY_WEB_BFF_GATEWAY_ORIGIN` | `https://cloud.example.test` |
   | `APPFLOWY_WEB_BFF_GOTRUE_URL` | `https://cloud.example.test/gotrue` |
   | `APPFLOWY_WEB_BFF_SIGNING_KEY_FILE` | `/run/secrets/web-bff/key.pem` |
   | `APPFLOWY_WEB_BFF_REDIS_URL` | TLS Redis URL for the protected session store |
   | `APPFLOWY_WEB_BFF_PRIVATE_URL` | `https://web-ingress:8444` private mTLS listener |
   | `APPFLOWY_WEB_BFF_TLS_CA_FILE` | `/run/secrets/web-bff-tls/ca.crt` |
   | `APPFLOWY_WEB_BFF_TLS_CERT_FILE` | `/run/secrets/web-bff-tls/tls.crt` |
   | `APPFLOWY_WEB_BFF_TLS_KEY_FILE` | `/run/secrets/web-bff-tls/tls.key` |
   | `APPFLOWY_WEB_BFF_PORT` | Optional private HTTP port |

   The four mTLS settings are required. Use a dedicated CA and client certificate,
   separate from the P-256 proof key. All API, WebSocket and server-side GoTrue calls
   use the private endpoint. TLS verifies the private service DNS name. Host, proof
   origin and browser-facing GoTrue redirects keep their public names. No public
   fallback runs on failure. Reload the pod to rotate mounted credentials.

   Use Redis 6.2+ with TLS, authentication, encryption at rest, private networking,
   TTLs and sufficient headroom. Do not mix the bearer credentials with a disposable
   cache. Restrict the user to `af:bff:*` and connection setup plus GET, GETDEL, SET,
   DEL and EVAL. All Web replicas share this store. Store loss forces reauthentication.
4. At the Web ingress, proxy `/_af/` unchanged to the sidecar, including the original
   Host, Origin, Sec-Fetch-Site, Cookie, Authorization, WebSocket upgrades and all
   Set-Cookie headers. Disable buffering and caching, rate-limit `/_af/auth/` per client
   IP and allow only HTTPS visitors. Overwrite X-Real-IP with the validated visitor
   address and restrict port 3100 to ingress and health checks by network policy.
   The service rejects a missing or invalid visitor IP. Only the private listener
   may set `X-AppFlowy-Web-mTLS: 1` after validating the client certificate.
   Clear this header on every public ingress. Never forward auth cookies
   to unrelated applications, or publish an alternative direct route to Cloud.
   The GoTrue redirect allowlist must include this exact Web origin's `/auth/callback`
   with the login-attempt query. Keep request URIs, cookies, credentials and proof
   headers out of all logs and traces. Upstream verify and WS URLs contain credentials.
5. Enable `APPFLOWY_WEB_BFF_ENABLED=true` on the SPA runtime, retaining the existing
   deployment URLs for the image entrypoint. Check sign-in, edit, reconnect,
   HTTP fallback and logout before enforcing proof checks. Changing modes requires
   a fresh login. To roll back, disable enforcement at Gateway before reverting the
   Web flag and removing the sidecar.

## Security boundary

The browser starts OAuth PKCE or a PKCE magic link. A one-use, 10-minute flow cookie
binds the browser challenge to a separate server verifier. The callback requires the
same browser, its original verifier and a valid GoTrue code. A later sign-in attempt
supersedes the pending flow in that browser. Password, LDAP, pasted tokens, direct
refresh-token enrollment, MCP, arbitrary integrations and anonymous publishing are
outside this strict Web flow. Check those product requirements before rollout.

The SPA stores a random session marker to keep existing cache, retry and account
switch behavior. A protected request needs the matching Secure, HttpOnly,
SameSite=Lax host cookie and a valid origin. The session lasts at most 12 hours.
Logout deletes the shared record before contacting GoTrue. Open sockets recheck the
session every minute. Private traffic is restricted to the route families in
`policy.mjs`. Each HTTPS request and WebSocket upgrade has a fresh ES256 proof bound
to the method, path, raw query and current server-held access token.

The proof authenticates the Web service. A signed-in person can still automate a real
session. Continue enforcing permissions and per-account and workspace limits at the
server. Verify per-visitor limits on the private listener before increasing traffic.

## Local checks

From this directory run `npm ci --ignore-scripts` and `npm test` with Node 22+,
OpenSSL 3+ and `redis-server` on PATH. Tests create a temporary Unix-socket-only
Redis and a loopback mTLS service for GoTrue and Gateway. They never use a configured cluster
or a deployment signing key.
