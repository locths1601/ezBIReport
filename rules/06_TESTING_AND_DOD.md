# RULE-06 — Test Strategy, Evidence & Definition of Done

**Applies: all tickets, PRs and releases**

## Test pyramid gắn với DRP

| Scope thay đổi | Required verification |
|---|---|
| Contract DTO/DSL/SDK | JSON Schema samples, OpenAPI/C#/TS parity, backwards compatibility, unknown fields |
| Query/SQL | parameter binding, invalid input, tenant isolation, null/date/decimal/grain, maxRows, cancellation |
| Catalog/Excel | draft/publish/versioning, large/unsafe XLSX, atomic rollback, access grants |
| Artifact/Export | optimistic concurrency, immutable pins, totals, PDF page breaks, XLSX typed cells, ACL/expiry |
| React UI | unit/interaction + state matrix + keyboard + responsive screenshots + host demo parity |
| Security boundaries | two-tenant integration/E2E, forged identity/header, unauthorized export, revoked grants |
| Documentation only | links valid, owners/invariants unchanged, no false claims |

## Sequence

1. Baseline build & affected tests trước sửa (ghi exit code/log).
2. Regression test/failing case (bug), AC examples (feature).
3. Implement minimal diff.
4. Affected unit/contract/component tests.
5. Cross-module integration + at least 2 negative cases cho behavior có security/data implications.
6. Frontend visual + a11y + Studio/host comparison nếu SDK/UI changed.
7. Full applicable build/lint/typecheck/tests; reviewer chạy lại trọng yếu trên clean environment khi khả thi.

## Quality gates (`PASS` / `FAIL` / `NOT RUN` / `N/A`)

- **G0 Context:** ticket/story/AC, scope + no-goals, approved assumptions, current code read.
- **G1 Build:** build/typecheck/lint theo scripts thực có; no new high-severity warnings.
- **G2 Behavior:** AC tests và regression pass; failure paths không bị disable.
- **G3 Security/Data:** tenant, permissions, SQL injection and totals risk assessed/tested; critical findings = FAIL.
- **G4 UX:** frontend task flow, loading/empty/error, keyboard/focus, screenshots/responsive, known usability issues; `N/A` chỉ với backend-only.
- **G5 Contracts:** DTO/schema/API/SDK + migration reviewed; backward compatibility rõ.
- **G6 Evidence:** diff, commands + results, screenshots/fixtures (nếu chạy), unresolved blockers, reviewer.

**Rule:** `NOT RUN` ≠ `PASS`; `G3 FAIL` hoặc bất kỳ P0 AC FAIL ⇒ **không merge/release**. `Done` cần human/PO acceptance theo `AGENTS.md`; AI chỉ có thể báo `Ready for Review`/`Verified by tests` nếu có evidence.

## Precise evidence format

```text
Command: npm run build
Environment: Node XX, OS, commit <sha>
Result: PASS | FAIL | NOT RUN
Exit code: 0 | non-zero | N/A
Evidence: log excerpt/path or CI URL (only if real)
```

Performance targets/coverage thresholds **chưa được PO chốt**: thiết lập baseline và đề xuất trước; không tự chèn số để thông qua test. Các luồng critical phải test nhiều hơn happy path ngay cả khi global coverage cao.
