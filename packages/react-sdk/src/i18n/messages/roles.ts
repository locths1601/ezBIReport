import { defineMessages } from '../core';

/** ADR-031 preset roles, shared by People, Groups and other admin screens. Glossary: `src/i18n/GLOSSARY.md`. */
export const rolesMessages = defineMessages('roles', {
  'label.viewer': 'Viewer',
  'label.reportCreator': 'Report Creator',
  'label.dataEngineer': 'Data Engineer',
  'label.admin': 'Administrator',
  'hint.viewer': 'Opens the datasets, reports and dashboards granted to them.',
  'hint.reportCreator': 'Viewer, and creates reports and dashboards.',
  'hint.dataEngineer': 'Report Creator, and builds and publishes datasets on the data sources granted to them.',
  'hint.admin': 'Everything in this workspace: users, groups, API clients, public links and every data source. Data access still comes from grants.',
}, {
  'label.viewer': 'Người xem',
  'label.reportCreator': 'Người tạo báo cáo',
  'label.dataEngineer': 'Kỹ sư dữ liệu',
  'label.admin': 'Quản trị viên',
  'hint.viewer': 'Mở các dataset, báo cáo và dashboard được cấp quyền.',
  'hint.reportCreator': 'Như Người xem, và được tạo báo cáo, dashboard.',
  'hint.dataEngineer': 'Như Người tạo báo cáo, và được xây dựng, xuất bản dataset trên các nguồn dữ liệu được cấp quyền.',
  'hint.admin': 'Toàn quyền trong workspace này: người dùng, nhóm, API client, liên kết công khai và mọi nguồn dữ liệu. Quyền xem dữ liệu vẫn phải được cấp riêng.',
});
