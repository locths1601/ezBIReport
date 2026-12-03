# UI language glossary (ADR-033 D6)

This file sets the Vietnamese wording for DRP UI copy. Use these terms in every catalog in
`src/i18n/messages/` and in `apps/studio`.

The English copy follows `docs/ux/06_UI_STATES_AND_COPY.md`: sentence case, plain words, no SQL or schema jargon.

## How to write Vietnamese copy

- **Natural, short, polite but not stiff.**
  - Address the person as "bạn" only when it is needed; prefer imperative verbs ("Lưu bản nháp", "Chọn dataset").
  - Use sentence case: only the first letter and proper nouns are upper case.
- **Product loanwords stay English and lower case inside sentences:** dashboard, dataset, workspace, visual, slicer, API client, token, view, stored procedure, snapshot, KPI.
  - Use upper case only at the start of a sentence or label ("Dataset đã xuất bản").
- **Placeholders** `{name}` must stay identical in both languages.
- **Plurals:** English uses `key_one` and `key_other`. Vietnamese gives only `key_other`, and `{count}` is formatted for the locale.
- **Ellipsis:** use `…` (one character), as in English.
- **Longer text:** Vietnamese runs about 20–30 % longer. Keep button labels to 1–3 words.

## Terms

| English | Tiếng Việt |
|---|---|
| report | báo cáo |
| dashboard | dashboard |
| dataset | dataset |
| data source | nguồn dữ liệu |
| workspace | workspace |
| visual | visual |
| field | trường |
| measure | chỉ số |
| dimension | chiều |
| filter | bộ lọc (verb: lọc) |
| slicer | slicer |
| parameter | tham số |
| draft | bản nháp |
| published | đã xuất bản |
| publish | xuất bản |
| unpublish | gỡ xuất bản |
| version | phiên bản |
| preview | xem trước |
| export | xuất file (verb on a button: Xuất) |
| import | nhập |
| library | thư viện |
| sign in / sign out | đăng nhập / đăng xuất |
| login name | tên đăng nhập |
| password / temporary password | mật khẩu / mật khẩu tạm |
| account | tài khoản |
| user | người dùng |
| group | nhóm |
| role | vai trò |
| administrator / Admin | quản trị viên |
| permission / access | quyền / quyền truy cập |
| grant | cấp quyền |
| API client | API client |
| secret | secret (khóa bí mật in explanations) |
| public link | liên kết công khai |
| embed | nhúng |
| approved view | view đã duyệt |
| schema | cấu trúc |
| column | cột |
| row | dòng |
| owner | người sở hữu |
| platform administration | quản trị nền tảng |

## Charts and the designers (phase 2)

Visual type names, their descriptions and the field-well names live in
`messages/visuals.ts` and mirror `visuals/registry.ts` key by key; a test fails if the two drift.
Translate the chart names, not the structure.

| English | Tiếng Việt |
|---|---|
| chart | biểu đồ |
| bar / column chart | biểu đồ cột ngang / cột đứng |
| stacked | chồng |
| line / area chart | biểu đồ đường / vùng |
| pie / donut chart | biểu đồ tròn / vành khuyên |
| treemap / funnel | treemap / biểu đồ phễu |
| scatter chart | biểu đồ phân tán |
| matrix | bảng chéo |
| KPI card / multi-row card | thẻ KPI / thẻ nhiều dòng |
| gauge | đồng hồ đo |
| axis / X-axis | trục / trục X |
| legend | chú giải |
| tooltip | chú thích khi trỏ |
| field well | ô trường |
| series | chuỗi |
| data label | nhãn dữ liệu |
| drill down | xem chi tiết |
| Top N | Top N |
| time grain | mức thời gian |
| sort ascending / descending | sắp xếp tăng dần / giảm dần |
| aggregation (sum, average, count) | cách tổng hợp (tổng, trung bình, đếm) |
| page setup / paper size | thiết lập trang / khổ giấy |
| portrait / landscape | dọc / ngang |
| header / footer | đầu trang / chân trang |
| group / subtotal | nhóm / tổng phụ |

## Buttons and states

| English | Tiếng Việt |
|---|---|
| Save | Lưu |
| Saving… | Đang lưu… |
| Saved | Đã lưu |
| Cancel | Hủy |
| Close | Đóng |
| Apply | Áp dụng |
| Reset | Đặt lại |
| Clear | Xóa (a filter: Bỏ lọc) |
| Edit | Sửa |
| Open | Mở |
| Create | Tạo |
| Add | Thêm |
| Remove | Gỡ |
| Delete | Xóa |
| Rename | Đổi tên |
| Duplicate | Nhân bản |
| Copy | Sao chép |
| Copied | Đã sao chép |
| Revoke | Thu hồi |
| Enable | Bật |
| Disable | Tắt |
| Back | Quay lại |
| Next | Tiếp |
| Done | Xong |
| Retry / Try again | Thử lại |
| Search… | Tìm… |
| Loading… | Đang tải… |
| All | Tất cả |
| None | Không có |
| Unsaved changes | Thay đổi chưa lưu |
| Required | Bắt buộc |
| Optional | Không bắt buộc |
