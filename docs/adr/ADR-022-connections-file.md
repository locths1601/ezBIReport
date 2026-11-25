# ADR-022 — Server-local connections file for SQL Server sources

- Status: **Accepted by the owner on 2026-11-19** ("phức tạp quá, cứ đẻ ra 1 file configconnectsqlsv.json rồi add vào đó là xong mà").
- Date: 2026-11-19. Ticket: [TASK-022](../TASK-022.md). Builds on [ADR-021](ADR-021-data-source-catalog-ui.md).
- Context:
  - Under ADR-021, adding a tenant database takes two steps on the server: an environment variable `DRP_SOURCE_*` that holds the connection string, and a `SourceSecrets:Assignments` entry that assigns it to a tenant. Then the API must restart.
  - The owner found this too complex and asked for one file where connections are added.
  - The hard rules still apply: no connection string or credential in the browser, API responses, logs, fixtures or Git, and no tenant may claim another tenant's connection.

## Decision

1. **One JSON file on the API server.**
   - Location: `connections.json` in the API content root (next to the deployed API), or the path in `ConnectionsFile:Path`.
   - Each entry has a `name`, a `tenantId`, a read-only `connectionString` and an optional `importConnectionString` (Excel import writer).
   - [`backend/Reporting.Api/connections.example.json`](../../backend/Reporting.Api/connections.example.json) is the template.
2. **The file feeds the existing ADR-021 mechanism; the wire contract does not change.**
   - An entry named `HR_SAMPLE` provides the references `env:DRP_SOURCE_HR_SAMPLE` and, if it has an import connection, `env:DRP_IMPORT_HR_SAMPLE`.
   - It assigns those references to its `tenantId`.
   - The `env:` scheme now means "server-side configuration": the process environment first, then the connections file. An environment variable wins when both define the same name.
   - The Data Engineer still registers the alias, tests it and approves views in **Data sources**.
3. **Edits apply without a restart.**
   - The API re-reads the file when its timestamp or size changes.
   - When a new version is invalid, the last valid connections stay active and the API writes a warning to the server console.
   - Examples of invalid versions: broken JSON, an unknown property, or a reference moved to a different tenant than `SourceSecrets:Assignments` gives it.
   - An invalid file at startup stops the API. A missing file means no file connections.
4. **Validation.**
   - `name` uses `A-Z`, `0-9` and `_` only, and must be unique.
   - `tenantId` is required.
   - Each connection string must parse and name a Server and a Database.
   - The file holds at most 500 entries and 1 MB.
   - Comments and trailing commas are allowed.
   - Transport rules (`Encrypt`, certificate checks) are enforced when a connection opens, exactly as before.
   - Validation errors name the entry and the field, never the value.
5. **Kept out of Git and out of builds.**
   - `.gitignore` ignores `connections.json`.
   - The API project excludes it from build and publish output, so each server keeps its own copy.

## Consequences

- **Adding a database is one step:** add an entry to the file. The reference appears in **Register connection** within seconds.
- **The file is a secret store.** If it uses SQL logins, it holds passwords in plain text on the server disk. Required controls:
  - Only the API service account (and administrators) may read it.
  - It is never placed under a web root, in Git, in build artifacts or in support bundles.
  - Prefer Windows authentication (`Integrated Security=True`) or a managed identity, so that the file holds no password at all.
- **Rule change:** AGENTS.md §3 previously said "use env/vault for runtime". It now lists this file as an allowed runtime store.
- Environment variables and `SourceSecrets:Assignments` keep working, so existing deployments need no change.
- **Not in scope:**
  - Encrypting the file.
  - Key Vault adapters.
  - Typing connections in the browser (still forbidden).
  - Removing a registered source when its file entry is deleted. The registration stays and fails its connection test, with `source_unavailable`.
