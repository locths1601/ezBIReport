# Review codebase DRP — 2026-11-04

## Kết luận

Dự án đã có nền tảng thực cho authentication, tenant routing, SQL catalog,
dataset authoring và Query DSL. Chưa đạt MVP/pilot: luồng report trên SQL chưa
có persistence/execution, designer mới ở mức cơ bản, chưa có export và còn lỗi
migration chặn môi trường SQL mới.

Theo các milestone trong BACKLOG, dự án đang ở giai đoạn M0–M2 với một phần
giao diện/SDK của M3–M5. Không thể đồng nhất số task đã viết code với số task
Done: nghiệm thu PO/security và các release gate chưa đủ bằng chứng.

Phạm vi review: đối chiếu PROJECT/PRD/ARCHITECTURE/DECISIONS/BACKLOG và
TASK-001..007; đọc các đường đi chính trong API/auth, Core validation,
SQL metadata/authoring/query/import, migrations, contracts, client/SDK,
Studio/host, test suites và CI. Không sửa implementation trong đợt review này.
Workspace không có Git repository nên không xác nhận được commit/branch/remote.
Có thay đổi ngoài đợt review ở Program.cs trong lúc kiểm tra; kết quả test chỉ
áp dụng cho source tại lúc build, cần chạy lại khi các thay đổi đang làm ổn định.

## Findings theo ưu tiên

### F1 — P1: Migration 004 lỗi cú pháp, chặn nâng cấp SQL metadata

- `database/migrations/004_excel_import.sql:15` khai báo `RowCount bigint`
  và dòng 26 sử dụng `RowCount` không quote. SQL Server coi đây là keyword.
- Đã tái hiện: SQL integration đi qua upgrade v1/v2 rồi fail ở ApplyAsync,
  SQL error 156. Probe chỉ parse, không tạo bảng:
  `SET PARSEONLY ON; CREATE TABLE dbo.DrpReviewParseOnly (RowCount bigint NOT NULL);`
  trả `Incorrect syntax near the keyword 'RowCount'`.
- Cùng probe dùng `[RowCount]` parse thành công.
- Runner hiện yêu cầu version 4; API SQL xác minh schema lúc startup nên không
  thể hoàn tất cài mới/nâng cấp đúng phiên bản bằng migration hiện tại.
- Cần quote nhất quán `[RowCount]` trong DDL, CHECK, INSERT tại
  `SqlDatasetAuthoringService.cs:154`, và SELECT/UPDATE trong ExcelImportChecks.
  Không chỉ sửa dòng khai báo. Nếu migration đã được áp dụng ở môi trường khác,
  kiểm tra ledger/checksum và quy trình migration trước khi sửa script cũ.
- Chạy lại toàn bộ SQL suite sau sửa; chưa xác nhận các phần phía sau migration.

### F2 — P1, khoảng trống backlog: Artifact chưa hoạt động trong SQL mode

- `backend/Reporting.Api/MetadataAdapters.cs:30` triển khai
  `UnavailableSqlExecutionStore`; list/get/create/save/publish/execute artifact
  đều throw 501.
- API đăng ký adapter này trong SQL mode. Vì vậy publish dataset/query SQL có
  implementation không đồng nghĩa lưu và xem report SQL đã hoạt động.
- DemoStore chỉ giữ artifact/pins trong RAM; restart làm mất dữ liệu và không
  có lịch sử publication bền vững.
- Đây là TASK-008 chưa triển khai, không phải lỗi hồi quy của TASK-004/006.
  Cần ưu tiên artifact/version/grants/pins bền vững, optimistic concurrency và
  execution theo pinned version trước khi mở rộng designer.

### F3 — P2: Excel quota cấu hình không khớp contract và downstream

- Program.cs cho phép `ExcelImport:MaxColumns` đến 256.
- `admin-excel-import-preview.v1.schema.json` chỉ cho tối đa 50 fields/cells;
  `SqlDatasetAuthoringService.cs:139,185` cũng giới hạn 50.
- Khi cấu hình 51–256 cột và không vượt quota cells, parser có thể preview vượt
  contract; đăng ký snapshot sẽ bị từ chối sau bước materialize và cần cleanup.
- Nên giữ cấu hình tối đa 50 cho v1 hoặc thực hiện thay đổi đồng bộ có chủ đích
  qua schema/OpenAPI/C#/TS/parser/authoring/UI. Thêm test cho non-default config.
