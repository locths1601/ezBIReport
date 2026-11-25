IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-023 amendment (2026-11-21): when SQL Server cannot describe a procedure's result (temporary
-- tables, dynamic SQL), approval runs it once inside a rolled-back transaction and stores the column
-- shape here. The shape is immutable once a published dataset uses the object.
ALTER TABLE drp.ApprovedViews ADD ProcedureResultJson nvarchar(max) NULL;
EXEC(N'ALTER TABLE drp.ApprovedViews ADD CONSTRAINT CK_ApprovedViews_ProcedureResult CHECK(
    ProcedureResultJson IS NULL OR (ObjectKind=N''Procedure'' AND ISJSON(ProcedureResultJson)=1))');
EXEC(N'ALTER TRIGGER drp.TR_ApprovedViews_ImmutableTarget ON drp.ApprovedViews AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.PublishedDatasetValidations v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.AppId=d.AppId AND i.ApprovedViewId=d.ApprovedViewId
 WHERE i.ApprovedViewId IS NULL OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName
    OR i.ObjectKind<>d.ObjectKind OR ISNULL(i.ProcedureParametersJson,N'''')<>ISNULL(d.ProcedureParametersJson,N'''')
    OR ISNULL(i.ProcedureResultJson,N'''')<>ISNULL(d.ProcedureResultJson,N''''))
 THROW 51006,''Published approval targets are immutable.'',1;
END');
