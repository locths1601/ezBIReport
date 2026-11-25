# DRP codebase review — 2026-11-07

## Goal, scope và giới hạn

Review code hiện tại và tiến độ so với báo cáo 2026-11-04. Đợt kiểm tra bắt đầu
06/11 và kết thúc 07/11 theo ngày client. Đọc lại nguồn yêu cầu và các đường đi
chính API/auth/catalog/query/import/artifact/rendering/SDK/Studio/host,
contracts, migrations, test suites và CI. Không sửa code sản phẩm, contracts hay
migrations; chỉ thêm báo cáo và probe/config kiểm chứng trong `.local/`.

Workspace vẫn không có Git repository, nên không có commit/diff để xác định
chính xác tập thay đổi. Review dựa trên snapshot filesystem và binary build mới.
Đây là review kỹ thuật, không thay thế PO/security sign-off, pentest, load test
hoặc UAT.

## Kết luận tiến độ

Đã tiến rõ từ data foundation sang report MVP: TASK-008 có SQL artifact store,
publication history/grants/pins; TASK-009 có report v2, nhiều measures,
group/subtotal/grand total, formats, A4 settings và mở lại draft;
TASK-010 có synchronous PDF/XLSX export và viewer controls.

Tuy vậy chưa đạt pilot: migration 004 vẫn lỗi, SQL integration chưa đi tới
artifact tests; quyền tạo report/export chưa khớp PRD; còn lỗi export correctness
và cancellation; browser baseline chưa xanh; dashboard và release hardening
còn thiếu. Mốc hiện tại: M0–M2 có implementation nhưng integration gate đỏ,
M3 có phần lớn chức năng cơ bản, M4 chưa đủ, M5 mới shared SDK/demo,
M6 chưa hoàn thành. Không quy đổi số task/file/test thành phần trăm nghiệm thu.

## Findings

### R1 — P1: Migration 004 vẫn chặn SQL mode

`database/migrations/004_excel_import.sql:15,26` còn dùng keyword `RowCount`
không quote. `SqlDatasetAuthoringService.cs:154` và SQL trong ExcelImportChecks
cũng còn tham chiếu không quote. Đây là F1 của review trước, chưa sửa.

Chạy SQL suite từ binary mới trên localhost: qua các check migration v1/v2 rồi
fail SQL error 156 ở latest migration. Harness báo đã dọn database riêng của lần
test. Migration 005 không khắc phục việc parser phải chạy qua 004 trước.

Cần quote `[RowCount]` nhất quán và chạy lại toàn bộ suite; xem ledger/checksum
trước khi sửa script nếu có môi trường đã áp dụng bản khác. Chưa có bằng chứng
SQL lifecycle TASK-007/008 hiện tại chạy thành công.

### R2 — P1: Dataset viewer có thể tự tạo và publish artifact trong SQL mode

`backend/Reporting.Infrastructure/SqlServer/SqlArtifactStore.cs:80` chỉ kiểm tra
dataset query/read và membership khi CreateAsync. Sau đó dòng 97 tự cấp owner
CanRead/CanEdit/CanPublish/CanExecute. Không có kiểm tra quyền create artifact
độc lập, trong khi SQL membership resolver chỉ nạp dataset grants.

User có dataset read/query để xem báo cáo có thể gọi POST artifacts rồi publish
artifact do mình tạo, kể cả khi nghiệp vụ xác định họ là Customer Viewer.
PRD permissions matrix yêu cầu Viewer không được create/edit.

Cần capability create theo tenant/app được server quản lý và negative test cho
Viewer. Không dùng JWT role hoặc ẩn nút frontend làm quyền quyết định duy nhất.
Finding từ static control-flow review; chưa chạy SQL repro vì R1.

### R3 — P1: Chưa có quyền export độc lập với quyền xem/execute

`backend/Reporting.Api/Program.cs:233` export dùng GetAsync rồi
ExecutePublishedAsync. `SqlArtifactStore.cs:209` yêu cầu CanExecute, nhưng
`database/migrations/005_artifact_store.sql:35` ArtifactGrants không có CanExport.
Demo adapter cũng không yêu cầu action export.

Vì vậy chưa biểu diễn được user được xem report nhưng không được tải PDF/XLSX.
Đây là khoảng trống so với PRD export grant-specific, không phải cáo buộc rò dữ
liệu chéo tenant. Cần kiểm tra export grant tại endpoint và khi worker thực thi
về sau; test allow-view/deny-export và revoke riêng quyền export.

