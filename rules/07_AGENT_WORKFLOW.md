# RULE-07 — Multi-Agent Operating Protocol

**Owner: Orchestrator / human maintainer**

## RACI / ownership

| Work | Approves | Responsible |
|---|---|---|
| MVP scope, behavior, UX accept | Human PO | PO Agent drafts |
| Contracts, migrations, ADR | Architect + designated PO/security for breaking changes | Architect Agent |
| Tenant/query/auth | Backend + Security reviewers | Backend Agent |
| Designer UX + SDK | Frontend + UX/PO reviewers | Frontend Agent |
| Test evidence + adversarial review | QA/Security reviewer | QA Agent |

## Parallelism

- 1 ticket = 1 bounded branch/PR. Không agents cùng sửa `contracts/**`, `database/**`, root AGENTS/rules hoặc public SDK types tại cùng thời điểm.
- Orchestrator tạo **file ownership table** trước khi phát task. Architect khóa contract trước khi backend/frontend làm song song.
- Không tự merge/dismiss review của QA; không tự thay human acceptance bằng tự chấm điểm.

## Required handoff schema

```markdown
### Context
Task/Story: ... · PRD AC: ... · Context lock: CTX-...
### Evidence read
- file/symbol, tests and current behavior:
### Scope
- In: ...  Out: ...  Assumptions: ...
### Implementation
- Changed files, noteworthy decisions, API/migration impact:
### Validation
- exact command / environment / PASS-FAIL-NOT RUN:
### UX & Security
- screens/states or N/A; tenant/negative tests or N/A:
### Review request
- known risks, blocker, reviewer, PO decision required:
```

## Independent review MUST challenge

- Có “Implemented” nhưng chỉ docs? Có test bị skip, sample/dummy masquerading as production?
- Có workaround ở UI cho backend bug? Có contract drift hoặc tenant header bypass?
- Có screenshot/UX report nhưng chưa kiểm tra keyboard/empty/error?
- Có AC chưa test mà marked Done? Có assumption được silently locked?

## Work-in-progress hygiene

Update task status `Planned → Ready → In Progress → Review → Verified → Done` hoặc `Blocked`. `Done` chỉ sau human PO acceptance. Agents cập nhật status **dựa trên evidence**, không phải theo kế hoạch thời gian.
