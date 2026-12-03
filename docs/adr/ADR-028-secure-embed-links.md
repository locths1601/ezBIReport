# ADR-028 — Secure embed links for published reports and dashboards

- Status: **Accepted by the owner on 2026-11-25, with changes.** The owner set a longer token lifetime, export on by default and HTTP as well as HTTPS frame origins; the answers are recorded at the end. Nothing is implemented yet. Ticket: [TASK-027](../TASK-027.md).
- Owner's request: "tool hiện tại đã có cơ chế embed link cho report chưa (tương tự như power bi)" → "Viết ticket + ADR".
- Related:
  - ADR-004/008 (native React SDK instead of iframes).
  - ADR-024 (runtime procedure parameters).
  - ADR-025 (dashboard export).
  - ADR-026 (DRP accounts, API clients, scopes).
  - [AUTH.md](../AUTH.md), [EMBEDDING_SDK.md](../EMBEDDING_SDK.md), [DEPLOYMENT_IIS.md](../DEPLOYMENT_IIS.md).

## Context (what exists today)

- **Embedding is SDK-only.** `@drp/react-sdk` renders `<ReportViewer>`, `<DashboardViewer>`, `<ArtifactLibrary>` and `<ReportStudio>` inside a React host. The host supplies an access token through a callback. A host that is not a React application, or a portal that accepts only a URL or an `<iframe>`, cannot show a DRP report.
- **API clients (ADR-026 phase 2)** already give a host's back end a 15-minute token through `client_credentials`:
  - Scopes: `datasets:read`, `query`, `artifacts:read`, `artifacts:execute`, `export`.
  - The client is a membership subject with its own dataset and report grants. Scopes never widen grants.
  - Disabling the client stops it on the next request, because membership is resolved on every request.
  - Requests are rate-limited per client.
- **The token is workspace-wide, not report-wide.** A client token reaches every report the client has a grant for. A host cannot hand a browser a token that opens exactly one report with fixed filters.
- **Framing is blocked.** Studio's `index.html` is sent with `Content-Security-Policy: frame-ancestors 'self'` (`StudioHosting.cs`), so other sites cannot frame it. No page exists that shows a single report without the Studio shell.
- **What the viewer calls.** `ReportViewer`/`DashboardViewer` call `getPublishedArtifact`, `executeArtifact`, `exportArtifact` and `listDatasets`, the last one for field labels.
- **Sign-in cookies do not work in an iframe.** The DRP refresh cookie is `SameSite=Strict` on `/v1/auth`, so DRP sign-in inside a third-party iframe cannot keep a session.
- **What Power BI offers, for comparison:**
  - Publish to web: an anonymous public link.
  - Secure embed: an iframe where the viewer signs in.
  - Embedded with an embed token ("app owns data"): the host's back end mints a short-lived token for given reports, optionally with row-level security identities.

## Options considered

| Option | Verdict |
| --- | --- |
| **A. Public link** ("publish to web"): anyone with the URL sees the report, no sign-in | **Rejected for this ADR.** Anonymous access to tenant data breaks the tenant-isolation and authentication invariants (`rules/00_CONTEXT_LOCK.md`). It can only come back as its own decision with explicit PO acceptance of the risk. |
| **B. Secure embed with DRP sign-in inside the iframe** | **Rejected for now.** It needs a `SameSite=None` refresh cookie, which weakens the CSRF protection ADR-026 relies on. Browsers increasingly block third-party cookies anyway, and every viewer would need a DRP account. |
| **C. Embed token + embed page** (host back end mints a short-lived token for one published artifact; DRP serves a frameable page) | **Chosen.** Same model as Power BI "app owns data". It reuses API clients, grants, scopes and rate limits. |
| **D. Keep SDK-only** | Stays available, and the embed token from C also works with the SDK. On its own, D does not answer the request. |

## Decision

### 1. Embed tokens

