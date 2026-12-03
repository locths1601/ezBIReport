import { defineMessages } from '../core';

/** DashboardCanvas (`visuals/dashboard-canvas.tsx`). Glossary: `src/i18n/GLOSSARY.md`. */
export const dashboardCanvasMessages = defineMessages('dashboardCanvas', {
  moved: 'Moved {title}: {layout}.',
  resized: 'Resized {title}: {layout}.',
  moveNamed: 'Move {title}',
  moveHint: 'Drag to move. Arrow keys move, Shift+arrow keys resize.',
  resizeHint: 'Drag to resize',
  keyboardHelp: 'Arrow keys move the visual by one grid cell. Shift with arrow keys changes its size.',
}, {
  moved: 'Đã di chuyển {title}: {layout}.',
  resized: 'Đã đổi kích thước {title}: {layout}.',
  moveNamed: 'Di chuyển {title}',
  moveHint: 'Kéo để di chuyển. Phím mũi tên để di chuyển, Shift+mũi tên để đổi kích thước.',
  resizeHint: 'Kéo để đổi kích thước',
  keyboardHelp: 'Phím mũi tên di chuyển visual một ô lưới. Shift kèm phím mũi tên đổi kích thước visual.',
});
