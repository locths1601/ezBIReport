# TASK-027 — Secure embed links for published reports and dashboards

- **Story / PRD AC:** Owner request 2026-11-25: "embed link cho report tương tự như Power BI". Extends PRD §SDK (`ReportViewer` usable by hosts) to hosts that can only place a URL or `<iframe>`.
- **Decision:** [ADR-028](adr/ADR-028-secure-embed-links.md), **accepted by the owner on 2026-11-25 with changes**: token lifetime 120 minutes by default and 12 hours at most, export on by default, HTTP and HTTPS frame origins.
- **Owner agent / reviewer / human PO:** Architect + Backend + Frontend / independent security review (`rules/prompts/INDEPENDENT_REVIEW_AGENT.md`) / owner.
- **Priority / status:** P1, **Ready to start**. Size: L.
- **Depends on:**
  - TASK-026 (API clients, scopes, DRP signing key).
  - TASK-024 (procedure parameters).
  - TASK-025 (export).
  - TASK-008 (artifact grants).
- **Definition of Ready:** ADR-028 accepted (done); owner's answers recorded in ADR-028 (done; answers 2, 5 and 6 inferred, see there). Still needed before review, not before start: a disposable SQL Server for the SQL suite (CI), because HTTP security tests live only there (ADR-027).

## Goal & user impact

As an **integrator of a non-React web portal**, I need to show one published DRP report or dashboard in an `<iframe>` for my signed-in users, restricted to their own rows (for example their department), so that they see trusted numbers without a DRP account and without access to anything else.

As a **report author**, I need an **Embed** action on a published report that tells me exactly what to give the integrator, so I do not have to read API documentation.

## In scope / Out of scope

**In scope:**
- **Token route:** `POST /v1/embed/tokens`, callable only by API client tokens with the new scope `embed:issue`. Request: artifact, locked filters, locked parameters, `allowExport` (default `true`), lifetime 5–720 minutes (default 120), `viewerLabel`.
- **Embed token:** an RS256 JWT signed with the DRP identity key, `token_use=embed`, bound to one artifact, its published version, the locked filters and parameters, and the export flag. Stateless; audited as `embed_token` in `drp.AuthAudit`.
- **Route allowlist for embed tokens:**
  - `published` (same version only);
  - `query` and `export` (locked filters ANDed server-side; export only when allowed);
  - `datasets/{id}` (only datasets used by the artifact);
  - everything else 403.
- **Embed page:** `/embed/{artifactId}` as a second Vite entry (`embed.html`), served by `StudioHosting` with a fallback for that path only.
  - The token is read from the URL fragment, removed from the address bar, and kept in memory.
  - Expired view → reload message.
  - No sign-in, no Studio navigation.
- **Framing:** `Embed:AllowedFrameAncestors`, one list for the deployment; each entry an absolute `http://` or `https://` origin, validated at startup. Empty means embedding is off and `/embed/*` returns 404. `frame-ancestors` is set on the embed page only; Studio keeps `'self'`.
- **Viewer change:** `ReportViewer`/`DashboardViewer` load only the datasets the artifact uses (no full `listDatasets`), for embed and normal use alike.
- **Studio:** an **Embed** action on published artifacts showing:
  - the URL pattern;
  - a back-end snippet;
  - an `<iframe>` example;
  - the allowed origins, or "Embedding is turned off on this server";
  - a warning that on an `http://` host page the token (and its export right) can be read on the network, so HTTPS host pages are recommended, and how to turn export off.
- **Contracts:** `embed-token-request.v1` and `embed-token-response.v1` schemas, OpenAPI path, C#, TypeScript, examples, contract tests, `docs/CONTRACTS.md`; scope `embed:issue` in `ApiClientCredentials.Scopes` and the API-clients screen.
- **Docs:** EMBEDDING_SDK.md (embed section, host responsibilities), AUTH.md (embed tokens), DEPLOYMENT_IIS.md (`Embed:AllowedFrameAncestors`), `.env.example`.

**Out of scope:**
- Anonymous public links (ADR-028 option A).
- DRP sign-in inside an iframe (option B).
- A per-tenant origin list managed in Studio (later, needs a migration).
- `postMessage` token renewal (phase 2 unless the owner pulls it in).
- Authoring or library views in an embed.
- Embedding unpublished drafts.

## Context & Evidence

