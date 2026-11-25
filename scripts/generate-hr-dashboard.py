"""Builds the sample "Quản lý hồ sơ nhân sự" dashboard (dashboard v2, ADR-018/019) on dataset hr.employees.

    python scripts/generate-hr-dashboard.py

Writes backend/Reporting.Infrastructure/Fixtures/hr-records-dashboard.json, which the Development demo
publishes at startup and the contract tests validate against artifact.v1.schema.json.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATASET = 'hr.employees'
ACTIVE = {'field': 'employmentStatus', 'op': 'eq', 'value': 'Đang làm việc'}


def query(dimensions=(), measures=(), filters=(), sort=(), limit=500, **extra):
    q = {'schemaVersion': 1, 'datasetId': DATASET, 'dimensions': list(dimensions),
         'measures': [{'field': f, 'aggregation': a, 'alias': alias} for f, a, alias in measures],
         'filters': list(filters), 'sort': [{'field': f, 'direction': d} for f, d in sort], 'limit': limit}
    q.update(extra)
    return q


def widget(id, type, title, q, encoding, layout, **options):
    w = {'id': id, 'type': type, 'title': title, 'query': q, 'encoding': encoding,
         'layout': dict(zip('xywh', layout))}
    if options:
        w['options'] = options
    return w


HEADCOUNT = ('headcount', 'sum', 'headcount')

overview = [
    widget('hr-key-figures', 'card', 'Chỉ số chính', query(measures=[HEADCOUNT, ('seniorityYears', 'avg', 'avgSeniority'), ('missingDocuments', 'sum', 'missingDocuments')], limit=1),
           {'values': ['headcount', 'avgSeniority', 'missingDocuments']}, (0, 0, 8, 2)),
    widget('hr-department-slicer', 'slicer', 'Phòng ban', query(['department'], sort=[('department', 'asc')]),
           {'category': ['department']}, (8, 0, 4, 4)),
    widget('hr-by-department', 'column', 'Nhân sự theo phòng ban', query(['department'], [HEADCOUNT], sort=[('headcount', 'desc')]),
           {'category': ['department'], 'values': ['headcount']}, (0, 2, 8, 4), showDataLabels=True, yAxisTitle='Số nhân sự', colorTheme='ocean'),
    widget('hr-gender', 'donut', 'Cơ cấu giới tính', query(['gender'], [HEADCOUNT]),
           {'category': ['gender'], 'values': ['headcount']}, (8, 4, 4, 4), showLegend=True, legendPosition='bottom', showDataLabels=False),
    widget('hr-contract-by-department', 'stackedColumn', 'Loại hợp đồng theo phòng ban', query(['department', 'contractType'], [HEADCOUNT]),
           {'category': ['department'], 'series': 'contractType', 'values': ['headcount']}, (0, 6, 8, 4), showLegend=True, legendPosition='top'),
    widget('hr-age-groups', 'bar', 'Nhóm tuổi', query(['ageGroup'], [HEADCOUNT], sort=[('ageGroup', 'asc')]),
           {'category': ['ageGroup'], 'values': ['headcount']}, (8, 8, 4, 4), showDataLabels=True),
]

records = [
    widget('hr-records-complete', 'kpi', 'Hồ sơ đầy đủ', query(measures=[HEADCOUNT], filters=[{'field': 'recordStatus', 'op': 'eq', 'value': 'Đầy đủ'}], limit=1),
           {'values': ['headcount']}, (0, 0, 4, 2)),
    widget('hr-records-missing', 'kpi', 'Hồ sơ thiếu giấy tờ', query(measures=[HEADCOUNT], filters=[{'field': 'recordStatus', 'op': 'eq', 'value': 'Thiếu giấy tờ'}], limit=1),
           {'values': ['headcount']}, (4, 0, 4, 2)),
    widget('hr-records-pending', 'kpi', 'Hồ sơ chờ duyệt', query(measures=[HEADCOUNT], filters=[{'field': 'recordStatus', 'op': 'eq', 'value': 'Chờ duyệt'}], limit=1),
           {'values': ['headcount']}, (8, 0, 4, 2)),
    widget('hr-record-status', 'pie', 'Tình trạng hồ sơ', query(['recordStatus'], [HEADCOUNT]),
           {'category': ['recordStatus'], 'values': ['headcount']}, (0, 2, 4, 4), showLegend=True, legendPosition='bottom', showDataLabels=False),
    widget('hr-record-status-by-department', 'stackedBar', 'Tình trạng hồ sơ theo phòng ban', query(['department', 'recordStatus'], [HEADCOUNT]),
           {'category': ['department'], 'series': 'recordStatus', 'values': ['headcount']}, (4, 2, 8, 4), showLegend=True, legendPosition='top'),
    widget('hr-missing-documents', 'table', 'Nhân sự cần bổ sung hồ sơ',
           query(['employeeId', 'department', 'jobLevel'], [('missingDocuments', 'sum', 'missingDocuments')],
                 filters=[{'field': 'missingDocuments', 'op': 'gt', 'value': 0}], sort=[('missingDocuments', 'desc'), ('employeeId', 'asc')]),
           {'category': ['employeeId', 'department', 'jobLevel'], 'values': ['missingDocuments']}, (0, 6, 12, 6)),
]

movement = [
    widget('hr-all-employees', 'kpi', 'Tổng hồ sơ (gồm đã nghỉ)', query(measures=[HEADCOUNT], limit=1), {'values': ['headcount']}, (0, 0, 4, 2)),
    widget('hr-resigned', 'kpi', 'Đã nghỉ việc', query(measures=[HEADCOUNT], filters=[{'field': 'employmentStatus', 'op': 'eq', 'value': 'Đã nghỉ việc'}], limit=1),
           {'values': ['headcount']}, (4, 0, 4, 2)),
    widget('hr-employment-status', 'donut', 'Trạng thái làm việc', query(['employmentStatus'], [HEADCOUNT]),
           {'category': ['employmentStatus'], 'values': ['headcount']}, (8, 0, 4, 4), showLegend=True, legendPosition='bottom', showDataLabels=False),
    widget('hr-hires-by-year', 'column', 'Tuyển mới theo năm', query(['hireDate'], [HEADCOUNT], sort=[('hireDate', 'asc')], timeGrains={'hireDate': 'year'}),
           {'category': ['hireDate'], 'values': ['headcount'], 'drillLevels': [{'field': 'hireDate', 'timeGrain': 'year'}, {'field': 'hireDate', 'timeGrain': 'month'}]},
           (0, 2, 8, 4), showDataLabels=True, yAxisTitle='Số nhân sự'),
    widget('hr-seniority-by-level', 'bar', 'Thâm niên trung bình theo cấp bậc (năm)', query(['jobLevel'], [('seniorityYears', 'avg', 'avgSeniority')], sort=[('avgSeniority', 'desc')]),
           {'category': ['jobLevel'], 'values': ['avgSeniority']}, (0, 6, 6, 4), showDataLabels=True),
    widget('hr-status-by-department', 'table', 'Nhân sự theo phòng ban và trạng thái', query(['department', 'employmentStatus'], [HEADCOUNT], sort=[('department', 'asc'), ('employmentStatus', 'asc')]),
           {'category': ['department', 'employmentStatus'], 'values': ['headcount']}, (6, 6, 6, 4)),
]

dashboard = {
    'schemaVersion': 2, 'kind': 'dashboard', 'name': 'Quản lý hồ sơ nhân sự',
    'pages': [
        {'id': 'hr-overview', 'name': 'Tổng quan nhân sự', 'widgets': overview, 'filters': [ACTIVE]},
        {'id': 'hr-records', 'name': 'Tình trạng hồ sơ', 'widgets': records, 'filters': [ACTIVE]},
        {'id': 'hr-movement', 'name': 'Biến động nhân sự', 'widgets': movement},
    ],
}
target = ROOT / 'backend/Reporting.Infrastructure/Fixtures/hr-records-dashboard.json'
target.write_text(json.dumps(dashboard, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
print(f'Wrote {target.relative_to(ROOT)} ({sum(len(p["widgets"]) for p in dashboard["pages"])} visuals)')
