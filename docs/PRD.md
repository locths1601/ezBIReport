# PRD — Dynamic Reporting Platform MVP

**Owner:** Product Owner · **Version:** 1.0 · **Status:** Ready for technical refinement (not final implementation approval)

> Đọc cùng `PROJECT.md`; không suy diễn rằng một tính năng nêu trong PRD đã được code. Story IDs ổn định để gán issues, PRs và test cases.

## 1. Problem / Users / Jobs to be done

Khách hàng đang phải yêu cầu đội sản phẩm/kỹ thuật làm báo cáo theo từng trường hợp. Dataset từ Data Engineer đã có nhưng người dùng nghiệp vụ không thể khai thác một cách tự phục vụ, trong khi công ty vận hành nhiều ứng dụng không muốn tự xây report riêng. DRP cung cấp catalog có quản trị, hai designer và SDK/API dùng chung.

### North-star workflow

DE publish `sales.orders` → khách hàng chọn dataset được cấp quyền → tạo report/dashboard không viết SQL → lưu/publish → cùng artifact mở trong Standalone Studio hoặc host app → Export/View vẫn tuân thủ grants.

## 2. Epics & user stories

### EPIC DSET — Curated dataset management

**US-DSET-01 (P0): Register approved SQL dataset**  
*Là Data Engineer, tôi muốn đăng ký một SQL View theo tenant để khách hàng chỉ sử dụng fields đã được kiểm duyệt.*

Acceptance criteria:
1. DE chọn `tenantId` và datasource alias từ hệ thống; không nhập/tải credential từ browser.
2. Source của dataset chỉ trỏ tới server-approved `schema.view`; object và column names được validate; SQL text tự do không có trong client contract.
3. Field catalog có `fieldId`, display name, type, role, aggregation flags, filterable, sortable, hidden; phải khai báo grain ở metadata bổ sung trong giai đoạn triển khai để tránh SUM sai.
4. Dataset được save draft → validate → publish immutable version; người dùng thường không thấy draft hay source binding nội bộ.
5. Grant/tenant/app không hợp lệ: `403` hoặc `404` có kiểm soát, không trả DB structure.

**US-DSET-02 (P0): Import Excel snapshot**  
*Là DE, tôi muốn import một sheet Excel thành typed SQL snapshot để khách hàng truy vấn giống SQL dataset.*

Acceptance criteria:
1. Chỉ nhận `.xlsx`, kiểm tra actual file content/size/row/column quotas (giá trị cụ thể cấu hình được, PO duyệt trước pilot); từ chối macro content/unsafe external links, không tự thực thi formula.
2. DE chọn sheet + header row; preview schema inferred và sửa field type trước khi xác nhận.
3. Import atomic vào tenant-controlled staging schema, snapshot ID immutable; lỗi không publish dataset nửa chừng.
4. Lưu lineage: file digest, importer, timestamp, schema hash, row count, sheet, source snapshot version.
5. Sau publish, Customer Query DSL dùng same field IDs, không truy vấn trực tiếp file upload.

**US-DSET-03 (P0): Catalog discovery & access**  
*Là Customer Creator, tôi muốn nhìn thấy dataset và fields được phép dùng, kèm mô tả nghiệp vụ dễ hiểu.*

Acceptance criteria:
1. GET dataset list trả đúng published datasets theo tenant/app/grant.
2. Metadata response không có secrets, connection strings hoặc thông tin DB nội bộ không cần thiết.
3. Dataset unavailable/revoked không còn query/preview/export; URLs có ID đoán được không giúp vượt quyền.
4. Có trạng thái loading/empty/error, mô tả định dạng field và supported aggregate.

### EPIC QUERY — Dataset query service

**US-QUERY-01 (P0): Validated Query DSL**  
*Là Report/BI Designer, tôi muốn gửi field selections, dimensions, measures, filters và sort bằng JSON thay vì SQL.*

