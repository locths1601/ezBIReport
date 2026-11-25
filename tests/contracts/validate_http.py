"""Validate real development API responses against the checked-in wire schemas.

Requires an explicitly running Demo API. Creates two disposable in-memory artifacts;
does not start services, access tenant databases, or accept production endpoints.
"""
import argparse
import copy
import json
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

from jsonschema import Draft202012Validator

from test_contracts import REGISTRY, ROOT, SCHEMAS


class ParityFailure(Exception):
    pass


class HttpParity:
    def __init__(self, base_url):
        parsed = urlparse(base_url)
        if (parsed.scheme != 'http' or parsed.hostname not in ('localhost', '127.0.0.1', '::1')
                or parsed.username or parsed.password or parsed.query or parsed.fragment
                or parsed.path not in ('', '/')):
            raise ParityFailure('Only an HTTP loopback Demo API origin is permitted.')
        self.base_url = base_url.rstrip('/')
        self.checks = 0

    def require(self, condition, description):
        if not condition:
            raise ParityFailure(description)
        self.checks += 1

    def schema(self, name, payload):
        errors = list(Draft202012Validator(SCHEMAS[name], registry=REGISTRY).iter_errors(payload))
        self.require(not errors, f'Response does not match {name} schema.')

    def request(self, method, path, expected_status, schema=None, body=None, authenticated=True, headers=None):
        request_headers = {'Accept': 'application/json'}
        if authenticated:
            request_headers['Authorization'] = 'Bearer drp-demo'
        if headers:
            request_headers.update(headers)
        data = None
        if body is not None:
            data = json.dumps(body).encode('utf8')
            request_headers['Content-Type'] = 'application/json'
        request = Request(self.base_url + path, data=data, headers=request_headers, method=method)
        try:
            with urlopen(request, timeout=15) as response:
                status, content_type, raw = response.status, response.headers.get_content_type(), response.read(1_000_001)
        except HTTPError as response:
            status, content_type, raw = response.code, response.headers.get_content_type(), response.read(1_000_001)
        except (URLError, TimeoutError) as error:
            raise ParityFailure('Demo API unavailable; start it before running HTTP parity.') from error
        self.require(status == expected_status, f'{method} {path}: expected HTTP {expected_status}, received {status}.')
        self.require(content_type == 'application/json', f'{method} {path}: expected JSON content type.')
        self.require(len(raw) <= 1_000_000, 'Response exceeded HTTP parity safety limit.')
        try:
            payload = json.loads(raw)
        except (ValueError, UnicodeError) as error:
            raise ParityFailure(f'{method} {path}: invalid JSON response.') from error
        if schema:
            self.schema(schema, payload)
        return payload

    def array(self, path, item_schema):
        payload = self.request('GET', path, 200)
        self.require(isinstance(payload, list), f'{path}: expected array response.')
        for item in payload:
            self.schema(item_schema, item)
        return payload

    def run(self):
        health = self.request('GET', '/health', 200, authenticated=False)
        self.require(isinstance(health, dict) and health.get('mode') == 'development-fixtures',
                     'Refusing mutations: API does not identify itself as development fixtures.')
        catalog = self.array('/v1/datasets', 'dataset')
        self.require(any(d['id'] == 'sales.orders' for d in catalog), 'Expected approved sample dataset is unavailable.')
        self.require(all(d['id'] != 'sales.private' for d in catalog), 'Tenant B dataset appeared in tenant A catalog.')
        dataset = self.request('GET', '/v1/datasets/sales.orders', 200, 'dataset')
        self.require(not any(key in dataset for key in ('source', 'connectionString', 'accessPolicy', 'tenantId')),
                     'Internal source/context fields leaked into public catalog.')
        self.require(all('column' not in field for field in dataset['fields']), 'Physical column binding leaked.')
        query = json.loads((ROOT / 'examples' / 'query.json').read_text())
        result = self.request('POST', '/v1/query', 200, 'query-result', query)
        self.require(sum(row['totalRevenue'] for row in result['rows']) == 500, 'Sample query total is incorrect.')
        self.array('/v1/artifacts', 'artifact-response')

        report = json.loads((ROOT / 'examples' / 'report.json').read_text())
        draft = self.request('POST', '/v1/artifacts', 201, 'artifact-response', {'definition': report})
        self.require(draft['status'] == 'draft' and draft['publishedVersion'] is None, 'Create did not return a draft.')
        artifact_path = '/v1/artifacts/' + quote(draft['id'], safe='')
        fetched = self.request('GET', artifact_path, 200, 'artifact-response')
        self.require(fetched == draft, 'Draft GET differs from create response.')
        revised = copy.deepcopy(report)
        revised['name'] = 'HTTP contract parity report'
        saved = self.request('PUT', artifact_path, 200, 'artifact-response', {'expectedRevision': draft['revision'], 'definition': revised})
        self.require(saved['revision'] == draft['revision'] + 1 and saved['definition'] == revised, 'Save did not persist exact definition/revision.')
        self.request('PUT', artifact_path, 409, 'error', {'expectedRevision': draft['revision'], 'definition': revised})
        listed = self.array('/v1/artifacts', 'artifact-response')
        self.require(any(a['id'] == saved['id'] and a['definition'] == revised for a in listed), 'Saved artifact missing from list.')
        published = self.request('POST', artifact_path + '/publish', 200, 'artifact-response', {'expectedRevision': saved['revision']})
        self.require(published['status'] == 'published' and published['publishedVersion'] == 1, 'Publish metadata is incorrect.')
        immutable = self.request('GET', artifact_path + '/published', 200, 'artifact-response')
        self.require(immutable == published, 'Published GET differs from publication response.')
        execution = {'componentId': report['components'][0]['id'], 'expectedPublishedVersion': 1}
        published_result = self.request('POST', artifact_path + '/query', 200, 'query-result', execution)
        self.require(published_result == result, 'Published component result differs from draft preview.')
        second = self.request('POST', artifact_path + '/publish', 200, 'artifact-response', {'expectedRevision': published['revision']})
        self.require(second['publishedVersion'] == 2, 'Republish did not increment publication version.')
        conflict = self.request('POST', artifact_path + '/query', 409, 'error', execution)
        self.require(conflict['code'] == 'publication_conflict', 'Publication precondition returned unexpected error code.')
        execution['expectedPublishedVersion'] = 2
        self.request('POST', artifact_path + '/query', 200, 'query-result', execution)
        self.request('POST', artifact_path + '/query', 400, 'error', {'componentId': execution['componentId']})

        dashboard = json.loads((ROOT / 'examples' / 'dashboard.json').read_text())
        created_dashboard = self.request('POST', '/v1/artifacts', 201, 'artifact-response', {'definition': dashboard})
        self.require(created_dashboard['definition'] == dashboard, 'Dashboard definition roundtrip differs.')
        for attack in sorted((ROOT / 'examples' / 'attacks').glob('*.json')):
            self.request('POST', '/v1/query', 400, 'error', json.loads(attack.read_text()))
        self.request('GET', '/v1/datasets', 401, 'error', authenticated=False)
        self.request('GET', '/v1/datasets/sales.private', 404, 'error')
        self.request('GET', '/v1/artifacts/tenant-b-report', 404, 'error')
        self.request('GET', '/v1/datasets', 400, 'error', headers={'X-Tenant-Id': 'tenant-b'})

        # ADR-021: data source catalog (read-only fixtures in the demo).
        sources = self.array('/v1/admin/sources', 'admin-data-source-summary')
        self.require([s['alias'] for s in sources] == ['development-fixtures', 'hr-records'], 'Demo source catalog is not the sales and HR fixture sources.')
        details = self.request('GET', '/v1/admin/sources/development-fixtures', 200, 'admin-data-source-details')
        self.require(all(d['datasetId'] != 'sales.private' for v in details['views'] for d in v['datasets']), 'Tenant B dataset appeared in tenant A source.')
        self.request('POST', '/v1/admin/sources/development-fixtures/test', 200, 'admin-data-source-test')
        self.request('GET', '/v1/admin/sources/unknown', 404, 'error')
        self.request('POST', '/v1/admin/sources', 501, 'error', json.loads((ROOT / 'examples' / 'admin-register-data-source.json').read_text()))
        self.request('POST', '/v1/admin/sources', 400, 'error', {'alias': 'x', 'secretReference': 'env:DRP_SOURCE_X', 'connectionString': 'Server=evil'})
        self.request('GET', '/v1/admin/source-secrets', 501, 'error')
        print(f'PASS: {self.checks} real HTTP status/schema/behavior parity checks; development fixtures only.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://127.0.0.1:5050', help='HTTP loopback Demo API origin')
    arguments = parser.parse_args()
    try:
        HttpParity(arguments.base_url).run()
    except (ParityFailure, ValueError, KeyError, TypeError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
