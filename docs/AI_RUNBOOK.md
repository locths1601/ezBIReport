# AI_RUNBOOK — Hướng dẫn điều phối AI Agents để vibe-code DRP

**Role of human:** Bạn là Product Owner thực sự. AI Agents có thể thực hiện code, test, review nhưng không tự quyết định giảm security hay nới MVP.

## 1. Đội hình AI đề xuất

| Agent | Phạm vi | Files ưu tiên |
|---|---|---|
| PO / Orchestrator | Refine backlog, milestones, acceptance | `PROJECT.md`, `PRD.md`, `BACKLOG.md`, tickets |
| Architect | Ports/contracts, ADR, migration design | `ARCHITECTURE.md`, `DECISIONS.md`, `contracts/` |
| Backend | .NET API, SQL Server metadata, query execution | `backend/`, `database/` |
| Frontend | React SDK, Studio, Report/BI screens | `packages/`, `apps/` |
| QA / Security | Auth/isolation, contract/integration/golden tests | `tests/`, `backend/*Tests`, CI |

**Không chạy Backend và Frontend cùng sửa DTO/contracts một lúc.** Architect khóa hợp đồng → hai phía implement song song → QA review.

## 2. Workflow một iteration

1. Human PO chọn Sprint Goal và 1–3 ticket từ `BACKLOG.md`.
2. Orchestrator đọc source và kiến trúc; phân ticket, khóa file owners, yêu cầu mỗi agent viết plan.
3. Architect tạo/duyệt changes contracts trước, hoặc xác nhận contract hiện tại đủ dùng.
4. Backend/Frontend implement trong branch riêng, dùng fixtures chung; QA tạo negative tests cùng lúc.
5. Reviewer tổng hợp issues và yêu cầu sửa, không merge khi AC chưa đạt.
6. Human PO chạy demo theo user journey, chấp nhận/khước từ ticket; cập nhật docs và backlog.

## 3. Prompt để giao cho Orchestrator

```text
Bạn là AI Engineering Orchestrator của Dynamic Reporting Platform.
Đọc PROJECT.md, PRD.md, ARCHITECTURE.md, AGENTS.md, BACKLOG.md, DECISIONS.md.
Không sửa code trước khi đọc các source thực tế và ticket hiện hành.
Mục tiêu sprint: [SPRINT GOAL]. Ticket: [TASK-ID].
Hãy tạo kế hoạch, đánh dấu files mà từng agent sở hữu và phụ thuộc contract.
Không làm ngoài scope, không đưa raw SQL từ UI, không thay đổi tenant isolation.
Agent phải viết test, chạy command có sẵn và báo kết quả thật.
Trả về: plan, assignment, risks, test matrix, definition of done.
```

## 4. Prompt để giao cho Coding Agent

```text
Đọc AGENTS.md và docs/[TASK-ID].md trước. Kiểm tra PROJECT.md, PRD.md,
ARCHITECTURE.md, DECISIONS.md và source/contract hiện tại.
Implement đúng phạm vi TASK-ID, không tự mở rộng. Thực hiện thay đổi nhỏ,
đọc/ghi vào thư mục đúng ownership. Luôn chạy test (hoặc nêu blocker).
Báo lại diff summary, test commands + actual results, accepted criteria,
security negative cases, limitations và việc cần human review.
```

## 5. Prompt để giao cho QA/Security Agent

```text
Bạn review TASK-ID như một adversarial QA/security engineer.
Đọc PROJECT.md, PRD.md, ARCHITECTURE.md, AGENTS.md và diff.
Tìm: cross-tenant leakage, broken object authorization, query injection,
unsafe Excel import, exposed secrets, expired/stale auth, permission bypass
trong preview/export/cache, contract drift, false test claims.
Không tự sửa code trừ khi được giao. Trả về findings theo severity,
reproduction, expected behavior, proposed tests và release blocker status.
```

## 6. PO demo checklist mẫu

- [ ] Tôi hiểu tính năng dùng để giải quyết user story nào.
- [ ] Dùng được bằng khách hàng không biết SQL.
- [ ] Data Engineer vẫn kiểm soát dataset và source.
- [ ] Hành vi đúng trong cả Studio và host app nếu liên quan.
- [ ] Test dùng ít nhất Tenant A + Tenant B và một error path.
- [ ] Không có chức năng ngoài MVP tự động xuất hiện.
- [ ] Docs/contract và known limitations đã cập nhật.

## 7. Cách cập nhật trạng thái (không suy diễn)

Mỗi ticket dùng trạng thái `Planned → Ready → In Progress → Review → Verified → Done` hoặc `Blocked`. Chỉ `Verified` sau test evidence; chỉ `Done` sau human PO acceptance. Không đổi status chỉ vì agent viết xong code.

## 8. Thứ tự launch an toàn

- First: `TASK-001` (audit thực tế), sau đó `TASK-002` và `TASK-003` với file ownership rõ ràng.
- Second: metadata/tenant routing/cat (`TASK-004..006`).
- Third: Excel snapshot, Report and BI slices, SDK hardening.

**Rule of thumb:** 1 agent = 1 bounded ticket + 1 reviewable diff, không giao nguyên dự án cho một prompt rồi xem đó là production-ready.
