IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
REVOKE INSERT ON OBJECT::drp.ExcelImportSnapshots FROM drp_dataset_author;
REVOKE INSERT ON OBJECT::drp.ApprovedViews FROM drp_dataset_author;
