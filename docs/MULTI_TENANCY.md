# MULTI-TENANCY ARCHITECTURE — Database-Per-Customer Isolation

**Product:** Dynamic Reporting Platform (DRP)
**Tenancy Model:** Separated (Database-per-Customer for Business Data + Central Metadata Store)
**Security Level:** Zero Trust, Strict Fail-Closed Boundaries
**Last synchronized:** 2026-11-15 against the code and migrations 001–006. Details: [AUTH.md](AUTH.md), [METADATA.md](METADATA.md).

---

## 1. Tenancy Model Overview

DRP is designed for enterprise environments where customers cannot share tables or databases because of regulatory, privacy and compliance requirements.

```
┌────────────────────────────────────────────────────────┐
│              Central Metadata Database                 │
│                 (SQL Server, drp schema)               │
│                                                        │
│  drp.Tenants / Applications   drp.Datasets / Versions  │
│  drp.ApplicationTenants       drp.DatasetGrants        │
│  drp.Memberships              drp.Artifacts / Versions │
│  drp.TenantDataSources        drp.ArtifactGrants       │
│  drp.ApprovedViews            drp.ExcelImportSnapshots │
└──────────────────────────┬─────────────────────────────┘
                           │ Resolves connection (secret reference)
                           ▼
          ┌───────────────────────────────────┐
          │    SqlTenantConnectionFactory     │
          └───────┬───────────────────┬───────┘
                  │                   │
                  ▼                   ▼
     ┌────────────────────────┐  ┌────────────────────────┐
     │   Tenant A Database    │  │   Tenant B Database    │
     │      (SQL Server)      │  │      (SQL Server)      │
     │                        │  │                        │
     │  approved views        │  │  approved views        │
     │  reporting_import.*    │  │  reporting_import.*    │
     │  (Excel snapshots)     │  │  (Excel snapshots)     │
     └────────────────────────┘  └────────────────────────┘
```

---

## 2. Tenant Context Binding & Authentication Flow

### 2.1 Server-Side Context Resolution
1. **Never trust a client tenant ID:**
   - Any query string on a `/v1` route returns `400 Bad Request`.
   - An `X-Tenant-Id` or `X-App-Id` header returns `400 Bad Request`.
   - Request bodies are strict DTOs: an unknown property such as `tenantId` is rejected.
2. **JWT validation** (always on, see [AUTH.md](AUTH.md)):
   - Issuer (`iss`) must equal the configured HTTPS issuer.
   - Audience (`aud`) must equal the configured audience.
   - The signature must be RS256. The key is either `Authentication:PublicKeyPem` (RSA ≥ 2048 bits) or discovered through OIDC metadata from the issuer.
   - Expiry is required, with zero clock skew.
   - The token must carry exactly one non-empty `iss`, `sub`, `tenant_id` and `app_id` claim, each at most 256 characters.
3. **Enrollment and membership check on every request** (`SqlMetadataRepository`; there is no configuration fallback):
   - The tenant, the application and the application–tenant link must all be enabled (`IsEnabled = 1`).
   - Exactly one enabled `drp.Memberships` row must match `(TenantId, AppId, Issuer, Subject)` using binary-exact comparison.
   - Dataset grants are loaded for that membership. Revocations take effect on the next request.
4. **Fail-closed semantics:** a token that is valid cryptographically but is not enrolled or has no membership gets `403 Forbidden`. If metadata is unavailable the API returns `503`. No default or fallback tenant is ever assumed. There is no demo authentication; the API refuses to start without the metadata connection string and an HTTPS issuer and audience.

---

## 3. Strict Resource Isolation Policies

| Domain | Isolation Mechanism | Failure Response |
|---|---|---|
| **DataSources** | Aliases are resolved within the `(TenantId, Alias)` primary key. | Not resolvable from another tenant. |
| **Catalog / Datasets** | Catalog queries filter on the authenticated tenant, app and dataset grants. | Tenant B never sees metadata, names or fields of tenant A. |
| **Artifacts (Reports/Dashboards)** | Artifacts are keyed by `(TenantId, AppId, ArtifactId)` and checked against artifact grants. | Another tenant's artifact returns `404 Not Found`. |
| **Query Execution** | SQL is compiled from the tenant's published dataset version and executed on that tenant's connection only. | Queries cannot cross database boundaries. |
| **Excel Ingestion** | Staging tables are created in the authenticated tenant's database (`reporting_import`). | Cross-tenant writes are not possible through the API. |
| **Exports (PDF/XLSX)** | Re-checks membership, artifact `CanExecute` + `CanExport` and the dataset query grant before rendering. | `401` without authentication, `404` for other tenants' artifacts, `403`/`404` without the grant. |
| **Caching** | No query result cache is implemented. If one is added, keys must include tenant, dataset version and effective permissions (PROJECT §7). | — |

**Not implemented yet:** row-level policies inside one tenant (DECISIONS open question 3) and grant-management APIs. Grants are provisioned by operators.

---

## 4. Verification & Negative Security Tests

- `backend/Reporting.SqlTests` is the only suite that tests isolation over HTTP. It runs a real signed-JWT host against real SQL Server databases: parallel tenant A/B requests, cross-tenant query isolation, routing, catalog, artifact grants, revocation, and that tokens and keys never appear in logs. It runs only when `DRP_SQL_TEST_ADMIN_CONNECTION` points at a disposable SQL Server (CI starts one in Docker); otherwise it reports `NOT RUN`. It connects as `sa`, so it does not prove the least-privilege runtime permissions (see [DOCS-SYNC-2026-11-15.md](DOCS-SYNC-2026-11-15.md)).
- The former `Reporting.AuthTests` suite (tampered signatures, wrong audiences, forged claims, IDOR guesses over the Demo store) was removed with Demo mode on 2026-11-25 and not ported (ADR-027 in [DECISIONS.md](DECISIONS.md)). Those negative token cases are a known gap until they are rebuilt on SQL.
