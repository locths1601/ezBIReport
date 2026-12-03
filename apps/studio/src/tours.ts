import type { DrpLocale, Tour } from '@drp/react-sdk';

/**
 * Guided tours for Studio, in English and Vietnamese (ADR-033). Each step points at a real part of a page
 * (`target`); `page` opens that page first. A step whose target is not on screen still reads well as a
 * centred card. Button names are quoted as the interface shows them in that language. The designer is
 * still English in both languages until phase 2 of TASK-033, so its buttons (Save draft, Publish) stay English.
 */
type Tours = Record<'basics' | 'view' | 'build' | 'data' | 'admin', Tour>;

const en: Tours = {
  basics: {
    id: 'basics',
    title: 'Find your way around',
    summary: 'The menu, workspaces and where to find help.',
    steps: [
      { page: 'studio', target: '.drp-app-sidebar nav', title: 'Everything starts from this menu', body: 'Report library is where you open ready-made reports and dashboards. Reporting Studio is where you build them. Data sources and Datasets prepare the data.' },
      { target: '.drp-sidebar-toggle', title: 'Need more room?', body: 'Collapse the menu to icons. Studio remembers this choice on your computer.' },
      { target: '.drp-breadcrumb', title: 'Where you are', body: 'The top bar shows the workspace and the current page. If you belong to several workspaces, switch between them on the right.' },
      { target: '.drp-help-button', title: 'Help is always here', body: 'Take any guide again from Help. A tick marks the guides you have finished.' },
    ],
  },
  view: {
    id: 'view',
    title: 'View and export reports',
    summary: 'Open a published report, choose parameters, filter and export.',
    steps: [
      { page: 'library', target: '.drp-report-library .drp-ds-list', title: 'Your reports and dashboards', body: 'Report library in the menu lists what you can open. Search by name, or filter by type or status. Click a name to open it; Edit opens it in Reporting Studio.' },
      { title: 'Choose your own period', body: 'Reports that read from a stored procedure have a Parameters bar at the top, such as From year and To year. Choose values and click Apply: the data is read again at once. Reset goes back to the defaults.' },
      { title: 'Click to filter', body: 'Click a bar, a pie slice or a value in a slicer to filter the other visuals. A line under the title says what is filtered; Clear filter removes it.' },
      { title: 'Take the data with you', body: 'Export PDF saves the page you are looking at. Export Excel gives the numbers of each visual, one sheet per visual, with the parameters and filters written at the top of the sheet.' },
    ],
  },
  build: {
    id: 'build',
    title: 'Build a report or dashboard',
    summary: 'Choose data, add fields, preview, then publish.',
    steps: [
      { page: 'studio', target: '.drp-kind-toggle', title: 'Report or dashboard', body: 'A report is a printable table page. A dashboard is pages of charts that viewers click to filter.' },
      { target: '.drp-design-progress', title: 'Five steps to publish', body: 'Choose data, add columns, preview, save a draft, then publish. The step you are on is highlighted.' },
      { target: '.drp-col-left', title: 'Choose data and fields', body: 'Pick a published dataset, then click a field or drag it onto the page. Text fields group rows; number fields are added up.' },
      { target: '.drp-col-canvas', title: 'Preview with real data', body: 'The middle of the page shows real data, up to 500 rows. Change the paper size, orientation and zoom at the top.' },
      { target: '.drp-col-right', title: 'Fine-tune', body: 'Order the columns, choose how values are summarised and formatted, add filters, groups and totals, and set the page header and footer.' },
      { target: '.drp-studio-topbar-right', title: 'Save, then publish', body: 'Save draft keeps your work (Ctrl+S). Publish gives viewers a fixed version; later edits stay yours until the next publish.' },
    ],
  },
  data: {
    id: 'data',
    title: 'Prepare the data',
    summary: 'Approve a view or stored procedure, then turn it into a dataset.',
    steps: [
      { page: 'sources', target: '.drp-source-manager .drp-ds-list', title: 'Your connections', body: 'Each SQL Server connection appears under a short name. The server address and password always stay on the server.' },
      { target: '.drp-source-actions', title: 'Approve what reports may read', body: 'Click Test connection to check it, then approve a view, table or stored procedure. For a procedure, enter a default value for each parameter.' },
      { page: 'datasets', target: '.drp-dsm .drp-section-heading', title: 'Describe the data', body: 'Datasets lists one dataset per row, with its published version and the draft in progress. + New dataset: choose an approved object, label each field the way people call it, and decide which numbers may be added up.' },
      { target: '.drp-dsm .drp-source-heading-actions', title: 'Check, then publish', body: 'Save, validate, then publish the dataset. Report builders can only use published versions; existing reports keep their version until they are published again.' },
    ],
  },
  admin: {
    id: 'admin',
    title: 'Manage users and access',
    summary: 'Add users, grant access and connect other systems.',
    steps: [
      { page: 'users', target: '.drp-user-manager .drp-source-heading-actions', title: 'Add a user', body: 'Add user creates an account with a temporary password, shown only once. The person sets their own password the first time they sign in.' },
      { target: '.drp-user-manager .drp-manager-library', title: 'Choose a person', body: 'Choose a person to set their role, the datasets they may use and the reports they may open, run, export, edit or publish.' },
      { page: 'clients', target: '.drp-user-manager .drp-source-heading-actions', title: 'Let other systems call in', body: 'Each API client has its own ID and secret and reads only the data you grant. API reference opens the guide to calling the API.' },
    ],
  },
};

