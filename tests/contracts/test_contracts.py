"""Wire examples and hostile payloads; run python -m unittest discover -s tests/contracts -v."""
import copy
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, ValidationError
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = {p.stem.replace('.v1.schema', ''): json.loads(p.read_text(encoding='utf8')) for p in (ROOT / 'contracts').glob('*.schema.json')}
REGISTRY = Registry().with_resources((s['$id'], Resource.from_contents(s)) for s in SCHEMAS.values())


def validate(name, value):
    Draft202012Validator(SCHEMAS[name], registry=REGISTRY).validate(value)


class ContractTests(unittest.TestCase):
    def test_schemas_are_valid(self):
        self.assertEqual(76, len(SCHEMAS))
        for schema in SCHEMAS.values():
            with self.subTest(schema=schema['$id']):
                Draft202012Validator.check_schema(schema)

    def test_export_requires_a_supported_format_and_published_version(self):
        validate('export-artifact', {'format': 'pdf', 'expectedPublishedVersion': 1})
        validate('export-artifact', {'format': 'xlsx', 'expectedPublishedVersion': 2})
        for value in [
            {'format': 'docx', 'expectedPublishedVersion': 1},
            {'format': 'pdf', 'expectedPublishedVersion': 0},
            {'format': 'pdf'},
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'tenantId': 'tenant-b'},
        ]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                validate('export-artifact', value)

    def test_all_positive_examples(self):
        for p in (ROOT / 'examples').glob('*.json'):
            with self.subTest(example=p.name):
                name = 'artifact' if p.stem in ('report', 'report-v2', 'dashboard', 'dashboard-v2') else p.stem
                validate(name, json.loads(p.read_text(encoding='utf8')))

    def test_hr_sample_dashboard_fixture(self):
        # TC-HR-11: the seeded "Quản lý hồ sơ nhân sự" dashboard is a valid dashboard v2 artifact on hr.employees.
        dashboard = json.loads((ROOT / 'database' / 'samples' / 'hr' / 'hr-records-dashboard.json').read_text(encoding='utf8'))
        validate('artifact', dashboard)
        widgets = [w for page in dashboard['pages'] for w in page['widgets']]
        self.assertEqual((3, 18), (len(dashboard['pages']), len(widgets)))
        self.assertEqual({'hr.employees'}, {w['query']['datasetId'] for w in widgets})
        self.assertEqual(len(widgets), len({w['id'] for w in widgets}))
        expected = json.loads((ROOT / 'tests' / 'fixtures' / 'hr-expected.json').read_text(encoding='utf8'))
        self.assertEqual(expected['employees'], expected['active'] + expected['resigned'])
        self.assertEqual(expected['active'], sum(expected['activeByDepartment'].values()))
        self.assertEqual(expected['active'], sum(expected['activeByRecordStatus'].values()))

    def test_dashboard_v2_shape(self):
        v2 = json.loads((ROOT / 'examples' / 'dashboard-v2.json').read_text(encoding='utf8'))
        validate('artifact', v2)
        v1 = json.loads((ROOT / 'examples' / 'dashboard.json').read_text(encoding='utf8'))
        widget = v2['pages'][0]['widgets'][0]
        bad_cases = []
        for mutate in [
            lambda d: d['pages'][0]['widgets'][0].pop('encoding'),
            lambda d: d['pages'][0]['widgets'][0].__setitem__('type', 'map'),
            lambda d: d['pages'][0]['widgets'][0]['encoding'].__setitem__('legend', 'category'),
            lambda d: d['pages'][0]['widgets'][0].__setitem__('title', ''),
            lambda d: d['pages'].clear(),
            lambda d: d.__setitem__('widgets', [widget]),
            lambda d: d['pages'][0].__setitem__('tenantId', 'other'),
            lambda d: d['pages'][0]['widgets'][0]['options'].__setitem__('xAxisTitle', 'x' * 101),
        ]:
            bad = copy.deepcopy(v2)
            mutate(bad)
            bad_cases.append(bad)
        v1_with_v2_fields = copy.deepcopy(v1)
        v1_with_v2_fields['widgets'][0]['encoding'] = {'category': ['region']}
        bad_cases.append(v1_with_v2_fields)
        v1_with_v2_type = copy.deepcopy(v1)
        v1_with_v2_type['widgets'][0]['type'] = 'donut'
        bad_cases.append(v1_with_v2_type)
        for bad in bad_cases:
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                validate('artifact', bad)

    def test_identity_contracts(self):
        """ADR-026: sign-in and user administration carry no secrets back and accept no extra fields."""
        session = json.loads((ROOT / 'examples' / 'auth-session.json').read_text(encoding='utf8'))
        for bad in [
            {**session, 'refreshToken': 'x' * 43},
            {**session, 'user': {**session['user'], 'passwordHash': 'x'}},
            {**session, 'workspaces': [{**session['workspaces'][0], 'tenantId': 'bad tenant'}]},
        ]:
            with self.subTest(session=bad), self.assertRaises(ValidationError):
                validate('auth-session', bad)
        validate('auth-token', {'accessToken': 'e' * 40, 'tokenType': 'Bearer', 'expiresIn': 900, 'user': session['user'], 'workspace': session['workspaces'][0]})
        for bad in [{'loginName': 'a', 'password': ''}, {'loginName': 'analyst', 'password': 'x', 'tenantId': 'ezhr'}, {'loginName': 'analyst', 'password': 'p' * 129}]:
            with self.subTest(login=bad), self.assertRaises(ValidationError):
                validate('auth-login', bad)
        update = json.loads((ROOT / 'examples' / 'admin-update-user.json').read_text(encoding='utf8'))
        for bad in [
            {**update, 'password': 'x'},
            {**update, 'author': {**update['author'], 'superuser': True}},
            {**update, 'datasets': [{'datasetId': 'hr.turnover', 'canRead': True}]},
        ]:
            with self.subTest(update=bad), self.assertRaises(ValidationError):
                validate('admin-update-user', bad)
        for bad in [{'loginName': 'a b', 'displayName': 'X'}, {'loginName': 'ok.name', 'displayName': ''}, {'loginName': 'ok.name', 'displayName': 'X', 'tenantId': 'ezhr'}]:
            with self.subTest(create=bad), self.assertRaises(ValidationError):
                validate('admin-create-user', bad)

    def test_dashboard_export(self):
        """ADR-025: exports carry the viewer's parameters, cross-filter, page and, for dashboard PDF, JPEG snapshots."""
        jpeg = '/9j/' + 'A' * 200
        validate('export-artifact', {'format': 'xlsx', 'expectedPublishedVersion': 3, 'pageId': 'p1', 'parameters': [{'name': '@FromYear', 'value': '2025-01-01'}],
                                     'filters': [{'field': 'department', 'op': 'eq', 'value': 'Sales'}]})
        validate('export-artifact', {'format': 'pdf', 'expectedPublishedVersion': 3, 'snapshot': [{'image': jpeg, 'width': 1600, 'height': 1000}]})
        for bad in [
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'snapshot': []},
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'snapshot': [{'image': 'iVBORw0KGgo' + 'A' * 200, 'width': 10, 'height': 10}]},
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'snapshot': [{'image': jpeg, 'width': 7000, 'height': 10}]},
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'snapshot': [{'image': jpeg, 'width': 10, 'height': 10}] * 11},
            {'format': 'pdf', 'expectedPublishedVersion': 1, 'snapshot': [{'image': jpeg, 'width': 10, 'height': 10, 'url': 'http://x'}]},
            {'format': 'xlsx', 'expectedPublishedVersion': 1, 'pageId': '../x'},
            {'format': 'xlsx', 'expectedPublishedVersion': 1, 'parameters': [{'name': 'FromYear', 'value': '1'}]},
        ]:
            with self.subTest(export=bad), self.assertRaises(ValidationError):
                validate('export-artifact', bad)

    def test_api_client_contracts(self):
        """ADR-026 phase 2: API clients carry known scopes only; the secret appears only in the one-time responses."""
        create = json.loads((ROOT / 'examples' / 'admin-create-api-client.json').read_text(encoding='utf8'))
        update = json.loads((ROOT / 'examples' / 'admin-update-api-client.json').read_text(encoding='utf8'))
        validate('admin-create-api-client', create)
        validate('admin-update-api-client', update)
        client = {'id': 'drpc_' + '0' * 32, 'name': 'HR portal', 'enabled': True, 'expired': False, 'scopes': ['query'], 'expiresAt': None,
                  'createdAt': '2026-11-22T00:00:00Z', 'secretRotatedAt': '2026-11-22T00:00:00Z', 'lastUsedAt': None, 'datasets': update['datasets'], 'artifacts': []}
        validate('admin-api-client', client)
        validate('admin-created-api-client', {'client': client, 'clientSecret': 'drps_' + 'A' * 43})
        validate('oauth-token', {'access_token': 'e' * 40, 'token_type': 'Bearer', 'expires_in': 900, 'scope': 'datasets:read query'})
        validate('oauth-error', {'error': 'invalid_client', 'error_description': 'Client authentication failed.'})
        for bad in [{**client, 'clientSecret': 'drps_' + 'A' * 43}, {**client, 'secretHash': 'x'}, {**client, 'id': 'client:abc'}]:
            with self.subTest(client=bad), self.assertRaises(ValidationError):
                validate('admin-api-client', bad)
        for bad in [{**create, 'scopes': []}, {**create, 'scopes': ['admin']}, {**create, 'scopes': ['query', 'query']}, {**create, 'tenantId': 'ezhr'}]:
            with self.subTest(create=bad), self.assertRaises(ValidationError):
                validate('admin-create-api-client', bad)
        for bad in [{**update, 'author': {'manage': True}}, {**update, 'isAdmin': True}, {k: v for k, v in update.items() if k != 'datasets'}]:
            with self.subTest(update=bad), self.assertRaises(ValidationError):
                validate('admin-update-api-client', bad)
        for bad in [{'access_token': 'e' * 40, 'token_type': 'Bearer', 'expires_in': 900, 'scope': 'admin'},
                    {'access_token': 'e' * 40, 'token_type': 'Bearer', 'expires_in': 900, 'scope': 'query', 'refresh_token': 'x'}]:
            with self.subTest(token=bad), self.assertRaises(ValidationError):
                validate('oauth-token', bad)

    def test_embed_contracts(self):
        """ADR-028: embed tokens open one artifact; only eq/in locked filters; lifetime 5-720 minutes; no tenant input."""
        request = json.loads((ROOT / 'examples' / 'embed-token-request.json').read_text(encoding='utf8'))
        validate('embed-token-request', request)
        validate('embed-token-request', {'artifactId': 'a'})
        validate('embed-token-request', {'artifactId': 'a', 'lockedFilters': [{'field': 'department', 'op': 'in', 'value': ['A', 'B']}], 'lockedParameters': [{'name': '@Year', 'value': '2026'}], 'allowExport': False, 'lifetimeMinutes': 720})
        validate('oauth-token', {'access_token': 'e' * 40, 'token_type': 'Bearer', 'expires_in': 900, 'scope': 'artifacts:read embed:issue'})
        for bad in [{}, {**request, 'tenantId': 'ezhr'}, {**request, 'lifetimeMinutes': 4}, {**request, 'lifetimeMinutes': 721},
                    {**request, 'lockedFilters': [{'field': 'department', 'op': 'ne', 'value': 'A'}]},
                    {**request, 'lockedFilters': [{'field': 'department', 'op': 'eq'}]},
                    {**request, 'lockedFilters': [{'field': 'd', 'op': 'eq', 'value': 'A'}] * 11},
                    {**request, 'viewerLabel': 'x' * 101}, {**request, 'viewerLabel': 'a\nb'}, {**request, 'sql': 'select 1'}]:
            with self.subTest(request=bad), self.assertRaises(ValidationError):
                validate('embed-token-request', bad)
        response = json.loads((ROOT / 'examples' / 'embed-token-response.json').read_text(encoding='utf8'))
        for bad in [{**response, 'embedUrl': 'https://evil.example/embed/x'}, {**response, 'embedUrl': '/embed/x?token=y'}, {**response, 'tokenType': 'Basic'},
                    {k: v for k, v in response.items() if k != 'allowExport'}, {**response, 'clientSecret': 'drps_x'}]:
            with self.subTest(response=bad), self.assertRaises(ValidationError):
                validate('embed-token-response', bad)
        settings = json.loads((ROOT / 'examples' / 'embed-settings.json').read_text(encoding='utf8'))
        for bad in [{**settings, 'allowedOrigins': ['https://a.example/path']}, {**settings, 'allowedOrigins': ['ftp://a.example']}, {**settings, 'allowedOrigins': ['*']}]:
            with self.subTest(settings=bad), self.assertRaises(ValidationError):
                validate('embed-settings', bad)

    def test_public_link_contracts(self):
        """ADR-029: the URL secret appears only in the one-time creation response and the anonymous session request."""
        create = json.loads((ROOT / 'examples' / 'admin-create-public-link.json').read_text(encoding='utf8'))
        validate('admin-create-public-link', create)
        validate('admin-create-public-link', {'artifactId': 'a'})
        link = {'id': 'pl_' + '0' * 32, 'title': 'Turnover', 'artifactId': 'a-' + '0' * 32, 'allowExport': False, 'lockedFilterCount': 0,
                'createdAt': '2026-11-26T00:00:00Z', 'expiresAt': None, 'revokedAt': None, 'state': 'active'}
        validate('admin-public-link', link)
        validate('admin-created-public-link', {'link': link, 'url': '/p/drpl_' + 'A' * 43})
        validate('public-session-request', {'secret': 'drpl_' + 'A' * 43})
        validate('public-session', {'embedToken': 'e' * 40, 'tokenType': 'Bearer', 'expiresAt': '2026-11-26T00:15:00Z', 'artifactId': 'a', 'title': 'Turnover'})
        for bad in [{**link, 'secret': 'drpl_x'}, {**link, 'secretHash': 'x'}, {**link, 'state': 'deleted'}, {**link, 'id': 'client:abc'}]:
            with self.subTest(link=bad), self.assertRaises(ValidationError):
                validate('admin-public-link', bad)
        for bad in [{**create, 'tenantId': 'ezhr'}, {**create, 'title': 'a\nb'}, {**create, 'lockedFilters': [{'field': 'd', 'op': 'ne', 'value': 'A'}]}, {}]:
            with self.subTest(create=bad), self.assertRaises(ValidationError):
                validate('admin-create-public-link', bad)
        for bad in [{'secret': 'x'}, {'secret': 'drps_' + 'A' * 43}, {'secret': 'drpl_' + 'A' * 43, 'artifactId': 'a'}]:
            with self.subTest(session=bad), self.assertRaises(ValidationError):
                validate('public-session-request', bad)
        for bad in [{'link': link, 'url': 'https://evil.example/p/drpl_' + 'A' * 43}, {'link': link}]:
            with self.subTest(created=bad), self.assertRaises(ValidationError):
                validate('admin-created-public-link', bad)

    def test_procedure_result_cache(self):
        """ADR-037: a design query may ask for the procedure result cache; a cached result says when the procedure ran."""
        query = json.loads((ROOT / 'examples' / 'query.json').read_text(encoding='utf8'))
        result = json.loads((ROOT / 'examples' / 'query-result.json').read_text(encoding='utf8'))
        for mode in ['use', 'refresh']:
            validate('query', {**query, 'sourceCache': mode})
        validate('query-result', {**result, 'dataAsOf': '2026-12-04T03:32:00+00:00'})
        validate('query-result', {**result, 'dataAsOf': '2026-12-04T03:32:00.123Z'})
        for bad in [{**query, 'sourceCache': 'live'}, {**query, 'sourceCache': 'USE'}, {**query, 'sourceCache': True}, {**query, 'sourceCache': None}]:
            with self.subTest(query=bad), self.assertRaises(ValidationError):
                validate('query', bad)
        for bad in [{**result, 'dataAsOf': 1733283120}, {**result, 'dataAsOf': None}, {**result, 'dataAsOf': 'x' * 41}, {**result, 'cachedTable': 't_' + '0' * 32}]:
            with self.subTest(result=bad), self.assertRaises(ValidationError):
                validate('query-result', bad)

    def test_runtime_parameters(self):
        """ADR-024: viewer-chosen procedure parameter values and the dataset parameters that allow them."""
        query = json.loads((ROOT / 'examples' / 'query.json').read_text(encoding='utf8'))
        validate('query', {**query, 'parameters': [{'name': '@FromYear', 'value': '2025-01-01'}, {'name': '@ToYear', 'value': '2026-12-31'}]})
        validate('execute-artifact', {'componentId': 'w', 'expectedPublishedVersion': 1, 'parameters': [{'name': '@FromYear', 'value': '2025-01-01'}]})
        dataset = json.loads((ROOT / 'examples' / 'dataset.json').read_text(encoding='utf8'))
        validate('dataset', {**dataset, 'parameters': [{'name': '@FromYear', 'label': 'Từ năm', 'dataType': 'date', 'defaultValue': '2025-01-01'}]})
        for bad in [
            {**query, 'parameters': [{'name': 'FromYear', 'value': '1'}]},
            {**query, 'parameters': [{'name': '@FromYear', 'value': 'a\nb'}]},
            {**query, 'parameters': [{'name': '@FromYear', 'value': 1}]},
            {**query, 'parameters': [{'name': '@FromYear', 'value': '1', 'sql': 'x'}]},
            {**query, 'parameters': [{'name': f'@p{i}', 'value': '1'} for i in range(21)]},
        ]:
            with self.subTest(query=bad), self.assertRaises(ValidationError):
                validate('query', bad)
        for bad in [
            {**dataset, 'parameters': [{'name': '@FromYear', 'label': '', 'dataType': 'date', 'defaultValue': '2025-01-01'}]},
            {**dataset, 'parameters': [{'name': '@FromYear', 'label': 'x', 'dataType': 'datetime', 'defaultValue': '2025-01-01'}]},
        ]:
            with self.subTest(dataset=bad), self.assertRaises(ValidationError):
                validate('dataset', bad)

    def test_analysis_properties(self):
        query = json.loads((ROOT / 'examples' / 'query.json').read_text(encoding='utf8'))
        good = copy.deepcopy(query)
        good['timeGrains'] = {'orderDate': 'quarter'}
        good['topN'] = {'by': 'totalRevenue', 'n': 10, 'direction': 'bottom'}
        good['measures'].append({'field': 'region', 'aggregation': 'countDistinct', 'alias': 'regions'})
        validate('query', good)
        validate('execute-artifact', {'componentId': 'w', 'expectedPublishedVersion': 1, 'drill': {'path': ['2026-04-01', 'North']}})
        for bad_query in [
            {**query, 'timeGrains': {'orderDate': 'decade'}},
            {**query, 'topN': {'by': 'totalRevenue', 'n': 0, 'direction': 'top'}},
            {**query, 'topN': {'by': 'totalRevenue', 'n': 5}},
            {**query, 'topN': {'by': 'totalRevenue', 'n': 5, 'direction': 'top', 'sql': 'x'}},
        ]:
            with self.subTest(query=bad_query), self.assertRaises(ValidationError):
                validate('query', bad_query)
        for bad_execute in [
            {'componentId': 'w', 'expectedPublishedVersion': 1, 'drill': {'path': []}},
            {'componentId': 'w', 'expectedPublishedVersion': 1, 'drill': {'path': ['a', 'b', 'c', 'd']}},
            {'componentId': 'w', 'expectedPublishedVersion': 1, 'drill': {'path': ['a'], 'field': 'secret'}},
        ]:
            with self.subTest(execute=bad_execute), self.assertRaises(ValidationError):
                validate('execute-artifact', bad_execute)
        v2 = json.loads((ROOT / 'examples' / 'dashboard-v2.json').read_text(encoding='utf8'))
        bad = copy.deepcopy(v2)
        bad['pages'][0]['widgets'][3]['encoding']['drillLevels'] = [{'field': 'orderDate'}]
        with self.assertRaises(ValidationError):
            validate('artifact', bad)

    def test_attacks_fail(self):
        for p in (ROOT / 'examples' / 'attacks').glob('*.json'):
            with self.subTest(example=p.name):
                self.assertTrue(list(Draft202012Validator(SCHEMAS['query'], registry=REGISTRY).iter_errors(json.loads(p.read_text(encoding='utf8')))))

    def test_source_binding_not_public(self):
        dataset = json.loads((ROOT / 'examples' / 'dataset.json').read_text())
        for field, value in [('source', {'alias': 'internal'}), ('accessPolicy', {}), ('connectionString', 'secret')]:
            with self.subTest(field=field):
                bad = {**dataset, field: value}
                self.assertTrue(list(Draft202012Validator(SCHEMAS['dataset'], registry=REGISTRY).iter_errors(bad)))
        dataset['fields'][0]['column'] = 'InternalRegion'
        self.assertTrue(list(Draft202012Validator(SCHEMAS['dataset'], registry=REGISTRY).iter_errors(dataset)))

    def test_wrong_union_and_unknown_nested_properties(self):
        report = json.loads((ROOT / 'examples' / 'report.json').read_text())
        bad = copy.deepcopy(report)
        bad['widgets'] = []
        self.assertTrue(list(Draft202012Validator(SCHEMAS['artifact'], registry=REGISTRY).iter_errors(bad)))

    def test_report_v2_accepts_page_grouping_and_currency_format(self):
        report = json.loads((ROOT / 'examples' / 'report-v2.json').read_text())
        validate('artifact', report)

    def test_report_v2_page_sizes(self):
        # ADR-036: preset paper sizes, and a custom size that must carry its dimensions.
        report = json.loads((ROOT / 'examples' / 'report-v2.json').read_text())
        validator = Draft202012Validator(SCHEMAS['artifact'], registry=REGISTRY)
        for size in ('A3', 'A4', 'A5', 'Letter', 'Legal'):
            with self.subTest(size=size):
                good = copy.deepcopy(report)
                good['page']['size'] = size
                self.assertFalse(list(validator.iter_errors(good)))
        custom = copy.deepcopy(report)
        custom['page'].update(size='custom', widthMm=200, heightMm=300)
        self.assertFalse(list(validator.iter_errors(custom)))
        bad_pages = [
            {'size': 'B5'},
            {'size': 'custom'},
            {'size': 'custom', 'widthMm': 200},
            {'size': 'custom', 'widthMm': 99, 'heightMm': 300},
            {'size': 'custom', 'widthMm': 200, 'heightMm': 601},
            {'size': 'custom', 'widthMm': 200.5, 'heightMm': 300},
            {'size': 'A4', 'widthMm': 210, 'heightMm': 297},
            {'size': 'Letter', 'heightMm': 279},
        ]
        for patch in bad_pages:
            with self.subTest(page=patch):
                bad = copy.deepcopy(report)
                bad['page'].update(patch)
                self.assertTrue(list(validator.iter_errors(bad)))
        v1 = json.loads((ROOT / 'examples' / 'report.json').read_text())
        v1['page']['size'] = 'Letter'
        self.assertTrue(list(validator.iter_errors(v1)), 'report v1 stays A4 only')

    def test_report_v2_rejects_invalid_page_grouping_and_currency(self):
        report = json.loads((ROOT / 'examples' / 'report-v2.json').read_text())
        cases = []
        bad = copy.deepcopy(report)
        bad['page']['marginsMm']['topMm'] = 4
        cases.append(bad)
        bad = copy.deepcopy(report)
        bad['grouping']['showSubtotals'] = False
        bad['grouping']['showGrandTotal'] = False
        cases.append(bad)
        bad = copy.deepcopy(report)
        bad['formats'][0]['currencyCode'] = 'XYZ'
        cases.append(bad)
        bad = copy.deepcopy(report)
        bad['formats'][0]['columnId'] = 'not-valid!'
        cases.append(bad)
        for payload in cases:
            with self.subTest(payload=payload):
                self.assertTrue(list(Draft202012Validator(SCHEMAS['artifact'], registry=REGISTRY).iter_errors(payload)))
        bad = copy.deepcopy(report)
        bad['components'][0]['query']['tenantId'] = 'other'
        self.assertTrue(list(Draft202012Validator(SCHEMAS['artifact'], registry=REGISTRY).iter_errors(bad)))

    def test_filter_value_shape(self):
        query = json.loads((ROOT / 'examples' / 'query.json').read_text())
        for filter_ in [{'field': 'region', 'op': 'in', 'value': []}, {'field': 'region', 'op': 'eq'}, {'field': 'region', 'op': 'isNull', 'value': 'North'}]:
            with self.subTest(filter=filter_):
                self.assertTrue(list(Draft202012Validator(SCHEMAS['query'], registry=REGISTRY).iter_errors({**query, 'filters': [filter_]})))

    def test_openapi_schema_references_exist(self):
        document = json.loads((ROOT / 'contracts' / 'openapi.v1.yaml').read_text())
        def walk(value):
            if isinstance(value, dict):
                if '$ref' in value:
                    self.assertTrue((ROOT / 'contracts' / value['$ref']).is_file(), value['$ref'])
                for child in value.values():
                    walk(child)
            elif isinstance(value, list):
                for child in value:
                    walk(child)
        walk(document)
        self.assertEqual('3.1.0', document['openapi'])

    def test_published_execution_requires_publication_precondition(self):
        validator = Draft202012Validator(SCHEMAS['execute-artifact'], registry=REGISTRY)
        for payload in [
            {'componentId': 'table-1'},
            {'componentId': 'table-1', 'expectedPublishedVersion': 0},
            {'componentId': 'table-1', 'expectedPublishedVersion': 1.5},
            {'componentId': 'table-1', 'expectedPublishedVersion': 1, 'filters': [{'field': 'region', 'op': 'bad-op'}]},
            {'componentId': 'table-1', 'expectedPublishedVersion': 1, 'extra': 'forbidden'},
        ]:
            with self.subTest(payload=payload):
                self.assertTrue(list(validator.iter_errors(payload)))
        validate('execute-artifact', {'componentId': 'table-1', 'expectedPublishedVersion': 1})
        validate('execute-artifact', {
            'componentId': 'table-1',
            'expectedPublishedVersion': 1,
            'filters': [{'field': 'region', 'op': 'eq', 'value': 'North'}],
        })


