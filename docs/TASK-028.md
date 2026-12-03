# TASK-028 — Public links ("Publish to web")

- **Decision:** [ADR-029](adr/ADR-029-public-links.md), accepted by the owner 2026-11-26. Conflict record: [CONFLICT-029](CONFLICT-029-public-links.md).
- **Priority / status:** P1, **Ready for Review** (2026-11-26); all ACs met, including the browser check on the owner's dev data. Size: L. Owner: Architect + Backend + Frontend.
- **Depends on:** TASK-027 (embed tokens, embed page), TASK-026 (API clients, administrators).

## Goal & user impact

As a **workspace administrator**, I can publish one report or dashboard to the web as a link or `<iframe>` code, so people without an account can see it; I can see every public link of my workspace and revoke any of them at once.

## Scope

- **In:** migration 013 `drp.PublicLinks`; hidden API client per link; `GET/POST /v1/admin/public-links`, `POST /v1/admin/public-links/{id}/revoke`; anonymous `POST /v1/public/session`; `/p/{secret}` page (embed page, session renewal); settings `PublicLinks:Enabled`, `PublicLinks:Tenants`; Studio "Publish to web…" on published reports (administrators) and a **Public links** admin page; contracts, docs, tests.
- **Out:** snapshot links, view counts, Studio form for locked filters, per-tenant enablement in Studio.

## Acceptance Criteria

- [x] **AC-01 Create:** an administrator who can read and run a published artifact creates a link (title, optional expiry, export off by default) and gets the URL once; the secret is stored only as a hash; creation is audited.
  - *SQL suite (2026-11-26): administrator creates a link, URL once, list never contains the secret, audit without the secret; Vitest for the Studio panel.*
- [x] **AC-02 Refuse create:** non-administrators → 403; feature off or tenant not allowed → 404; unpublished or unreadable artifact → 404; export link without the creator's export right → 400; expiry in the past → 400.
  - *SQL suite: a non-administrator 403, tenant not enabled 404 on create, export link without the creator's export right 400, past expiry 400, unknown artifact 404; smoke: the creator must be able to query every dataset.*
- [x] **AC-03 Open:** `/p/{secret}` shows the report without sign-in; the API URL never contains the secret; the session token lasts 15 minutes and is renewed by the page.
  - *SQL suite and Vitest: anonymous session with the secret in the body only, 15-minute token, report shown under the link title; renewal scheduled a minute before expiry (Vitest covers opening, not the timer).*
- [x] **AC-04 Reach (security):** a public session reaches only its artifact and its datasets (ADR-028 allowlist); catalog, raw query, other artifacts, admin and auth routes → 403.
  - *SQL suite: catalog, artifacts list, admin, embed settings and raw query 403; filters on fields the visuals do not show, other operators and parameter values 400 (independent review P1).*
- [x] **AC-05 Stop:** revoked, expired, feature off, or tenant removed from `PublicLinks:Tenants` → the page shows "This link is no longer available" and existing sessions stop on their next request.
  - *SQL suite: revoked → open view 403 and new session 404; expired → 401 and 404; feature off → 404; delisted tenant refused in the pipeline (code review). Vitest: "This link is no longer available".*
- [x] **AC-06 Hidden client:** link clients do not appear under API clients and cannot get client-credential tokens.
  - *SQL suite: hidden client absent from API clients, update and rotate-secret 404, `IsPublicLink=1` on the client row; client credentials refused by query.*
- [x] **AC-07 Abuse limits:** session creation limited per address; view tokens and links limited as in ADR-028; pages send `noindex`, `no-referrer`, `no-store` and the embed CSP with `frame-ancestors *`.
  - *Smoke: /p page headers (noindex, no-store, no-referrer, CSP with frame-ancestors *), malformed paths 404; limits per address (IPv6 /64), per link and per view token (code and smoke for the address key; load not tested).*
- [x] **AC-08 Studio:** "Publish to web…" with a plain warning, and a **Public links** page listing title, report, created, expiry, export, state, with Revoke (confirm). Keyboard reachable.
  - *Vitest: Publish to web warning gate, export off by default, link and iframe shown once; Public links list, revoke with confirmation, works while the feature is off; focus moves to Cancel on confirm and back to Revoke on cancel.*
  - *Browser (2026-11-26, owner's dev `DRP_Metadata` at schema 13, `PublicLinks:Enabled=true`, administrator):*
    - *created a link on a published report; link and iframe were shown once;*
    - *`/p/…` without sign-in showed the real data with no Parameters bar and no Export; the secret appeared only in the session request body; page headers were noindex, no-store, no-referrer, CSP `frame-ancestors *`;*
    - *Public links listed the row; Revoke with the keyboard → confirm → Revoked; reloading `/p/…` showed "This link is no longer available".*
  - *Fixed during the check: Created showed the UTC date (now local dd/mm/yyyy); focus was lost when the confirmation opened.*
  - *The test link "Browser check TASK-028" stays in the list as Revoked.*
- [x] **AC-09 Migration:** 013 up/down, grants, version 13, SQL checks (apply, ledger, rollback guard).
  - *SQL suite: version 13 recorded, `drp.PublicLinks` grants SELECT/INSERT/UPDATE only, `IsPublicLink` column; down script refuses while links or hidden clients exist (not executed).*
- [x] **AC-10 Contracts:** schemas, OpenAPI, C#, TS, examples and contract tests agree.
  - *Python contracts 27, C# contracts 87, examples and `test_public_link_contracts`.*

## Test plan

Smoke (pure rules: secret format/hash, settings), SQL suite on the owner-approved local instance (HTTP: create, open, reach, revoke, expiry, hidden client, two tenants), Vitest (page states, Studio panel and list), browser check against the owner's dev data **only after the owner allows migration 013 to be applied there**.
