import type { Tour } from '@drp/react-sdk';

/**
 * Guided tours for Studio, written in Vietnamese for the people who use the tool. Each step points at a real
 * part of a page (`target`); `page` opens that page first. A step whose target is not on screen still reads
 * well as a centred card. Button names stay as they appear in the interface, which is English.
 */
export const BASICS: Tour = {
  id: 'basics',
  title: 'Làm quen giao diện',
  summary: 'Menu, workspace và chỗ tìm trợ giúp.',
  steps: [
    { page: 'studio', target: '.drp-app-sidebar nav', title: 'Mọi việc bắt đầu từ menu này', body: 'Reporting Studio là nơi dựng và mở báo cáo, dashboard. Data sources và Data Engineer chuẩn bị dữ liệu cho chúng.' },
    { target: '.drp-sidebar-toggle', title: 'Cần thêm chỗ?', body: 'Thu menu lại thành các biểu tượng. Studio nhớ lựa chọn này trên máy của bạn.' },
    { target: '.drp-breadcrumb', title: 'Bạn đang ở đâu', body: 'Thanh trên cùng cho biết workspace và trang hiện tại. Ai thuộc nhiều workspace thì chuyển qua lại ở bên phải.' },
    { target: '.drp-help-button', title: 'Trợ giúp luôn ở đây', body: 'Xem lại bất kỳ hướng dẫn nào trong Help. Mục có dấu tích là hướng dẫn bạn đã xem xong.' },
  ],
};

export const VIEW: Tour = {
  id: 'view',
  title: 'Xem và xuất báo cáo',
  summary: 'Mở báo cáo đã publish, chọn tham số, lọc và xuất file.',
  steps: [
    { page: 'studio', target: '.drp-library-section', title: 'Báo cáo và dashboard của bạn', body: 'Report library liệt kê những gì bạn được mở. Mục đã publish có ghi số phiên bản. Bấm vào một mục để mở.' },
    { title: 'Tự chọn khoảng thời gian', body: 'Báo cáo lấy dữ liệu từ stored procedure sẽ có thanh Parameters ở trên cùng, ví dụ Từ năm và Đến năm. Chọn giá trị rồi bấm Apply: dữ liệu được đọc lại ngay. Reset đưa về giá trị mặc định.' },
    { title: 'Bấm để lọc', body: 'Bấm vào một cột, một lát bánh hay một giá trị trong slicer để lọc các visual còn lại. Một dòng dưới tiêu đề cho biết đang lọc gì; Clear filter để bỏ lọc.' },
    { title: 'Mang dữ liệu đi', body: 'Export PDF lưu đúng trang bạn đang xem. Export Excel cho số liệu của từng visual, mỗi visual một sheet, kèm tham số và bộ lọc ghi ở đầu sheet.' },
  ],
};

export const BUILD: Tour = {
  id: 'build',
  title: 'Dựng báo cáo hoặc dashboard',
  summary: 'Chọn dữ liệu, thêm trường, xem trước rồi publish.',
  steps: [
    { page: 'studio', target: '.drp-kind-toggle', title: 'Báo cáo hay dashboard', body: 'Report là trang bảng in được. Dashboard là các trang biểu đồ mà người xem bấm vào để lọc.' },
    { target: '.drp-design-progress', title: 'Năm bước để publish', body: 'Chọn dữ liệu, thêm cột, xem trước, lưu bản nháp rồi publish. Bước đang làm được tô sáng.' },
    { target: '.drp-col-left', title: 'Chọn dữ liệu và trường', body: 'Chọn một dataset đã publish, rồi bấm vào trường hoặc kéo thả vào trang. Trường chữ dùng để nhóm dòng; trường số được cộng lại.' },
    { target: '.drp-col-canvas', title: 'Xem trước dữ liệu thật', body: 'Trang giữa hiển thị dữ liệu thật, tối đa 500 dòng. Đổi khổ giấy, hướng giấy và mức phóng ở phía trên.' },
    { target: '.drp-col-right', title: 'Tinh chỉnh', body: 'Sắp thứ tự cột, chọn cách tổng hợp và định dạng số, thêm bộ lọc, nhóm và tổng, đặt tiêu đề đầu trang và chân trang.' },
    { target: '.drp-studio-topbar-right', title: 'Lưu rồi publish', body: 'Save draft giữ lại phần đang làm (Ctrl+S). Publish đưa một phiên bản cố định tới người xem; các sửa đổi sau đó vẫn là của riêng bạn cho tới lần publish kế tiếp.' },
  ],
};

export const DATA: Tour = {
  id: 'data',
  title: 'Chuẩn bị dữ liệu',
  summary: 'Duyệt view hoặc stored procedure rồi biến thành dataset.',
  steps: [
    { page: 'sources', target: '.drp-manager-library', title: 'Các kết nối', body: 'Mỗi kết nối SQL Server hiện ra bằng một tên viết tắt. Địa chỉ máy chủ và mật khẩu luôn nằm ở phía server.' },
    { target: '.drp-source-actions', title: 'Duyệt những gì báo cáo được đọc', body: 'Bấm Test connection để kiểm tra, rồi duyệt một view, table hoặc stored procedure. Với procedure, bạn nhập giá trị mặc định cho từng tham số.' },
    { page: 'datasets', target: '#drp-approved-view', title: 'Mô tả dữ liệu', body: 'Chọn đối tượng đã duyệt, đặt nhãn cho từng trường theo cách mọi người vẫn gọi, và quyết định số nào được phép cộng lại.' },
    { target: '.drp-manager-library', title: 'Kiểm tra rồi publish', body: 'Lưu, validate rồi publish dataset. Người dựng báo cáo chỉ dùng được phiên bản đã publish; báo cáo cũ vẫn giữ phiên bản của nó cho tới khi được publish lại.' },
  ],
};

export const ADMIN: Tour = {
  id: 'admin',
  title: 'Quản lý người dùng và quyền',
  summary: 'Thêm người dùng, cấp quyền và kết nối hệ thống khác.',
  steps: [
    { page: 'users', target: '.drp-user-manager .drp-source-heading-actions', title: 'Thêm người dùng', body: 'Add user tạo tài khoản kèm mật khẩu tạm, chỉ hiện một lần. Người đó tự đặt mật khẩu riêng ở lần đăng nhập đầu tiên.' },
    { target: '.drp-user-manager .drp-manager-library', title: 'Chọn một người', body: 'Chọn một người để đặt vai trò, các dataset họ được dùng và các báo cáo họ được mở, chạy, xuất file, sửa hay publish.' },
    { page: 'clients', target: '.drp-user-manager .drp-source-heading-actions', title: 'Cho hệ thống khác gọi vào', body: 'Mỗi API client có ID và secret riêng, chỉ đọc được dữ liệu bạn cấp. Nút API reference mở tài liệu hướng dẫn gọi API.' },
  ],
};

export function toursFor(isAdmin: boolean): Tour[] {
  return isAdmin ? [BASICS, VIEW, BUILD, DATA, ADMIN] : [BASICS, VIEW, BUILD, DATA];
}
