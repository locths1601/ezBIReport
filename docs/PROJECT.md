# DYNAMIC REPORTING PLATFORM (DRP)

> **Project Charter / Single Source of Truth**  
> **Product Owner baseline:** 2026-11-02 · **Status:** Approved direction, MVP specification draft · **Version:** 1.0  
> **Audience:** PO, Tech Lead, Data Engineer, Backend/Frontend engineers, QA, and AI coding agents.

## 0. Cách sử dụng bộ Markdown này

Bắt đầu tại `PROJECT.md` → đọc `PRD.md` (yêu cầu sản phẩm) → `ARCHITECTURE.md` (ranh giới module) → `AGENTS.md` (quy tắc AI Agent) → `BACKLOG.md` và `TASK-*.md` trong `docs/` (công việc thực thi). Mọi thay đổi phạm vi phải được phản ánh trong `DECISIONS.md` trước khi agent chỉnh contracts lớn.

> **Nguyên tắc phân xử:** `PROJECT.md` quyết định mục tiêu và phạm vi; `PRD.md` quyết định hành vi/acceptance; `ARCHITECTURE.md` quyết định boundaries; JSON Schema/OpenAPI trong starter repository là hợp đồng kỹ thuật hiện tại, nếu không khớp phải tạo task migration, không lặng lẽ đổi một phía.

## 1. Tầm nhìn sản phẩm

**DRP** là nền tảng self-service reporting & BI open-source, sử dụng trong nhiều phần mềm của công ty, cho phép **khách hàng không viết SQL** tự thiết kế **báo cáo dạng bảng/in ấn** và **dashboard tương tác** từ các dataset đã được đội Data Engineer kiểm duyệt và công bố.

**Value proposition:** `Data Engineers curate once → customers design and consume many reports → applications embed consistently.`

### Mục tiêu kinh doanh

1. Giảm số yêu cầu làm báo cáo thủ công cho đội kỹ thuật bằng cách khách hàng tự xây báo cáo từ dataset có sẵn.
2. Dùng chung một Reporting SDK/API giữa ERP, CRM, HRM và ứng dụng khác, không fork reporting logic.
3. Kiểm soát truy cập dữ liệu theo tenant, ứng dụng và dataset, bảo vệ môi trường nhiều khách hàng.
4. Sở hữu mô hình dữ liệu, định nghĩa báo cáo và mã nguồn; **không bắt buộc tương thích RDL/PBIX, SSRS hoặc Power BI**.

### Personas

| Persona | Nhu cầu | Quyền chính |
|---|---|---|
| Data Engineer (DE) | Đăng ký SQL View, import Excel, khai báo metadata và publish dataset | Manage/Publish datasets trong tenant được phân công |
| Customer Report Creator | Chọn dataset, kéo thả field, xây report/dashboard, lưu draft | Create/Edit artifacts trên dataset được cấp quyền |
| Customer Viewer | Xem, lọc và export artifact đã publish | View/Export trong grants |
| Customer Admin | Quản lý quyền sử dụng báo cáo/dataset của nhân viên | Assign grants trong tenant, không quản lý credentials nguồn |
| Host App Developer | Tích hợp reporting vào phần mềm của công ty | Tích hợp React SDK/REST, không truy cập DB nguồn trực tiếp |
| Platform Operator | Quản lý deployment, incident, audit, cấu hình datasource alias | Platform operations, không tự động có quyền đọc business rows |

## 2. Quyết định đã chốt (không tự ý đổi)

| ID | Quyết định | Hệ quả |
|---|---|---|
| D-001 | Hai nguồn chính: **SQL Server và Excel** | MVP chỉ hỗ trợ approved SQL Views và imported typed Excel snapshots |
| D-002 | **DE publish datasets; customer không viết SQL** | Query DSL có allowlist và metadata, không nhận raw SQL hoặc connection string từ browser |
| D-003 | **Separated tenant data databases** | Mỗi khách hàng có DB nghiệp vụ riêng, central SQL Server metadata DB |
| D-004 | **Both** integration modes | Standalone Studio và Embedded React SDK dùng chung API/contracts |
| D-005 | **Balanced MVP** | Cả paginated report cơ bản và dashboard cơ bản đều là release gate |
| D-006 | Open-source, dùng chung trong nhiều company products | Không khóa framework của host; phiên bản hóa SDK/API/contracts |
| D-007 | Modular monolith ASP.NET Core + React/TypeScript | Worker tách tiến trình khi cần; chưa tách microservices sớm |
| D-008 | Native DRP JSON definitions | Không yêu cầu import/export RDL/PBIX hoặc DAX compatibility |

