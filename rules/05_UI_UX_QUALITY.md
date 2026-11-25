# RULE-05 — UX Quality Bar for Report Studio & Embedded SDK

**Applies: all frontend features. Owner: Frontend + UX reviewer + PO.**

## UX principles (DRP-specific)

1. **Non-technical first:** khách hàng không cần hiểu SQL, source schema hay grain nội bộ để tạo báo cáo đúng.
2. **Progressive disclosure:** Dataset → Fields → Layout/Visual → Preview → Save → Publish; thông tin phức tạp trong Properties Panel hoặc tooltip, không đổ vào một màn hình.
3. **Trustworthy data:** luôn phân biệt Preview / Draft / Published, báo dataset version/update, filter context, last refreshed; không show stale/cross-tenant response.
4. **Safe actions:** autosave chỉ khi có mô hình conflict/rollback rõ; publish/delete là action có confirmation và hậu quả cụ thể; có Undo/Redo hợp lý cho editor khi được implement.
5. **Embeddable by design:** không giả định CSS/global routing/viewport của host; support narrow container + standalone; SDK không chiếm focus hay scroll không kiểm soát.
6. **Explain errors clearly:** lỗi kết nối, grant bị thu hồi, invalid field/schema mismatch, empty data, export pending phải có hướng giải quyết và correlation ID khi liên quan.

## Minimum screen requirements

| Screen | Primary task | Không thể thiếu |
|---|---|---|
| Dataset Catalog | Tìm đúng nguồn dữ liệu | Tìm kiếm/nhóm, mô tả dễ hiểu, field types/grants, empty/forbidden/error |
| DE Dataset Publisher | Kiểm duyệt trước khi publish | Schema/grain preview, validation summary, diff/version, quyền & confirmation |
| Report Designer | Bố trí báo cáo in | Fields tree, canvas, properties, grouping, page config, zoom, preview, dirty state |
| Dashboard Designer | Xây biểu đồ và KPI | Widget picker, field binding, metric type, drag/resize, filters, compatible interactions |
| Report/BI Viewer | Dùng và chia sẻ báo cáo | Applied filters, refresh, export status, permission/error, keyboard affordances |
| Embedded Host | Nhúng vào phần mềm khác | Loading, auth expiry, container resize, host navigation, theme isolation |

## State matrix bắt buộc cho MỌI component dữ liệu

- [ ] Initial / loading (skeleton đúng vị trí, không layout shift nghiêm trọng)
- [ ] Loaded with data (label/formatting/total rõ)
- [ ] Empty dataset (message + next action; khác zero result do filter)
- [ ] Zero results after filters (clear/reset)
- [ ] Permission denied / expired session (không lộ dữ liệu cache)
- [ ] Network error / timeout / retry hợp lệ
- [ ] Partial/invalid schema or missing field/version (không âm thầm đổi binding)
- [ ] Saving / saved / unsaved changes / save conflict
- [ ] Long-running export / disabled controls / cancel nếu hỗ trợ

## Interaction rules

- Drag/drop có **keyboard alternative** cho các thao tác chính (thêm/reorder/config fields), visible drop target/drag handle, hover/focus/disabled states; không buộc tất cả vào chuột.
- Trạng thái focus rõ và đúng thứ tự: toolbox → canvas/widget → properties → preview. Escape đóng popover/modal, restore focus sau close.
- Filter chips và cross-filter phải thể hiện nguồn lọc, phạm vi áp dụng, Clear all; async result cũ không được override lựa chọn mới.
- Show inline validation gần lỗi; thông báo có tên field và cách sửa. Không dùng toast duy nhất cho lỗi chặn publish.
- Không tự mất draft khi reload/navigation; confirm trước discard, warning khi draft không tương thích với dataset version.
- Biểu đồ phải có unit, legend/ticks hợp lý, null/zero phân biệt, dữ liệu không bị cắt làm thay đổi ý nghĩa; bảng có headers, sortable indication và tổng đúng.

## Visual consistency / accessibility

- Dùng semantic design tokens thay cho pixel/color rải rác: spacing, typography, surfaces, border, focus, `danger/success/info`; không tự phát minh màu thương hiệu.
- Target **WCAG 2.2 AA** cho các luồng MVP; test manual keyboard, labels, heading hierarchy, focus-visible, errors; tooling automated không đủ chứng minh compliance.
- Text/controls không bị che/cắt tại desktop 1440×900, laptop 1280×800, mobile/narrow 390×844 **hoặc container width tương đương**. Với canvas designer lớn, có thể dùng horizontal pan/zoom nhưng inspector và actions phải truy cập được, không giả định desktop-only trừ khi PO chốt.
- Không phụ thuộc chỉ vào màu để truyền ý nghĩa; chart color legends có labels, focus/hover/help accessible; số/đơn vị format theo locale được cấu hình.
- Không dùng placeholder như label; controls cần accessible name; table data phải có headers phù hợp.
- `prefers-reduced-motion` và safe transitions; animation không cản trở task; tránh bất ngờ di chuyển UI.

## UX acceptance artifacts (MUST for frontend PR)

1. **User task** và text wireflow 3–6 bước: người dùng bắt đầu từ đâu, thành công ở đâu.
2. **State matrix**: ít nhất loading, data, empty, no-result, error, permission, dirty/save tương ứng component.
3. **Visual evidence**: screenshots hoặc browser recording cho desktop và narrow container; ghi môi trường/browser và commit. Nếu không có browser → `Not verified`, không bịa screenshot.
4. **Accessibility evidence**: keyboard walkthrough + automated a11y check nếu môi trường hỗ trợ, nêu findings/blockers.
5. **UX review**: không chỉ “looks good”; yêu cầu reviewer khác làm 2 task không có hướng dẫn và ghi nhận friction.

## Review scorecard (không phải điểm tự động)

| Dimension | Pass nếu |
|---|---|
| Task completion | Người dùng đạt AC theo journey không cần hiểu SQL |
| Feedback & recovery | Trạng thái loading/error/empty/save rõ, có recovery |
| Consistency | Dùng token, pattern, copy nhất quán ở Studio và embedded |
| Data trust | Tổng, filters, grants, dataset versions không gây hiểu nhầm |
| Accessibility | Keyboard, focus, labels, contrast được kiểm tra |
| Responsive | Dùng được ở viewport/container mục tiêu, không clipping nghiêm trọng |

**Release blocker:** UI cho phép người dùng tin sai số liệu, mất draft âm thầm, tiết lộ dữ liệu không được phép, hoặc không thể hoàn thành journey P0.
