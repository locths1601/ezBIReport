# RULE-00 — Context Lock & Product Invariants

**MUST READ | Owner: PO + Architect | Applies: every task**

## Sự thật đã được chốt (không được suy diễn lại)

| ID | Điều bất biến |
|---|---|
| CTX-01 | DRP là nền tảng **self-service reporting** dùng lại trên nhiều sản phẩm của công ty, dự kiến open source; không phải clone tương thích SSRS/PBIX/DAX/RDL. |
| CTX-02 | Chỉ có **SQL Server và Excel** là nguồn dữ liệu MVP. |
| CTX-03 | **Data Engineer** chọn/kiểm duyệt/publish dataset. Khách hàng dùng dataset đã được cấp quyền, **không viết raw SQL**. |
| CTX-04 | Mỗi **khách hàng có database riêng** (database-per-tenant). Central SQL Server metadata chỉ lưu metadata, grants, definitions, lineage/jobs; không lưu rows nghiệp vụ không được duyệt. |
| CTX-05 | Hỗ trợ **Standalone Reporting Studio** và **Embedded React SDK** dùng chung backend/contracts. |
| CTX-06 | MVP **balanced**: báo cáo kiểu paginated cơ bản và dashboard BI cơ bản. Không tự thêm advanced semantics, full DAX, ETL và nhiều connectors. |
| CTX-07 | ASP.NET Core backend, React/TypeScript frontend, SQL Server metadata, JSON Schemas/DSL có version, modular monolith và ports/adapters. |
| CTX-08 | Tenant/app/user context đến từ xác thực tin cậy và tra cứu quyền server-side; không nhận tenant database hoặc SQL connection từ browser. |
| CTX-09 | Dataset versions được publish bất biến. **Published artifact phải pin dataset version**; contract v1 trong starter hiện còn gap cần ADR/migration trước khi tuyên bố triển khai xong. |
| CTX-10 | Demo starter **không phải production**: chưa hoàn chỉnh SQL metadata store, production OIDC/tenant resolver, Excel import, PDF/XLSX engine, full drag/drop/cross-filter. |

## Luồng nghiệp vụ chuẩn (golden journey)

1. DE đăng ký SQL View được duyệt (hoặc import/kiểm duyệt Excel snapshot) trong tenant được phép.
2. DE khai báo field IDs/types/grain/aggregation, kiểm tra và publish immutable dataset version.
3. Creator nhìn thấy **chỉ** datasets có grant, chọn field để tạo report hoặc dashboard (không biết SQL/schema nội bộ).
4. Creator preview, lưu draft, reload, publish artifact và pin dataset version.
5. Viewer xem ở Studio **và** host app; query/export reauthorize trên server, tenant A không thể xem dữ liệu tenant B.

## Không tự suy ra

- Không coi tên, status hoặc command xuất hiện trong tài liệu là bằng chứng code thực sự tồn tại/chạy.
- Không giả định Excel có direct live query: MVP import thành typed SQL snapshot.
- Không cho khách hàng join bảng tùy ý hoặc thêm cột bằng code tùy ý.
- Không tùy tiện đổi `datasetId`, `schemaVersion`, public SDK prop/API hoặc migration chỉ để UI thuận tiện hơn.
- Không tự chọn pricing, license cuối cùng, SLO, quota, retention, localization policy, formatting/currency mặc định hoặc permission policy thiếu xác nhận.

## Chưa được chốt / cần quyết định có chủ sở hữu

| Chủ đề | Default tạm thời khi chưa chốt | Ai phê duyệt |
|---|---|---|
| Excel file max size/rows/sheets | Không hardcode chính sách sản phẩm; khai báo `TBD` + test config bounds | PO + Data + Security |
| Role/grant granularity | Dùng matrix PRD, deny by default nếu chưa rõ | PO + Security |
| Dataset version retirement/retention | Không xóa published version đang được artifact pin | PO + Architect |
| Chất lượng UX brand/colors | Semantic tokens, không tự áp brand riêng cho host | PO/Design System Owner |
| KPI performance / browser targets | Baseline trước, đề xuất metrics có số đo | PO + QA/Platform |

## Context Recheck: trước MỖI thay đổi

- [ ] Ticket có Story ID và AC tương ứng trong PRD?
- [ ] File/code/interface hiện tại đã được đọc chưa?
- [ ] Có xung đột với CTX-01..10 hoặc docs nào không?
- [ ] Thay đổi ảnh hưởng tenant, published definition, SDK, dữ liệu, export hoặc UX hành trình không?
- [ ] Quyết định mới đã có ADR/PO approval hay chỉ là assumption của agent?

**Nếu vi phạm CTX-03, CTX-04, CTX-08 hoặc CTX-09:** chặn implementation path, không tìm workaround bỏ quyền/đổi tenant để pass test.