const vi: Tours = {
  basics: {
    id: 'basics',
    title: 'Làm quen giao diện',
    summary: 'Menu, workspace và chỗ tìm trợ giúp.',
    steps: [
      { page: 'studio', target: '.drp-app-sidebar nav', title: 'Mọi việc bắt đầu từ menu này', body: 'Thư viện báo cáo là nơi mở báo cáo, dashboard có sẵn. Reporting Studio là nơi dựng chúng. Nguồn dữ liệu và Dataset chuẩn bị dữ liệu.' },
      { target: '.drp-sidebar-toggle', title: 'Cần thêm chỗ?', body: 'Thu menu lại thành các biểu tượng. Studio nhớ lựa chọn này trên máy của bạn.' },
      { target: '.drp-breadcrumb', title: 'Bạn đang ở đâu', body: 'Thanh trên cùng cho biết workspace và trang hiện tại. Ai thuộc nhiều workspace thì chuyển qua lại ở bên phải.' },
      { target: '.drp-help-button', title: 'Trợ giúp luôn ở đây', body: 'Xem lại bất kỳ hướng dẫn nào trong Trợ giúp. Mục có dấu tích là hướng dẫn bạn đã xem xong.' },
    ],
  },
  view: {
    id: 'view',
    title: 'Xem và xuất báo cáo',
    summary: 'Mở báo cáo đã xuất bản, chọn tham số, lọc và xuất file.',
    steps: [
      { page: 'library', target: '.drp-report-library .drp-ds-list', title: 'Báo cáo và dashboard của bạn', body: 'Thư viện báo cáo trong menu liệt kê những gì bạn được mở. Tìm theo tên, lọc theo loại hoặc trạng thái. Bấm vào tên để mở; Sửa để sửa trong Reporting Studio.' },
      { title: 'Tự chọn khoảng thời gian', body: 'Báo cáo lấy dữ liệu từ stored procedure sẽ có thanh Tham số ở trên cùng, ví dụ Từ năm và Đến năm. Chọn giá trị rồi bấm Áp dụng: dữ liệu được đọc lại ngay. Đặt lại đưa về giá trị mặc định.' },
      { title: 'Bấm để lọc', body: 'Bấm vào một cột, một lát bánh hay một giá trị trong slicer để lọc các visual còn lại. Một dòng dưới tiêu đề cho biết đang lọc gì; Bỏ lọc để bỏ lọc.' },
      { title: 'Mang dữ liệu đi', body: 'Xuất PDF lưu đúng trang bạn đang xem. Xuất Excel cho số liệu của từng visual, mỗi visual một sheet, kèm tham số và bộ lọc ghi ở đầu sheet.' },
    ],
  },
  build: {
    id: 'build',
    title: 'Dựng báo cáo hoặc dashboard',
    summary: 'Chọn dữ liệu, thêm trường, xem trước rồi xuất bản.',
    steps: [
      { page: 'studio', target: '.drp-kind-toggle', title: 'Báo cáo hay dashboard', body: 'Report là trang bảng in được. Dashboard là các trang biểu đồ mà người xem bấm vào để lọc.' },
      { target: '.drp-design-progress', title: 'Năm bước để xuất bản', body: 'Chọn dữ liệu, thêm cột, xem trước, lưu bản nháp rồi xuất bản. Bước đang làm được tô sáng.' },
      { target: '.drp-col-left', title: 'Chọn dữ liệu và trường', body: 'Chọn một dataset đã xuất bản, rồi bấm vào trường hoặc kéo thả vào trang. Trường chữ dùng để nhóm dòng; trường số được cộng lại.' },
      { target: '.drp-col-canvas', title: 'Xem trước dữ liệu thật', body: 'Trang giữa hiển thị dữ liệu thật, tối đa 500 dòng. Đổi khổ giấy, hướng giấy và mức phóng ở phía trên.' },
      { target: '.drp-col-right', title: 'Tinh chỉnh', body: 'Sắp thứ tự cột, chọn cách tổng hợp và định dạng số, thêm bộ lọc, nhóm và tổng, đặt tiêu đề đầu trang và chân trang.' },
      { target: '.drp-studio-topbar-right', title: 'Lưu rồi xuất bản', body: 'Save draft giữ lại phần đang làm (Ctrl+S). Publish đưa một phiên bản cố định tới người xem; các sửa đổi sau đó vẫn là của riêng bạn cho tới lần xuất bản kế tiếp.' },
    ],
  },
  data: {
    id: 'data',
    title: 'Chuẩn bị dữ liệu',
    summary: 'Duyệt view hoặc stored procedure rồi biến thành dataset.',
    steps: [
      { page: 'sources', target: '.drp-source-manager .drp-ds-list', title: 'Các kết nối', body: 'Mỗi kết nối SQL Server hiện ra bằng một tên viết tắt. Địa chỉ máy chủ và mật khẩu luôn nằm ở phía server.' },
      { target: '.drp-source-actions', title: 'Duyệt những gì báo cáo được đọc', body: 'Bấm Kiểm tra kết nối để kiểm tra, rồi duyệt một view, table hoặc stored procedure. Với procedure, bạn nhập giá trị mặc định cho từng tham số.' },
      { page: 'datasets', target: '.drp-dsm .drp-section-heading', title: 'Mô tả dữ liệu', body: 'Trang Dataset liệt kê mỗi dataset một dòng, kèm phiên bản đã xuất bản và bản nháp đang làm. + Dataset mới: chọn đối tượng đã duyệt, đặt nhãn cho từng trường theo cách mọi người vẫn gọi, và quyết định số nào được phép cộng lại.' },
      { target: '.drp-dsm .drp-source-heading-actions', title: 'Kiểm tra rồi xuất bản', body: 'Lưu, kiểm tra rồi xuất bản dataset. Người dựng báo cáo chỉ dùng được phiên bản đã xuất bản; báo cáo cũ vẫn giữ phiên bản của nó cho tới khi được xuất bản lại.' },
    ],
  },
  admin: {
    id: 'admin',
    title: 'Quản lý người dùng và quyền',
    summary: 'Thêm người dùng, cấp quyền và kết nối hệ thống khác.',
    steps: [
      { page: 'users', target: '.drp-user-manager .drp-source-heading-actions', title: 'Thêm người dùng', body: 'Thêm người dùng tạo tài khoản kèm mật khẩu tạm, chỉ hiện một lần. Người đó tự đặt mật khẩu riêng ở lần đăng nhập đầu tiên.' },
      { target: '.drp-user-manager .drp-manager-library', title: 'Chọn một người', body: 'Chọn một người để đặt vai trò, các dataset họ được dùng và các báo cáo họ được mở, chạy, xuất file, sửa hay xuất bản.' },
      { page: 'clients', target: '.drp-user-manager .drp-source-heading-actions', title: 'Cho hệ thống khác gọi vào', body: 'Mỗi API client có ID và secret riêng, chỉ đọc được dữ liệu bạn cấp. Nút Tài liệu API mở hướng dẫn gọi API.' },
    ],
  },
};

const TOURS: Record<DrpLocale, Tours> = { en, vi };

export function toursFor(isAdmin: boolean, locale: DrpLocale = 'en', canManageData = true): Tour[] {
  const set = TOURS[locale];
  return [
    set.basics,
    set.view,
    set.build,
    ...(canManageData || isAdmin ? [set.data] : []),
    ...(isAdmin ? [set.admin] : []),
  ];
}
