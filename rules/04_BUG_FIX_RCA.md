# RULE-04 — Bug Fix = Root Cause + Regression Proof

**Mandatory on all bug tickets; no symptom patches as final fixes.**

## Workflow BF-01 → BF-09

1. **Intake:** ghi environment, version/commit, tenant type (không chứa PII), steps, expected/actual, user impact, severity.
2. **Reproduce:** tối thiểu 1 deterministic test hoặc steps + logs/screenshots; nếu không tái hiện được phải nói rõ và thu thêm evidence, không đoán.
3. **Trace end-to-end:** từ UI event → SDK request → API → auth → dataset/SQL → response → rendering. Ghi nơi state/data lần đầu sai, không chỉ nơi lỗi nhìn thấy.
4. **Root cause analysis:** giải thích cơ chế, điều kiện kích hoạt và **tại sao guard/test trước đó không bắt được**. Tách `trigger`, `root cause`, `blast radius`.
5. **Failing regression test FIRST (khi có khả năng):** test trước fix phải fail đúng bug; bug UI có repro tương đương bằng E2E/interaction test.
6. **Fix lớp sở hữu lỗi:** tránh CSS hide, catch-and-ignore, hard-coded fixture, retry vô hạn hay filter ở frontend thay cho authorization backend.
7. **Regression matrix:** happy path, bad input, boundary/null/date/decimal, tenant A/B, async race, Studio/Embedded nếu liên quan. Chạy các tests thật; nếu thiếu hạ tầng phải ghi `Not Run` + blocker.
8. **Independent review:** QA không chỉ xác minh biểu hiện hết lỗi mà còn tìm bug tương tự ở các code paths bị ảnh hưởng. Security review nếu dính tenant/query/export.
9. **Closure:** điền [`templates/BUG_RCA.md`](templates/BUG_RCA.md) và [`templates/PR_EVIDENCE.md`](templates/PR_EVIDENCE.md); cập nhật regression test ID/documentation; PO duyệt với P0/P1.

## Các dấu hiệu sửa lỗi không triệt để → reject

- “Fix” thêm `?.`, `try/catch`, `setTimeout`, `!important`, reload page mà không biết nguyên nhân.
- Sửa response mapper trên UI trong khi backend vẫn tính sai total.
- Sửa filter trên một chart nhưng không sửa cùng code path ở table/export.
- Chỉ test một tenant, chỉ test demo fixture, hoặc khóa kết quả kỳ vọng vào current buggy output.
- Disable test / đổi assertion để green không giải thích product expectation.
- Thêm hardcoded condition cho một ID/username/dataset/tenant.
- Test pass nhưng không cập nhật định nghĩa expected behavior bị mơ hồ.

## Severity vs policy

- **Sev-0** security/data loss/cross-tenant leak: chặn merge/release, containment trước; notify owner, thêm negative tests.
- **Sev-1** wrong totals, broken publish, corrupted exports, editor unusable: root-cause, fix+regression trước release.
- **Sev-2** recoverable workflow/UX defects: ticket riêng với scope, AC, regression plan.
- **Sev-3** cosmetic: tránh gom cùng security/contract PR; vẫn phải kiểm tra tương phản/keyboard nếu có ảnh hưởng.

## Ví dụ cụ thể DRP

Triệu chứng: chuyển dashboard từ Tenant A sang Tenant B nhưng KPI vẫn hiện tổng A. **Không** chỉ “clear chart state” hoặc ẩn KPI. Kiểm tra token/context propagation, SDK request cancellation, cache key/permission scope, response ordering và backend tenant routing. Tạo automated test đổi tenant khi hai query hoàn thành ngược thứ tự, chứng minh không render dữ liệu A trên B. Nếu backend cache thiếu tenant key phải sửa backend, không chỉ frontend.