## 3. Phạm vi MVP — In scope (P0)

**Data foundation**
- DE đăng ký tenant-scoped datasource alias và approved SQL View; map field IDs/labels/types; publish immutable `DatasetVersion`.
- DE import `.xlsx` (dữ liệu bảng đơn giản), review schema, materialize thành typed SQL snapshot theo tenant, publish như dataset.
- Customer thấy **chỉ** dataset published và được grant; xem field catalog + preview có giới hạn.
- Query DSL v1: dimensions, measures (`sum`,`avg`,`min`,`max`,`count`), filters, sort, limit; validate types, field grants, quota.

**Reports**
- Report Designer: title, table, 1-level group, subtotal/grand total, định dạng số/ngày, A4 portrait/landscape, save draft, preview, publish, PDF và XLSX cơ bản.
- Định nghĩa report trong JSON có schema version; published artifact pin dataset version.

**BI**
- Dashboard Designer: grid layout, KPI, table, bar, line, pie; date/category filters; cross-filter đơn giản khi các widgets cùng dataset/field tương thích.
- Save/load/view/publish; datasource scoped theo từng widget, mỗi widget tối đa một dataset trong MVP.

**Platform**
- Standalone Reporting Studio và nhúng React SDK (`ReportStudio`, `ReportViewer`) vào **ít nhất một** host demo, tiêu chí release hướng đến **hai host products**.
- Xác thực token host bằng OIDC/JWT production, tenant/app context server-validated, RBAC/grants, audit sự kiện nhạy cảm.
- Kiểm thử cách ly hai tenant, query compiler, tài liệu cài đặt và local dev.

## 4. Ngoài phạm vi MVP (P1/P2)

- Tương thích RDL/PBIX, Power Query, full DAX, SSRS pixel-perfect pagination, nested subreport.
- Customer tự tạo joins SQL, SQL editor, arbitrary formulas/code, direct DB connections.
- Multi-dataset joins trong một widget/report, semantic model graph nâng cao.
- Realtime streaming, AI-generated SQL, distributed data warehouse, hàng chục connector.
- Full scheduling/subscription/email delivery, visual marketplace, custom script execution.
- Mobile-native app và Web Components cross-framework (sau React SDK).

## 5. User journeys quan trọng

**Journey A — DE publish SQL dataset**: Đăng ký datasource alias theo tenant → chọn approved view → discover fields → sửa label/type/aggregation → test giới hạn → grant → publish v1 → customer thấy dataset.

**Journey B — DE publish Excel dataset**: Upload `.xlsx` → kiểm tra size/extension và nội dung → chọn sheet/range → xác nhận types/missing values → import snapshot vào schema riêng của tenant → kiểm tra preview → publish v1 và ghi lineage.

**Journey C — Customer tạo report**: Chọn dataset → chọn dimensions/measures → thêm table/group/total → preview → save draft → publish → viewer/export PDF/XLSX theo quyền.

**Journey D — Customer tạo dashboard**: Chọn dataset → thêm KPI/bar/table → cấu hình field/filter → sắp xếp layout → cross-filter → publish → nhúng vào host ứng dụng.

**Journey E — Bảo mật**: User Tenant A cố truy cập artifact/dataset Tenant B qua đoán ID → backend trả từ chối không lộ dữ liệu/cấu trúc; revoke grant lập tức chặn query/export.

## 6. Product KPIs (targets đề xuất, cần xác nhận bằng pilot)

| KPI | Cách đo | Target tại pilot |
|---|---|---|
| Time-to-first-report | Từ lần đầu mở designer đến publish report có bảng | ≤ 15 phút với dataset đã chuẩn bị |
| Self-service adoption | % report mới tự tạo bởi customer users | Theo dõi baseline 30 ngày đầu, chưa ấn chỉ tiêu cứng |
| Dataset reuse | Artifact sử dụng / published dataset | ≥ 3 artifacts / dataset sau giai đoạn onboarding |
| Isolation incidents | Xảy ra truy cập chéo tenant xác nhận | **0 (hard gate)** |
| Report correctness | Golden test totals/formatting | 100% critical cases pass trước pilot |
| Successful report preview | Preview success trên test dataset được hỗ trợ | ≥ 99% trong môi trường pilot đã chuẩn hóa |

