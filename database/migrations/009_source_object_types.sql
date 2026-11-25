IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-023: an approved source object can be a view, a table or a stored procedure.
-- Procedure parameters get fixed values at approval. Both columns are immutable once a
-- published dataset uses the object.
ALTER TABLE drp.ApprovedViews ADD
    ObjectKind nvarchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT DF_ApprovedViews_ObjectKind DEFAULT N'View',
    ProcedureParametersJson nvarchar(4000) NULL;
EXEC(N'ALTER TABLE drp.ApprovedViews ADD CONSTRAINT CK_ApprovedViews_ObjectKind CHECK(
    ObjectKind IN(N''View'',N''Table'',N''Procedure'')
    AND (ObjectKind=N''Procedure'' OR ProcedureParametersJson IS NULL)
    AND (ProcedureParametersJson IS NULL OR ISJSON(ProcedureParametersJson)=1))');
EXEC(N'ALTER TRIGGER drp.TR_ApprovedViews_ImmutableTarget ON drp.ApprovedViews AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.PublishedDatasetValidations v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.AppId=d.AppId AND i.ApprovedViewId=d.ApprovedViewId
 WHERE i.ApprovedViewId IS NULL OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName
    OR i.ObjectKind<>d.ObjectKind OR ISNULL(i.ProcedureParametersJson,N'''')<>ISNULL(d.ProcedureParametersJson,N''''))
 THROW 51006,''Published approval targets are immutable.'',1;
END');
