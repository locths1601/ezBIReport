import { defineMessages } from '../core';

/** ReportTable (`report-table.tsx`). Glossary: `src/i18n/GLOSSARY.md`. */
export const reportTableMessages = defineMessages('reportTable', {
  emptyTitle: 'No matching data',
  emptyHint: 'Change the selected fields and refresh the preview.',
  totalsHidden: 'The preview reached its row limit. Subtotals and the grand total are hidden so they cannot be mistaken for complete totals.',
  blank: 'Blank',
  subtotal: '{group} · {value} subtotal',
  grandTotal: 'Grand total',
  previewLimit: 'Preview limit reached. Refine the report to see a complete result.',
  dragColumnTip: 'Drag to reorder or drop a field here to insert a column',
  removeColumnNamed: 'Remove column {label}',
}, {
  emptyTitle: 'Không có dữ liệu phù hợp',
  emptyHint: 'Đổi các trường đã chọn rồi làm mới bản xem trước.',
  totalsHidden: 'Bản xem trước đã chạm giới hạn số dòng. Tổng phụ và tổng cộng được ẩn để không bị hiểu nhầm là tổng đầy đủ.',
  blank: 'Trống',
  subtotal: 'Tổng phụ {group} · {value}',
  grandTotal: 'Tổng cộng',
  previewLimit: 'Đã chạm giới hạn xem trước. Hãy thu hẹp báo cáo để xem kết quả đầy đủ.',
  dragColumnTip: 'Kéo để đổi thứ tự cột hoặc thả trường vào đây để chèn cột mới',
  removeColumnNamed: 'Gỡ cột {label}',
});