Acceptance criteria:
1. Validate JSON Schema trước semantic validation: field IDs phải thuộc published dataset version và được grant.
2. Aggregations/type/operator compatible; không chấp nhận arbitrary SQL/functions/identifiers từ user input.
3. Query builder dùng only approved object/column names và SQL parameters cho data values; hạn mức maxRows/query timeout.
4. Tests kiểm tra SQL injection, invalid operators, `IN` arrays, null/date/decimal, empty result và sort theo aggregate aliases.
5. Cross-tenant and concurrent requests không chia sẻ cached results/connection state sai tenant.

**US-QUERY-02 (P0): Preview & query errors**  
*Là Creator, tôi muốn xem dữ liệu mẫu và hiểu lỗi nghiệp vụ mà không thấy SQL errors.*

Acceptance criteria:
1. Response có typed columns, rows, total/hasMore nếu được hỗ trợ; preview capped.
2. Client nhận error code/actionable message; server log correlation ID, không lộ tokens, row values, SQL secrets.
3. Query cancelled/time out trả error có kiểm soát; concurrency quota và audit hoạt động bất thường.

### EPIC REPORT — Paginated report builder

**US-REPORT-01 (P0): Create report from dataset**  
*Là Creator, tôi muốn chọn fields cho table report, cấu hình grouping/totals và page settings mà không biết SQL.*

Acceptance criteria:
1. Table với dimensions + measures, title, basic formatting (date/number/currency), 1-level grouping, subtotal/grand total.
2. A4 portrait/landscape, margins, basic header/footer/page number; preview không thay đổi tổng số so với query.
3. Save draft và reload giữ đúng field bindings, layout; invalid field/version được cảnh báo rõ.

**US-REPORT-02 (P0): Publish & export**  
*Là Creator, tôi muốn publish report và xuất PDF/XLSX theo dữ liệu và quyền hiện tại.*

Acceptance criteria:
1. Publish tạo immutable artifact version, pin dataset version; optimistic concurrency chống overwrite ngoài ý muốn.
2. PDF/XLSX bao gồm title, headers, nhóm, subtotal và total; kiểm chứng với golden test data.
3. Excel numeric/date cells là đúng kiểu dữ liệu, không chỉ text; PDF dùng trang và margins đã khai báo.
4. Export kiểm tra quyền lại tại thời điểm chạy; link/file tạm có ACL và expiry, không chia sẻ chéo tenant.

### EPIC BI — Dashboard builder

**US-BI-01 (P0): Build BI dashboard**  
*Là Creator, tôi muốn tạo dashboard grid gồm KPI, table, bar, line, pie từ curated datasets.*

Acceptance criteria:
1. Thêm, xóa, resize/move widgets, chọn field bindings và persist layout.
2. Mỗi widget bind một dataset version; widgets không làm phép join tự do.
3. Date/category filters, refresh và empty/no-data/error states.
4. Query results match baseline SQL for test inputs, xử lý null/decimal/zero consistently.

**US-BI-02 (P0): Interaction / cross-filter**  
*Là Viewer, tôi muốn chọn một giá trị trên visual để lọc visual tương thích khác.*

Acceptance criteria:
1. Click dimension trên bar/table tạo filter context; clear filter đưa widgets về trạng thái ban đầu.
2. Chỉ propagate tới widgets có compatible dimension; backend luôn validate filter grants, không suy đoán cột SQL client-side.
3. Trạng thái chọn và hiệu ứng loading rõ ràng, không hiển thị dữ liệu từ stale response/tenant khác.

### EPIC EMBED — Product integration

**US-EMBED-01 (P0): Standalone + embedded**  
*Là developer, tôi muốn dùng cùng React SDK/API ở Studio và phần mềm host.*

Acceptance criteria:
1. `ReportingClient`, `ReportStudio`, `ReportViewer` expose public typed API; có host-configurable auth callback.
2. Host không truyền connection strings hoặc SQL; SDK không lưu JWT trong localStorage mặc định.
3. Cùng artifact ID mở được ở Studio và host demo với permission enforcement backend.
4. SDK versioned, có hướng dẫn cài đặt, ví dụ routing/auth/error boundary.

