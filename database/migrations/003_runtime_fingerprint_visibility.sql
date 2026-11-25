-- Grants metadata visibility required to verify the complete permission fingerprint.
IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
GRANT VIEW DEFINITION TO drp_runtime;