### R4 — P1: AVG totals phụ thuộc alias nội bộ không được contract/validator bảo đảm

`Validation.cs:132` chấp nhận AVG nếu có COUNT cùng field, bất kể alias.
`ReportFileRenderer.cs:127–131,181` và frontend report-table lại tìm weight theo
`drp_internal_count_{visibleMeasureIndex}`.

Probe dùng report v2 hợp lệ, AVG alias `average`, COUNT alias `weight`, hai nhóm
100×1 và 200×3: tất cả validation qua, nhưng XLSX grand total trống thay vì 175.
UI chuẩn tự sinh helper alias nên golden test hiện tại không phát hiện trường
hợp API/SDK hợp lệ này.

Cần map weights theo field/aggregation rõ ràng ở server hoặc validate và mô tả
quy ước helper trong contract; thiếu evidence phải từ chối, không xuất total
trống. Thêm test arbitrary aliases, nhiều measures và helper alias collision.

### R5 — P2: PDF hiển thị sai currency code được hỗ trợ

`TrueTypePdfWriter.cs:203` chỉ map EUR/GBP/JPY/VND; CAD/AUD/CHF/CNY/INR rơi về
en-US. Validator và UI lại cho phép cả mười currency codes.

Probe trực tiếp formatter thật: CHF 100 trở thành `$100.00`. XLSX có map riêng,
nên hai định dạng có thể biểu diễn khác đơn vị tiền cho cùng report.

Cần đặt currency symbol/code theo lựa chọn, nhất quán với viewer/XLSX; kiểm tra
cả mười loại tiền. Probe chỉ kiểm tra formatter, không thay thế visual PDF QA.

### R6 — P2: Render phase không tôn trọng cancellation/timeout

`ReportExportService.cs:56` truyền token vào Task.Run nhưng renderer đồng bộ không
nhận token. Token chỉ có thể ngăn task chưa bắt đầu; không ngắt render đã chạy.

Probe dùng IReportFileRenderer chờ 250 ms, hủy token sau khi Render bắt đầu:
CreateAsync vẫn trả file sau khoảng 262 ms với token đã canceled. Vì vậy timeout
60 giây không bảo đảm giới hạn wall-clock khi đã vào render. Chưa đo actual
worst-case render time; không kết luận mọi export sẽ quá 60 giây.

Cần cancellation checks trong renderer và deadline kiểm tra sau render; giới
hạn cứng cho thư viện đồng bộ nên nằm ở worker process có thể terminate an toàn.
Task.Run không phải worker isolation của TASK-010.

### R7 — P2: Hai browser baseline không còn khớp nhiều status regions

`studio.tsx:426,427` cùng render success notice và publish-readiness với
role=status; library loading cũng có role này. `baseline.spec.ts:15,38` dùng
getByRole('status') toàn trang nên strict mode match 2–3 phần tử.

Đã chạy lại với API binary mới và ba cổng riêng 15050/15173/15174: 6/8 qua,
hai baseline fail vì selector này. Không phải bằng chứng save/publish thật bị
hỏng: log cho thấy thông báo Draft saved xuất hiện.

Cần scope locator đúng success notice và xác minh saved/published state hoặc
API result. Selector Dashboard exact:false từ review trước vẫn có nguy cơ trùng
artifact names khi tái sử dụng dữ liệu.

### R8 — P2: Một số hardening cũ chưa xử lý

- Program.cs vẫn nhận Excel MaxColumns tới 256 trong khi preview schema và
  authoring chỉ nhận 50; non-default config có thể tạo response lệch contract.
- Query quota vẫn hash tenant vào 64 semaphore: tenant khác nhau có thể chung
  slot và gây 429 cho nhau; không phải lỗi isolation dữ liệu.
- Import chưa có limiter theo tenant/global hoặc vòng đời retention/purge cho
  snapshot. File limits không thay thế giới hạn nhiều imports cùng lúc.
- Library xác định mở viewer bằng publishedVersion khác null. Artifact đã
  publish rồi save draft vẫn bị mở viewer khi quay lại library; mới hỗ trợ
  resume tốt cho report draft chưa từng publish. Dashboard draft chưa edit được.

## Phần đã cải thiện so với 04/11

- F2 cũ: adapter 501 cho SQL artifacts đã được thay bằng SqlArtifactStore và
  migration 005. Có optimistic revision, immutable publication hash/history,
  dataset pins, pinned query execution và artifact grants. Đã có SQL test code;
  chưa qua runtime integration vì R1.
