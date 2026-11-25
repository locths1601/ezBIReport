IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF EXISTS(SELECT 1 FROM drp.ApprovedViews WITH(TABLOCKX,HOLDLOCK) WHERE ProcedureResultJson IS NOT NULL) THROW 51004,'Rollback requires that no approval uses a captured procedure result.',1;
EXEC(N'ALTER TRIGGER drp.TR_ApprovedViews_ImmutableTarget ON drp.ApprovedViews AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.PublishedDatasetValidations v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.AppId=d.AppId AND i.ApprovedViewId=d.ApprovedViewId
 WHERE i.ApprovedViewId IS NULL OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName
    OR i.ObjectKind<>d.ObjectKind OR ISNULL(i.ProcedureParametersJson,N'''')<>ISNULL(d.ProcedureParametersJson,N''''))
 THROW 51006,''Published approval targets are immutable.'',1;
END');
ALTER TABLE drp.ApprovedViews DROP CONSTRAINT CK_ApprovedViews_ProcedureResult;
ALTER TABLE drp.ApprovedViews DROP COLUMN ProcedureResultJson;