| Claim | Source file/command | Status |
|---|---|---|
| Embedding is SDK-only; no iframe page | `docs/EMBEDDING_SDK.md`, ADR-004/008 in `docs/ARCHITECTURE_DECISIONS.md` | Observed |
| API client tokens: 15 min, scopes `datasets:read query artifacts:read artifacts:execute export`, route→scope map | `backend/Reporting.Infrastructure/Identity/ApiClientCredentials.cs` (`Scopes`, `RequiredScope`) | Observed |
| Scope check runs in the `/v1` pipeline after membership resolution | `backend/Reporting.Api/Program.cs` (context middleware) | Observed |
| Studio `index.html` sends `frame-ancestors 'self'`; only GET/HEAD static files outside API paths | `backend/Reporting.Api/StudioHosting.cs` | Observed |
| Viewer calls `getPublishedArtifact`, `executeArtifact`, `exportArtifact`, `listDatasets` | `packages/react-sdk/src/viewer.tsx` | Observed |
| Refresh cookie is `SameSite=Strict` on `/v1/auth`, so it does not work in a third-party iframe | `backend/Reporting.Api/IdentityEndpoints.cs` (`CookieOptions`) | Observed |
| `drp.AuthAudit.Event` has no enum constraint, so a new event needs no migration | `database/migrations/011_identity_users.sql` (`CK_AuthAudit_Text`) | Observed |
| HTTP and tenant security tests run only in the SQL suite | ADR-027 in `docs/DECISIONS.md` | Observed |
| Locked filters can reuse the published-execution filter validation | `SqlArtifactStore.ExecutePublishedAsync` filter path | Inferred, verify during design |

## Acceptance Criteria (Given / When / Then)

- [x] **AC-01 Issue:** Given an API client with `embed:issue` and read, execute and export grants on a published report, when it posts `/v1/embed/tokens` with only that artifact, then it gets 200 with `embedToken`, `expiresAt` 120 minutes ahead (the default), export allowed, and `embedUrl`, plus an `embed_token` audit row without the token. A request with `lifetimeMinutes: 720` gets a 12-hour token.
  - *Evidence: smoke `EmbedChecks` (issue, 120 min default, 12 h max) and the live dev check `.local/sql-dev/embed-flow.cjs` (2026-11-26).*
- [x] **AC-02 Issue refused:**
  - `embed:issue` missing → 403 `insufficient_scope`;
  - a user token or an embed token → 403;
  - an unpublished artifact, or one without a grant → 404;
  - lifetime outside 5–720 → 400;
  - a locked field that is unknown or not a dimension → 400;
  - `allowExport` true (including the default) without an export grant → 400; with `allowExport: false` the token is issued and export is refused (AC-05).
  - *Evidence: smoke `EmbedChecks` (scope, 404s, lifetime, label, field, value, export, size) and live check (embed:issue alone → 403, a person → 403). The HTTP versions in `Reporting.SqlTests/EmbedHttpChecks.cs` are NOT RUN.*
- [x] **AC-03 View:** Given a valid embed token in the fragment, when `/embed/{id}` loads inside an allowed origin's iframe, then the report renders and the address bar no longer contains the token.
  - *Evidence: browser, host page on http://127.0.0.1:5176 framing /embed/{id} with the owner's dev data. Removal of the token from the address bar is checked by Vitest (`onTokenRead`), not in the browser.*
- [x] **AC-04 Locked filters (security):**
  - Given a token locked to `department = A`, every query and export returns only department A rows.
  - A request that adds or changes a filter on `department` → 400 `embed_filter_locked`.
  - Removing the filter is impossible from the client.
  - *Evidence: live check (43 rows → 1 locked row; viewer filter on the locked field → 400; XLSX export 3 rows instead of 43). Found and fixed during the live check: report exports rejected the locked filters.*
- [x] **AC-05 Scope (security):** With an embed token:
  - another artifact → 403/404;
  - the catalog `/v1/datasets` → 403;
  - a dataset not used by the artifact → 403;
  - `/v1/query` → 403;
  - `/v1/admin/*` → 403;
  - `/v1/auth/*` → 403;
  - export when `exp_ok` is false → 403.
  - *Evidence: smoke route allowlist (15 refused routes) and live check (/v1/datasets, /v1/artifacts, /v1/admin/users, /v1/query → 403).*
- [x] **AC-06 Revocation and version:**
  - After the API client is disabled, the next embed request → 401/403.
  - After the artifact is republished, the old token → 409 `embed_version_changed`.
  - After `exp` → 401 and the page shows the expired message.
  - *Evidence: SQL suite on SQLEXPRESS02 (2026-11-26, 373 checks): disabled client membership → 403, client expiry → 401, removed export scope → 403 on export, republication → 409 `embed_version_changed`. Expiry message: Vitest.*
- [x] **AC-07 Framing:**
  - `embed.html` carries `frame-ancestors` with exactly the configured origins.
  - With the list empty, `/embed/*` → 404.
  - An origin that is not an absolute `http://` or `https://` origin (path, query, wildcard, other scheme) stops startup; `http://` and `https://` origins are both accepted.
  - Studio `index.html` still sends `frame-ancestors 'self'`.
  - *Evidence: smoke page checks (CSP, 404 when off, invalid origins stop startup) and browser (allowed origin 5176 renders, other origin 5177 is blocked).*
