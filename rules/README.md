# DRP AI Engineering Guardrails — v1.0

**Áp dụng cho:** Dynamic Reporting Platform (DRP) · **Owner:** Human Product Owner · **Trạng thái:** bộ rule đề xuất để PO phê duyệt trước khi áp dụng bắt buộc · **Ngày:** 2026-11-03.

Bộ tài liệu này là **hệ thống quy tắc thực thi và kiểm chứng**, không thay thế Product Requirements hay code hiện tại. Nó nhằm chặn bốn failure mode: AI bịa giả định/trượt context, sửa triệu chứng không xử lý nguyên nhân, PR không đủ bằng chứng, và trải nghiệm UI/UX sơ sài.

## Trình tự đọc bắt buộc

1. Đọc các file gốc `PROJECT.md`, `PRD.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `BACKLOG.md`, `AGENTS.md`, task được giao và **source code thực tế**.
2. Đọc [`rules/00_CONTEXT_LOCK.md`](00_CONTEXT_LOCK.md) và [`rules/01_EVIDENCE_AND_ASSUMPTIONS.md`](01_EVIDENCE_AND_ASSUMPTIONS.md).
3. Theo loại công việc, đọc thêm: coding [`rules/02_ENGINEERING_CONVENTIONS.md`](02_ENGINEERING_CONVENTIONS.md), data/security [`rules/03_DATA_CONTRACT_SECURITY.md`](03_DATA_CONTRACT_SECURITY.md), bug [`rules/04_BUG_FIX_RCA.md`](04_BUG_FIX_RCA.md), frontend [`rules/05_UI_UX_QUALITY.md`](05_UI_UX_QUALITY.md).
4. Mọi task đều phải áp dụng [`rules/06_TESTING_AND_DOD.md`](06_TESTING_AND_DOD.md), [`rules/07_AGENT_WORKFLOW.md`](07_AGENT_WORKFLOW.md) và [`rules/08_RELEASE_AND_CHANGE_CONTROL.md`](08_RELEASE_AND_CHANGE_CONTROL.md).

## Thứ tự ưu tiên khi có xung đột

**Luật an toàn/bảo mật và ranh giới tenant** → **quyết định đã được PO phê duyệt trong `PROJECT.md` / `DECISIONS.md`** → **PRD acceptance criteria** → **contracts hiện hành và migration tương thích** → **ticket scope** → **quy chuẩn trong bộ rules** → **đề xuất của AI**.

Nếu có mâu thuẫn giữa artifact, không tự chọn bản tiện nhất: tạo *Conflict Note*, giải thích ảnh hưởng và yêu cầu PO/Architect xác nhận. **Không tự đổi business logic hoặc hạ mức bảo mật.** Những việc hoàn toàn không liên quan có thể tiếp tục; phần bị chặn đánh dấu `Blocked`.

## Các mức trạng thái không được nhầm lẫn

- `Specified`: có trong tài liệu yêu cầu, **không có nghĩa đã code**.
- `Implemented`: tìm được code/commit cụ thể, **không có nghĩa đã chạy thành công**.
- `Verified`: có lệnh/check/test hoặc review thủ công kèm bằng chứng thực tế.
- `Released`: đã qua release gates, rollout/rollback và phê duyệt; AI không tự tuyên bố.

## Phân vai

| Vai trò | Việc bắt buộc |
|---|---|
| PO / Orchestrator | Giữ scope, ra quyết định về yêu cầu thiếu, duyệt UX và hành vi nghiệp vụ |
| Architect | Chủ sở hữu contracts, ADR, module boundaries và migration strategy |
| Backend/Data | Tenant isolation, SQL validation, query correctness, imports, tests |
| Frontend/UX | Luồng người dùng, các states, accessibility, responsiveness, screenshots |
| QA/Security (độc lập) | Tìm lỗ hổng, regression, reproductions và phản biện claims |

## File cần dùng ngay

- [`prompts/BOOTSTRAP_AGENT.md`](prompts/BOOTSTRAP_AGENT.md): prompt chung cho mọi coding agent.
- [`prompts/BUG_FIX_AGENT.md`](prompts/BUG_FIX_AGENT.md): prompt bắt buộc khi sửa bug.
- [`prompts/UI_UX_REVIEW_AGENT.md`](prompts/UI_UX_REVIEW_AGENT.md): prompt kiểm tra UI/UX.
- [`prompts/INDEPENDENT_REVIEW_AGENT.md`](prompts/INDEPENDENT_REVIEW_AGENT.md): reviewer độc lập.
- [`templates/TASK_SPEC.md`](templates/TASK_SPEC.md), [`templates/BUG_RCA.md`](templates/BUG_RCA.md), [`templates/UX_ACCEPTANCE.md`](templates/UX_ACCEPTANCE.md), [`templates/PR_EVIDENCE.md`](templates/PR_EVIDENCE.md), [`templates/CONTEXT_CONFLICT.md`](templates/CONTEXT_CONFLICT.md).

Xem [`09_CI_AND_POLICY_ENFORCEMENT.md`](09_CI_AND_POLICY_ENFORCEMENT.md) về CI policy và [`INTEGRATION_NOTES.md`](INTEGRATION_NOTES.md).

## Quy tắc tích hợp repo

Chèn vào root `AGENTS.md` một đường dẫn bắt buộc đọc `rules/README.md`, và thêm readme entry. **Không thay thế** các quyết định gốc. Giữ rules trong version control, thay đổi phải có người review và `rule change log`. Không coi checklist là một đảm bảo bảo mật tự động.
