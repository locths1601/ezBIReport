import { defineMessages } from '../core';

/** Dashboard PDF picture errors (`snapshot.ts`). Glossary: `src/i18n/GLOSSARY.md`. */
export const snapshotMessages = defineMessages('snapshot', {
  nothingToExport: 'Nothing to export on this page.',
  tooLong: 'This page is too long for one PDF (more than {max} pages). Export a shorter page.',
  cannotDraw: 'This browser cannot draw the page.',
}, {
  nothingToExport: 'Trang này không có gì để xuất.',
  tooLong: 'Trang này quá dài cho một file PDF (hơn {max} trang). Hãy xuất một trang ngắn hơn.',
  cannotDraw: 'Trình duyệt này không vẽ được trang.',
});
