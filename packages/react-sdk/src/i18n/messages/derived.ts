import { defineMessages } from '../core';

/**
 * Text DRP derives from a dataset rather than from a person: the name of an aggregated measure,
 * the title a visual falls back to when its author gave none, and the designer's hints
 * (`visuals/registry.ts`). None of it is stored — an author's own title always wins — so it can
 * follow the UI language.
 */
export const derivedMessages = defineMessages('derived', {
  'measure.avg': 'Average {label}',
  'measure.count': 'Count of {label}',
  'measure.countDistinct': 'Distinct count of {label}',
  'measure.min': 'Minimum {label}',
  'measure.max': 'Maximum {label}',
  /** Joins two labels: "Revenue and Cost". Keep the spaces. */
  'join.and': ' and ',
  'join.more': '{shown} and {count} more',
  /** "Revenue by Region". */
  'title.by': '{what} by {by}',
  'title.versus': '{y} vs {x}',
  'kpi.allData': 'For the selected dataset',
  'kpi.filtered': 'Filtered by {field}: {value}',
  'hint.barDate': 'Dates usually read better as a line chart.',
  'hint.lineCategory': '{field} is not a date. A bar chart compares categories more clearly.',
  'hint.pieSlices': '{count} slices are hard to compare. A bar chart is easier to read.',
  'hint.kpiRows': 'This card shows the first row only. Remove category fields to show the overall total.',
  'hint.rowLimit': 'Only the first {count} rows are shown because of the row limit.',
  'hint.unused': '{label} is not shown in a {visual}. Remove it, or switch to a table to see every field.',
}, {
  'measure.avg': '{label} trung bình',
  'measure.count': 'Số lượng {label}',
  'measure.countDistinct': 'Số {label} khác nhau',
  'measure.min': '{label} nhỏ nhất',
  'measure.max': '{label} lớn nhất',
  'join.and': ' và ',
  'join.more': '{shown} và {count} mục khác',
  'title.by': '{what} theo {by}',
  'title.versus': '{y} so với {x}',
  'kpi.allData': 'Trên toàn bộ dataset',
  'kpi.filtered': 'Đang lọc theo {field}: {value}',
  'hint.barDate': 'Dữ liệu theo ngày thường dễ đọc hơn ở biểu đồ đường.',
  'hint.lineCategory': '{field} không phải là ngày. Biểu đồ cột so sánh các nhóm rõ hơn.',
  'hint.pieSlices': '{count} lát thì khó so sánh. Biểu đồ cột dễ đọc hơn.',
  'hint.kpiRows': 'Thẻ này chỉ hiển thị dòng đầu tiên. Bỏ các trường nhóm để xem tổng chung.',
  'hint.rowLimit': 'Chỉ hiển thị {count} dòng đầu vì giới hạn số dòng.',
  'hint.unused': '{label} không hiển thị trong {visual}. Hãy bỏ trường này, hoặc chuyển sang bảng để xem mọi trường.',
});