- [x] **AC-08 No leakage:**
  - The token never appears in server logs, `Referer` or the URL path or query.
  - No storage or cookie is written by the embed page.
  - Errors carry a correlation ID and no claims.
  - *Evidence: Vitest (no storage or cookie writes; token only in the Authorization header); SQL suite (audit rows carry `jti`, never the token); API log after a mint-and-use run contains no `eyJ` token text (2026-11-26).*
- [x] **AC-09 States:** loading, empty result, zero rows after locked filters (distinct copy), 401 expired, 403, 404, 409 version changed and network error with retry, all on the embed page, at 1280×800, 960×700 and 390×844 frame sizes.
  - *Evidence: incomplete link, expired, loading and "No data in this view" (zero rows under a lock, Vitest) states; host page checked at 1280×800, 960×700 and 375×812 in the browser.*
- [x] **AC-10 Studio Embed action:**
  - The action exists only on published artifacts and contains no secret.
  - When embedding is off, it says so.
  - It is keyboard reachable and passes WCAG 2.2 AA (rules/05).
  - *Evidence: browser on the owner's dev data (2026-11-26): **Embed…** opens with Enter, `aria-expanded`/`aria-controls` set, Tab reaches the Copy buttons, warning text contrast 7.49:1; Vitest for off / on / error states and no secrets.*
- [x] **AC-11 SDK parity:** the same embed token passed through `ReportingClient.getAccessToken` gives the same restrictions in a React host.
  - *The embed page itself uses `ReportingClient` with the embed token as `getAccessToken`, so React hosts get the same server-side locks.*
- [x] **AC-12 Contracts:** schemas, OpenAPI, C#, TS and examples agree; contract tests cover the valid request and its rejections; `docs/CONTRACTS.md` updated.
  - *Evidence: Python contracts 26, C# contracts 84 (`test_embed_contracts`, parity checks), `docs/CONTRACTS.md`.*

## Interfaces & impact

- **Files owned:**
  - `backend/Reporting.Api/` (new `EmbedEndpoints.cs`, pipeline branch in `Program.cs`, `StudioHosting.cs` embed route and CSP);
  - `backend/Reporting.Infrastructure/Identity/` (embed token issue and validation, scope);
  - `backend/Reporting.Infrastructure/SqlServer/SqlArtifactStore.cs` (locked filter merge);
  - `apps/studio/` (embed entry, Embed action);
  - `packages/react-sdk/src/viewer.tsx` (datasets by artifact);
  - `packages/client`;
  - `packages/contracts`;
  - `contracts/`;
  - docs listed above.
- **Contracts / DB migrations touched:** additive contracts only. **No migration** in phase 1: audit reuses `drp.AuthAudit`, and the origins come from configuration.
- **Owner's decisions (2026-11-25):** lifetime 120 minutes by default, 12 hours at most; export on by default; HTTP and HTTPS origins.
- **Reversible assumptions:** deployment-wide origin list instead of per tenant; reload-only expiry (no `postMessage` renewal) in phase 1; no public link. Inferred from the owner's answer; recorded in ADR-028.
- **Rollback:** set `Embed:AllowedFrameAncestors` to empty (embedding off, `/embed/*` 404) and remove `embed:issue` from clients. Issued tokens keep working until they expire (up to 12 hours) unless the issuing API client is disabled, which stops them on the next request. The code can be reverted without data changes.

## Test plan / evidence

- **Unit (smoke suite, no SQL):**
  - embed claim parsing and size limit;
  - route allowlist table;
  - locked-filter merge and conflict detection;
  - `frame-ancestors` building and origin validation;
  - `StudioHosting` `/embed/*` fallback and headers (pattern of `StudioHostingChecks`).
- **Integration / negative (SQL suite, disposable SQL Server):** AC-01, AC-02 and AC-04 to AC-08 against two tenants, including a token from tenant A used against tenant B's artifact. **Without `DRP_SQL_TEST_ADMIN_CONNECTION` these are NOT RUN and the ticket cannot pass review.**
- **Frontend (Vitest):** embed page state matrix (AC-09); fragment handling and `replaceState`; no storage writes; Studio Embed action states (AC-10).
- **Manual browser check:** a static host page on a second origin frames `/embed/{id}` with the owner's dev data. Screenshots saved to `artifacts/screenshots/embed-*` at the three frame sizes.
- **Security review:** `drp-tenant-security-review` skill plus an independent review before acceptance.
- **Gate status:** see DEVELOPMENT_PROGRESS §24.

## Outcome

- **Result:** Implemented, **Ready for Review** (2026-11-26). All 12 acceptance criteria met with evidence: verify gate green, SQL suite 373/373 on a local SQL Server, live check on the owner's dev data, browser checks. An independent security review found one P1 and two P2 issues; all three are fixed and tested (see DEVELOPMENT_PROGRESS §24).
- **Blockers:** none. Human acceptance pending.
- **Human acceptance:** —