- Finding này từ static review; SQL lifecycle chưa chạy tới vì F1.

### F4 — P2: E2E dashboard không ổn định khi tái sử dụng demo server

- `tests/e2e/baseline.spec.ts:35` dùng nút chứa tên `Dashboard`, `exact:false`.
- Library có artifact tên chứa Dashboard làm locator khớp nhiều nút; Playwright
  strict mode báo lỗi. Lần chạy review: 7 passed, 1 failed vì nguyên nhân này.
- Playwright cho phép reuseExistingServer ngoài CI nên dữ liệu cũ là tình huống
  hợp lệ. Đây là lỗi selector/test isolation; không đủ cơ sở kết luận chart sai.
- Scope selector vào toggle artifact type, dùng accessible name chính xác và
  kiểm chứng test chạy lặp trên server đã có report/dashboard.

### F5 — P2: Chưa mở lại draft report để tiếp tục sửa

- `packages/react-sdk/src/library.tsx:22` disable artifact chưa publish.
- ReportStudio chỉ mở ReportViewer từ library, chưa hydrate editor từ
  `client.getArtifact()`; tải lại trang mất trạng thái editor/saved ID.
- API/client có thao tác get/save nhưng UI chưa đáp ứng đầy đủ reload/resume draft
  của US-REPORT-01. Cần đường mở draft vào editor và xử lý revision conflict.

### F6 — P2: Hạn mức query đang chia sẻ giữa tenant trùng hash slot

- `SqlQueryExecutor.cs:21,36` hash tenant vào 64 semaphore cố định.
- Hai tenant khác nhau có thể dùng chung slot; tải của tenant A khiến tenant B
  bị 429 dù B chưa đạt MaxConcurrentPerTenant. Đây là vấn đề availability/fairness,
  không phải bằng chứng rò dữ liệu chéo tenant.
- Nếu muốn hạn mức theo tenant thực, dùng limiter có khóa tenant và eviction
  có giới hạn; thêm global limit riêng. Với nhiều API instance cần xác định
  rõ quota theo instance hay theo toàn hệ thống.

### F7 — P2, hardening: Excel thiếu giới hạn số import đồng thời/tổng dung lượng

- Parser có quota file/expanded bytes/rows/columns/cell text; đó là điểm tốt.
- Endpoints và SqlExcelImportService chưa có limiter/queue import tương đương
  query. Nhiều request hợp lệ vẫn có thể cùng parse XML, giữ workbook/DataTable
  trong RAM và tạo nhiều snapshot. Chưa có retention/purge workflow.
- Cần quota theo tenant và global, giới hạn snapshot/storage, chính sách cleanup
  và thử tải trước pilot. Chưa chạy load test nên chưa định lượng ngưỡng chịu tải.

## Tiến độ theo chức năng

- **Foundation/contracts — TASK-001/002:** solution và workspace đã có,
  schema/DTO/TS/OpenAPI cùng ví dụ và kiểm tra. CI workflow đã viết; chưa có
  bằng chứng hosted CI/branch protection trong workspace này.
- **Identity/tenant — TASK-003:** JWT ký RSA, issuer/audience/lifetime,
  enrollment/membership server-side, chặn context override và Demo ngoài
  Development. 210 signed-auth checks qua; chưa phải nghiệm thu production IdP.
- **SQL catalog/authoring — TASK-004/005:** repository, approved-view discovery,
  draft/validate/publish, grain, schema hash, audit và DE UI đã có. Migration
  hiện tại đang chặn xác minh trọn bộ. TASK-005 checklist chưa được đóng và
  chưa có TASK-005-EXECUTION.md trong inventory.
- **Query — TASK-006:** semantic validation, identifiers từ metadata, parameterized
  values, aggregate/filter/sort, read-only source routing, timeout, cancellation,
  bounded results và schema drift checks đã có. Chưa xác minh lại real SQL đầy đủ
  ở version hiện tại do F1; benchmark/policy chi tiết còn cần làm.
- **Excel — TASK-007:** có parser, sheet/schema review, type override, digest,
  typed tenant snapshot, lineage, writer secret riêng và compensation cleanup.
  Có unit/UI/test code; integration chưa đạt và quota/retention chưa nghiệm thu.
- **Artifact — TASK-008:** contract và demo RAM có; SQL persistence/history/grants/
  pinned execution chưa có.
