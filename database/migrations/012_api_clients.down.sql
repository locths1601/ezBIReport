IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF EXISTS(SELECT 1 FROM drp.ApiClients WITH(TABLOCKX,HOLDLOCK)) THROW 51004,'Rollback requires empty metadata tables.',1;
REVOKE SELECT, INSERT, UPDATE ON OBJECT::drp.ApiClients FROM drp_runtime;
DROP TABLE drp.ApiClients;