if __name__ == '__main__':
    unittest.main()


class DeleteDependantsTests(unittest.TestCase):
    """ADR-034: what a permanent delete would take with it. Names and counts only, never data."""

    def test_accepts_an_empty_and_a_populated_dependency_list(self):
        validate('delete-dependants', {'artifacts': [], 'publicLinkCount': 0, 'publishedArtifactCount': 0})
        validate('delete-dependants', {
            'artifacts': [
                {'id': 'a1', 'name': 'Turnover', 'kind': 'report', 'published': True},
                {'id': 'a2', 'name': 'Turnover board', 'kind': 'dashboard', 'published': False},
            ],
            'publicLinkCount': 2,
            'publishedArtifactCount': 1,
        })

    def test_rejects_unknown_fields_missing_counts_and_bad_kinds(self):
        for value in [
            {'artifacts': [], 'publicLinkCount': 0, 'publishedArtifactCount': 0, 'rows': []},
            {'artifacts': [], 'publicLinkCount': 0},
            {'artifacts': [], 'publicLinkCount': -1, 'publishedArtifactCount': 0},
            {'artifacts': [{'id': 'a1', 'name': 'X', 'kind': 'dataset', 'published': False}], 'publicLinkCount': 0, 'publishedArtifactCount': 0},
            {'artifacts': [{'id': 'a1', 'name': 'X', 'kind': 'report'}], 'publicLinkCount': 0, 'publishedArtifactCount': 0},
        ]:
            with self.subTest(value=value), self.assertRaises(ValidationError):
                validate('delete-dependants', value)