- **Report — TASK-009:** chọn dataset/dimensions/một measure, table preview,
  tên report và demo save/publish. Chưa có group/subtotal/grand total theo layout,
  date/currency formatting cấu hình, margins/header/footer/page number và resume
  draft. GROUP BY của query không thay thế grouped paginated report.
- **Export — TASK-010:** chưa có PDF/XLSX worker/API, download ACL/expiry,
  reauthorization và golden tests. Import XLSX không phải export XLSX.
- **Dashboard — TASK-011/012:** preset KPI/bar/table; chưa có widget editor,
  move/resize, render theo layout đã lưu, date/category filter/cross-filter.
  Contract nhận line/pie nhưng ResultVisual chỉ xử lý KPI/bar, còn lại thành table.
- **SDK — TASK-013:** typed client, auth callback, Studio/Viewer và một host demo
  dùng chung package. Studio có token nhập tay; chưa có OIDC redirect sign-in.
  Host demo còn dùng marker Development. Chưa chứng minh tích hợp product thực.
- **Security/release — TASK-014/015:** đã có nhiều negative checks và migration
  safeguards; chưa có full journey SQL + Excel + report + export + revoke,
  tải thực, readiness/observability đầy đủ, vận hành backup/restore, UAT và release.
  Field/row policies chi tiết chưa có; không đưa dataset cần các policy đó vào pilot.

## Bằng chứng kiểm tra lần review

- `pwsh -NoProfile -File scripts/Verify.ps1`: exit 0.
  Python contracts **12 tests**; solution build **0 warnings, 0 errors**;
  C# contract **43 checks**; smoke **107 checks**; signed JWT **210 checks**;
  TypeScript typecheck và cả hai app build qua; Vitest **29 tests / 4 files** qua.
- Verify báo **NOT RUN SQL** vì không có biến cấu hình ở invocation đó. Không
  coi kết quả Verify là bằng chứng SQL integration thành công.
- Chạy riêng SQL suite trên localhost, Integrated Security, với database test
  do harness tạo: **exit 1**, error 156 trong migration. Harness báo đã cleanup
  các database riêng của lần chạy; không dùng database nghiệp vụ khách hàng.
  Log: `.local/review-sql-20261104.log`.
- `npm run test:e2e` chạy ngoài hạn chế localhost của sandbox:
  **7 passed / 1 failed**, selector dashboard như F4.
  Log: `.local/review-e2e-escalated-20261104.log`.
- Probe SQL `SET PARSEONLY ON` xác nhận `RowCount` lỗi và `[RowCount]` hợp lệ;
  không thực hiện CREATE TABLE thật.
- Không chạy vulnerability audit online, load test hay triển khai production.
  Không có kết luận mới về dependency advisories hoặc SLA.

## Thứ tự công việc tiếp theo

1. **Khôi phục integration gate:** sửa F1 ở mọi SQL reference; chỉnh F3 và F4;
   chạy lại Verify + toàn bộ SQL suite + E2E sau khi source ổn định. Hoàn thiện
   evidence TASK-005/007 và cập nhật README/BACKLOG cho đúng thực tế.
2. **TASK-008:** artifact SQL store, immutable history, revision conflicts,
   explicit dataset pins, artifact grants, kiểm tra lại quyền khi execute;
   test restart persistence, publish race, dataset v2 và grant revoke.
3. **TASK-009 + TASK-010:** report table/group/subtotal/grand total, resume draft,
   A4 layout và formatting; sau đó PDF/XLSX worker, typed cells, ACL/expiry,
   golden output và kiểm tra revoke tại thời điểm worker thực thi.
4. **TASK-011 + TASK-012:** widget editor và layout persistence, đủ năm visual,
   filter/cross-filter, stale response protection; đối chiếu totals với SQL baseline.
5. **TASK-013 + TASK-014:** luồng JWT/IdP thực ở Studio và host, cấp quyền theo
   sản phẩm, E2E tenant A/B trên dữ liệu SQL/Excel thật trong test infrastructure.
6. **TASK-015:** load/quota/retention, readiness/logs/metrics, backup/restore,
   deployment/rollback, hosted CI, security review và PO UAT. Quyết định license/
   IP/SBOM trước public open-source release.

Ticket nên làm ngay: **bugfix migration TASK-007 / F1**, sau đó **TASK-008**.
Không có cơ sở chốt ngày release từ số file hoặc số test hiện có.
