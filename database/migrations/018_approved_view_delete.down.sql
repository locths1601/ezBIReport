IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 018_approved_view_delete.sql. Nothing removed comes back; the remove route then fails closed.
REVOKE UPDATE ON OBJECT::drp.ApprovedViews (Name, ProcedureParametersJson, ProcedureResultJson) FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ApprovedViews FROM drp_dataset_author;
