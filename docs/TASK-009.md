# TASK-009 — Report Designer

**Trạng thái:** Implementation và automated checks đạt; PO/UX acceptance và
browser/SQL integration gate vẫn chờ.

## Mục tiêu

Triển khai report dạng bảng từ dataset đã publish, có chọn dimensions/measures,
grouping một cấp, subtotal/grand total, định dạng cột, cấu hình trang A4, preview,
save/publish và mở lại draft. PDF/XLSX thuộc TASK-010, không nằm trong ticket này.

## Contract

- Report v1 và dashboard v1 vẫn được đọc như trước.
- Report v2 bổ sung page margins/header/footer/page number, grouping và formats.
- JSON Schema, C# DTO/validation và TypeScript types dùng cùng enum currency và
giới hạn page/margin/format; version v2 không đổi semantics của artifact v1.
- Report v2 grouping phải chọn một dimension và bật ít nhất subtotal hoặc grand
total. Average totals cần aggregation `count` được dataset cho phép.

## Acceptance đã triển khai

- Chọn nhiều dimensions/measures và aggregation theo từng measure.
- Cấu hình group một cấp, subtotal/grand total, định dạng number/currency/date.
- Cấu hình A4 portrait/landscape, margins (5–40 mm), header/footer và số trang.
- Preview sử dụng query giới hạn 500 dòng. Khi `hasMore` là true, tổng bị ẩn và
hiển thị giải thích thay vì đưa ra tổng thiếu.
- Lưu và publish dùng optimistic revision hiện có; có readiness feedback.
- Report draft trong thư viện có thể mở lại với field bindings, formats, page
settings và revision; conflict yêu cầu tải lại bản mới nhất.
- Viewer dùng các cấu hình đã publish. Dashboard draft không được giả làm luồng
chỉnh sửa report; hiển thị không khả dụng trong Report Designer.

## Giới hạn được biết

- Currency codes hiện được giới hạn ở USD, EUR, GBP, VND, JPY, CAD, AUD, CHF,
CNY và INR để schema/backend/UI tránh nhận mã mà formatter không xử lý được.
- Preview và viewer hiện không phân trang toàn bộ dữ liệu; khi kết quả vượt 500
dòng, totals bị ẩn. Export PDF/XLSX và pagination thuộc TASK-010.
- SQL Server integration cần cấu hình test database riêng; không được xác minh
trong môi trường này.
- Human PO/UX acceptance và kiểm thử trình duyệt thực tế vẫn là gate trước khi
đánh dấu Done theo quy trình dự án.

## Kiểm thử

| Lệnh | Kết quả |
|---|---|
| `npm run typecheck` | PASS — tất cả workspaces |
| `npm test` | PASS — 34 tests |
| `npm run build` | PASS — contracts/client/SDK/Studio/host |
| `python -m unittest discover -s tests\\contracts -v` | PASS — 14 tests |
| `dotnet run -c Release --project backend\\Reporting.SmokeTests` | PASS — 114 checks |
| `dotnet run -c Release --project backend\\Reporting.AuthTests` | PASS — 210 checks |

Integrated browser page không phản hồi khi mở tại localhost trong phiên này; do
đó chưa xác nhận UI bằng browser/E2E. SQL integration cũng chưa chạy vì chưa có
`DRP_SQL_TEST_ADMIN_CONNECTION`.