- F5 cũ: report draft chưa publish nay mở lại vào editor; có kiểm tra dataset/
  fields không còn khả dụng. Lưu ý giới hạn published draft ở R8.
- Report v2 có nhiều measures, group/subtotal/grand total, weighted AVG helpers,
  formatting và page settings; ẩn totals khi preview bị cắt. Giữ reads v1.
- PDF/XLSX có renderer thật, typed XLSX cells, PDF Unicode font embedding,
  A4 pagination, export version checks và no-store response. Export reject
  truncated result; chưa có isolated worker, durable jobs/storage/expiry.
- appsettings đưa runtime limits/auth/store/CORS về cấu hình server.
- Frontend unit tests từ 29 lên 37; smoke từ 107 lên 144; Python contracts
  từ 12 lên 15. Số checks tăng không đồng nghĩa release acceptance đã đạt.

## Verification thực chạy

- Python contracts từ Verify: **15 tests pass**.
- Verify nguyên bản: chưa pass. Ban đầu NuGet bị sandbox chặn; chạy ngoài sandbox
  restore được, sau đó build bị DLL lock ở `.local/verify-build` do .NET host đang
  chạy. Không dừng tiến trình đó; build lại vào thư mục review riêng.
- `dotnet build DynamicReporting.slnx --no-restore --verbosity minimal -m:1
  -nr:false -p:BaseOutputPath=E:/MyProject/Self-ServiceReporting/.local/review-20261106-build/`:
  **0 warnings, 0 errors**.
- Chạy DLL mới: **43 contract checks, 144 smoke checks, 210 JWT checks pass**.
  Smoke/auth cần quyền HTTP loopback; sandbox failures không được tính là lỗi code.
- `npm run typecheck`: pass. `npm test`: **37 tests / 5 files pass**.
  `npm run build`: pass cho packages và cả hai app.
- Real SQL suite trên localhost bằng binary mới: **exit 1, SQL error 156**.
  Dùng database test riêng; không chạm database khách hàng.
- `npm run test:e2e`: **6 pass, 2 fail**; có thể reuse API cũ. Để loại nhiễu,
  chạy bản sao test chỉ thay URL/cổng với fresh binary: vẫn **6 pass, 2 fail**,
  cả hai lỗi role=status strict mode. HTTP parity trong E2E kiểm tra demo fixtures.
- Probe `.local/review-probe-20261106`: AVG validation accepted nhưng grand total
  blank; CHF formatter `$100.00`; renderer không dừng khi hủy token. Probe trả
  exit 0 vì đây là chương trình ghi nhận hành vi, không phải suite khẳng định pass.
- Chưa chạy load test, full SQL export revocation, production IdP/UAT, visual QA
  từng trang PDF hay dependency audit mới. Không lặp lại kết luận vulnerability
  trong tài liệu cũ như thể đã được xác minh ở lần review này.

Logs có prefix `.local/review-*-20261106.log`; browser fresh log là
`.local/review-e2e-fresh-20261107.log`. Build/test outputs và probes ở `.local/`.

## Làm gì tiếp theo

1. Sửa **R1 migration** trước; chạy toàn bộ SQL suite để đánh giá thực TASK-007/008.
2. Bổ sung **quyền create/export** và negative tests trước khi coi artifact/export
   là đủ cho nhiều nhóm người dùng. Giữ nguyên các tenant checks đang có.
3. Sửa **AVG mapping, currency và cancellation**, thêm các regression cases đã
   tái hiện; hoàn thiện isolated export worker theo TASK-010.
4. Chỉnh E2E selectors, build API mới cho test, thêm luồng SQL/Excel → report v2
   → publish → PDF/XLSX → revoke. Không dùng chỉ demo E2E để nghiệm thu SQL.
5. Tiếp tục TASK-011/012: dashboard editor, grid move/resize/persistence, line/pie,
   filter/cross-filter và stale response tests; preset KPI/bar/table chưa đủ MVP BI.
6. TASK-013..015: IdP/host product thực, load/quota/retention, readiness/metrics,
   backup/restore, hosted CI, deployment/rollback và PO/security UAT.

Ticket nên làm ngay: **fix migration 004 + rerun SQL integration**. Sau khi gate
này xanh, ưu tiên quyền và correctness của TASK-008/010 trước mở rộng dashboard.
