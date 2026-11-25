IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-021: Data Engineers with CanManageSources register tenant data source aliases and
-- approved views from the UI. Secret values stay in server configuration; this table only
-- stores references. Published bindings stay immutable (TR_TenantDataSources_ImmutableBinding).
ALTER TABLE drp.DatasetAuthorPermissions ADD CanManageSources bit NOT NULL CONSTRAINT DF_DatasetAuthorPermissions_CanManageSources DEFAULT 0;
CREATE TABLE drp.DataSourceAdminAudit (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AuditId uniqueidentifier NOT NULL,
    Subject nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Action nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Alias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Detail nvarchar(300) NULL,
    OccurredAt datetime2(7) NOT NULL CONSTRAINT DF_DataSourceAdminAudit_OccurredAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_DataSourceAdminAudit PRIMARY KEY(TenantId,AppId,AuditId),
    CONSTRAINT FK_DataSourceAdminAudit_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT CK_DataSourceAdminAudit_Text CHECK(LEN(Subject)>0 AND LEN(Action)>0 AND LEN(Alias)>0)
);
EXEC(N'CREATE TRIGGER drp.TR_DataSourceAdminAudit_Immutable ON drp.DataSourceAdminAudit AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51020,''Data source audit records are immutable.'',1; END');
GRANT INSERT ON OBJECT::drp.TenantDataSources TO drp_dataset_author;
GRANT UPDATE(IsEnabled) ON OBJECT::drp.TenantDataSources TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.DataSourceAdminAudit TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.DataSourceAdminAudit TO drp_runtime;
