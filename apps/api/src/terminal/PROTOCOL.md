# Net Dojo Terminal Sub-Protocol Contract

This document specifies the WebSocket sub-protocol contract between the Net Dojo frontend (`apps/web`), the API gateway proxy (`apps/api`), and the `ttyd` daemon running inside `net-dojo-sandbox`.

---

## 1. Overview & Architecture

```
[Browser / Xterm.js]
        |
        | WebSocket (ws://127.0.0.1:4100/api/terminal/sessions/:id/ws?token=<hex64>)
        | Protocol offer: ['tty']
        v
[Node.js http.Server Raw Upgrade Handler (apps/api)]
  - Fastify server raw 'upgrade' listener
  - Host validation (loopback 127.0.0.1 / localhost)
  - Sec-Fetch-Site validation (same-origin / none; same-site rejected)
  - Origin verification (same-origin; Vite dev origins only when allowDevOrigins is on)
  - Query parameter token validation (?token= only; timing-safe compare, before any docker call)
  - Container liveness check ("running" cached <= 5s; docker errors give 503, not teardown)
  - Concurrency limit (<= 4 sockets per session; 5th rejected with 403 TERMINAL_BUSY)
  - Sec-WebSocket-Key validation (24 base64 chars: ^[A-Za-z0-9+/]{22}==$)
  - Fresh IPv4 resolution on net-dojo-net, connect timeout 5 s, handshake timeout 10 s
  - Upstream subprotocol enforcement (Sec-WebSocket-Protocol: tty)
  - Upstream 101 validation (complete `HTTP/1.1 101` head) before anything is flushed
  - First-frame rewriting & credential injection
  - Bidirectional stream piping with back-pressure (pause/drain) and FIN propagation
        |
        | Raw TCP / WebSocket stream to container IPv4 : <session port>
        | (AuthToken: base64(user:pass) injected into initial JSON frame)
        v
[Sandbox Container: ttyd-wrapper -> ttyd]
  - Wrapper argv: /usr/local/lib/net-dojo/ttyd-wrapper <ip> <port> <node> (credential passed via env NET_DOJO_TTYD_CREDENTIAL, never in host docker exec argv)
  - Execs: /usr/local/bin/ttyd -i <ip> -p <port> -c <cred> -W /usr/local/bin/node-shell <node>
  - Authenticates AuthToken against per-session 128-bit credential
  - Enters node namespace via node-shell (drops CAP_SYS_ADMIN)
```

---

## 2. Authentication, Authorization & Security Boundaries

### 2.1 Connection URL & Parameters
- **Endpoint**: `GET /api/terminal/sessions/:id/ws?token=<hex64>`
- **Session ID**: 12 to 64 lowercase hexadecimal characters (`^[0-9a-f]{12,64}$`).
- **Token**: 64-character lowercase hexadecimal string (`^[0-9a-f]{64}$`).
- **Query Parameter Only**: Browsers cannot send custom HTTP headers during standard WebSocket establishment (`new WebSocket(...)`). The token **MUST** be supplied via the `token` query parameter using exact spelling `token=`.
- **Session Creation Only**: Tokens are returned only in `POST /api/terminal/sessions`; `GET /api/terminal/sessions` never returns tokens.
- **HTTP Route Guards**: All `/api/terminal/*` HTTP routes (including `GET`) enforce `Host`, `Sec-Fetch-Site`, and `Origin` guards.
- **Log Scrubbing**: Any request path containing `/api/terminal/` (also with extra slashes or percent encoding) has its whole query string stripped in logs.

### 2.2 HTTP Upgrade Guards & Origin Policy
The raw upgrade handler on the HTTP server executes the following guards before accepting a socket:
1. **Host Header**: Must resolve to loopback (`127.0.0.1`, `localhost`, with optional port matching the server port).
2. **Sec-Fetch-Site Header**:
   - `same-origin` or `none` (or absent for local clients) are allowed.
   - `same-site` and `cross-site` are **strictly rejected** with `HTTP 403 Forbidden`.
3. **Origin Header**:
   - Must match allowed origin. If present, empty origin (`Origin: ""`) is rejected.
   - Always allowed: `http://127.0.0.1:<api port>` and `http://localhost:<api port>`.
   - The Vite dev origins (`http://127.0.0.1:5273`, `http://localhost:5273`) are allowed only when the server's `allowDevOrigins` flag is on (`NET_DOJO_ALLOW_DEV_ORIGINS=1|true` turns it on, `0|false` turns it off, otherwise it is on unless `NODE_ENV=production`). In dev, the browser connects straight to `ws://127.0.0.1:4100` (Vite does not proxy WebSockets).

### 2.3 Subprotocol Negotiation
- **Client Offer**: The frontend MUST offer the `'tty'` subprotocol: `new WebSocket(url, ['tty'])`.
- **Upstream Enforcement**: The proxy forces `Sec-WebSocket-Protocol: tty` when upgrading the upstream connection to container `ttyd`.

---

## 3. Handshake, Buffering & First-Frame Rewriting

### 3.1 Initial Client Dimensions Frame
Immediately upon connection establishment, the client **MUST** send an initial JSON text frame defining terminal geometry (`{ "columns": 80, "rows": 24 }`) within **5 seconds**; otherwise, or if invalid, the proxy sends a WebSocket close frame with code **1008** (policy violation) and drops the socket. Any client-supplied `AuthToken` is overwritten with the server's per-session credential.

### 3.2 Proxy Buffering & Pre-Handshake Order
- TCP connect timeout: **5 seconds**; upstream 101 handshake timeout: **10 seconds**.
- Pre-handshake client bytes are buffered up to **64 KiB**.
- Upstream handshake completes only on a full `HTTP/1.1 101 ...` header block (`\r\n\r\n`). Any other reply returns `502 BAD_GATEWAY` and drops the buffered first frame.
- Flush order after 101: rewritten first frame, frame remainder, pre-handshake buffered bytes.

### 3.3 Back-Pressure & Streaming Flow
- Bidirectional `pause()`/`drain` back-pressure.
- TCP FIN propagation in both directions.

---

## 4. Lifecycle Management
- At most **4** concurrent terminal sessions (`MAX_TERMINAL_SESSIONS = 4`); a 5th returns `409 TERMINAL_BUSY`.
- Idle timeout (default 30 minutes) when 0 WebSockets are attached; hard lifespan limit (8 hours).
- On lab Start, lab Reset, or `DELETE /api/env/sandbox`, all sandbox sessions are closed (WebSockets closed with code `1001` and removed from the manager) before the sandbox container is removed or recreated.
