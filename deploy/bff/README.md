# Hosted Web session service

This optional backend for the official Web app owns the GoTrue tokens and the private
key that authenticates Web requests at Gateway. Leaving both `APPFLOWY_WEB_BFF_ENABLED`
and `APPFLOWY_WEB_POLICY_KEYS` unset preserves existing direct deployments.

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

## Automatic Web session selection

To let Cloud select the Web session flow, first deploy the sidecar and same-origin
`/_af/` routes above. On the SPA container, set `APPFLOWY_WEB_POLICY_KEYS` to a
JSON object mapping each canonical HTTPS **Cloud origin** to one to eight key IDs and raw
32-byte Ed25519 public keys in unpadded base64url. For example, replace the placeholder
below with a public key from your policy signer.

```json
{"https://cloud.example.test":{"release-1":"<base64url-public-key>"}}
```

Use `APPFLOWY_PUBLIC_WEB_POLICY_KEYS` for a Vite build. Never place signing secrets
in either variable. The P-256 key on the sidecar has a separate purpose. Include
both public policy keys before rotating the signer. Origins absent from the map
retain their existing routing.

On each page load, before initializing authentication, the SPA fetches
`GET /api/server-info` from the configured Cloud base URL, preserving any proxy
prefix. For separate Web and Cloud origins, allow CORS preflight for GET with
`X-Platform: web` so discovery receives the Web projection of server information.
The request omits credentials and referrers and rejects redirects. An explicit
`APPFLOWY_WEB_BFF_ENABLED=true` keeps sessions mandatory and uses
`/_af/api/server-info` for discovery. Pins still match the configured Cloud origin.
The signed response never supplies URLs.

* A verified `web_session_enabled=true` switches API, authentication and WebSocket
  clients to the same-origin service. Native-only enforcement blocks Web sign-in.
  Reload the page after a policy change. Existing tabs keep their original route,
  and server-side checks continue to apply.
* Before the first signed response, a successful, versioned legacy Cloud response
  can preserve the configured mode. Subsequent loads require a valid 300-second
  signature and reject timestamps over 30 seconds ahead of the browser clock.
  Browser support for Web Crypto Ed25519 and IndexedDB is required.
* The SPA stores the highest signed revision and its settings per Cloud origin
  in the Web origin's IndexedDB. Increase the revision to change settings,
  including a rollback. Clearing browser site data removes this history.
  Network, storage and verification failures block startup without clearing
  credentials. Restore the configuration or service and reload to retry.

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
