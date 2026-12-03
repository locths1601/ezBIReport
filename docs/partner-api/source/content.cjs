/*
 * Text of the ezBIReport partner integration guide, English and Vietnamese side by side.
 * Facts come from contracts/openapi.v1.yaml, contracts/*.schema.json, docs/AUTH.md and
 * docs/EMBEDDING_SDK.md. Keep them in sync when the API changes. Code samples are shared.
 * Never put real host names, client IDs, secrets, tokens or customer names in this file.
 */
const BASE = 'https://reporting.example.com';
const VERSION = '1.1';
const DATE = { en: '30 November 2026', vi: '30/11/2026' };

function meta(lang) {
  const en = lang === 'en';
  return {
    fileName: en ? 'ezBIReport-Partner-Integration-Guide-EN' : 'ezBIReport-Huong-dan-tich-hop-doi-tac-VI',
    title: en ? 'Partner Integration Guide' : 'Hướng dẫn tích hợp cho đối tác',
    subtitle: en ? 'Embedding reports and dashboards, and reading reporting data through the ezBIReport API v1'
      : 'Nhúng báo cáo, dashboard và đọc dữ liệu báo cáo qua ezBIReport API v1',
    header: en ? 'ezBIReport Partner Integration Guide · API v1' : 'ezBIReport · Hướng dẫn tích hợp cho đối tác · API v1',
    page: en ? 'Page' : 'Trang',
    rows: en ? [
      ['Product', 'ezBIReport (Dynamic Reporting Platform)'],
      ['API version', 'v1 (contract 0.1.0)'],
      ['Document version', `${VERSION} · ${DATE.en}`],
      ['Audience', 'Partner developers, solution architects and technical leads'],
      ['Status', 'Pre-release. Details can change before general availability.'],
      ['Languages', 'English (this document) and Vietnamese, same content'],
    ] : [
      ['Sản phẩm', 'ezBIReport (nền tảng báo cáo động)'],
      ['Phiên bản API', 'v1 (contract 0.1.0)'],
      ['Phiên bản tài liệu', `${VERSION} · ${DATE.vi}`],
      ['Đối tượng', 'Lập trình viên, kiến trúc sư giải pháp và trưởng nhóm kỹ thuật của đối tác'],
      ['Trạng thái', 'Bản phát hành sớm (pre-release). Chi tiết có thể thay đổi trước khi phát hành chính thức.'],
      ['Ngôn ngữ', 'Tiếng Việt (tài liệu này) và tiếng Anh, cùng nội dung'],
    ],
    notice: en
      ? `All host names, IDs and tokens in this guide are examples. The ezBIReport team gives you the real base URL and your API client. Never share a client secret, including with the ezBIReport team.`
      : `Mọi tên máy chủ, ID và token trong tài liệu chỉ là ví dụ. Đội ezBIReport sẽ cung cấp địa chỉ thật và API client cho đối tác. Không chia sẻ client secret cho bất kỳ ai, kể cả đội ezBIReport.`,
  };
}

