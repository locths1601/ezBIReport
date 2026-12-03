import { defineMessages } from '../core';

/** ParameterBar and parameter checks (`parameter-bar.tsx`). Glossary: `src/i18n/GLOSSARY.md`. */
export const parameterBarMessages = defineMessages('parameterBar', {
  tooLong: '{label} is too long or has control characters.',
  chooseDate: 'Choose a date for {label}.',
  wholeNumber: '{label} must be a whole number.',
  decimal: '{label} must be a number such as 1234.5.',
  groupLabel: 'Report parameters',
  title: 'Parameters',
  reset: 'Reset',
  refreshing: 'Refreshing…',
  apply: 'Apply',
}, {
  tooLong: '{label} quá dài hoặc có ký tự điều khiển.',
  chooseDate: 'Chọn ngày cho {label}.',
  wholeNumber: '{label} phải là số nguyên.',
  decimal: '{label} phải là số, ví dụ 1234.5.',
  groupLabel: 'Tham số báo cáo',
  title: 'Tham số',
  reset: 'Đặt lại',
  refreshing: 'Đang làm mới…',
  apply: 'Áp dụng',
});
