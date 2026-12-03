IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 019_procedure_cache.sql. The registry is lost; cache tables already in tenant databases stay until the
-- DBA runs database/tenant/reporting_cache.down.sql (they are disposable copies, never the only copy of any data).
REVOKE SELECT, INSERT, UPDATE, DELETE ON OBJECT::drp.ProcedureResultCache FROM drp_runtime;
DROP TABLE drp.ProcedureResultCache;
