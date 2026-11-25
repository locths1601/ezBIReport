---
name: drp-contract-change
description: Change a DRP wire contract in lockstep across JSON Schema, OpenAPI, C# DTOs and TypeScript. Use when adding or changing a request/response field, endpoint, DTO, query DSL or artifact definition shape.
---

# DRP contract change

One contract has four mirrors that must agree, plus examples and tests. One owner edits them at a time (`docs/AGENTS.md` §4); never edit `Models.cs`, `packages/contracts/src/index.ts` or a schema in parallel with another agent.

## The mirrors

| Mirror | Location |
|---|---|
| JSON Schema | `contracts/<name>.v1.schema.json` (`additionalProperties: false` recursively, except logical query row keys) |
| OpenAPI | `contracts/openapi.v1.yaml` (path, schema `$ref`, security scheme and scope for client-credential routes, tag) |
| C# | `backend/Reporting.Contracts/Models.cs` (customer), `AdminModels.cs` (DE/admin), `IdentityModels.cs` (auth, users, API clients) |
| TypeScript | `packages/contracts/src/index.ts`, `admin.ts`, `identity.ts`; client methods in `packages/client/src` |
| Example | `examples/<name>.json` (attack payloads in `examples/attacks/`) |
| Tests | `tests/contracts/test_contracts.py` / `test_admin_contracts.py` (schema + examples), `tests/contracts/Reporting.ContractTests` (C# round-trip and strict rejection) |
| Doc | `docs/CONTRACTS.md`, the section for the ADR that introduced the change |

## Steps

1. Classify the change. **Additive** (new optional field, new schema, new route) is the default. **Breaking** (rename, remove, tighten, change meaning) needs an ADR in `docs/adr/` and owner approval before code; old versions stay readable (e.g. report v1/dashboard v1 still load after v2).
2. Edit the schema first, then OpenAPI, C#, TypeScript, then the example. Keep camelCase except where an external standard fixes names (OAuth `access_token`).
3. Hold the security shape: no SQL text, connection string, server/database name, secret value or client-chosen tenant in any customer contract; secrets appear only in their one-time response schemas.
4. Add tests: the example validates, an unknown property is rejected, a missing required field is rejected, and the C# DTO round-trips.
5. Run `npm run test:contracts`, then the full `drp-verify` gate (C# parity runs inside it).

Done when every mirror row above was either changed or consciously left unchanged with a reason, and the contract tests pass.