function build(lang) {
  const L = (en, vi) => (lang === 'en' ? en : vi);
  const B = [];
  const h1 = (en, vi, newPage) => B.push({ t: 'h1', text: L(en, vi), newPage });
  const h2 = (en, vi) => B.push({ t: 'h2', text: L(en, vi) });
  const p = (en, vi) => B.push({ t: 'p', text: L(en, vi) });
  const ul = (en, vi) => B.push({ t: 'ul', items: L(en, vi) });
  const ol = (en, vi) => B.push({ t: 'ol', items: L(en, vi) });
  const code = text => B.push({ t: 'code', text });
  const table = (widths, en, vi) => { const v = L(en, vi); B.push({ t: 'table', widths, head: v[0], rows: v.slice(1) }); };
  const note = (kind, en, vi) => { const [title, text] = L(en, vi); B.push({ t: 'note', kind, title, text }); };

  B.push({ t: 'toc', title: L('Contents', 'Mục lục') });

  // ─── 1. Introduction ──────────────────────────────────────────────────────
  h1('1. Introduction', '1. Giới thiệu', true);
  h2('1.1 About this guide', '1.1 Về tài liệu này');
  p('This guide explains how a partner system connects to ezBIReport: how to authenticate, how to show ezBIReport reports and dashboards inside your product, and how to read reporting data from your servers. It covers the routes partners use. Administration routes used by the ezBIReport Studio are listed in Appendix A for reference only.',
    'Tài liệu này hướng dẫn hệ thống của đối tác kết nối với ezBIReport: cách xác thực, cách hiển thị báo cáo và dashboard của ezBIReport bên trong sản phẩm của đối tác, và cách đọc dữ liệu báo cáo từ máy chủ của đối tác. Tài liệu chỉ mô tả các API dành cho đối tác. Các API quản trị do ezBIReport Studio sử dụng được liệt kê ở Phụ lục A để tham khảo.');
  p('The interactive API reference (OpenAPI) is published by the ezBIReport server at `/docs` when the operator turns it on. Its **Authorize** button accepts both bearer tokens and client credentials.',
    'Tài liệu API tương tác (OpenAPI) có tại đường dẫn `/docs` trên máy chủ ezBIReport khi đơn vị vận hành bật tính năng này. Nút **Authorize** ở đó nhận cả bearer token lẫn client credentials.');

  note('info', ['New in version 1.1.', 'The product is now called **ezBIReport**. The API, its routes and the package names (`@drp/…`) do not change, so existing integrations keep working. The React SDK, embed links and public links can show their screens in Vietnamese (4.8, 5.6). A workspace administrator can now delete a report or a dataset for good, which also stops its embed links and public links (4.6, 7).'],
    ['Điểm mới ở phiên bản 1.1.', 'Sản phẩm nay mang tên **ezBIReport**. API, các đường dẫn và tên package (`@drp/…`) giữ nguyên, nên tích hợp hiện có vẫn chạy bình thường. React SDK, embed link và public link hiển thị được giao diện tiếng Việt (mục 4.8, 5.6). Quản trị viên workspace nay có thể xóa vĩnh viễn báo cáo hoặc dataset; khi đó embed link và public link của báo cáo cũng ngừng hoạt động (mục 4.6, 7).']);

  h2('1.2 What ezBIReport does', '1.2 ezBIReport làm gì');
  p('ezBIReport is a multi-tenant reporting platform. Each customer organisation has its own **workspace**. Inside a workspace:',
    'ezBIReport là nền tảng báo cáo đa khách hàng (multi-tenant). Mỗi tổ chức khách hàng có một **workspace** riêng. Trong một workspace:');
  ul([
    '**Data engineers** connect approved SQL Server views, tables, stored procedures or Excel files and publish them as versioned **datasets** with business-friendly fields.',
    '**Report creators** build **reports** (paged, printable) and **dashboards** (interactive visuals with cross-filtering) in ezBIReport Studio, then publish them.',
    '**Viewers** open published reports and dashboards, filter them and export them to PDF or Excel.',
    '**Partner systems** embed those reports in their own products, or read the data through the API, using an **API client** created by the workspace administrator.',
  ], [
    '**Data engineer** kết nối các view, bảng, stored procedure SQL Server hoặc file Excel đã được duyệt, rồi publish thành **dataset** có phiên bản, với các trường dữ liệu dễ hiểu cho người dùng nghiệp vụ.',
    '**Người tạo báo cáo** dựng **report** (báo cáo dạng trang, in được) và **dashboard** (biểu đồ tương tác, lọc chéo) trong ezBIReport Studio, rồi publish.',
    '**Người xem** mở report và dashboard đã publish, lọc dữ liệu và xuất ra PDF hoặc Excel.',
    '**Hệ thống đối tác** nhúng các báo cáo đó vào sản phẩm của mình, hoặc đọc dữ liệu qua API, bằng một **API client** do quản trị viên workspace tạo.',
  ]);

  h2('1.3 Integration options', '1.3 Các phương án tích hợp');
  p('Pick the option that matches your product. They can be combined.', 'Đối tác chọn phương án phù hợp với sản phẩm của mình. Có thể kết hợp nhiều phương án.');
  table([0.2, 0.34, 0.3, 0.16], [
    ['Option', 'Use it when', 'You need', 'Section'],
    ['**A. Embed link** (iframe)', 'You want to show a published report or dashboard in your web app, with any front-end technology.', 'An API client with embed scopes; your web origin allowed by the ezBIReport operator.', '4'],
    ['**B. React SDK**', 'Your web app is built with React and you want native components (viewer, Studio, library).', 'The ezBIReport SDK packages; a token source (embed token or a person\'s token); CORS or a reverse proxy.', '5'],
    ['**C. Data API** (REST)', 'Your server needs the numbers: datasets, aggregated queries, report data or exported files.', 'An API client with data scopes and grants on the datasets and reports.', '6'],
    ['**D. Public link**', 'Anyone with the link may see one report without signing in (for example a public statistics page).', 'A workspace administrator publishes the link from Studio. No API client.', '7'],
  ], [
    ['Phương án', 'Dùng khi', 'Cần có', 'Mục'],
    ['**A. Embed link** (iframe)', 'Muốn hiển thị report/dashboard đã publish trong ứng dụng web, với bất kỳ công nghệ front-end nào.', 'API client có các scope embed; origin web của đối tác được đơn vị vận hành ezBIReport cho phép.', '4'],
    ['**B. React SDK**', 'Ứng dụng web viết bằng React và muốn dùng component gốc (viewer, Studio, thư viện báo cáo).', 'Bộ package SDK của ezBIReport; nguồn cấp token (embed token hoặc token của người dùng); CORS hoặc reverse proxy.', '5'],
    ['**C. Data API** (REST)', 'Máy chủ của đối tác cần số liệu: dataset, truy vấn tổng hợp, dữ liệu của báo cáo hoặc file xuất.', 'API client có các scope dữ liệu và được cấp quyền trên dataset, báo cáo.', '6'],
    ['**D. Public link**', 'Bất kỳ ai có link đều xem được một báo cáo mà không cần đăng nhập (ví dụ trang thống kê công khai).', 'Quản trị viên workspace tạo link trong Studio. Không cần API client.', '7'],
  ]);
  p('People can also sign in to ezBIReport with your own identity provider (single sign-on). That needs server-side setup by the ezBIReport operator; see 3.5.',
    'Người dùng cũng có thể đăng nhập ezBIReport bằng hệ thống định danh (identity provider) của đối tác (đăng nhập một lần — SSO). Việc này cần đơn vị vận hành ezBIReport cấu hình phía máy chủ, xem mục 3.5.');

  h2('1.4 Key concepts', '1.4 Khái niệm chính');
  table([0.24, 0.76], [
    ['Term', 'Meaning'],
    ['Workspace', 'One customer organisation (tenant). Every token belongs to exactly one workspace. Data never crosses workspaces.'],
    ['Dataset', 'A published, versioned set of fields over an approved source. Each field is a **dimension** (group by) or a **measure** (aggregated), with the calculations it allows and whether it can be filtered and sorted. Datasets have an ID such as `sales.orders` and a version number.'],
    ['Report / Dashboard', 'Together called **artifacts**. A draft is edited in Studio; publishing creates an immutable **published version** (1, 2, 3…). Partners only see published versions.'],
    ['Component / Widget', 'One table or visual inside a report (component) or dashboard page (widget). Each has an `id` used to fetch its data.'],
    ['API client', 'A system identity (`drpc_…` client ID and `drps_…` secret) created by a workspace administrator for one partner system.'],
    ['Scope', 'What kind of action a client token may perform (for example `query`). Scopes only narrow access; they never add rights.'],
    ['Grant', 'Permission on a specific dataset or report (read, query, execute, export). A client needs both the scope and the grant.'],
    ['Embed token', 'A short-lived token for one published report or dashboard, with optional locked filters. Created by your server, used by the browser.'],
    ['Locked filter', 'A filter that ezBIReport adds on the server to every query of an embed token, for example `department = Finance`. The viewer cannot remove it.'],
  ], [
    ['Thuật ngữ', 'Ý nghĩa'],
    ['Workspace', 'Một tổ chức khách hàng (tenant). Mỗi token thuộc đúng một workspace. Dữ liệu không bao giờ đi qua workspace khác.'],
    ['Dataset', 'Tập trường dữ liệu đã publish, có phiên bản, trên một nguồn đã duyệt. Mỗi trường là **dimension** (nhóm theo) hoặc **measure** (giá trị tổng hợp), kèm các phép tính cho phép và việc có được lọc, sắp xếp hay không. Dataset có ID dạng `sales.orders` và số phiên bản.'],
    ['Report / Dashboard', 'Gọi chung là **artifact**. Bản nháp được sửa trong Studio; khi publish sẽ tạo ra một **phiên bản publish** bất biến (1, 2, 3…). Đối tác chỉ thấy các phiên bản đã publish.'],
    ['Component / Widget', 'Một bảng hoặc biểu đồ trong report (component) hoặc trong trang dashboard (widget). Mỗi cái có `id` để lấy dữ liệu.'],
    ['API client', 'Danh tính của một hệ thống (client ID `drpc_…` và secret `drps_…`), do quản trị viên workspace tạo cho một hệ thống của đối tác.'],
    ['Scope', 'Loại thao tác mà token của client được phép làm (ví dụ `query`). Scope chỉ thu hẹp quyền, không bao giờ cấp thêm quyền.'],
    ['Grant', 'Quyền trên một dataset hoặc báo cáo cụ thể (read, query, execute, export). Client cần có cả scope lẫn grant.'],
    ['Embed token', 'Token ngắn hạn cho đúng một report/dashboard đã publish, có thể kèm bộ lọc khóa. Do máy chủ đối tác tạo, trình duyệt sử dụng.'],
    ['Locked filter (bộ lọc khóa)', 'Bộ lọc ezBIReport tự thêm phía máy chủ vào mọi truy vấn của một embed token, ví dụ `department = Finance`. Người xem không gỡ được.'],
  ]);

  h2('1.5 Security principles', '1.5 Nguyên tắc bảo mật');
  ul([
    '**The workspace comes from the token only.** No header, query string or body field can choose a workspace, database or server. Headers such as `X-Tenant-Id` are refused.',
    '**No SQL from clients.** You describe what you want (fields, measures, filters) in a small JSON query language. ezBIReport builds the SQL from published metadata, with parameters, row limits and timeouts.',
    '**Every request is checked again.** Grants, client state and scopes are read on each request, so disabling a client or removing a grant takes effect immediately.',
    '**Same answer for "missing" and "not allowed".** An unknown ID, another workspace\'s ID and an ID you have no grant for all return the same 404, so IDs cannot be probed.',
    '**Secrets stay on your server.** The client secret and client tokens never go to a browser. Browsers only receive embed tokens, which are limited to one report.',
  ], [
    '**Workspace chỉ được xác định từ token.** Không header, query string hay trường nào trong body có thể chọn workspace, cơ sở dữ liệu hay máy chủ. Các header như `X-Tenant-Id` sẽ bị từ chối.',
    '**Client không gửi SQL.** Đối tác mô tả dữ liệu cần lấy (trường, measure, bộ lọc) bằng một ngôn ngữ truy vấn JSON đơn giản. ezBIReport tự sinh SQL từ metadata đã publish, dùng tham số, giới hạn số dòng và thời gian chạy.',
    '**Mỗi request đều được kiểm tra lại.** Grant, trạng thái client và scope được đọc lại ở mỗi request, nên việc vô hiệu hóa client hay thu hồi quyền có hiệu lực ngay.',
    '**"Không tồn tại" và "không có quyền" trả về như nhau.** ID không tồn tại, ID của workspace khác và ID không được cấp quyền đều trả về cùng một lỗi 404, để không ai dò được ID.',
    '**Secret chỉ nằm trên máy chủ đối tác.** Client secret và token của client không bao giờ được gửi xuống trình duyệt. Trình duyệt chỉ nhận embed token, vốn chỉ mở được một báo cáo.',
  ]);

  // ─── 2. Getting started ───────────────────────────────────────────────────
  h1('2. Getting started', '2. Bắt đầu');
  h2('2.1 Onboarding steps', '2.1 Các bước khởi tạo');
  ol([
    '**Agree on the integration.** Tell the ezBIReport team which options you will use (section 1.3), which reports or datasets you need and which environments (test, production).',
    '**Receive the base URL** of each ezBIReport environment, for example `' + BASE + '`. All paths in this guide are relative to it.',
    '**Get an API client.** The workspace administrator opens ezBIReport Studio → **API clients** → **New API client**, names it after your system, chooses the scopes (section 3.2), optionally an expiry date, and grants the datasets and reports it may use. The **client ID** and **client secret** are shown once.',
    '**Receive the credentials securely** (for example through a password manager share or a secrets vault, never e-mail or chat in plain text) and store the secret in your server\'s secret store.',
    '**For embedding:** send the ezBIReport operator the exact web origins that will show the iframe: scheme, host and port, for example `https://portal.partner.example` or `http://portal.partner.local:8080`. Both `http://` and `https://` are accepted (2.4). Only listed origins may frame ezBIReport pages. For the React SDK, the same origins are added to the API\'s CORS list, unless you call ezBIReport through your own reverse proxy.',
    '**Test:** get a token (3.1), list datasets (`GET /v1/datasets`) or create an embed token for a test report (4.2).',
  ], [
    '**Thống nhất phương án tích hợp.** Báo cho đội ezBIReport phương án sẽ dùng (mục 1.3), các báo cáo hoặc dataset cần dùng và các môi trường (test, production).',
    '**Nhận base URL** của từng môi trường ezBIReport, ví dụ `' + BASE + '`. Mọi đường dẫn trong tài liệu đều tính từ địa chỉ này.',
    '**Nhận API client.** Quản trị viên workspace mở ezBIReport Studio → **API clients** → **New API client**, đặt tên theo hệ thống của đối tác, chọn scope (mục 3.2), có thể đặt ngày hết hạn, và cấp quyền trên các dataset, báo cáo mà client được dùng. **Client ID** và **client secret** chỉ hiển thị một lần.',
    '**Nhận thông tin đăng nhập qua kênh an toàn** (ví dụ chia sẻ qua trình quản lý mật khẩu hoặc kho bí mật, tuyệt đối không gửi dạng văn bản thường qua e-mail hay chat) và lưu secret trong kho bí mật của máy chủ đối tác.',
    '**Nếu nhúng báo cáo:** gửi cho đơn vị vận hành ezBIReport chính xác các origin web sẽ hiển thị iframe, gồm scheme, host và port, ví dụ `https://portal.partner.example` hoặc `http://portal.partner.local:8080`. ezBIReport chấp nhận cả `http://` và `https://` (mục 2.4). Chỉ các origin có trong danh sách mới được nhúng trang ezBIReport. Với React SDK, các origin này cũng được thêm vào danh sách CORS của API, trừ khi đối tác gọi ezBIReport qua reverse proxy của mình.',
    '**Chạy thử:** lấy token (mục 3.1), liệt kê dataset (`GET /v1/datasets`) hoặc tạo embed token cho một báo cáo thử (mục 4.2).',
  ]);

  h2('2.2 What you send and receive', '2.2 Thông tin trao đổi');
  table([0.5, 0.5], [
    ['Partner sends to ezBIReport', 'ezBIReport gives the partner'],
    ['System name and integration option', 'Base URL per environment'],
    ['List of reports / datasets needed', 'Client ID (`drpc_` + 32 hex characters)'],
    ['Web origins that will embed ezBIReport (`http://` or `https://`, with port)', 'Client secret (`drps_` + 43 characters), shown once'],
    ['Which fields restrict data per viewer (for locked filters)', 'Report IDs and the field IDs available for locked filters'],
    ['Technical contact for incidents', 'Support contact and the OpenAPI reference address'],
  ], [
    ['Đối tác gửi ezBIReport', 'ezBIReport cung cấp cho đối tác'],
    ['Tên hệ thống và phương án tích hợp', 'Base URL của từng môi trường'],
    ['Danh sách báo cáo / dataset cần dùng', 'Client ID (`drpc_` + 32 ký tự hex)'],
    ['Các origin web sẽ nhúng ezBIReport (`http://` hoặc `https://`, kèm port)', 'Client secret (`drps_` + 43 ký tự), chỉ hiển thị một lần'],
    ['Trường nào dùng để giới hạn dữ liệu theo người xem (cho bộ lọc khóa)', 'ID báo cáo và ID các trường dùng được cho bộ lọc khóa'],
    ['Đầu mối kỹ thuật khi có sự cố', 'Đầu mối hỗ trợ và địa chỉ tài liệu OpenAPI'],
  ]);

  h2('2.3 Base URL and transport', '2.3 Base URL và kết nối');
  ul([
    'All API routes start with `/v1`. Example: `' + BASE + '/v1/datasets`.',
    'ezBIReport\'s base URL is normally `https://`. Your own web pages may be served over `http://` or `https://` (2.4); HTTPS is recommended wherever real data is shown.',
    'Send and accept JSON (`Content-Type: application/json`), except the token endpoint, which takes a form body (3.1), and export, which returns a file.',
    '`GET /health` (no authentication) answers with `"status": "ok"` when the service is up.',
  ], [
    'Mọi API đều bắt đầu bằng `/v1`. Ví dụ: `' + BASE + '/v1/datasets`.',
    'Base URL của ezBIReport thường là `https://`. Trang web của đối tác có thể chạy trên `http://` hoặc `https://` (mục 2.4); nên dùng HTTPS ở mọi nơi hiển thị dữ liệu thật.',
    'Gửi và nhận JSON (`Content-Type: application/json`), trừ endpoint lấy token nhận form body (mục 3.1), và API xuất file trả về file.',
    '`GET /health` (không cần xác thực) trả về `"status": "ok"` khi dịch vụ hoạt động.',
  ]);

  h2('2.4 Partner sites on HTTP', '2.4 Trang của đối tác chạy HTTP');
  p('Partner applications served over plain `http://` (for example on an internal network) can integrate in the same way as HTTPS sites. Embed links (section 4) and the React SDK (section 5) both work on `http://` pages.',
    'Ứng dụng của đối tác chạy trên `http://` thông thường (ví dụ trong mạng nội bộ) tích hợp giống hệt như trang HTTPS. Cả embed link (mục 4) và React SDK (mục 5) đều chạy được trên trang `http://`.');
  ul([
    'Register the exact origin, including the port: `http://portal.partner.local:8080`. `http://` and `https://` on the same host are different origins; register each one you use.',
    'Your server still calls ezBIReport at its base URL to get tokens (3.1) and embed tokens (4.2). The client secret stays on your server and never reaches the page.',
    'An `http://` page can show an `https://` ezBIReport iframe and call an `https://` ezBIReport API. The reverse is blocked by browsers: an `https://` page cannot load an `http://` ezBIReport address (mixed content).',
  ], [
    'Đăng ký chính xác origin, gồm cả port: `http://portal.partner.local:8080`. Cùng một host nhưng `http://` và `https://` là hai origin khác nhau; dùng origin nào thì đăng ký origin đó.',
    'Máy chủ của đối tác vẫn gọi ezBIReport theo base URL để lấy token (mục 3.1) và embed token (mục 4.2). Client secret nằm trên máy chủ của đối tác, không bao giờ xuống tới trang web.',
    'Trang `http://` hiển thị được iframe ezBIReport `https://` và gọi được API ezBIReport `https://`. Chiều ngược lại bị trình duyệt chặn: trang `https://` không tải được địa chỉ ezBIReport `http://` (mixed content).',
  ]);
  note('warn', ['Risk on HTTP.', 'An `http://` page travels unencrypted, together with the embed token or access token it carries. Anyone on the network path can read that token and reuse it until it expires (export right included), or alter the page to read what it shows. Use HTTP only on networks you trust, keep `lifetimeMinutes` short, send `"allowExport": false` where downloads are not needed, lock filters per viewer, and move to HTTPS when you can.'],
    ['Rủi ro khi dùng HTTP.', 'Trang `http://` được truyền đi không mã hóa, kèm theo embed token hoặc access token mà trang mang theo. Bất kỳ ai trên đường truyền đều có thể đọc token đó và dùng lại cho đến khi hết hạn (kể cả quyền export), hoặc sửa nội dung trang để đọc dữ liệu đang hiển thị. Chỉ dùng HTTP trong mạng tin cậy, đặt `lifetimeMinutes` ngắn, gửi `"allowExport": false` ở nơi không cần tải về, dùng bộ lọc khóa theo từng người xem, và chuyển sang HTTPS khi có thể.']);

  // ─── 3. Authentication ────────────────────────────────────────────────────
  h1('3. Authentication', '3. Xác thực');
  h2('3.1 Get an access token (client credentials)', '3.1 Lấy access token (client credentials)');
  p('Your server exchanges the client ID and secret for a 15-minute access token with the standard OAuth 2.0 client credentials grant.',
    'Máy chủ của đối tác đổi client ID và secret lấy access token có hạn 15 phút, theo chuẩn OAuth 2.0 client credentials.');
  ul([
    '`POST /v1/auth/token` with `Content-Type: application/x-www-form-urlencoded`.',
    'Body: `grant_type=client_credentials`, and optionally `scope` — a space-separated subset of the client\'s scopes (all of them when omitted).',
    'Authenticate the client with HTTP Basic (`client_id:client_secret`) **or** with `client_id` and `client_secret` in the body. Not both.',
  ], [
    '`POST /v1/auth/token` với `Content-Type: application/x-www-form-urlencoded`.',
    'Body: `grant_type=client_credentials`, và tùy chọn `scope` — tập con các scope của client, cách nhau bằng dấu cách (bỏ trống nghĩa là lấy tất cả).',
    'Xác thực client bằng HTTP Basic (`client_id:client_secret`) **hoặc** gửi `client_id` và `client_secret` trong body. Không dùng cả hai cùng lúc.',
  ]);
  code(`curl -X POST ${BASE}/v1/auth/token \\
  -u "$DRP_CLIENT_ID:$DRP_CLIENT_SECRET" \\
  -d grant_type=client_credentials \\
  -d "scope=datasets:read query"`);
  p('Response:', 'Kết quả trả về:');
  code(`{
  "access_token": "eyJhbGciOiJSUzI1NiIs...",
  "token_type": "Bearer",
  "expires_in": 900,
  "scope": "datasets:read query"
}`);
  note('info', ['Tip.', 'Cache the token and reuse it until about one minute before `expires_in` runs out. The token endpoint accepts 60 requests per minute per IP address by default, so asking for a new token on every call will be throttled.'],
    ['Lưu ý.', 'Lưu token lại và dùng lại cho đến khoảng một phút trước khi hết `expires_in`. Endpoint lấy token chỉ nhận 20 request mỗi phút cho mỗi địa chỉ IP, nên xin token mới ở mỗi lần gọi sẽ bị chặn.']);
  p('Errors from this endpoint follow the OAuth format `{"error": "...", "error_description": "..."}`:',
    'Lỗi của endpoint này theo định dạng OAuth `{"error": "...", "error_description": "..."}`:');
  table([0.28, 0.12, 0.6], [
    ['error', 'HTTP', 'Meaning'],
    ['`invalid_request`', '400', 'Missing or malformed field, or both Basic and body credentials were sent.'],
    ['`invalid_client`', '401', 'Unknown, disabled or expired client, or wrong secret. The answer is the same in every case.'],
    ['`unsupported_grant_type`', '400', 'Only `client_credentials` is supported for systems.'],
    ['`invalid_scope`', '400', 'A requested scope is unknown or not given to this client.'],
  ], [
    ['error', 'HTTP', 'Ý nghĩa'],
    ['`invalid_request`', '400', 'Thiếu trường hoặc sai định dạng, hoặc gửi cả Basic lẫn thông tin trong body.'],
    ['`invalid_client`', '401', 'Client không tồn tại, bị vô hiệu hóa, đã hết hạn, hoặc sai secret. Mọi trường hợp đều trả về như nhau.'],
    ['`unsupported_grant_type`', '400', 'Với hệ thống, chỉ hỗ trợ `client_credentials`.'],
    ['`invalid_scope`', '400', 'Scope yêu cầu không tồn tại hoặc không được cấp cho client này.'],
  ]);

  h2('3.2 Scopes', '3.2 Scope');
  table([0.2, 0.45, 0.35], [
    ['Scope', 'Allows', 'Routes'],
    ['`datasets:read`', 'Read the dataset catalog and dataset definitions.', '`GET /v1/datasets`, `GET /v1/datasets/{id}`'],
    ['`query`', 'Run aggregated queries on datasets, including procedure parameters.', '`POST /v1/query`'],
    ['`artifacts:read`', 'List and read reports and dashboards.', '`GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `GET /v1/artifacts/{id}/published`'],
    ['`artifacts:execute`', 'Get the data of a published report or dashboard component.', '`POST /v1/artifacts/{id}/query`'],
    ['`export`', 'Export a published report or dashboard to PDF or XLSX.', '`POST /v1/artifacts/{id}/export`'],
    ['`embed:issue`', 'Create embed tokens. Also needs `artifacts:read`, `artifacts:execute`, `datasets:read`, and `export` for embeds that allow export.', '`POST /v1/embed/tokens`'],
  ], [
    ['Scope', 'Cho phép', 'API'],
    ['`datasets:read`', 'Đọc danh mục dataset và định nghĩa dataset.', '`GET /v1/datasets`, `GET /v1/datasets/{id}`'],
    ['`query`', 'Chạy truy vấn tổng hợp trên dataset, kể cả tham số của stored procedure.', '`POST /v1/query`'],
    ['`artifacts:read`', 'Liệt kê và đọc report, dashboard.', '`GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `GET /v1/artifacts/{id}/published`'],
    ['`artifacts:execute`', 'Lấy dữ liệu của một component trong report/dashboard đã publish.', '`POST /v1/artifacts/{id}/query`'],
    ['`export`', 'Xuất report/dashboard đã publish ra PDF hoặc XLSX.', '`POST /v1/artifacts/{id}/export`'],
    ['`embed:issue`', 'Tạo embed token. Cần thêm `artifacts:read`, `artifacts:execute`, `datasets:read`, và `export` nếu embed cho phép xuất file.', '`POST /v1/embed/tokens`'],
  ]);
  p('A scope never widens access: the client must also hold the matching grant on each dataset or report. Authoring, publishing, administration and sign-in routes are closed to every client token (403 `insufficient_scope`).',
    'Scope không bao giờ mở rộng quyền: client còn phải có grant tương ứng trên từng dataset hoặc báo cáo. Các API soạn thảo, publish, quản trị và đăng nhập luôn đóng với mọi token của client (403 `insufficient_scope`).');

  h2('3.3 Calling the API', '3.3 Gọi API');
  code(`curl ${BASE}/v1/datasets \\
  -H "Authorization: Bearer $ACCESS_TOKEN"`);
  p('Rules every request must follow:', 'Mọi request phải tuân theo các quy tắc sau:');
  ul([
    'Send the token in the `Authorization: Bearer <token>` header. Never in the URL.',
    '**No query strings on `/v1` routes.** Any `?…` is refused with 400 `context_override`, as are `X-Tenant-Id` and `X-App-Id` headers. All inputs go in the path or the JSON body.',
    'JSON bodies are strict: unknown properties are refused with 400. Send only the documented fields.',
    'Request bodies are limited to 256 KiB (12 MB on the export route).',
    'Every error response carries a `correlationId`. Log it and quote it when you contact support (section 8).',
  ], [
    'Gửi token trong header `Authorization: Bearer <token>`. Không bao giờ đặt token trên URL.',
    '**Không dùng query string trên các API `/v1`.** Mọi `?…` đều bị từ chối với lỗi 400 `context_override`, tương tự với header `X-Tenant-Id` và `X-App-Id`. Mọi tham số đặt trong đường dẫn hoặc trong body JSON.',
    'Body JSON được kiểm tra chặt: thuộc tính lạ bị từ chối với lỗi 400. Chỉ gửi các trường có trong tài liệu.',
    'Body của request giới hạn 256 KiB (12 MB với API xuất file).',
    'Mọi phản hồi lỗi đều có `correlationId`. Đối tác nên ghi log mã này và cung cấp khi liên hệ hỗ trợ (mục 8).',
  ]);

  h2('3.4 Token and client lifecycle', '3.4 Vòng đời token và client');
  table([0.35, 0.65], [
    ['Event', 'Effect'],
    ['Client token issued', 'Valid 15 minutes. Carries the granted `scope` and the `client_id`.'],
    ['Administrator disables the client', 'All its tokens, including embed tokens, stop working on the next request.'],
    ['Secret rotated', 'The old secret stops at once. Client tokens already issued expire within 15 minutes. Embed tokens already issued keep working until they expire.'],
    ['Client expiry date reached', 'Token requests fail with `invalid_client`. Embed tokens never outlive their client.'],
    ['Scope or grant removed', 'Takes effect on the next request, including for embed tokens already issued.'],
  ], [
    ['Sự kiện', 'Ảnh hưởng'],
    ['Cấp token cho client', 'Có hiệu lực 15 phút. Chứa `scope` được cấp và `client_id`.'],
    ['Quản trị viên vô hiệu hóa client', 'Mọi token của client, kể cả embed token, ngừng hoạt động từ request kế tiếp.'],
    ['Đổi secret', 'Secret cũ hết hiệu lực ngay. Token của client đã cấp sẽ hết hạn trong vòng 15 phút. Embed token đã cấp vẫn dùng được đến khi hết hạn.'],
    ['Client đến ngày hết hạn', 'Lấy token sẽ lỗi `invalid_client`. Embed token không bao giờ sống lâu hơn client của nó.'],
    ['Thu hồi scope hoặc grant', 'Có hiệu lực từ request kế tiếp, kể cả với embed token đã cấp.'],
  ]);

  h2('3.5 Signing in people', '3.5 Đăng nhập cho người dùng');
  p('Client credentials identify a system. When people use ezBIReport directly — for example the Studio or the React SDK for authors — they use a person token. Two sources are supported:',
    'Client credentials định danh một hệ thống. Khi người dùng thao tác trực tiếp với ezBIReport — ví dụ dùng Studio hoặc React SDK để soạn báo cáo — họ dùng token cá nhân. ezBIReport hỗ trợ hai nguồn token:');
  ul([
    '**ezBIReport accounts.** ezBIReport signs the person in and issues 15-minute access tokens with a secure refresh cookie. Accounts are created by the workspace administrator.',
    '**Your identity provider (SSO).** ezBIReport can accept RS256 JWTs from a trusted issuer configured by the ezBIReport operator (HTTPS issuer, agreed audience). Each token must carry exactly one `iss`, `sub`, `tenant_id` and `app_id` claim, and each person must be enrolled as a member of the workspace. Contact the ezBIReport team to set this up; it is not self-service.',
  ], [
    '**Tài khoản ezBIReport.** ezBIReport tự đăng nhập người dùng và cấp access token 15 phút, kèm cookie làm mới (refresh) an toàn. Tài khoản do quản trị viên workspace tạo.',
    '**Hệ thống định danh của đối tác (SSO).** ezBIReport có thể chấp nhận JWT ký RS256 từ một issuer tin cậy do đơn vị vận hành ezBIReport cấu hình (issuer HTTPS, audience đã thống nhất). Mỗi token phải có đúng một claim `iss`, `sub`, `tenant_id` và `app_id`, và mỗi người phải được đăng ký làm thành viên của workspace. Vui lòng liên hệ đội ezBIReport để thiết lập; đối tác không tự cấu hình được.',
  ]);
  p('To validate tokens issued by ezBIReport, use the public keys at `/.well-known/jwks.json` and the metadata at `/.well-known/openid-configuration`.',
    'Để kiểm tra token do ezBIReport cấp, dùng khóa công khai tại `/.well-known/jwks.json` và metadata tại `/.well-known/openid-configuration`.');

  // ─── 4. Embed links ───────────────────────────────────────────────────────
  h1('4. Embedding with embed links', '4. Nhúng báo cáo bằng embed link');
  h2('4.1 How it works', '4.1 Cách hoạt động');
  ol([
    'A person signs in to **your** application. You decide which report they may see and which data rows (for example their department).',
    'Your **server** gets a client token (3.1) and calls `POST /v1/embed/tokens` for that report, with locked filters for the person.',
    'ezBIReport returns an `embedToken`, its expiry and an `embedUrl` such as `/embed/{artifactId}`.',
    'Your page renders an iframe whose source is the base URL + `embedUrl` + `#token=` + `embedToken`.',
    'The ezBIReport page reads the token from the URL fragment, removes it from the address bar and keeps it in memory. The fragment is never sent to any server, so the token does not appear in server or proxy logs.',
    'Every query and export from the iframe is checked against the token: only that report, at its current published version, with your locked filters added on the server.',
  ], [
    'Người dùng đăng nhập vào **ứng dụng của đối tác**. Đối tác quyết định người đó được xem báo cáo nào và những dòng dữ liệu nào (ví dụ chỉ phòng ban của họ).',
    '**Máy chủ** của đối tác lấy token của client (mục 3.1) và gọi `POST /v1/embed/tokens` cho báo cáo đó, kèm bộ lọc khóa theo người dùng.',
    'ezBIReport trả về `embedToken`, thời điểm hết hạn và `embedUrl` dạng `/embed/{artifactId}`.',
    'Trang của đối tác hiển thị iframe có địa chỉ là base URL + `embedUrl` + `#token=` + `embedToken`.',
    'Trang ezBIReport đọc token từ phần fragment (sau dấu #) của URL, xóa nó khỏi thanh địa chỉ và chỉ giữ trong bộ nhớ. Fragment không bao giờ được gửi lên máy chủ, nên token không xuất hiện trong log của máy chủ hay proxy.',
    'Mọi truy vấn và thao tác xuất file từ iframe đều được kiểm tra theo token: chỉ báo cáo đó, ở phiên bản publish hiện tại, với bộ lọc khóa được máy chủ thêm vào.',
  ]);
  code(`<iframe
  src="${BASE}/embed/{artifactId}#token={embedToken}"
  referrerpolicy="no-referrer"
  style="width: 100%; height: 800px; border: 0"
  title="Turnover report"></iframe>`);

  h2('4.2 Create an embed token', '4.2 Tạo embed token');
  p('`POST /v1/embed/tokens` with a client token that has `embed:issue` (plus the scopes in 3.2). Person tokens and embed tokens are refused with 403.',
    '`POST /v1/embed/tokens` bằng token của client có scope `embed:issue` (cùng các scope nêu ở mục 3.2). Token cá nhân và embed token đều bị từ chối với lỗi 403.');
  table([0.22, 0.2, 0.58], [
    ['Field', 'Type', 'Description'],
    ['`artifactId`', 'string, required', 'ID of a published report or dashboard the client is granted.'],
    ['`lockedFilters`', 'array, max 10', 'Filters added to every query and export: `{ "field", "op": "eq" | "in", "value" }`. One filter per field. For `in`, `value` is an array of 1–100 values.'],
    ['`lockedParameters`', 'array, max 20', 'Fixed stored-procedure parameter values `{ "name": "@Param", "value": "…" }` (values are strings, max 4000 characters). They replace any value the viewer sends.'],
    ['`allowExport`', 'boolean', 'Default `true`. Send `false` when viewers must not download data. Export also needs the client\'s `export` scope and grant.'],
    ['`lifetimeMinutes`', 'integer 5–720', 'Default 120 (2 hours). Capped at the client\'s own expiry.'],
    ['`viewerLabel`', 'string, max 100', 'Free text shown only in ezBIReport\'s audit trail, for example your app name. **Do not put personal data here.**'],
  ], [
    ['Trường', 'Kiểu', 'Mô tả'],
    ['`artifactId`', 'string, bắt buộc', 'ID của report/dashboard đã publish mà client được cấp quyền.'],
    ['`lockedFilters`', 'mảng, tối đa 10', 'Bộ lọc thêm vào mọi truy vấn và thao tác xuất file: `{ "field", "op": "eq" | "in", "value" }`. Mỗi trường một bộ lọc. Với `in`, `value` là mảng 1–100 giá trị.'],
    ['`lockedParameters`', 'mảng, tối đa 20', 'Giá trị cố định cho tham số stored procedure `{ "name": "@Param", "value": "…" }` (giá trị là chuỗi, tối đa 4000 ký tự). Thay thế mọi giá trị người xem gửi lên.'],
    ['`allowExport`', 'boolean', 'Mặc định `true`. Gửi `false` nếu người xem không được tải dữ liệu về. Xuất file còn cần client có scope và grant `export`.'],
    ['`lifetimeMinutes`', 'số nguyên 5–720', 'Mặc định 120 (2 giờ). Không vượt quá ngày hết hạn của client.'],
    ['`viewerLabel`', 'string, tối đa 100', 'Văn bản tự do, chỉ hiện trong nhật ký kiểm toán của ezBIReport, ví dụ tên ứng dụng. **Không đưa dữ liệu cá nhân vào đây.**'],
  ]);
  code(`POST /v1/embed/tokens
Authorization: Bearer <client token>
Content-Type: application/json

{
  "artifactId": "7d1f6c1e-3a8b-4c2e-9f40-2b6a1c9e5d10",
  "lockedFilters": [ { "field": "department", "op": "eq", "value": "Finance" } ],
  "allowExport": false,
  "lifetimeMinutes": 60,
  "viewerLabel": "HR portal"
}`);
  p('Response (200):', 'Kết quả trả về (200):');
  code(`{
  "embedToken": "eyJhbGciOiJSUzI1NiJ9...",
  "tokenType": "Bearer",
  "expiresAt": "2026-11-27T10:00:00Z",
  "embedUrl": "/embed/7d1f6c1e-3a8b-4c2e-9f40-2b6a1c9e5d10",
  "allowExport": false
}`);

  h2('4.3 Example: Node.js server', '4.3 Ví dụ: máy chủ Node.js');
  code(`// Node.js 18+ with Express. The secret stays on the server.
import express from 'express';

const DRP = '${BASE}';
let cached = { token: '', expiresAt: 0 };

async function clientToken() {
  if (Date.now() < cached.expiresAt - 60_000) return cached.token;   // reuse until 1 min before expiry
  const credentials = \`\${process.env.DRP_CLIENT_ID}:\${process.env.DRP_CLIENT_SECRET}\`;
  const basic = Buffer.from(credentials).toString('base64');
  const res = await fetch(\`\${DRP}/v1/auth/token\`, {
    method: 'POST',
    headers: { Authorization: \`Basic \${basic}\`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!res.ok) throw new Error(\`DRP token request failed: \${res.status}\`);
  const body = await res.json();
  cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return cached.token;
}

const ALLOWED_REPORTS = new Set(['7d1f6c1e-3a8b-4c2e-9f40-2b6a1c9e5d10']);   // what your app may show
const app = express();

// requireSignedInUser is your own authentication middleware.
app.get('/reports/:id', requireSignedInUser, async (req, res) => {
  if (!ALLOWED_REPORTS.has(req.params.id)) return res.sendStatus(404);
  const response = await fetch(\`\${DRP}/v1/embed/tokens\`, {
    method: 'POST',
    headers: { Authorization: \`Bearer \${await clientToken()}\`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      artifactId: req.params.id,
      lockedFilters: [{ field: 'department', op: 'eq', value: req.user.department }],
      allowExport: false,
      lifetimeMinutes: 60,
    }),
  });
  if (!response.ok) return res.status(502).send('The report is not available right now.');
  const { embedToken, embedUrl } = await response.json();
  res.send(\`<iframe src="\${DRP}\${embedUrl}#token=\${encodeURIComponent(embedToken)}"
    referrerpolicy="no-referrer" style="width:100%;height:800px;border:0" title="Report"></iframe>\`);
});`);

  h2('4.4 Example: .NET server', '4.4 Ví dụ: máy chủ .NET');
  code(`// .NET 8+. clientId and clientSecret come from your secret store.
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;

var http = new HttpClient { BaseAddress = new Uri("${BASE}") };

// 1. Client token (cache it for up to expires_in seconds).
var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{clientId}:{clientSecret}"));
var form = new Dictionary<string, string> { ["grant_type"] = "client_credentials" };
using var tokenRequest = new HttpRequestMessage(HttpMethod.Post, "/v1/auth/token")
{
    Content = new FormUrlEncodedContent(form)
};
tokenRequest.Headers.Authorization = new AuthenticationHeaderValue("Basic", basic);
using var tokenResponse = await http.SendAsync(tokenRequest);
tokenResponse.EnsureSuccessStatusCode();
var token = await tokenResponse.Content.ReadFromJsonAsync<OAuthToken>();

// 2. Embed token for one report, locked to the viewer's department.
using var embedRequest = new HttpRequestMessage(HttpMethod.Post, "/v1/embed/tokens")
{
    Content = JsonContent.Create(new
    {
        artifactId,
        lockedFilters = new[] { new { field = "department", op = "eq", value = department } },
        allowExport = false,
        lifetimeMinutes = 60
    })
};
embedRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token!.access_token);
using var embedResponse = await http.SendAsync(embedRequest);
embedResponse.EnsureSuccessStatusCode();
var embed = await embedResponse.Content.ReadFromJsonAsync<EmbedToken>();

var iframeSrc = $"${BASE}{embed!.embedUrl}#token={embed.embedToken}";

record OAuthToken(string access_token, string token_type, int expires_in, string scope);
record EmbedToken(string embedToken, string tokenType, DateTimeOffset expiresAt,
                  string embedUrl, bool allowExport);`);

  h2('4.5 Restrict data per viewer', '4.5 Giới hạn dữ liệu theo người xem');
  p('Locked filters are the way to show each viewer only their own rows with a single shared report.',
    'Bộ lọc khóa là cách để mỗi người xem chỉ thấy dữ liệu của mình, dù dùng chung một báo cáo.');
  ul([
    'Operators: `eq` (one value) or `in` (1–100 values). One filter per field, at most 10 fields.',
    'The field must be a **filterable dimension** in **every dataset** the report uses. Otherwise the request fails with 400 `embed_filter_invalid`. Ask the ezBIReport team which field IDs to use.',
    'A viewer filter on a locked field is refused (400 `embed_filter_locked`). Clicking that field in a visual does not cross-filter.',
    '`lockedParameters` fix stored-procedure parameters (for example a date range). Every dataset of the report must declare each parameter, with a value of its type (400 `embed_parameter_invalid`).',
    'Very long `in` lists can make the token too large (400 `embed_token_too_large`). Use fewer or shorter values, or a coarser field.',
  ], [
    'Toán tử: `eq` (một giá trị) hoặc `in` (1–100 giá trị). Mỗi trường một bộ lọc, tối đa 10 trường.',
    'Trường lọc phải là **dimension cho phép lọc** trong **mọi dataset** mà báo cáo dùng. Nếu không, request lỗi 400 `embed_filter_invalid`. Hãy hỏi đội ezBIReport các ID trường được dùng.',
    'Người xem lọc trên trường đã khóa sẽ bị từ chối (400 `embed_filter_locked`). Bấm vào trường đó trên biểu đồ sẽ không lọc chéo.',
    '`lockedParameters` cố định tham số của stored procedure (ví dụ khoảng thời gian). Mọi dataset của báo cáo phải khai báo từng tham số, với giá trị đúng kiểu (400 `embed_parameter_invalid`).',
    'Danh sách `in` quá dài có thể làm token quá lớn (400 `embed_token_too_large`). Hãy dùng ít giá trị hơn, giá trị ngắn hơn, hoặc trường có mức gộp lớn hơn.',
  ]);

  h2('4.6 Rules and behaviour', '4.6 Quy tắc và hành vi');
  table([0.38, 0.62], [
    ['Situation', 'What happens'],
    ['The iframe calls any other report, dataset or route', '403 `embed_scope`. An embed token reaches only its own report, that report\'s datasets, its data and (if allowed) its export.'],
    ['The report is published again', '409 `embed_version_changed`. Create a new embed token and reload the iframe.'],
    ['The embed token expires', 'The page shows "This view has expired. Reload the page to continue." Your page should create a fresh token on each load.'],
    ['The client expires in less than 5 minutes', '400 `embed_client_expiring` when creating tokens. Renew the client.'],
    ['Export not granted but `allowExport` is true', '400 `embed_export_not_granted`. Send `"allowExport": false` or ask for the export grant.'],
    ['The report, or the dataset it is built on, is deleted', 'Deletion is permanent, and deleting a dataset also deletes every report built on it. Creating a token returns 404 `not_found`; a page that is already open fails on its next request. Remove the report from your product, or point it to another one.'],
    ['Embedding turned off on the server', '403 `embed_disabled`.'],
    ['Your page is on an origin that is not allowed', 'The browser refuses to show the iframe (Content-Security-Policy `frame-ancestors`).'],
  ], [
    ['Tình huống', 'Điều xảy ra'],
    ['Iframe gọi báo cáo, dataset hoặc API khác', '403 `embed_scope`. Embed token chỉ truy cập được chính báo cáo của nó, các dataset của báo cáo đó, dữ liệu và (nếu được phép) xuất file.'],
    ['Báo cáo được publish lại', '409 `embed_version_changed`. Tạo embed token mới và tải lại iframe.'],
    ['Embed token hết hạn', 'Trang hiển thị "This view has expired. Reload the page to continue." Trang của đối tác nên tạo token mới mỗi lần tải.'],
    ['Client còn dưới 5 phút là hết hạn', 'Lỗi 400 `embed_client_expiring` khi tạo token. Cần gia hạn client.'],
    ['Không có quyền export nhưng `allowExport` là true', 'Lỗi 400 `embed_export_not_granted`. Gửi `"allowExport": false` hoặc xin cấp quyền export.'],
    ['Báo cáo, hoặc dataset mà báo cáo dựa vào, bị xóa', 'Xóa là vĩnh viễn, và xóa một dataset sẽ xóa luôn mọi báo cáo dựng trên nó. Tạo token trả về 404 `not_found`; trang đang mở sẽ lỗi ở request kế tiếp. Hãy gỡ báo cáo khỏi sản phẩm của đối tác, hoặc trỏ sang báo cáo khác.'],
    ['Máy chủ tắt tính năng nhúng', '403 `embed_disabled`.'],
    ['Trang của đối tác nằm trên origin chưa được cho phép', 'Trình duyệt từ chối hiển thị iframe (Content-Security-Policy `frame-ancestors`).'],
  ]);

  h2('4.7 Your responsibilities', '4.7 Trách nhiệm của đối tác');
  ul([
    'Create embed tokens only for people your application has signed in and authorised, and only for reports your application intends to show.',
    'Prefer HTTPS for pages with the iframe (on HTTP, follow 2.4) and keep `referrerpolicy="no-referrer"`.',
    'Never log embed tokens or put them in a query string. Treat them like passwords until they expire.',
    'Send `"allowExport": false` when viewers must not download data.',
    'Keep lifetimes short (the default 2 hours suits most pages).',
  ], [
    'Chỉ tạo embed token cho người đã đăng nhập và được ứng dụng của đối tác cấp quyền, và chỉ cho những báo cáo mà ứng dụng muốn hiển thị.',
    'Ưu tiên HTTPS cho trang có iframe (nếu dùng HTTP, làm theo mục 2.4) và giữ thuộc tính `referrerpolicy="no-referrer"`.',
    'Không ghi log embed token và không đặt token vào query string. Coi token như mật khẩu cho đến khi hết hạn.',
    'Gửi `"allowExport": false` nếu người xem không được tải dữ liệu về.',
    'Giữ thời hạn token ngắn (mặc định 2 giờ là phù hợp với hầu hết các trang).',
  ]);

  h2('4.8 Language', '4.8 Ngôn ngữ');
  p('The embed page is in English by default. Add `?lang=vi` to the address, before `#token=`, to show it in Vietnamese: buttons, messages, and numbers and dates in the Vietnamese format (`1.234,5`, `27/11/2026`). `lang=en` or no parameter keeps English. Report, dataset and field names are your content and are never translated.',
    'Trang nhúng mặc định là tiếng Anh. Thêm `?lang=vi` vào địa chỉ, trước phần `#token=`, để hiển thị tiếng Việt: nút bấm, thông báo, cùng số và ngày theo định dạng Việt Nam (`1.234,5`, `27/11/2026`). `lang=en` hoặc không có tham số thì giữ tiếng Anh. Tên báo cáo, dataset và tên trường là nội dung của đối tác, không bao giờ bị dịch.');
  code(`<iframe src="${BASE}/embed/sales-overview?lang=vi#token=eyJ…" title="Báo cáo doanh thu" …></iframe>`);
  note('info', ['Note.', 'The embed URL your server receives (`embedUrl`, 4.2) never contains a query string, so appending `?lang=vi` to it is always safe. The page does not remember the choice; send the parameter on every load.'],
    ['Ghi chú.', 'Địa chỉ nhúng mà máy chủ của đối tác nhận được (`embedUrl`, mục 4.2) không bao giờ có sẵn query string, nên nối thêm `?lang=vi` luôn an toàn. Trang không ghi nhớ lựa chọn; hãy gửi tham số ở mỗi lần tải.']);

  // ─── 5. React SDK ─────────────────────────────────────────────────────────
  h1('5. React SDK', '5. React SDK');
  h2('5.1 Packages and requirements', '5.1 Package và yêu cầu');
  ul([
    '`@drp/react-sdk` (components), `@drp/client` (typed HTTP client) and `@drp/contracts` (TypeScript types), version 0.1.0.',
    'The packages are not on the public npm registry yet. The ezBIReport team provides them on request.',
    'React 19 and TypeScript 5.9 or later.',
    'The browser calls ezBIReport directly, so your origin (`http://` or `https://`) must be in ezBIReport\'s CORS list (2.1 step 5, 2.4). Alternatively, route `/v1` through your own reverse proxy and set `baseUrl` to it.',
  ], [
    '`@drp/react-sdk` (component), `@drp/client` (HTTP client có kiểu) và `@drp/contracts` (kiểu TypeScript), phiên bản 0.1.0.',
    'Các package chưa có trên npm công khai. Đội ezBIReport sẽ cung cấp khi đối tác yêu cầu.',
    'React 19 và TypeScript 5.9 trở lên.',
    'Trình duyệt gọi thẳng tới ezBIReport, nên origin của đối tác (`http://` hoặc `https://`) phải nằm trong danh sách CORS của ezBIReport (mục 2.1 bước 5, mục 2.4). Hoặc đối tác chuyển tiếp `/v1` qua reverse proxy của mình và đặt `baseUrl` trỏ tới proxy đó.',
  ]);

  h2('5.2 Configure the client', '5.2 Cấu hình client');
  p('`ReportingClient` calls `getAccessToken()` before every request and sends the result as a bearer token. It keeps tokens in memory only — never in `localStorage`, `sessionStorage` or cookies — and does not retry on 401: your application owns token renewal.',
    '`ReportingClient` gọi `getAccessToken()` trước mỗi request và gửi kết quả dưới dạng bearer token. Token chỉ được giữ trong bộ nhớ — không bao giờ ghi vào `localStorage`, `sessionStorage` hay cookie — và client không tự thử lại khi gặp lỗi 401: ứng dụng của đối tác chịu trách nhiệm làm mới token.');
  p('For viewers, let your server create an **embed token** (section 4) and return it to the page. For authors who use the Studio, return the person\'s ezBIReport token (3.5).',
    'Với người xem, máy chủ của đối tác tạo **embed token** (mục 4) và trả về cho trang. Với người soạn báo cáo dùng Studio, trả về token ezBIReport của người đó (mục 3.5).');
  code(`import { ReportingClient } from '@drp/react-sdk';

/** Reuses a token until one minute before it expires. */
function cachedToken(load: () => Promise<{ embedToken: string; expiresAt: string }>) {
  let current: { token: string; expires: number } | null = null;
  return async () => {
    if (!current || current.expires - Date.now() < 60_000) {
      const next = await load();
      current = { token: next.embedToken, expires: Date.parse(next.expiresAt) };
    }
    return current.token;
  };
}

export function createClient(artifactId: string) {
  return new ReportingClient({
    baseUrl: '${BASE}',
    // Your own endpoint that calls POST /v1/embed/tokens on the server (section 4.3).
    getAccessToken: cachedToken(() =>
      fetch(\`/api/reports/\${encodeURIComponent(artifactId)}/embed-token\`, { method: 'POST' }).then(r => r.json())),
  });
}`);

  h2('5.3 Show a report', '5.3 Hiển thị báo cáo');
  code(`import { useMemo } from 'react';
import { ReportingProvider, ReportingErrorBoundary, ReportViewer } from '@drp/react-sdk';
import '@drp/react-sdk/styles.css';
import { createClient } from './drp-client';

export function TurnoverReport({ artifactId }: { artifactId: string }) {
  const client = useMemo(() => createClient(artifactId), [artifactId]);   // keep it stable
  return (
    <ReportingProvider client={client}>
      <ReportingErrorBoundary fallback={<p>Reporting is temporarily unavailable.</p>}>
        <ReportViewer artifactId={artifactId} allowExport={false} lockedFields={['department']} />
      </ReportingErrorBoundary>
    </ReportingProvider>
  );
}`);
  note('info', ['Note.', '`allowExport`, `lockedFields` and `lockedParameters` on the viewer only adjust what is displayed. The server enforces the locks carried by the embed token.'],
    ['Ghi chú.', '`allowExport`, `lockedFields` và `lockedParameters` trên viewer chỉ điều chỉnh phần hiển thị. Việc khóa thực sự do máy chủ áp dụng theo embed token.']);

  h2('5.4 Components', '5.4 Các component');
  table([0.27, 0.73], [
    ['Component', 'Purpose'],
    ['`ReportViewer` / `DashboardViewer`', 'Shows a published report or dashboard, with filters, cross-filtering, parameters and PDF/XLSX export. Props: `artifactId`, `onBack`, `backLabel`, `allowExport`, `lockedFields`, `lockedParameters`.'],
    ['`ReportLibrary` / `ArtifactLibrary`', 'Lists the reports and dashboards the token may see, with search and filters. `onEdit`, `onNew` and `onOpen` callbacks let your app navigate.'],
    ['`ReportStudio`', 'Report and dashboard designer for authors (person token with the Report Creator role). `onSaved(artifactId)` callback.'],
    ['`DatasetManager`, `DataSourceManager`', 'Data engineer screens (person token with the Data Engineer role).'],
    ['`EmbeddedReport`', 'The page used by `/embed/{id}` links; normally you do not need it.'],
    ['`ReportingProvider`, `ReportingErrorBoundary`', 'Shares one client with the components below it, and stops an SDK error from breaking your page.'],
  ], [
    ['Component', 'Công dụng'],
    ['`ReportViewer` / `DashboardViewer`', 'Hiển thị report/dashboard đã publish, có bộ lọc, lọc chéo, tham số và xuất PDF/XLSX. Props: `artifactId`, `onBack`, `backLabel`, `allowExport`, `lockedFields`, `lockedParameters`.'],
    ['`ReportLibrary` / `ArtifactLibrary`', 'Liệt kê report và dashboard mà token được xem, có tìm kiếm và bộ lọc. Các callback `onEdit`, `onNew`, `onOpen` giúp ứng dụng điều hướng.'],
    ['`ReportStudio`', 'Trình thiết kế report và dashboard cho người soạn báo cáo (token cá nhân có vai trò Report Creator). Callback `onSaved(artifactId)`.'],
    ['`DatasetManager`, `DataSourceManager`', 'Màn hình dành cho data engineer (token cá nhân có vai trò Data Engineer).'],
    ['`EmbeddedReport`', 'Trang dùng cho các link `/embed/{id}`; thường đối tác không cần dùng trực tiếp.'],
    ['`ReportingProvider`, `ReportingErrorBoundary`', 'Chia sẻ một client cho các component bên trong, và chặn lỗi của SDK để không làm hỏng trang của đối tác.'],
  ]);
  p('API errors surface as `ReportingError` with `status`, `code`, `message` and `correlationId` (section 8).',
    'Lỗi API được trả về dưới dạng `ReportingError` gồm `status`, `code`, `message` và `correlationId` (mục 8).');

  h2('5.5 Styling and Content Security Policy', '5.5 Giao diện và Content Security Policy');
  ul([
    'All SDK styles are scoped under the `.drp` class. They do not change `html`, `body` or your own elements.',
    'Colours are CSS variables on `.drp` that you can override, for example `--drp-accent`, `--drp-ink`, `--drp-line`.',
    'Dropdowns and menus render in a portal at the end of `document.body` with `z-index` 2000.',
    'Charts use Apache ECharts (SVG), loaded on first use. ECharts sets inline styles for tooltips; test charts if your site has a strict Content Security Policy.',
  ], [
    'Toàn bộ style của SDK được giới hạn trong class `.drp`. Không thay đổi `html`, `body` hay các phần tử của đối tác.',
    'Màu sắc là các biến CSS trên `.drp`, đối tác có thể ghi đè, ví dụ `--drp-accent`, `--drp-ink`, `--drp-line`.',
    'Dropdown và menu hiển thị trong portal ở cuối `document.body`, với `z-index` 2000.',
    'Biểu đồ dùng Apache ECharts (SVG), chỉ tải khi dùng lần đầu. ECharts đặt style inline cho tooltip; hãy kiểm tra biểu đồ nếu trang của đối tác dùng Content Security Policy nghiêm ngặt.',
  ]);

  h2('5.6 Language and number formats', '5.6 Ngôn ngữ và định dạng số');
  p('The SDK screens are in English by default and can be shown in Vietnamese. Pass `locale` to the provider; every component below it follows, and switching the value re-renders in place without losing what the person typed.',
    'Giao diện SDK mặc định là tiếng Anh và hiển thị được bằng tiếng Việt. Truyền `locale` cho provider; mọi component bên trong sẽ theo, và đổi giá trị thì giao diện cập nhật ngay mà không mất dữ liệu người dùng đang nhập.');
  code(`<ReportingProvider client={client} locale="vi">
  <ReportViewer artifactId={artifactId} />
</ReportingProvider>`);
  table([0.27, 0.73], [
    ['Prop or export', 'Purpose'],
    ['`locale`', '`\'en\'` (default) or `\'vi\'`, on `ReportingProvider` and `DynamicReportProvider`. Any other value falls back to English.'],
    ['`messages`', 'Optional wording overrides by key, for example `{ \'library.title\': \'Our reports\' }`. Keys you do not override keep the built-in text in the chosen language.'],
    ['`LocaleProvider`', 'The same two props, for SDK components you render without `ReportingProvider`.'],
    ['`LanguageSwitcher`', 'An optional control (`locale`, `onChange`) if you let people choose. Your application stores the choice; the SDK never writes to `localStorage` or changes `<html lang>`.'],
  ], [
    ['Prop hoặc export', 'Công dụng'],
    ['`locale`', '`\'en\'` (mặc định) hoặc `\'vi\'`, trên `ReportingProvider` và `DynamicReportProvider`. Giá trị khác sẽ quay về tiếng Anh.'],
    ['`messages`', 'Tùy chọn: ghi đè câu chữ theo khóa, ví dụ `{ \'library.title\': \'Báo cáo của chúng tôi\' }`. Khóa không ghi đè giữ câu chữ có sẵn theo ngôn ngữ đã chọn.'],
    ['`LocaleProvider`', 'Hai prop như trên, dùng cho component SDK không nằm trong `ReportingProvider`.'],
    ['`LanguageSwitcher`', 'Ô chọn ngôn ngữ (`locale`, `onChange`) nếu đối tác cho người dùng tự chọn. Ứng dụng của đối tác lưu lựa chọn; SDK không ghi vào `localStorage` và không đổi `<html lang>`.'],
  ]);
  ul([
    'Numbers and dates in tables, charts, KPI cards and lists follow the locale: `1.234,5` and `27/11/2026` in Vietnamese. Values sent to the API do not change: dates stay ISO (`2026-11-27`) and numbers stay plain.',
    'Report, dashboard, dataset and field names are your content and are never translated.',
    'Error messages from the server stay in English. For known error codes the Vietnamese screens show a Vietnamese sentence and keep the server text under "Chi tiết kỹ thuật". `ReportingError.code` is the same in both languages, so branch on the code, never on the message.',
  ], [
    'Số và ngày trong bảng, biểu đồ, thẻ KPI và danh sách theo ngôn ngữ đã chọn: `1.234,5` và `27/11/2026` khi dùng tiếng Việt. Dữ liệu gửi lên API không đổi: ngày vẫn theo chuẩn ISO (`2026-11-27`), số vẫn là số thuần.',
    'Tên báo cáo, dashboard, dataset và tên trường là nội dung của đối tác, không bao giờ bị dịch.',
    'Thông báo lỗi từ máy chủ giữ nguyên tiếng Anh. Với các mã lỗi đã biết, giao diện tiếng Việt hiển thị câu tiếng Việt và giữ câu gốc trong mục "Chi tiết kỹ thuật". `ReportingError.code` giống nhau ở cả hai ngôn ngữ, nên hãy xử lý theo mã lỗi, không theo câu thông báo.',
  ]);
  note('info', ['Note.', 'Embed links and public links show the same screens in an iframe and take the language from `?lang=vi` in their address (4.8, 7).'],
    ['Ghi chú.', 'Embed link và public link hiển thị cùng các màn hình này trong iframe, và lấy ngôn ngữ từ `?lang=vi` trong địa chỉ (mục 4.8, 7).']);

  // ─── 6. Data API ──────────────────────────────────────────────────────────
  h1('6. Data API', '6. Data API');
  p('Server-to-server routes for systems that need the numbers rather than a visual. All of them use a client token (3.1).',
    'Các API giữa máy chủ với máy chủ, dành cho hệ thống cần số liệu thay vì giao diện. Tất cả đều dùng token của client (mục 3.1).');
  h2('6.1 Datasets', '6.1 Dataset');
  p('`GET /v1/datasets` lists the datasets the client may read (each at its current published version). `GET /v1/datasets/{id}` returns one. Scope `datasets:read`.',
    '`GET /v1/datasets` liệt kê các dataset client được đọc (mỗi dataset ở phiên bản publish hiện tại). `GET /v1/datasets/{id}` trả về một dataset. Scope `datasets:read`.');
  code(`{
  "schemaVersion": 1,
  "id": "sales.orders",
  "version": 1,
  "name": "Sales Orders",
  "description": "Approved sample order revenue",
  "grain": "One row per order",
  "fields": [
    { "id": "region", "label": "Region", "dataType": "string", "role": "dimension",
      "allowedAggregations": ["count"], "filterable": true, "sortable": true },
    { "id": "revenue", "label": "Revenue", "dataType": "decimal", "role": "measure",
      "allowedAggregations": ["sum", "avg", "min", "max", "count"], "filterable": true, "sortable": true }
  ]
}`);
  table([0.24, 0.76], [
    ['Property', 'Meaning'],
    ['`grain`', 'What one source row represents. Read it before aggregating.'],
    ['`fields[].role`', '`dimension` (use in `dimensions`, group by) or `measure` (use in `measures` with an aggregation).'],
    ['`fields[].dataType`', '`string`, `decimal`, `integer` or `date`.'],
    ['`fields[].allowedAggregations`', 'Calculations allowed for the field: `sum`, `avg`, `min`, `max`, `count`, `countDistinct`.'],
    ['`fields[].filterable` / `sortable`', 'Whether the field may appear in `filters` / `sort`.'],
    ['`parameters`', 'Optional. Stored-procedure parameters viewers may change: `name` (for example `@FromYear`), `label`, `dataType`, `defaultValue`.'],
  ], [
    ['Thuộc tính', 'Ý nghĩa'],
    ['`grain`', 'Một dòng dữ liệu nguồn đại diện cho điều gì. Hãy đọc trước khi tổng hợp số liệu.'],
    ['`fields[].role`', '`dimension` (dùng trong `dimensions`, để nhóm) hoặc `measure` (dùng trong `measures`, kèm phép tính).'],
    ['`fields[].dataType`', '`string`, `decimal`, `integer` hoặc `date`.'],
    ['`fields[].allowedAggregations`', 'Các phép tính được phép trên trường: `sum`, `avg`, `min`, `max`, `count`, `countDistinct`.'],
    ['`fields[].filterable` / `sortable`', 'Trường có được dùng trong `filters` / `sort` hay không.'],
    ['`parameters`', 'Tùy chọn. Các tham số stored procedure người xem được đổi: `name` (ví dụ `@FromYear`), `label`, `dataType`, `defaultValue`.'],
  ]);

  h2('6.2 Run a query', '6.2 Chạy truy vấn');
  p('`POST /v1/query` (scope `query`, and the `query` and `read` grants on the dataset) returns aggregated rows. You never send SQL.',
    '`POST /v1/query` (scope `query`, cùng grant `query` và `read` trên dataset) trả về các dòng dữ liệu đã tổng hợp. Đối tác không bao giờ gửi SQL.');
  code(`POST /v1/query
{
  "schemaVersion": 1,
  "datasetId": "sales.orders",
  "dimensions": ["region"],
  "measures": [ { "field": "revenue", "aggregation": "sum", "alias": "totalRevenue" } ],
  "filters": [ { "field": "region", "op": "in", "value": ["North", "South"] } ],
  "sort": [ { "field": "region", "direction": "asc" } ],
  "limit": 100
}`);
  p('Response:', 'Kết quả trả về:');
  code(`{
  "columns": [
    { "id": "region", "label": "Region", "dataType": "string" },
    { "id": "totalRevenue", "label": "Total revenue", "dataType": "decimal" }
  ],
  "rows": [ { "region": "North", "totalRevenue": 125.5 } ],
  "hasMore": false
}`);
  table([0.2, 0.17, 0.63], [
    ['Field', 'Required', 'Description'],
    ['`schemaVersion`', 'yes', 'Always `1`.'],
    ['`datasetId`', 'yes', 'Dataset ID from 6.1.'],
    ['`dimensions`', 'yes', 'Field IDs to group by (max 50, may be empty).'],
    ['`measures`', 'yes', '`{ "field", "aggregation", "alias"? }` (max 50). The aggregation must be in the field\'s `allowedAggregations`. `alias` names the output column.'],
    ['`filters`', 'yes', '`{ "field", "op", "value" }` (max 50, may be empty). See the operator table below.'],
    ['`sort`', 'yes', '`{ "field", "direction": "asc" | "desc" }` (max 50, may be empty).'],
    ['`limit`', 'yes', '1–500 rows.'],
    ['`timeGrains`', 'no', 'Group a date dimension by `year`, `quarter`, `month`, `week` or `day`, for example `{ "orderDate": "month" }` (max 10).'],
    ['`topN`', 'no', '`{ "by", "n": 1–100, "direction": "top" | "bottom" }`.'],
    ['`parameters`', 'no', 'Stored-procedure values `{ "name": "@Param", "value": "…" }` (max 20). Omitted parameters use their defaults.'],
  ], [
    ['Trường', 'Bắt buộc', 'Mô tả'],
    ['`schemaVersion`', 'có', 'Luôn là `1`.'],
    ['`datasetId`', 'có', 'ID dataset ở mục 6.1.'],
    ['`dimensions`', 'có', 'Các ID trường dùng để nhóm (tối đa 50, có thể rỗng).'],
    ['`measures`', 'có', '`{ "field", "aggregation", "alias"? }` (tối đa 50). Phép tính phải nằm trong `allowedAggregations` của trường. `alias` là tên cột kết quả.'],
    ['`filters`', 'có', '`{ "field", "op", "value" }` (tối đa 50, có thể rỗng). Xem bảng toán tử bên dưới.'],
    ['`sort`', 'có', '`{ "field", "direction": "asc" | "desc" }` (tối đa 50, có thể rỗng).'],
    ['`limit`', 'có', '1–500 dòng.'],
    ['`timeGrains`', 'không', 'Nhóm một dimension kiểu ngày theo `year`, `quarter`, `month`, `week` hoặc `day`, ví dụ `{ "orderDate": "month" }` (tối đa 10).'],
    ['`topN`', 'không', '`{ "by", "n": 1–100, "direction": "top" | "bottom" }`.'],
    ['`parameters`', 'không', 'Giá trị tham số stored procedure `{ "name": "@Param", "value": "…" }` (tối đa 20). Tham số không gửi sẽ dùng giá trị mặc định.'],
  ]);
  table([0.25, 0.75], [
    ['Operator', 'Value'],
    ['`eq`, `ne`, `gt`, `gte`, `lt`, `lte`', 'One string, number, boolean or null.'],
    ['`in`', 'An array of 1–100 values.'],
    ['`isNull`', 'No `value` property.'],
  ], [
    ['Toán tử', 'Giá trị'],
    ['`eq`, `ne`, `gt`, `gte`, `lt`, `lte`', 'Một giá trị string, số, boolean hoặc null.'],
    ['`in`', 'Mảng 1–100 giá trị.'],
    ['`isNull`', 'Không có thuộc tính `value`.'],
  ]);
  p('ezBIReport validates every query against the published dataset: an unknown field, an aggregation outside `allowedAggregations`, a filter on a field that is not `filterable` or a sort on a field that is not `sortable` is refused with 400.',
    'ezBIReport kiểm tra mọi truy vấn theo dataset đã publish: trường không tồn tại, phép tính ngoài `allowedAggregations`, lọc trên trường không `filterable` hoặc sắp xếp trên trường không `sortable` đều bị từ chối với lỗi 400.');
  note('info', ['No paging.', 'A query returns at most 500 rows. `hasMore: true` means rows were cut off: group by fewer dimensions, add filters or use `topN`. Results are aggregates, not raw table rows.'],
    ['Không phân trang.', 'Mỗi truy vấn trả về tối đa 500 dòng. `hasMore: true` nghĩa là kết quả đã bị cắt bớt: hãy nhóm theo ít dimension hơn, thêm bộ lọc hoặc dùng `topN`. Kết quả là số liệu tổng hợp, không phải dữ liệu thô từng dòng.']);

  h2('6.3 Reports and dashboards', '6.3 Report và dashboard');
  ul([
    '`GET /v1/artifacts` — reports and dashboards the client may read, with `id`, `status`, `publishedVersion` and `definition`.',
    '`GET /v1/artifacts/{id}/published` — the current published version. Its `definition` lists the report `components[].id` or the dashboard `pages[].widgets[].id`.',
    '`POST /v1/artifacts/{id}/query` (scope `artifacts:execute`) — the data of one component or widget, exactly as the published report computes it.',
  ], [
    '`GET /v1/artifacts` — các report và dashboard mà client được đọc, gồm `id`, `status`, `publishedVersion` và `definition`.',
    '`GET /v1/artifacts/{id}/published` — phiên bản publish hiện tại. Phần `definition` liệt kê `components[].id` của report hoặc `pages[].widgets[].id` của dashboard.',
    '`POST /v1/artifacts/{id}/query` (scope `artifacts:execute`) — dữ liệu của một component hoặc widget, tính đúng như báo cáo đã publish.',
  ]);
  code(`POST /v1/artifacts/7d1f6c1e-3a8b-4c2e-9f40-2b6a1c9e5d10/query
{
  "componentId": "sales-table",
  "expectedPublishedVersion": 3,
  "filters": [ { "field": "region", "op": "eq", "value": "North" } ],
  "parameters": [ { "name": "@FromYear", "value": "2025-01-01" } ]
}`);
  p('`expectedPublishedVersion` must equal the version you read. If the report was published again in between, ezBIReport answers 409: read `/published` again. Optional `drill` `{ "path": [ … ] }` (1–3 values) follows a drill-down path. The response has the same shape as 6.2.',
    '`expectedPublishedVersion` phải bằng phiên bản đối tác đã đọc. Nếu báo cáo được publish lại trong khoảng thời gian đó, ezBIReport trả về lỗi 409: hãy đọc lại `/published`. Trường tùy chọn `drill` `{ "path": [ … ] }` (1–3 giá trị) dùng để đi sâu (drill-down). Kết quả có cùng cấu trúc với mục 6.2.');

  h2('6.4 Export files', '6.4 Xuất file');
  p('`POST /v1/artifacts/{id}/export` (scope `export` and the export grant) returns the file itself.',
    '`POST /v1/artifacts/{id}/export` (scope `export` và grant export) trả về chính file kết quả.');
  code(`curl -X POST ${BASE}/v1/artifacts/$REPORT_ID/export \\
  -H "Authorization: Bearer $ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"format":"xlsx","expectedPublishedVersion":3}' \\
  -o report.xlsx`);
  table([0.25, 0.75], [
    ['Field', 'Description'],
    ['`format`', '`pdf` or `xlsx`.'],
    ['`expectedPublishedVersion`', 'Required, as in 6.3.'],
    ['`parameters`', 'Optional procedure parameter values.'],
    ['`filters`', 'Optional active cross-filter (max 10), applied to visuals whose dataset has the field.'],
    ['`pageId`', 'Dashboards: export only this page.'],
    ['`snapshot`', 'Dashboard PDF only: page images taken by the browser. The SDK fills it in; from a server, export dashboards as XLSX (one sheet per visual).'],
  ], [
    ['Trường', 'Mô tả'],
    ['`format`', '`pdf` hoặc `xlsx`.'],
    ['`expectedPublishedVersion`', 'Bắt buộc, như ở mục 6.3.'],
    ['`parameters`', 'Tùy chọn, giá trị tham số stored procedure.'],
    ['`filters`', 'Tùy chọn, bộ lọc chéo đang áp dụng (tối đa 10), áp dụng cho các biểu đồ có dataset chứa trường đó.'],
    ['`pageId`', 'Với dashboard: chỉ xuất trang này.'],
    ['`snapshot`', 'Chỉ dùng cho PDF của dashboard: ảnh trang do trình duyệt chụp. SDK tự điền trường này; khi gọi từ máy chủ, hãy xuất dashboard ra XLSX (mỗi biểu đồ một sheet).'],
  ]);

  // ─── 7. Public links ──────────────────────────────────────────────────────
  h1('7. Public links (Publish to web)', '7. Public link (Publish to web)');
  p('A public link shows one published report to anyone who has the URL, without signing in. It suits information that is meant to be public.',
    'Public link hiển thị một báo cáo đã publish cho bất kỳ ai có URL, không cần đăng nhập. Phù hợp với thông tin vốn được phép công khai.');
  ul([
    'Off by default. The ezBIReport operator turns it on per server or workspace.',
    'A workspace administrator creates the link in Studio (**Publish to web…**). The address looks like `' + BASE + '/p/drpl_…` and is shown once; ezBIReport stores only a hash of it.',
    'The link page can be placed in an iframe on any site.',
    'Export is off unless the link allows it. Anonymous viewers can filter only by clicking visuals and cannot change procedure parameters.',
    'Revoking the link in Studio (**Public links**), its expiry date, or turning the feature off stops every open view on its next request.',
    'Add `?lang=vi` to the link (`' + BASE + '/p/drpl_…?lang=vi`) to show it in Vietnamese, as for embed links (4.8).',
    'Deleting the report also deletes its public links. The URL then shows "This link is no longer available" (404 `public_link_unavailable`).',
    'Limits: 60 session requests per minute per address, 120 requests per minute per view, 600 per minute per link, 300 sessions per link.',
  ], [
    'Mặc định tắt. Đơn vị vận hành ezBIReport bật cho từng máy chủ hoặc từng workspace.',
    'Quản trị viên workspace tạo link trong Studio (**Publish to web…**). Địa chỉ có dạng `' + BASE + '/p/drpl_…` và chỉ hiển thị một lần; ezBIReport chỉ lưu giá trị băm (hash) của link.',
    'Trang của link có thể đặt trong iframe trên bất kỳ website nào.',
    'Không cho xuất file trừ khi link cho phép. Người xem ẩn danh chỉ lọc được bằng cách bấm vào biểu đồ và không đổi được tham số stored procedure.',
    'Thu hồi link trong Studio (**Public links**), link hết hạn, hoặc tắt tính năng sẽ chặn mọi phiên đang xem ở request kế tiếp.',
    'Thêm `?lang=vi` vào link (`' + BASE + '/p/drpl_…?lang=vi`) để hiển thị tiếng Việt, giống embed link (mục 4.8).',
    'Xóa báo cáo sẽ xóa luôn các public link của nó. Khi đó URL hiển thị "This link is no longer available" (404 `public_link_unavailable`).',
    'Giới hạn: 60 lần mở phiên mỗi phút cho mỗi địa chỉ IP, 120 request mỗi phút cho mỗi phiên xem, 600 request mỗi phút cho mỗi link, 300 phiên cho mỗi link.',
  ]);
  note('warn', ['Warning.', 'Anyone who gets the URL can see the report. Never use a public link for personal, financial or confidential data; use an embed link (section 4) instead.'],
    ['Cảnh báo.', 'Bất kỳ ai có URL đều xem được báo cáo. Không dùng public link cho dữ liệu cá nhân, tài chính hay dữ liệu mật; khi đó hãy dùng embed link (mục 4).']);

  // ─── 8. Errors ────────────────────────────────────────────────────────────
  h1('8. Errors', '8. Xử lý lỗi');
  h2('8.1 Error format', '8.1 Định dạng lỗi');
  code(`HTTP/1.1 403 Forbidden
Content-Type: application/json

{ "code": "forbidden", "message": "Access denied.", "correlationId": "0HN8…:00000001" }`);
  p('Branch on `code`, not on `message`; messages are for people and can change. Messages never contain SQL, server names, stack traces or secrets. The token endpoint uses the OAuth format instead (3.1).',
    'Xử lý theo `code`, không dựa vào `message`; message dành cho con người đọc và có thể thay đổi. Message không bao giờ chứa SQL, tên máy chủ, stack trace hay thông tin bí mật. Riêng endpoint lấy token dùng định dạng OAuth (mục 3.1).');

  h2('8.2 HTTP status codes', '8.2 Mã trạng thái HTTP');
  table([0.1, 0.42, 0.48], [
    ['HTTP', 'Meaning', 'What to do'],
    ['400', 'The request is invalid (`invalid_request`, `context_override`, `embed_*`).', 'Fix the request. Do not retry unchanged.'],
    ['401', 'Missing, expired or invalid token (`unauthorized`).', 'Get a new token and retry once.'],
    ['403', 'Not allowed (`forbidden`, `insufficient_scope`, `embed_scope`, `embed_disabled`).', 'Check scopes, role and the route. Ask the administrator for access.'],
    ['404', 'Not found, or no grant, or another workspace (`not_found`). Deliberately indistinguishable.', 'Check the ID and the client\'s grants.'],
    ['409', 'Something changed (`embed_version_changed`, `publication_conflict`, `dataset_version_changed`, `source_schema_changed`).', 'Reload the definition or create a new embed token. `source_schema_changed` needs the ezBIReport team.'],
    ['413', 'Result or body too large (`query_result_too_large`).', 'Narrow the query.'],
    ['429', 'Rate limit (`rate_limited`), with `Retry-After`.', 'Wait for the `Retry-After` seconds, then retry.'],
    ['500', 'Unexpected error (`internal_error`).', 'Retry later; contact support with the `correlationId`.'],
    ['503', 'A data source or metadata store is unavailable (`source_unavailable`, `query_unavailable`, `metadata_unavailable`).', 'Retry with exponential back-off.'],
    ['504', 'The query took too long (`query_timeout`).', 'Add filters or reduce dimensions.'],
  ], [
    ['HTTP', 'Ý nghĩa', 'Cách xử lý'],
    ['400', 'Request không hợp lệ (`invalid_request`, `context_override`, `embed_*`).', 'Sửa request. Không gửi lại y nguyên.'],
    ['401', 'Thiếu token, token hết hạn hoặc không hợp lệ (`unauthorized`).', 'Lấy token mới và thử lại một lần.'],
    ['403', 'Không được phép (`forbidden`, `insufficient_scope`, `embed_scope`, `embed_disabled`).', 'Kiểm tra scope, vai trò và API đang gọi. Đề nghị quản trị viên cấp quyền.'],
    ['404', 'Không tìm thấy, hoặc không có grant, hoặc thuộc workspace khác (`not_found`). Cố ý không phân biệt.', 'Kiểm tra ID và grant của client.'],
    ['409', 'Dữ liệu đã thay đổi (`embed_version_changed`, `publication_conflict`, `dataset_version_changed`, `source_schema_changed`).', 'Tải lại định nghĩa hoặc tạo embed token mới. Với `source_schema_changed`, cần liên hệ đội ezBIReport.'],
    ['413', 'Kết quả hoặc body quá lớn (`query_result_too_large`).', 'Thu hẹp truy vấn.'],
    ['429', 'Vượt giới hạn tần suất (`rate_limited`), kèm `Retry-After`.', 'Chờ đủ số giây trong `Retry-After` rồi thử lại.'],
    ['500', 'Lỗi không mong muốn (`internal_error`).', 'Thử lại sau; liên hệ hỗ trợ kèm `correlationId`.'],
    ['503', 'Nguồn dữ liệu hoặc kho metadata tạm thời không truy cập được (`source_unavailable`, `query_unavailable`, `metadata_unavailable`).', 'Thử lại với thời gian chờ tăng dần (exponential back-off).'],
    ['504', 'Truy vấn chạy quá lâu (`query_timeout`).', 'Thêm bộ lọc hoặc giảm số dimension.'],
  ]);

  h2('8.3 Embed error codes', '8.3 Mã lỗi khi nhúng báo cáo');
  table([0.3, 0.1, 0.6], [
    ['code', 'HTTP', 'Meaning'],
    ['`embed_scope`', '403', 'The embed token tried to reach something other than its report.'],
    ['`embed_disabled`', '403', 'Embedding is turned off on this server.'],
    ['`embed_version_changed`', '409', 'The report was published again. Reload with a new token.'],
    ['`embed_filter_invalid`', '400', 'A locked filter is not `eq`/`in` with a value, repeats a field, or the field is not a filterable dimension in every dataset.'],
    ['`embed_filter_locked`', '400', 'The viewer tried to filter a locked field.'],
    ['`embed_parameter_invalid`', '400', 'A locked parameter is not declared by every dataset, or its value has the wrong type.'],
    ['`embed_parameter_locked`', '400', 'The viewer tried to change a locked parameter.'],
    ['`embed_export_not_granted`', '400', '`allowExport` is true but the client has no export right on the report.'],
    ['`embed_client_expiring`', '400', 'The client expires in less than 5 minutes.'],
    ['`embed_token_too_large`', '400', 'Locked filters are too long for a token.'],
  ], [
    ['code', 'HTTP', 'Ý nghĩa'],
    ['`embed_scope`', '403', 'Embed token cố truy cập thứ khác ngoài báo cáo của nó.'],
    ['`embed_disabled`', '403', 'Máy chủ đã tắt tính năng nhúng.'],
    ['`embed_version_changed`', '409', 'Báo cáo đã được publish lại. Tải lại với token mới.'],
    ['`embed_filter_invalid`', '400', 'Bộ lọc khóa không phải `eq`/`in` có giá trị, bị trùng trường, hoặc trường không phải dimension cho phép lọc trong mọi dataset.'],
    ['`embed_filter_locked`', '400', 'Người xem cố lọc trên trường đã khóa.'],
    ['`embed_parameter_invalid`', '400', 'Tham số khóa không được mọi dataset khai báo, hoặc giá trị sai kiểu.'],
    ['`embed_parameter_locked`', '400', 'Người xem cố đổi tham số đã khóa.'],
    ['`embed_export_not_granted`', '400', '`allowExport` là true nhưng client không có quyền export trên báo cáo.'],
    ['`embed_client_expiring`', '400', 'Client còn dưới 5 phút là hết hạn.'],
    ['`embed_token_too_large`', '400', 'Bộ lọc khóa quá dài so với giới hạn của token.'],
  ]);

  // ─── 9. Limits ────────────────────────────────────────────────────────────
  h1('9. Limits and quotas', '9. Giới hạn và hạn mức');
  p('Values marked * are server defaults that the ezBIReport operator can change for your environment.',
    'Các giá trị có dấu * là mặc định của máy chủ, đơn vị vận hành ezBIReport có thể điều chỉnh cho môi trường của đối tác.');
  table([0.55, 0.45], [
    ['Limit', 'Value'],
    ['Client access token lifetime', '15 minutes'],
    ['Token endpoint (`/v1/auth/*`)', '60 requests / minute per IP address (default)'],
    ['Requests per API client', '120 / minute* (then 429, `Retry-After: 60`)'],
    ['Embed token lifetime', '5–720 minutes, default 120'],
    ['Requests per embed token', '600 / minute*'],
    ['Requests across all embed tokens of one client', '3000 / minute*'],
    ['Rows per query', '1–500'],
    ['Dimensions, measures, filters, sort fields per query', '50 each'],
    ['Values in an `in` filter', '1–100'],
    ['Procedure parameters per request', '20 (values up to 4000 characters)'],
    ['Locked filters / locked parameters per embed token', '10 / 20'],
    ['Request body', '256 KiB (export route: 12 MB)'],
    ['Public link sessions', '60 / minute per address; 300 per link; tokens last 15 minutes'],
  ], [
    ['Giới hạn', 'Giá trị'],
    ['Thời hạn access token của client', '15 phút'],
    ['Endpoint lấy token (`/v1/auth/*`)', '20 request / phút cho mỗi địa chỉ IP'],
    ['Số request của mỗi API client', '120 / phút* (vượt sẽ bị 429, `Retry-After: 60`)'],
    ['Thời hạn embed token', '5–720 phút, mặc định 120'],
    ['Số request của mỗi embed token', '600 / phút*'],
    ['Tổng request của mọi embed token thuộc một client', '3000 / phút*'],
    ['Số dòng mỗi truy vấn', '1–500'],
    ['Số dimension, measure, bộ lọc, trường sắp xếp mỗi truy vấn', 'mỗi loại 50'],
    ['Số giá trị trong bộ lọc `in`', '1–100'],
    ['Số tham số stored procedure mỗi request', '20 (mỗi giá trị tối đa 4000 ký tự)'],
    ['Bộ lọc khóa / tham số khóa mỗi embed token', '10 / 20'],
    ['Body của request', '256 KiB (API xuất file: 12 MB)'],
    ['Phiên của public link', '60 / phút mỗi địa chỉ IP; 300 phiên mỗi link; token có hạn 15 phút'],
  ]);

  // ─── 10. Checklist ────────────────────────────────────────────────────────
  h1('10. Go-live checklist', '10. Danh sách kiểm tra trước khi vận hành');
  ul([
    'The client secret is in a secret store, not in source code, configuration files in Git, logs or the browser.',
    'Client tokens are cached and renewed before expiry; the token endpoint is not called on every request.',
    'Only the scopes you need are requested; separate clients are used for separate systems and environments.',
    'Embed tokens are created only for signed-in, authorised users and only for reports your app allows.',
    'Locked filters restrict each viewer to their own data; `allowExport` is false where downloads are not wanted.',
    'The exact origins (scheme, host, port) of pages with ezBIReport iframes or the SDK are registered with the ezBIReport operator. They use HTTPS, or the HTTP measures in 2.4 are in place.',
    'Tokens never appear in URLs (except the `#token=` fragment of embed links), query strings or logs.',
    '401, 409 and 429 are handled (renew token, reload definition, honour `Retry-After`); `correlationId` is logged for every error.',
    'A contact person can disable or rotate the client quickly if a secret leaks.',
  ], [
    'Client secret được lưu trong kho bí mật, không nằm trong mã nguồn, file cấu hình trên Git, log hay trình duyệt.',
    'Token của client được lưu tạm và làm mới trước khi hết hạn; không gọi endpoint lấy token ở mỗi request.',
    'Chỉ xin những scope cần thiết; dùng client riêng cho từng hệ thống và từng môi trường.',
    'Chỉ tạo embed token cho người dùng đã đăng nhập, được cấp quyền, và chỉ cho các báo cáo ứng dụng cho phép.',
    'Bộ lọc khóa giới hạn mỗi người xem trong phạm vi dữ liệu của họ; `allowExport` là false ở những nơi không cho tải về.',
    'Origin chính xác (scheme, host, port) của các trang có iframe ezBIReport hoặc dùng SDK đã được đăng ký với đơn vị vận hành ezBIReport. Các trang dùng HTTPS, hoặc đã áp dụng các biện pháp cho HTTP ở mục 2.4.',
    'Token không bao giờ xuất hiện trên URL (trừ phần fragment `#token=` của embed link), query string hay log.',
    'Đã xử lý lỗi 401, 409 và 429 (làm mới token, tải lại định nghĩa, tuân theo `Retry-After`); ghi log `correlationId` cho mọi lỗi.',
    'Có người phụ trách có thể nhanh chóng vô hiệu hóa client hoặc đổi secret khi secret bị lộ.',
  ]);

  // ─── 11. Versioning and support ───────────────────────────────────────────
  h1('11. Versioning and support', '11. Phiên bản và hỗ trợ');
  h2('11.1 Versioning', '11.1 Quản lý phiên bản');
  ul([
    'The API version is in the path (`/v1`) and in `schemaVersion` fields of queries and definitions.',
    'New optional fields and new routes may be added within v1. Ignore response fields you do not know.',
    'Breaking changes (renamed or removed fields, changed meaning) come with a new contract version; older versions stay readable during a transition period agreed with partners.',
    'Published reports and datasets are immutable: a published version keeps its definition and its pinned dataset version.',
  ], [
    'Phiên bản API nằm trong đường dẫn (`/v1`) và trong trường `schemaVersion` của truy vấn và định nghĩa.',
    'Trong v1 có thể bổ sung trường tùy chọn và API mới. Đối tác nên bỏ qua các trường lạ trong phản hồi.',
    'Thay đổi không tương thích (đổi tên, xóa trường, đổi ý nghĩa) sẽ đi kèm một phiên bản contract mới; các phiên bản cũ vẫn đọc được trong thời gian chuyển tiếp thống nhất với đối tác.',
    'Report và dataset đã publish là bất biến: một phiên bản publish giữ nguyên định nghĩa và phiên bản dataset đã gắn với nó.',
  ]);
  h2('11.2 Getting help', '11.2 Liên hệ hỗ trợ');
  p('When you contact the ezBIReport team about a problem, include:', 'Khi liên hệ đội ezBIReport về sự cố, vui lòng cung cấp:');
  ul([
    'The `correlationId` from the error response, the time (with time zone) and the route.',
    'Your client ID (never the secret, never a token).',
    'The HTTP status, the error `code` and what you expected to happen.',
  ], [
    '`correlationId` trong phản hồi lỗi, thời điểm xảy ra (kèm múi giờ) và API đã gọi.',
    'Client ID của đối tác (không bao giờ gửi secret hay token).',
    'Mã trạng thái HTTP, `code` của lỗi và kết quả đối tác mong đợi.',
  ]);

  // ─── Appendix A ───────────────────────────────────────────────────────────
  h1('Appendix A. Endpoint reference', 'Phụ lục A. Danh sách API', true);
  table([0.1, 0.38, 0.27, 0.25], [
    ['Method', 'Path', 'Authentication', 'Purpose'],
    ['POST', '`/v1/auth/token`', 'Client ID + secret', 'Client access token'],
    ['GET', '`/v1/datasets`', '`datasets:read`', 'List datasets'],
    ['GET', '`/v1/datasets/{id}`', '`datasets:read`', 'One dataset'],
    ['POST', '`/v1/query`', '`query`', 'Aggregated query'],
    ['GET', '`/v1/artifacts`', '`artifacts:read`', 'List reports and dashboards'],
    ['GET', '`/v1/artifacts/{id}`', '`artifacts:read`', 'One report or dashboard'],
    ['GET', '`/v1/artifacts/{id}/published`', '`artifacts:read`', 'Current published version'],
    ['POST', '`/v1/artifacts/{id}/query`', '`artifacts:execute`', 'Data of a component'],
    ['POST', '`/v1/artifacts/{id}/export`', '`export`', 'PDF / XLSX file'],
    ['POST', '`/v1/embed/tokens`', '`embed:issue` (+ read, execute, datasets:read)', 'Create an embed token'],
    ['POST', '`/v1/public/session`', 'None (public link secret)', 'Used by public link pages'],
    ['GET', '`/.well-known/jwks.json`', 'None', 'Public signing keys'],
    ['GET', '`/.well-known/openid-configuration`', 'None', 'Issuer metadata'],
    ['GET', '`/health`', 'None', 'Service health'],
    ['GET', '`/embed/{id}#token=…`', 'Embed token in fragment', 'Embedded report page'],
    ['GET', '`/p/drpl_…`', 'None', 'Public link page'],
  ], [
    ['Method', 'Đường dẫn', 'Xác thực', 'Công dụng'],
    ['POST', '`/v1/auth/token`', 'Client ID + secret', 'Lấy access token của client'],
    ['GET', '`/v1/datasets`', '`datasets:read`', 'Liệt kê dataset'],
    ['GET', '`/v1/datasets/{id}`', '`datasets:read`', 'Một dataset'],
    ['POST', '`/v1/query`', '`query`', 'Truy vấn tổng hợp'],
    ['GET', '`/v1/artifacts`', '`artifacts:read`', 'Liệt kê report, dashboard'],
    ['GET', '`/v1/artifacts/{id}`', '`artifacts:read`', 'Một report hoặc dashboard'],
    ['GET', '`/v1/artifacts/{id}/published`', '`artifacts:read`', 'Phiên bản publish hiện tại'],
    ['POST', '`/v1/artifacts/{id}/query`', '`artifacts:execute`', 'Dữ liệu của một component'],
    ['POST', '`/v1/artifacts/{id}/export`', '`export`', 'File PDF / XLSX'],
    ['POST', '`/v1/embed/tokens`', '`embed:issue` (+ read, execute, datasets:read)', 'Tạo embed token'],
    ['POST', '`/v1/public/session`', 'Không (secret của public link)', 'Trang public link sử dụng'],
    ['GET', '`/.well-known/jwks.json`', 'Không', 'Khóa công khai để kiểm tra chữ ký'],
    ['GET', '`/.well-known/openid-configuration`', 'Không', 'Metadata của issuer'],
    ['GET', '`/health`', 'Không', 'Tình trạng dịch vụ'],
    ['GET', '`/embed/{id}#token=…`', 'Embed token trong fragment', 'Trang báo cáo nhúng'],
    ['GET', '`/p/drpl_…`', 'Không', 'Trang public link'],
  ]);
  p('Studio and administration routes (`/v1/admin/*`, report authoring, sign-in for people) are not available to API clients and are not part of the partner contract. They are described in the OpenAPI reference.',
    'Các API của Studio và quản trị (`/v1/admin/*`, soạn báo cáo, đăng nhập của người dùng) không dành cho API client và không thuộc phạm vi cam kết với đối tác. Chi tiết có trong tài liệu OpenAPI.');

  // ─── Appendix B ───────────────────────────────────────────────────────────
  h1('Appendix B. Glossary (English – Vietnamese)', 'Phụ lục B. Thuật ngữ (Anh – Việt)');
  table([0.3, 0.7], [
    ['English', 'Vietnamese'],
    ['Workspace (tenant)', 'Không gian làm việc của một tổ chức khách hàng'],
    ['Dataset', 'Tập dữ liệu đã được chuẩn hóa và publish'],
    ['Dimension / Measure', 'Trường để nhóm / trường giá trị tổng hợp'],
    ['Aggregation', 'Phép tính tổng hợp (tổng, trung bình, đếm…)'],
    ['Report / Dashboard (artifact)', 'Báo cáo dạng trang / bảng điều khiển tương tác'],
    ['Publish / Published version', 'Phát hành / phiên bản đã phát hành'],
    ['API client', 'Danh tính hệ thống dùng để gọi API'],
    ['Scope / Grant', 'Phạm vi thao tác / quyền trên tài nguyên cụ thể'],
    ['Embed token', 'Token nhúng báo cáo'],
    ['Locked filter', 'Bộ lọc khóa'],
    ['Cross-filter', 'Lọc chéo giữa các biểu đồ'],
    ['Public link', 'Đường link công khai'],
    ['Correlation ID', 'Mã truy vết request'],
  ], [
    ['Tiếng Anh', 'Tiếng Việt'],
    ['Workspace (tenant)', 'Không gian làm việc của một tổ chức khách hàng'],
    ['Dataset', 'Tập dữ liệu đã được chuẩn hóa và publish'],
    ['Dimension / Measure', 'Trường để nhóm / trường giá trị tổng hợp'],
    ['Aggregation', 'Phép tính tổng hợp (tổng, trung bình, đếm…)'],
    ['Report / Dashboard (artifact)', 'Báo cáo dạng trang / bảng điều khiển tương tác'],
    ['Publish / Published version', 'Phát hành / phiên bản đã phát hành'],
    ['API client', 'Danh tính hệ thống dùng để gọi API'],
    ['Scope / Grant', 'Phạm vi thao tác / quyền trên tài nguyên cụ thể'],
    ['Embed token', 'Token nhúng báo cáo'],
    ['Locked filter', 'Bộ lọc khóa'],
    ['Cross-filter', 'Lọc chéo giữa các biểu đồ'],
    ['Public link', 'Đường link công khai'],
    ['Correlation ID', 'Mã truy vết request'],
  ]);

  return B;
}

module.exports = { build, meta };