- **New route:** `POST /v1/embed/tokens`. Only an **API client token** with the new scope `embed:issue` may call it. Users' tokens, other client scopes and embed tokens themselves get 403 `insufficient_scope`.
- **Scopes never widen** (ADR-026): the calling client token must also hold `artifacts:read`, `artifacts:execute` and `datasets:read`, plus `export` when the embed allows export. `embed:issue` alone opens no data. (Added during implementation after the security self-review and the independent review.)
- **The client stays in charge:** a link never outlives the client that issued it (capped at the client's expiry), and every request through it re-reads the client's state and scopes, so disabling the client, its expiry or removing a scope (for example `export`) applies on the next request. Rotating the client's secret does not stop issued links; disable the client to stop them.
- **One identity service:** a node with DRP accounts turned off refuses API client and embed tokens (401), so a validating-only node cannot treat them as a person's token.
- **Locked parameters:** a viewer value for a locked parameter is refused (400 `embed_parameter_locked`), and exports print the locked values.
- **Audit:** each link has its own token ID (`jti`), recorded with the client, artifact, version, export flag and expiry.
- **Rate limit:** each embed token has its own budget, `Identity:EmbedRequestsPerMinute` (default 600), so the viewers of one embed never use up the issuing client's limit, and all embed tokens of one client share `Identity:EmbedClientRequestsPerMinute` (default 3000), so minting many links cannot multiply the load. Minting itself counts against the client's limit.
- **Request** (new schema `embed-token-request.v1`):
  - `artifactId` (required).
  - `lockedFilters`: up to 10 filters. Each is `{ field, operator: eq | in, values }` on a dimension field of the artifact's datasets.
  - `lockedParameters`: values for ADR-024 procedure parameters.
  - `allowExport`: boolean, default `true` (owner's decision). Export still needs the client's `export` grant; without it the request is refused with 400 rather than silently issuing a token without export.
  - `lifetimeMinutes`: 5–720 (12 hours), default 120 (owner's decision).
  - `viewerLabel`: optional, up to 100 characters, for the audit trail only. It must not carry personal data.
- **The server checks before issuing:**
  - The artifact is published.
  - The client holds `read` and `execute` grants on it, plus `export` when `allowExport` is true.
  - Every locked field exists, is a dimension, and is allowed for filtering.
  - Locked parameters pass the same validation as viewer-chosen parameters.
  - Anything invalid → 400 with a field-level code. An artifact the client cannot see → 404, so its existence does not leak.
- **Response** (new schema `embed-token-response.v1`): `{ embedToken, expiresAt, embedUrl }`. `embedUrl` is `/embed/{artifactId}`; the token is not part of it (section 3).
- **The token** is an RS256 JWT signed with the DRP identity key:
  - Standard claims: `iss`, `aud`, `sub` (the client's subject), `tenant_id`, `app_id`, `exp`, a random `jti`.
  - `token_use: "embed"`.
  - `art`: the artifact ID.
  - `pv`: the published version at issue time.
  - `flt` / `prm`: the locked filters and parameters.
  - `exp_ok`: whether export is allowed.
  - Size limit: 8 KB. Larger requests → 400.
- **Stateless:** nothing new is stored. Revocation means disabling the API client, which takes effect on the next request through the membership check, plus the token lifetime (2 hours by default, at most 12).
- **Audit:** every issue and every refusal is written to `drp.AuthAudit` with event `embed_token`, the client, the artifact and `viewerLabel`, never the token. `Event` has no enum constraint, so no migration is needed.

### 2. What an embed token can reach (server-enforced)

A new branch in the request pipeline, next to the API-client scope check, applies when `token_use` is `embed`:

| Route | Allowed when |
| --- | --- |
| `GET /v1/artifacts/{art}/published` | The ID equals `art`, and the published version still equals `pv`. Otherwise 409 `embed_version_changed`. |
| `POST /v1/artifacts/{art}/query` | The ID equals `art`. Locked filters are **added server-side** to every query and combined with AND. A client filter on a locked field → 400. Locked parameters replace client values. |
| `POST /v1/artifacts/{art}/export` | `exp_ok` is true. The same locked filters and parameters apply. |
| `GET /v1/datasets/{id}` | `id` is a dataset used by `art`. The viewer is changed to ask for those datasets instead of the whole catalog. |
| Anything else | 403 `embed_scope`. |

- The membership check (`ResolveAsync`) and grant checks still run on every request.
- The embed branch can only narrow what the client could already do, never widen it.

### 3. The embed page

- **Page:** `GET /embed/{artifactId}` is a second entry point (`embed.html`) in the Studio build, served by `StudioHosting` from `wwwroot`. It renders only `ReportViewer` or `DashboardViewer`, with no Studio navigation and no sign-in.
- **The token travels in the URL fragment:** `https://drp.example.com/embed/{id}#token=...`.
  - Fragments are never sent to the server, never written to IIS or proxy logs, and never put in the `Referer` header.
  - The page reads the token, removes it from the address bar with `history.replaceState`, and keeps it in memory only: no storage, no cookies.
  - The `/v1` rule that rejects query strings stays as it is.
- **Expiry:** when the token is about to expire, the page shows "This view has expired. Reload the page." In phase 2 a host may push a fresh token with `postMessage`. That message is accepted only from an allowed origin (below) and only as `{ type: "drp:embed-token", token }`.
- **Framing:**
  - `embed.html` is sent with `Content-Security-Policy: frame-ancestors <allowed origins>`.
  - Phase 1: an operator setting `Embed:AllowedFrameAncestors`, one list for the whole deployment. Each entry is an absolute `http://` or `https://` origin with no path, query or wildcard, validated at startup like `CorsSettings`. HTTP origins are allowed by the owner's decision; DRP itself still runs on HTTPS in production.
  - Empty list (the default) → embedding stays off and the page answers 404.
  - Studio's own `index.html` keeps `frame-ancestors 'self'`.
- **Headers:** `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` on `embed.html`, and a Content Security Policy that allows only the page's own scripts and API (`script-src 'self'`, `connect-src 'self'`, `base-uri 'none'`, `object-src 'none'`) besides `frame-ancestors`.

### 4. Studio

- A published report or dashboard gets an **Embed** action. It shows:
  - the embed URL pattern;
  - a back-end snippet: `client_credentials` → `POST /v1/embed/tokens` → iframe `src`;
  - a ready `<iframe>` example;
  - the frame-ancestor origins currently allowed.
- The action contains no secret and creates nothing. API clients are still created under **API clients** by an administrator.

### 5. Contracts and parity

- **New contract pieces:** schemas `embed-token-request.v1` and `embed-token-response.v1`, the OpenAPI path, C# records, TypeScript types, the `embed:issue` scope, and new error codes `embed_scope`, `embed_version_changed` and `embed_filter_locked`.
- **SDK parity:** a host using `@drp/react-sdk` can pass the same embed token from `getAccessToken` and gets the same restrictions.

## Consequences

- **Gain:** non-React portals, intranets and other vendors' web apps can show a DRP report with one iframe. Access stays tied to an API client, its grants and an audit trail. Locked filters give per-viewer row restriction (for example one department) without a DRP account per viewer.
- **Cost:**
  - New security surface: token minting, a route allowlist, server-side filter injection, and a frameable page.
  - Additive contract changes.
  - A second front-end entry point.
- **Residual risks:**
  - Anyone who copies the iframe URL from the host page can open the same view until the token expires. With the owner's default of 2 hours and maximum of 12 hours, that window is long. Mitigations: one artifact, locked filters, `viewerLabel` in the audit trail, and disabling the API client, which stops every token it issued on the next request.
  - **HTTP host pages:** the token travels inside the host page's HTML. On an `http://` host page, anyone on the network path can read it and reuse it until it expires, including its export right. The Studio Embed action and EMBEDDING_SDK.md must recommend HTTPS host pages and say plainly what HTTP allows.
  - **Export on by default:** a leaked token can download the data, not only view it. Hosts that do not need export should send `allowExport: false`.
  - A host that mints tokens too freely (for example from a public page with no sign-in of its own) effectively publishes the report. That is the host's responsibility, and the docs must say so plainly.
- **Testing:** HTTP and tenant tests now exist only in the SQL suite (ADR-027), so the security negatives of this feature need a disposable SQL Server (CI) to run. Pure logic gets smoke checks:
  - claim parsing;
  - route allowlist;
  - filter merging.

## Owner's answers (2026-11-25)

| # | Question | Answer |
| --- | --- | --- |
| 1 | Locked filters in phase 1? | **Yes**: "có thể khóa bộ lọc, ví dụ chỉ phòng ban A". |
| 2 | Who may frame DRP? | **One deployment-wide list** set by the operator. Inferred: the owner described a single allowed-origin rule and no per-tenant screen. |
| 3 | Token lifetime | **Default 120 minutes, maximum 12 hours** ("sống 120 phút, tối đa 12h"). Replaces the proposed 15/60. |
| 4 | Export inside an embed | **On** ("Vẫn cho export"). `allowExport` defaults to `true` and still needs the client's `export` grant. |
| 5 | Token renewal | Not answered. Phase 1 keeps **reload only**; `postMessage` renewal stays in phase 2 unless the owner asks for it. |
| 6 | Public link (option A) | Not in the owner's list, so it **stays out of scope**. |
| — | Frame origins | **HTTP and HTTPS** ("Cho phép cả HTTP và HTTPS"). Replaces the proposed HTTPS-only rule. |
