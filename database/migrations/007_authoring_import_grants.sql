IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Excel import (SqlDatasetAuthoringService) registers the snapshot view and its lineage
-- under the Data Engineer authoring role. Both tables stay immutable through triggers.
GRANT INSERT ON OBJECT::drp.ApprovedViews TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.ExcelImportSnapshots TO drp_dataset_author;