## 7. Non-functional / release guards

- Fail closed nếu identity/tenant/app/grant/source alias không hợp lệ; tuyệt đối không fallback sang default tenant.
- Query execute với read-only account, parameterized **values**, identifiers chỉ từ approved server metadata; timeout/row limit/concurrency quota.
- Multi-tenant cache (nếu có) phải bao gồm tenant, dataset version và effective permission context.
- Không log access tokens, secrets, SQL parameter values hoặc business rows; export có hạn dùng và ACL.
- Excel import có validation và lineage; reject macro/external-link execution; formula output cần review.
- Schema/API definitions versioned; published artifact immutable; save draft dùng optimistic concurrency.
- Công nghệ dự kiến: ASP.NET Core, SQL Server, React/TypeScript, ECharts, ClosedXML và isolated PDF rendering worker. Nhóm có thể thay implementation bằng ADR nhưng không đổi contract tùy tiện.

## 8. Acceptance scenarios — Release phải vượt qua

1. DE publish 1 SQL dataset và 1 Excel snapshot dataset; hai nguồn đều dùng cùng field picker/query API.
2. Customer tự tạo report (table, group, subtotal), xuất PDF/XLSX cơ bản; tổng số khớp dữ liệu chuẩn.
3. Customer tạo dashboard có KPI + bar + table, dùng filter/cross-filter nhất quán; tổng khớp query baseline.
4. Cùng một published artifact mở được trên Studio và host embedded, quyền xem nhất quán.
5. A/B tenant dùng DB riêng; sửa ID/token/URL/header không thể truy cập chéo tenant.
6. Field/operator injection, query vượt limit, Excel sai schema, unauthorized export bị từ chối đúng status.
7. Thay dataset version không tự làm thay đổi published artifact; cần migration/publish version rõ ràng.
8. Mọi tính năng P0 có test tự động và demo script, tài liệu setup chạy được trên máy developer.

## 9. Cách tổ chức triển khai

- **Team shape tham khảo:** PO (người dùng/owner), Tech Lead/Architect, Backend/Query, Frontend Report, Frontend BI/SDK, QA/Security, DE part-time; AI Agents hỗ trợ viết code/docs/tests nhưng không thay human owner trong bảo mật hay nghiệm thu.
- **Estimate sơ bộ:** 16–20 tuần cho MVP có pilot, tùy nhân sự và độ chính xác export; đây là estimate chưa cam kết.
- Quy trình: Task có Acceptance Criteria → branch riêng → agent implement + tests → review độc lập → PO demo nghiệm thu → merge.

## 10. Thứ tự tiếp theo

1. Chốt các assumption còn mở trong `DECISIONS.md` hoặc dùng mặc định đề xuất để bắt đầu.
2. Chạy `TASK-001` (audit & baseline repo) và `TASK-002` (contract integrity/security test plan).
3. Chạy `TASK-003` (authenticated tenant context) **trước** kết nối production tenant DB.
4. Sau khi tenant foundation đạt gate, triển khai Dataset Catalog/Excel pipeline, rồi Report/BI slices.

**Nguồn mã hiện tại:** audit ban đầu xác nhận workspace chỉ có tài liệu, không có starter v0.1 được nhắc đến trước đây. Ngày 2026-11-03, Product Owner cho phép tạo code mới. Sprint 0 thiết lập baseline Development và contracts ban đầu; xem `adr/ADR-013-initial-wire-contracts.md` và `SPRINT-0-EXECUTION.md`.

*Cập nhật trạng thái 2026-11-15 (chỉ là trạng thái, không đổi phạm vi hay quyết định):*
- Đã có code cho SQL persistence, Excel import, PDF/XLSX renderer đồng bộ, dashboard và React SDK. Các phần này đang ở trạng thái review, chưa được nghiệm thu.
- Chưa có worker export tách tiến trình và lưu trữ export có hạn dùng.
- Trạng thái từng ticket xem `BACKLOG.md`.
