import copy
import unittest
from jsonschema import Draft202012Validator
from test_contracts import REGISTRY, SCHEMAS, validate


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
                   'credential': 'configured', 'excelImportConfigured': False, 'approvedViewCount': 1, 'datasetCount': 2}
        validate('admin-data-source-summary', summary)
        validate('admin-data-source-summary', {**summary, 'kind': 'developmentFixture', 'credential': 'notRequired'})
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
                   'credential': 'configured', 'excelImportConfigured': False, 'approvedViewCount': 1, 'datasetCount': 0}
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
        validate('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': 'Sales'})
        for key in ('sql', 'definition', 'sourceAlias', 'tenantId'):
            self.reject('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': 'Sales', key: 'x'})
        self.reject('admin-register-view', {'schemaName': 'reporting', 'objectName': 'v_sales', 'name': ''})

if __name__ == '__main__':
    unittest.main()
