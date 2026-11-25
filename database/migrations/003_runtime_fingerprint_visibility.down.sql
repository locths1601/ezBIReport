IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
REVOKE VIEW DEFINITION FROM drp_runtime;
