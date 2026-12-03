IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF EXISTS(SELECT 1 FROM drp.PublicLinks WITH(TABLOCKX,HOLDLOCK)) THROW 51004,'Rollback requires empty metadata tables.',1;
REVOKE SELECT, INSERT, UPDATE ON OBJECT::drp.PublicLinks FROM drp_runtime;
DROP TABLE drp.PublicLinks;
IF EXISTS(SELECT 1 FROM drp.ApiClients WHERE IsPublicLink=1) THROW 51004,'Rollback requires that no hidden public-link client remains.',1;
ALTER TABLE drp.ApiClients DROP CONSTRAINT DF_ApiClients_IsPublicLink;
ALTER TABLE drp.ApiClients DROP COLUMN IsPublicLink;
