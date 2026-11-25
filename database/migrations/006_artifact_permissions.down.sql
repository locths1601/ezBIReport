IF @@TRANCOUNT=0 THROW 51003,'Use transactional migration runner.',1;
ALTER TABLE drp.ArtifactGrants DROP CONSTRAINT DF_ArtifactGrants_CanExport;
ALTER TABLE drp.ArtifactGrants DROP COLUMN CanExport;
ALTER TABLE drp.Memberships DROP CONSTRAINT DF_Memberships_CanCreateArtifact;
ALTER TABLE drp.Memberships DROP COLUMN CanCreateArtifact;
