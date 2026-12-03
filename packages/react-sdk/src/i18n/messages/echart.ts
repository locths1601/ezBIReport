import { defineMessages } from '../core';

/** Screen-reader text of EChart (`visuals/echart.tsx`). Glossary: `src/i18n/GLOSSARY.md`. */
export const echartMessages = defineMessages('echart', {
  hint_one: '{count} item. Use the arrow keys to read values.',
  hint_other: '{count} items. Use the arrow keys to read values.',
  hintInteractive_one: '{count} item. Use the arrow keys to read values, and press Enter to filter by the focused item.',
  hintInteractive_other: '{count} items. Use the arrow keys to read values, and press Enter to filter by the focused item.',
  focused: '{summary} ({index} of {total})',
  selected: 'Selected: {label}',
}, {
  hint_other: '{count} mục. Dùng phím mũi tên để đọc giá trị.',
  hintInteractive_other: '{count} mục. Dùng phím mũi tên để đọc giá trị, và nhấn Enter để lọc theo mục đang chọn.',
  focused: '{summary} ({index}/{total})',
  selected: 'Đã chọn: {label}',
});
