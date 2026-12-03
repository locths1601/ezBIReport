IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-035 / TASK-035: remove an approved source object that no dataset uses.
-- ADR-035 D1: rename an approved object, and change a procedure's defaults while unused.
-- DELETE: an object that is in use is refused by the server before any statement runs, and
-- TR_ApprovedViews_ImmutableTarget and TR_ExcelImportSnapshots_ApprovedViewTarget still refuse it in the database,
-- so no child row is ever deleted.
GRANT DELETE ON OBJECT::drp.ApprovedViews TO drp_dataset_author;
-- UPDATE is granted on these three columns only. The target of an approval (SourceAlias, SchemaName, ObjectName,
-- ObjectKind) and IsEnabled stay without UPDATE, so retargeting an approval is impossible at the permission level,
-- not just in the code. The immutability trigger still freezes the parameters of an object behind a published dataset.
GRANT UPDATE ON OBJECT::drp.ApprovedViews (Name, ProcedureParametersJson, ProcedureResultJson) TO drp_dataset_author;
