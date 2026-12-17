# Server-managed Web sessions

The existing Rust API process handles `/_af/` requests. Hosted deployments route
them to their existing ingress service. Self-hosters route them directly to
AppFlowy Cloud. Both use the existing PostgreSQL pool. The browser receives a
random marker bound to a Secure, HttpOnly, SameSite=Lax host cookie. GoTrue
credentials stay on the server.

## Rollout

1. Apply Cloud migrations through `20261215114612_web_session_store.sql` before
   enabling sessions. The runtime database role needs SELECT, INSERT, UPDATE
   and DELETE on `af_web_session_state`. Keep the database and its backups private.
2. Start with `APPFLOWY_OFFICIAL_CLIENT_MODE=protect` on the process handling
   `/_af/` and set all three variables below. The `off` mode leaves sessions
   disabled. Mount the key
   read-only from a secret manager and share it only among that deployment's
   API replicas.

   | Server setting | Example or purpose |
   |---|---|
   | `APPFLOWY_WEB_SESSION_ORIGIN` | `https://app.example.test` |
   | `APPFLOWY_WEB_SESSION_GOTRUE_URL` | `https://cloud.example.test/gotrue` |
   | `APPFLOWY_WEB_SESSION_KEY_FILE` | Absolute path to 32 random binary bytes for AES-256-GCM |

   The key file enables the handler. Changing the key invalidates active sessions
   and pending sign-in attempts. Coordinate rotation across all replicas. The server
   and browsers both need trusted TLS access to the public GoTrue URL. Configure
   GoTrue to accept your Web origin's `/auth/callback` with the login-attempt query.
3. Proxy `/_af/` from the secure **Web origin** without stripping the prefix.
   Preserve Host, Origin, Sec-Fetch-Site, Cookie, Authorization, WebSocket upgrades
   and all Set-Cookie headers. Replace X-Real-IP with the verified visitor address.
   Prevent direct access to the upstream listener. Disable caching and buffering,
   rate-limit auth routes per visitor, and keep request targets, credentials,
   cookies and headers out of logs and traces.
4. Set `APPFLOWY_WEB_BFF_ENABLED=true` on the Web container to require sessions
   or configure signed selection below. Keep the usual Cloud, GoTrue and
   WebSocket URLs on the Web image. Leave the session flag and policy keys
   unset to preserve ordinary direct access.
5. Test OAuth or magic-link sign-in, document edits, reconnect, HTTP sync and
   logout before enforcing access rules. A mode change requires a fresh login.
   To roll back, switch to `protect` and issue a newer signed policy if using
   discovery. Remove the mandatory browser flag before disabling sessions or
   removing the route.

## Automatic Web session selection

To let Cloud select the Web session flow, first configure the same-origin
`/_af/` routes above. On the SPA container, set `APPFLOWY_WEB_POLICY_KEYS` to a
JSON object mapping each canonical HTTPS **Cloud origin** to one to eight key IDs and raw
32-byte Ed25519 public keys in unpadded base64url. For example, replace the placeholder
below with a public key from your policy signer.

```json
{"https://cloud.example.test":{"release-1":"<base64url-public-key>"}}
```

Use `APPFLOWY_PUBLIC_WEB_POLICY_KEYS` for a Vite build. Never place signing secrets
in either variable. Keep policy signing keys separate from the session
encryption key. Include both public policy keys before rotating the signer. Origins absent from the map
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

## Supported sign-in and session lifetime

OAuth authorization codes and PKCE email links bind the browser challenge to
a separate server verifier. Sign-in must finish in the same browser within ten
minutes. A new attempt supersedes the pending flow. Password, LDAP, pasted
tokens and direct refresh-token enrollment cannot create these sessions. Check
integration and public publishing requirements before switching modes.

The server encrypts short-lived login records and session credentials at rest.
Sessions last at most twelve hours. Concurrent requests share a refresh, and
logout revokes the local session before calling GoTrue. Open sockets recheck
the session at least once per minute during normal operation.

A signed-in person can still automate a real browser session. Apply account
permissions, request limits and workspace authorization on the server.
