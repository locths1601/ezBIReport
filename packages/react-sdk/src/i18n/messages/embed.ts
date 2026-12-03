import { defineMessages } from '../core';

/** The `/embed` and `/p` pages (`embed.tsx`). Glossary: `src/i18n/GLOSSARY.md`. */
export const embedMessages = defineMessages('embed', {
  cannotShow: 'This report cannot be shown',
  incompleteLink: 'The link is incomplete. Open it again from the website that shows this report.',
  expiredError: 'This view has expired. Reload the page to continue.',
  expiredTitle: 'This view has expired',
  expiredHint: 'Reload the page to continue.',
  invalidSession: 'This report cannot be shown.',
  opening: 'Opening report…',
  goneTitle: 'This link is no longer available',
  goneHint: 'It may have been turned off or may have expired. Ask whoever shared it for a new link.',
  failedTitle: 'This report cannot be shown right now',
  failedHint: 'Check your connection and try again.',
}, {
  cannotShow: 'Không hiển thị được báo cáo này',
  incompleteLink: 'Liên kết chưa đầy đủ. Hãy mở lại từ website hiển thị báo cáo này.',
  expiredError: 'Phiên xem này đã hết hạn. Tải lại trang để tiếp tục.',
  expiredTitle: 'Phiên xem này đã hết hạn',
  expiredHint: 'Tải lại trang để tiếp tục.',
  invalidSession: 'Không hiển thị được báo cáo này.',
  opening: 'Đang mở báo cáo…',
  goneTitle: 'Liên kết này không còn khả dụng',
  goneHint: 'Liên kết có thể đã bị tắt hoặc đã hết hạn. Hãy xin người chia sẻ một liên kết mới.',
  failedTitle: 'Hiện không hiển thị được báo cáo này',
  failedHint: 'Kiểm tra kết nối rồi thử lại.',
});
