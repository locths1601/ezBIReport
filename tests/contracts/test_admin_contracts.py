import json
import copy
import unittest
from jsonschema import Draft202012Validator
from test_contracts import REGISTRY, ROOT, SCHEMAS, validate


class AdminContractTests(unittest.TestCase):
    def setUp(self):
        self.guid = '771fd594-30ba-45d2-b25f-f8b57c7d0cba'
        self.draft = {'datasetId': 'sales.curated', 'approvedViewId': self.guid,
                      'name': 'Curated sales', 'description': '', 'grain': '',
                      'fields': [{'sourceFieldId': 'c1', 'id': 'amount', 'label': 'Amount',
                                  'role': 'measure', 'allowedAggregations': ['sum'],
                                  'filterable': True, 'sortable': True}]}

    def reject(self, name, payload):
        self.assertTrue(list(Draft202012Validator(SCHEMAS[name], registry=REGISTRY).iter_errors(payload)))

    def test_positive_admin_wire(self):
        validate('admin-approved-view-summary', {'id': self.guid, 'name': 'Approved sales'})
        validate('admin-approved-view-details', {'id': self.guid, 'name': 'Approved sales', 'fields': [{'id': 'c1', 'label': 'Amount', 'dataType': 'decimal', 'nullable': True}]})
        validate('admin-draft-write', self.draft)
        validate('admin-create-draft', {'draft': self.draft})
        validate('admin-save-draft', {'expectedRevision': 1, 'draft': self.draft})
        for name in ('admin-validate-draft', 'admin-publish-draft'):
            validate(name, {'expectedRevision': 1})
        validate('admin-draft-response', {'id': self.guid, 'revision': 1, 'status': 'Draft', 'publishedVersion': None, 'draft': self.draft})

    def test_no_client_source_or_type_context(self):
        for key in ('sql', 'connectionString', 'tenantId', 'appId', 'sourceAlias', 'schemaName', 'objectName'):
            self.reject('admin-draft-write', {**self.draft, key: 'override'})
        for key in ('dataType', 'column', 'sql', 'nullable'):
            payload = copy.deepcopy(self.draft)
            payload['fields'][0][key] = 'override'
            self.reject('admin-draft-write', payload)

    def test_column_cap_is_200(self):
        def draft_fields(count):
            return [{**self.draft['fields'][0], 'sourceFieldId': f'c{i}', 'id': f'f{i}', 'label': f'Field {i}'} for i in range(1, count + 1)]
        def view_fields(count):
            return [{'id': f'c{i}', 'label': f'Field {i}', 'dataType': 'integer', 'nullable': True} for i in range(1, count + 1)]
        validate('admin-draft-write', {**self.draft, 'fields': draft_fields(200)})
        self.reject('admin-draft-write', {**self.draft, 'fields': draft_fields(201)})
        validate('admin-approved-view-details', {'id': self.guid, 'name': 'Wide', 'fields': view_fields(200)})
        self.reject('admin-approved-view-details', {'id': self.guid, 'name': 'Wide', 'fields': view_fields(201)})

    def test_incomplete_draft_is_saveable(self):
        validate('admin-draft-write', {**self.draft, 'name': '', 'grain': '', 'fields': []})
        for key in ('sourceFieldId', 'id', 'label'):
            payload = copy.deepcopy(self.draft)
            payload['fields'][0][key] = ''
            self.reject('admin-draft-write', payload)

    def test_required_revision_and_nonnull_fields(self):
        for name in ('admin-validate-draft', 'admin-publish-draft'):
            for payload in ({}, {'expectedRevision': 0}, {'expectedRevision': None}, {'expectedRevision': 1, 'tenantId': 'other'}):
                self.reject(name, payload)
        self.reject('admin-create-draft', {'draft': None})
        self.reject('admin-draft-write', {**self.draft, 'fields': [None]})
        self.reject('admin-draft-write', {**self.draft, 'approvedViewId': 'schema.view'})
        payload = copy.deepcopy(self.draft)
        payload['fields'][0]['sourceFieldId'] = 'RevenueColumn'
        self.reject('admin-draft-write', payload)


    def test_data_source_catalog_wire(self):
        summary = {'alias': 'sales-primary', 'kind': 'sqlServer', 'serverName': 'sql.internal', 'databaseName': 'SalesDW', 'enabled': True,
                   'credential': 'configured', 'excelImportConfigured': False, 'approvedViewCount': 1, 'datasetCount': 2,
                   'displayName': None, 'description': None, 'lastTest': None, 'yourAccess': 'all'}
        validate('admin-data-source-summary', summary)
        # The Development fixture kind and its credential state were removed with Demo mode.
        self.reject('admin-data-source-summary', {**summary, 'kind': 'developmentFixture'})
        self.reject('admin-data-source-summary', {**summary, 'credential': 'notRequired'})
        for key in ('secretReference', 'connectionString', 'password', 'tenantId'):
            self.reject('admin-data-source-summary', {**summary, key: 'leak'})
        self.reject('admin-data-source-summary', {**summary, 'credential': 'Password=secret'})
        validate('admin-data-source-details', {'source': summary, 'views': []})
        validate('admin-source-secret-reference', {'reference': 'env:DRP_SOURCE_SALES', 'kind': 'reader', 'inUse': False})
        validate('admin-source-secret-reference', {'reference': 'env:DRP_IMPORT_SALES', 'kind': 'import', 'inUse': True})
        self.reject('admin-source-secret-reference', {'reference': 'Server=x;Password=y', 'kind': 'reader', 'inUse': False})
        self.reject('admin-source-secret-reference', {'reference': 'env:DRP_SOURCE_SALES', 'kind': 'reader', 'inUse': False, 'value': 'Server=x'})
        validate('admin-data-source-test', {'status': 'healthy', 'checkedAt': '2026-11-19T10:00:00Z', 'message': 'Connected.'})
        self.reject('admin-data-source-test', {'status': 'error', 'checkedAt': '2026-11-19T10:00:00Z', 'message': 'x'})
        candidate = {'schemaName': 'reporting', 'objectName': 'v_sales', 'objectType': 'view', 'columnCount': 4, 'approved': False}
        validate('admin-view-candidate', candidate)
        self.reject('admin-view-candidate', {**candidate, 'definition': 'SELECT *'})

    def test_source_object_types(self):
        # ADR-023: views, tables and stored procedures; names, types and fixed parameter values only.
        candidate = {'schemaName': 'reporting', 'objectName': 'v_sales', 'objectType': 'view', 'columnCount': 4, 'approved': False}
        validate('admin-view-candidate', {**candidate, 'objectType': 'table'})
        procedure = {**candidate, 'objectType': 'procedure', 'parameters': [{'name': '@FromDate', 'dataType': 'date'}]}
        validate('admin-view-candidate', procedure)
        self.reject('admin-view-candidate', {k: v for k, v in candidate.items() if k != 'objectType'})
        for kind in ('function', 'View', 'sql'):
            self.reject('admin-view-candidate', {**candidate, 'objectType': kind})
        self.reject('admin-view-candidate', {**procedure, 'parameters': [{'name': '@x', 'dataType': 'xml'}]})
        self.reject('admin-view-candidate', {**procedure, 'parameters': [{'name': '@x', 'dataType': 'date', 'defaultValue': '1'}]})
        # The approval form searches one type by part of a name; nothing else may be sent.
        validate('admin-view-candidate-search', json.loads((ROOT / 'examples' / 'admin-view-candidate-search.json').read_text(encoding='utf8')))
        validate('admin-view-candidate-search', {'objectType': 'view'})
        self.reject('admin-view-candidate-search', {'search': 'x'})
        self.reject('admin-view-candidate-search', {'objectType': 'function'})
        self.reject('admin-view-candidate-search', {'objectType': 'view', 'search': 'x' * 129})
        self.reject('admin-view-candidate-search', {'objectType': 'view', 'tenantId': 'other'})
        register = {'schemaName': 'reporting', 'objectName': 'usp_sales', 'name': 'Sales', 'objectType': 'procedure', 'parameters': [{'name': '@Year', 'value': '2026'}]}
        validate('admin-register-view', register)
        validate('admin-register-view', {'schemaName': 'dbo', 'objectName': 'Orders', 'name': 'Orders', 'objectType': 'table'})
        for name in ('Year', '@1x', '@x;DROP', '@' + 'a' * 128, "@x'--"):
            self.reject('admin-register-view', {**register, 'parameters': [{'name': name, 'value': '1'}]})
        self.reject('admin-register-view', {**register, 'parameters': [{'name': '@Year', 'value': 2026}]})
        self.reject('admin-register-view', {**register, 'parameters': [{'name': '@Year', 'value': '1', 'sqlType': 'int'}]})
        self.reject('admin-register-view', {**register, 'parameters': [{'name': f'@p{i}', 'value': '1'} for i in range(21)]})
        self.reject('admin-register-view', {**register, 'objectType': 'function'})
        self.reject('admin-register-view', {**register, 'sql': 'EXEC dbo.usp_sales'})
        view = {'id': '771fd594-30ba-45d2-b25f-f8b57c7d0cba', 'name': 'Sales', 'schemaName': 'dbo', 'objectName': 'usp_sales', 'objectType': 'procedure', 'origin': 'view', 'datasets': []}
        summary = {'alias': 'sales-primary', 'kind': 'sqlServer', 'serverName': 'sql.internal', 'databaseName': 'SalesDW', 'enabled': True,
                   'credential': 'configured', 'excelImportConfigured': False, 'approvedViewCount': 1, 'datasetCount': 0,
                   'displayName': 'Sales', 'description': None, 'lastTest': {'status': 'healthy', 'testedAt': '2026-11-27T09:00:00Z'}, 'yourAccess': 'use'}
        validate('admin-data-source-details', {'source': summary, 'views': [view]})
        self.reject('admin-data-source-details', {'source': summary, 'views': [{k: v for k, v in view.items() if k != 'objectType'}]})
        self.reject('admin-data-source-details', {'source': summary, 'views': [{**view, 'parameters': [{'name': '@Year', 'value': '2026'}]}]})

    def test_data_source_registration_has_no_physical_or_secret_input(self):
        good = {'alias': 'sales-primary', 'secretReference': 'env:DRP_SOURCE_SALES'}
        validate('admin-register-data-source', good)
        validate('admin-register-data-source', {**good, 'importSecretReference': 'env:DRP_IMPORT_SALES'})
        validate('admin-register-data-source', {**good, 'importSecretReference': None})
        for key in ('connectionString', 'serverName', 'databaseName', 'password', 'userId', 'tenantId', 'appId'):
            self.reject('admin-register-data-source', {**good, key: 'Server=evil;Database=master'})
        for reference in ('Server=x;Database=y;Password=z', 'env:DRP_IMPORT_SALES', 'env:PATH', 'vault:sales', 'env:DRP_SOURCE_sales'):
            self.reject('admin-register-data-source', {**good, 'secretReference': reference})
        self.reject('admin-register-data-source', {**good, 'importSecretReference': 'env:DRP_SOURCE_SALES'})
        for alias in ('', ' sales', 'sales primary', 'a' * 65, '-sales', "sales';--"):
            self.reject('admin-register-data-source', {**good, 'alias': alias})
        validate('admin-update-data-source', {'enabled': False})
        self.reject('admin-update-data-source', {'enabled': 'yes'})
        self.reject('admin-update-data-source', {'enabled': True, 'serverName': 'x'})
        validate('admin-register-data-source', {**good, 'displayName': 'Sales warehouse', 'description': 'Finance views.'})
        self.reject('admin-register-data-source', {**good, 'displayName': 'x' * 101})

    def test_data_source_edit_access_and_activity(self):
        # ADR-031 / TASK-029: edits never carry a target; access names users and use|manage only.
        validate('admin-update-data-source', {'displayName': 'Sales', 'description': '', 'secretReference': 'env:DRP_SOURCE_SALES_2'})
        validate('admin-update-data-source', {'importSecretReference': 'env:DRP_IMPORT_SALES_2'})
        self.reject('admin-update-data-source', {})
        for key in ('alias', 'serverName', 'databaseName', 'connectionString', 'tenantId'):
            self.reject('admin-update-data-source', {'displayName': 'Sales', key: 'x'})
        for reference in ('Server=x;Password=y', 'env:DRP_IMPORT_SALES', 'env:PATH'):
            self.reject('admin-update-data-source', {'secretReference': reference})
        self.reject('admin-update-data-source', {'importSecretReference': 'env:DRP_SOURCE_SALES'})
        self.reject('admin-update-data-source', {'displayName': 'x' * 101})
        summary = {'alias': 'sales', 'kind': 'sqlServer', 'serverName': 'sql', 'databaseName': 'db', 'enabled': True, 'credential': 'configured',
                   'excelImportConfigured': False, 'approvedViewCount': 0, 'datasetCount': 0, 'displayName': None, 'description': None, 'lastTest': None, 'yourAccess': 'manage'}
        validate('admin-data-source-summary', summary)
        self.reject('admin-data-source-summary', {**summary, 'yourAccess': 'owner'})
        self.reject('admin-data-source-summary', {**summary, 'lastTest': {'status': 'healthy', 'testedAt': '2026-11-27T09:00:00Z', 'message': 'Password=x'}})
        self.reject('admin-data-source-summary', {k: v for k, v in summary.items() if k != 'yourAccess'})
        person = {'userId': '6f1d2c8e-3b4a-4c5d-9e6f-7a8b9c0d1e2f', 'loginName': 'lan', 'displayName': 'Lan'}
        validate('admin-data-source-access', {'grants': [{**person, 'access': 'use'}], 'allSources': [person], 'candidates': [], 'groups': []})
        self.reject('admin-data-source-access', {'grants': [{**person, 'access': 'owner'}], 'allSources': [], 'candidates': [], 'groups': []})
        self.reject('admin-data-source-access', {'grants': [{**person, 'access': 'use', 'email': 'x@y'}], 'allSources': [], 'candidates': [], 'groups': []})
        self.reject('admin-data-source-access', {'grants': [], 'allSources': [], 'candidates': [], 'groups': [{'groupId': person['userId'], 'name': 'HR', 'access': 'all'}]})
        validate('admin-data-source-access-write', {'grants': [{'userId': person['userId'], 'access': 'manage'}]})
        validate('admin-data-source-access-write', {'grants': []})
        self.reject('admin-data-source-access-write', {'grants': [{'userId': 'client:abc', 'access': 'use'}]})
        self.reject('admin-data-source-access-write', {'grants': [{'userId': person['userId'], 'access': 'use', 'tenantId': 't'}]})
        self.reject('admin-data-source-access-write', {'grants': [{'userId': person['userId'], 'access': 'use'}] * 2})
        self.reject('admin-data-source-access-write', {})
        entry = {'occurredAt': '2026-11-27T09:00:00Z', 'action': 'source.update', 'actor': 'Lan', 'detail': 'displayName'}
        validate('admin-data-source-activity', [entry, {**entry, 'actor': None, 'detail': None}])
        self.reject('admin-data-source-activity', [{**entry, 'action': 'DROP TABLE'}])
        self.reject('admin-data-source-activity', [{**entry, 'secretReference': 'env:DRP_SOURCE_X'}])
        validate('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': 'Sales'})
        for key in ('sql', 'definition', 'sourceAlias', 'tenantId'):
            self.reject('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': 'Sales', key: 'x'})
        self.reject('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': ''})

    def test_groups_and_roles(self):
        # ADR-031 / TASK-030: preset roles, groups of DRP users, effective access is read-only.
        group = json.loads((ROOT / 'examples' / 'admin-group.json').read_text(encoding='utf8'))
        write = json.loads((ROOT / 'examples' / 'admin-group-write.json').read_text(encoding='utf8'))
        for role in ('viewer', 'reportCreator', 'dataEngineer', 'admin'):
            validate('admin-group-write', {**write, 'role': role})
        for bad in [{**write, 'role': 'custom'}, {**write, 'role': 'superuser'}, {**write, 'name': ''}, {**write, 'name': 'x' * 101},
                    {**write, 'memberIds': ['client:abc']}, {**write, 'memberIds': [write['memberIds'][0]] * 2}, {**write, 'tenantId': 'other'},
                    {**write, 'sources': [{'alias': 'ezhr-prd', 'access': 'all'}]}, {k: v for k, v in write.items() if k != 'memberIds'}]:
            self.reject('admin-group-write', bad)
        self.reject('admin-group', {**group, 'members': [{**group['members'][0], 'passwordHash': 'x'}]})
        self.reject('admin-group', {k: v for k, v in group.items() if k != 'sources'})
        update = json.loads((ROOT / 'examples' / 'admin-update-user.json').read_text(encoding='utf8'))
        validate('admin-update-user', {k: v for k, v in update.items() if k != 'role'})
        self.reject('admin-update-user', {**update, 'role': 'custom'})
        self.reject('admin-update-user', {**update, 'effective': {}})
        rights = {'discover': False, 'manage': False, 'publish': False, 'manageSources': False}
        user = {'id': '6f1d2c8e-3b4a-4c5d-9e6f-7a8b9c0d1e2f', 'loginName': 'lan', 'displayName': 'Lan', 'email': None, 'enabled': True, 'locked': False,
                'mustChangePassword': False, 'lastSignInAt': None, 'isAdmin': False, 'canCreateReports': False, 'author': rights, 'datasets': [], 'artifacts': [],
                'role': 'custom', 'groups': [{'id': group['id'], 'name': 'HR analysts', 'role': 'reportCreator', 'enabled': True}],
                'effective': {'isAdmin': False, 'canCreateReports': True, 'author': rights, 'datasets': [{'datasetId': 'hr.turnover', 'canRead': True, 'canQuery': True}], 'artifacts': []},
                'accountShared': False}
        validate('admin-user', user)
        # ADR-032 D4: whether the account is shared is a required flag; which other workspace is never part of the item.
        validate('admin-user', {**user, 'accountShared': True})
        self.reject('admin-user', {k: v for k, v in user.items() if k != 'accountShared'})
        self.reject('admin-user', {**user, 'accountShared': True, 'otherWorkspaces': ['tenant-b']})
        self.reject('admin-user', {**user, 'role': 'owner'})
        self.reject('admin-user', {k: v for k, v in user.items() if k != 'effective'})
        self.reject('admin-user', {**user, 'effective': {**user['effective'], 'tenantId': 't'}})
        catalog = {'datasets': [], 'artifacts': [], 'sources': [{'alias': 'ezhr-prd', 'name': 'ezHR production'}]}
        validate('admin-access-catalog', catalog)
        self.reject('admin-access-catalog', {**catalog, 'sources': [{'alias': 'ezhr-prd', 'name': 'x', 'secretReference': 'env:DRP_SOURCE_X'}]})

    def test_platform_administration(self):
        # ADR-032 / TASK-032: platform contracts carry counts, never data; no tenant in the token; exact login names only.
        user = {'id': '6f1d2c8e-3b4a-4c5d-9e6f-7a8b9c0d1e2f', 'loginName': 'operator', 'displayName': 'Operator'}
        token = {'accessToken': 'eyJ.x.y', 'tokenType': 'Bearer', 'expiresIn': 900, 'user': user}
        validate('auth-platform-token', token)
        self.reject('auth-platform-token', {**token, 'workspace': {'tenantId': 'acme'}})
        self.reject('auth-platform-token', {**token, 'tenantId': 'acme'})
        workspace = json.loads((ROOT / 'examples' / 'platform-workspace.json').read_text(encoding='utf8'))
        listing = {'workspaces': [workspace], 'applications': [{'appId': 'studio', 'name': 'Reporting Studio'}], 'defaultAppId': 'studio', 'publicLinksAvailable': True}
        validate('platform-workspace-list', listing)
        validate('platform-workspace-list', {**listing, 'defaultAppId': None})
        self.reject('platform-workspace', {**workspace, 'datasets': ['hr.turnover']})
        self.reject('platform-workspace', {**workspace, 'counts': {**workspace['counts'], 'rows': 10}})
        self.reject('platform-workspace', {**workspace, 'tenantId': 'acme; DROP'})
        create = json.loads((ROOT / 'examples' / 'platform-create-workspace.json').read_text(encoding='utf8'))
        validate('platform-create-workspace', {**create, 'firstAdmin': {'loginName': 'existing.admin'}})
        self.reject('platform-create-workspace', {**create, 'firstAdmin': {**create['firstAdmin'], 'password': 'x'}})
        self.reject('platform-create-workspace', {**create, 'connectionString': 'Server=x'})
        self.reject('platform-create-workspace', {k: v for k, v in create.items() if k != 'firstAdmin'})
        admin = {'userId': user['id'], 'loginName': 'acme.admin', 'displayName': 'Acme Administrator', 'enabled': True, 'viaGroup': False}
        validate('platform-created-workspace', {'workspace': workspace, 'admin': admin, 'accountCreated': True, 'temporaryPassword': 'ABCD-2345-6789-WXYZ'})
        validate('platform-created-workspace', {'workspace': workspace, 'admin': admin, 'accountCreated': False, 'temporaryPassword': None})
        self.reject('platform-update-workspace', {'tenantName': 'Acme', 'enabled': True, 'publicLinksEnabled': True, 'tenantId': 'other'})
        self.reject('login-name-request', {'loginName': 'a%'})
        self.reject('login-name-request', {'loginName': 'acme.admin', 'tenantId': 'acme'})
        account = {'userId': user['id'], 'loginName': 'acme.admin', 'displayName': 'Acme Administrator', 'email': None, 'enabled': True, 'locked': False, 'workspaces': 2, 'isPlatformAdmin': False}
        validate('platform-account', account)
        self.reject('platform-account', {**account, 'workspaces': ['acme']})
        self.reject('platform-account', {**account, 'passwordHash': 'x'})
        self.reject('platform-update-account', {'enabled': False, 'isPlatformAdmin': True})
        session = json.loads((ROOT / 'examples' / 'auth-session.json').read_text(encoding='utf8'))
        self.reject('auth-session', {k: v for k, v in session.items() if k != 'isPlatformAdmin'})