### EPIC SECOPS — Security & operational readiness

**US-SEC-01 (P0): Tenant isolation**  
*Là Platform Owner, tôi muốn chắc chắn người dùng Tenant A không bao giờ truy cập dữ liệu Tenant B.*

Acceptance criteria:
1. JWT validate issuer, audience, signature, expiry; tenant and app are server-validated against membership/enrollment.
2. Tenant data resolver uses trusted metadata and vault/secret references, fails closed; SQL read-only account.
3. Negative tests cover ID guessing, token tampering, headers, mismatched dataset/report IDs, unauthorized export, cross-tenant concurrency.
4. Audit sensitive actions but redact confidential values; demo auth disabled outside development.

**US-SEC-02 (P0): Release reliability**  
*Là operator, tôi muốn deploy, rollback, troubleshoot mà không ảnh hưởng dữ liệu khách hàng.*

Acceptance criteria:
1. Migrations rerunnable in clean environment; CI runs static checks, unit, integration and contract tests.
2. Liveness/readiness, correlation IDs, structured logs, backups/rollback plan, signed releases/dependency scan planned prior public OSS release.
3. User-facing error handling, timeouts, retries only when safe and idempotent.

## 3. Permissions matrix (MVP contract)

| Action | DE | Customer Creator | Customer Viewer | Customer Admin | Operator |
|---|---:|---:|---:|---:|---:|
| Publish dataset | Y | N | N | N | N* |
| Browse granted datasets | Y | Y | Y (needed) | Y | N* |
| Create/edit artifact | Y | Y | N | Configurable | N* |
| Publish own artifact | Y | Y (grant required) | N | Configurable | N* |
| View artifact | Y | Y | Y (grant required) | Y (grant required) | N* |
| Export artifact | Y | Y (grant required) | Grant-specific | Grant-specific | N* |
| Manage tenant grants | DE scope | N | N | Y | Operator-only via break-glass |

`*` Operator access to customer data is not implicit. All roles are scoped to tenant/app/resource; no global role silently bypasses grants.

## 4. Data correctness rules

- Dataset metadata phải ghi **grain** (ví dụ 1 row = order line) và default aggregations. Nếu không có grain được DE duyệt, không publish dataset phục vụ aggregate.
- `SUM(revenue)` trên join không đảm bảo grain → không cho customer join trong MVP.
- `NULL`, integer/decimal, rounding, timezone/date interpretation phải có deterministic expected output trong fixtures.
- Khi dataset v2 thay field/type làm artifact v1 incompatible, artifact published v1 vẫn pin dataset v1 hoặc được báo blocked theo retention policy đã phê duyệt.

## 5. UX tối thiểu

**DE Portal**: dataset list, create, source alias, fields editor, Excel import review, validate/publish, grants.  
**Reporting Studio**: asset catalog, choose dataset, report/dashboard designer, field picker, preview, draft/publish, viewer/export.  
**Host SDK**: embedded studio/viewer theo application routes; host có thể ẩn tính năng nếu không có permission.

## 6. Non-goals & UX constraints

- Không có customer SQL editor; không show raw view/schema/connection details cho customer.
- Không tự động sinh business measures từ dữ liệu chưa được DE review.
- Không có thiết kế báo cáo như trình soạn thảo toàn năng trong MVP; ưu tiên preset layouts có thể kiểm thử đúng dữ liệu.

## 7. PO sign-off checklist

- [ ] Demo 5 journeys trên test fixtures 2 tenants, 1 SQL dataset + 1 Excel snapshot.
- [ ] Không còn open P0 security blockers; QA ký test evidence.
- [ ] DE xác nhận grain/aggregations chính xác; Product ký off tổng số mẫu.
- [ ] API/contracts version stable, SDK example chạy tại Studio và host.
- [ ] PDF/XLSX golden samples approved; documented known limitations.
- [ ] Installation guide, license review, release notes và rollback plan có sẵn.
