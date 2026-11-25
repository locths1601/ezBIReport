# RULE-01 — Evidence First: không bịa, không tự chốt phạm vi

**MUST READ | Applies: every agent**

## Evidence ladder

| Nhãn | Cho phép khẳng định | Ví dụ |
|---|---|---|
| `Observed` | Đã trực tiếp đọc source/config/migration và trích đúng path/line/symbol | `backend/.../Program.cs` có endpoint X |
| `Executed` | Đã chạy lệnh thật, có exit code/log, biết môi trường chạy | `npm run build` exit 0 |
| `Specified` | Có trong ticket/PRD/architecture, chưa có bằng chứng implemented | PDF export được yêu cầu |
| `Inferred` | Suy luận hợp lý, phải dán nhãn `assumption`, có rủi ro | Có thể cần render worker |
| `Unknown` | Chưa kiểm chứng, không được báo là completed | Browser E2E chưa chạy |

**Rule:** Không được chuyển `Specified` → `Implemented` hoặc `Implemented` → `Verified` chỉ bằng cách diễn đạt. Không tạo test log, screenshot, benchmark, số liệu hay đường dẫn file không tồn tại.

## Quy trình 6 bước trước khi viết code

1. **Read & cite within worklog:** đọc ticket, PRD story, CTX invariants; liệt kê đường dẫn source/contracts đang chi phối việc sửa.
2. **Reproduce or characterize:** với bug phải tái hiện; với feature xác định hành vi hiện tại và acceptance tests.
3. **Evidence table:** `Decision/claim | Source (file/command) | Status | Risk`.
4. **Assumption register:** mỗi giả định có ID, ảnh hưởng, cách xác minh, fallback; nếu làm thay đổi business/security/public API → cần PO/Architect duyệt.
5. **Plan + blast radius:** nêu file dự kiến sửa, backward compatibility, tests, migrations, không vượt ticket.
6. **Only then edit.** Nếu có thay đổi ngoài kế hoạch, cập nhật plan và nêu lý do.

## Stop/escalation policy

Phải **dừng phần bị ảnh hưởng** và yêu cầu quyết định nếu: (a) dữ liệu/security/tenant có thể bị lộ; (b) yêu cầu xung đột; (c) cần breaking API/schema hoặc destructive migration; (d) UX workflow có hai hành vi nghiệp vụ trái ngược; (e) không biết expected totals/aggregation grain; (f) thiếu khả năng quan sát/repro mà có thể làm mất dữ liệu.

Nếu chỉ thiếu chi tiết không quan trọng, có thể chọn **default đơn giản, an toàn, có thể đảo ngược**, ghi vào `Assumptions`, thêm test, để PO duyệt trước merge. Không biến giả định thành quy tắc lâu dài một cách âm thầm.

## No fake completion

Câu đúng: “Đã thêm test X, **chưa chạy** vì thiếu SQL Server; blocker: ...”. Câu sai: “đã kiểm tra hoàn tất” khi chỉ đọc code. Tests bị skip/disable không được tính `PASS`. Fixture demo không thay thế tenant integration tests.

## Hành vi khi gặp code/doc mâu thuẫn

Tạo [`templates/CONTEXT_CONFLICT.md`](templates/CONTEXT_CONFLICT.md), liệt kê Option A/B với consequences, recommendation. Không tự sửa PRD, docs và code để khiến chúng “khớp” nếu chưa có product decision. Có thể tiến hành những phần không bị ảnh hưởng.