if __name__ == '__main__':
    unittest.main()


class ApprovedViewManagementTests(unittest.TestCase):
    """ADR-035: rename an approved object, change a procedure's defaults while unused, and list what blocks removal."""

    def reject(self, name, payload):
        with self.assertRaises(Exception):
            validate(name, payload)

    def test_update_takes_a_name_and_optional_parameters_only(self):
        validate('admin-update-view', {'name': 'Turnover 2025-2026'})
        validate('admin-update-view', {'name': 'Turnover', 'parameters': [{'name': '@FromYear', 'value': '2025-01-01'}]})
        self.reject('admin-update-view', {})
        self.reject('admin-update-view', {'name': ''})
        # The target is not editable: schema, object and kind are not part of this request.
        self.reject('admin-update-view', {'name': 'X', 'schemaName': 'dbo'})
        self.reject('admin-update-view', {'name': 'X', 'objectName': 'Other'})
        self.reject('admin-update-view', {'name': 'X', 'parameters': [{'name': 'FromYear', 'value': '1'}]})

    def test_dependants_names_datasets_and_counts_snapshots(self):
        validate('admin-approved-view-dependants', {'datasets': [], 'excelSnapshotCount': 0})
        validate('admin-approved-view-dependants', {'datasets': [{'datasetId': 'hr.turnover', 'name': 'Turnover', 'published': True}], 'excelSnapshotCount': 2})
        self.reject('admin-approved-view-dependants', {'datasets': []})
        self.reject('admin-approved-view-dependants', {'datasets': [], 'excelSnapshotCount': -1})
        self.reject('admin-approved-view-dependants', {'datasets': [{'datasetId': 'x', 'name': 'X'}], 'excelSnapshotCount': 0})
        self.reject('admin-approved-view-dependants', {'datasets': [], 'excelSnapshotCount': 0, 'rows': []})
