# DRP Engineering Rules Changelog

## v1.0 — 2026-11-03 — Initial proposed guardrails

- Product Context Lock: 10 bất biến về SQL Server/Excel, DE datasets, separated tenants, dual modes, balanced MVP, version pin.
- Evidence protocol: phân biệt Specified/Implemented/Verified/Released và quy tắc xử lý unknown/assumptions.
- Engineering code conventions và security/data boundaries.
- Root-cause bug-fix workflow BF-01..BF-09, regression proof và severity gates.
- UI/UX quality bar: persona journeys, state matrix, accessibility, keyboard, responsive/embedded, review evidence.
- Quality gates G0..G6, agent collaboration, release/change control.
- Templates và prompts cho task, bug, UX, code review.
- CI policy enforcement và chống bỏ qua quality gates.

**Status:** proposal. Human PO cần review/phê duyệt trước khi gọi là policy bắt buộc; tích hợp repo chỉ thêm hướng dẫn đọc, không tự thay đổi business decisions.

## Template for future changes

`Date | version | owner | reason | rules changed | approval | migration impact`
