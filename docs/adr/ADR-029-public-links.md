# ADR-029 — Public links ("Publish to web")

- Status: **Accepted by the owner on 2026-11-26** ("Làm nó luôn đi em", after the risks below were explained). It reverses the "out of scope" verdict on option A of [ADR-028](ADR-028-secure-embed-links.md) for this feature only. Ticket: [TASK-028](../TASK-028.md). Conflict record: [CONFLICT-029](../CONFLICT-029-public-links.md).
- Owner's request: like Power BI "Publish to web": a link or `<iframe>` code that shows a report on the Internet to people without an account.

## Context

- **CTX-08** requires a trusted identity and a server-side permission lookup for every request. A public link has no viewer identity by design. This is a deliberate, owner-approved exception, limited to what is listed here.
- **ADR-028** already gives every building block a safe public view needs: a token that opens one published artifact only, server-side locked filters and parameters, route allowlist, per-request recheck of the issuing API client, per-token and per-client rate limits, a frameable `/embed` page with a strict CSP.
- **API clients (ADR-026)** are memberships with their own grants, state and expiry.

## Decision

A **public link** is a hidden API client that only DRP can use, with grants on exactly one published report or dashboard. Opening the link makes DRP mint a short-lived embed token for it, and the existing embed pipeline does the rest.

1. **Off by default.** `PublicLinks:Enabled` (server setting, default `false`); optional `PublicLinks:Tenants` limits it to listed tenants. When off, no link can be created or opened (404).
2. **Workspace administrators only** (`CanManageUsers`) create, list and revoke links. The creator must be able to read and run the artifact (and export it, for an export link). Studio shows a clear warning before creating one.
3. **What a link is:** a random 256-bit secret in the URL `/p/{secret}`, stored only as SHA-256 (`drp.PublicLinks`, migration 013). The full URL is shown **once**; it cannot be read back (like an API client secret). Revoke and create a new one to "rotate". A link has a title, an optional expiry, export **off by default**, and optional locked filters and parameters (API; Studio sets title, expiry and export).
4. **The hidden client:** creating a link also creates an API client (`client:` subject, never listed under API clients, never usable with client credentials because its secret is random and never shown) with scopes `artifacts:read artifacts:execute datasets:read` (+ `export`), and grants on the one artifact (read, execute, export) and its datasets (read, query). Revoking disables the client and its membership, so open views stop on their next request.
5. **Opening a link:** `/p/{secret}` serves the embed page. The page calls `POST /v1/public/session` with the secret in the body (never in an API URL). The server checks the setting, the tenant, revocation and expiry, then mints a **15-minute** embed token (ADR-028) for the hidden client at the artifact's **current** published version, with the link's locks. The page renews it before it expires. Republishing the report updates what public viewers see.
6. **Anti-abuse:** `POST /v1/public/session` is limited per client address (60 per minute); each view token and each link (all its tokens together) are limited as in ADR-028. Pages send `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and the embed CSP with `frame-ancestors *` (any site may embed a public link, as in Power BI).
7. **Audit:** creation and revocation are written to `drp.AuthAudit` (`public_link`). Views and refused session attempts are not audited row by row (anyone could flood the table with them).
8. **What an anonymous viewer may change** (independent review, 2026-11-26): only filters on the dimensions the visuals show, with the operators a click produces (`eq`, `in`, a period range `gte`/`lt`); no procedure parameter values (the published defaults or the link's locks apply). Without this, filters on fields the report does not show would turn an aggregated report into a row-by-row oracle over its datasets.
9. **Clean-up always works:** listing and revoking links work while public links are turned off; only creating and opening need the feature. Hidden clients are marked on the client row (`drp.ApiClients.IsPublicLink`, migration 013).
10. **Load:** view tokens of public links get smaller budgets (`PublicLinks:ViewRequestsPerMinute` 120 per token, `PublicLinks:LinkRequestsPerMinute` 600 per link), sessions are limited per link (300 per minute) and per address (60 per minute, IPv6 by /64). The creator must be able to query every dataset of the artifact.

## Consequences

- **Accepted risks (owner):** anyone with the URL sees the report until it is revoked or expires; the URL appears in browser history, IIS logs and anywhere it is pasted; search engines are asked not to index it but may still learn it from other pages. Data shown is the artifact's data for the hidden client's grants, filtered by the link's locks, at the current published version.
- **Kept safe:** a link reaches only one artifact and its datasets (ADR-028 allowlist), never the catalog, raw queries, authoring or administration; no viewer can widen the locks; export only when the link allows it; revocation is immediate.
- **Cost:** migration 013, five additive contracts, admin screens, a second entry route for the embed page.
- **Rollback:** set `PublicLinks:Enabled=false` (all links stop at once); migration 013 has a down script (requires the table to be empty).

## Residual risks after review

- Public views still share the tenant's query capacity (4 concurrent queries per tenant); heavy public traffic can slow signed-in users of that tenant until a separate pool exists (TASK-010 area).
- Behind a reverse proxy or CDN, all viewers share one address for the session limit unless forwarded headers are configured.
- A link stops up to 5 minutes before its expiry (sessions shorter than 5 minutes are not issued).
- The dataset grants of a link's hidden client are not shown on the Users and access screen; revoke the link to remove them.

## Not decided / later

- Snapshot links (precomputed data instead of live queries), view counts, per-tenant enablement in Studio, locked filters in the Studio form.
