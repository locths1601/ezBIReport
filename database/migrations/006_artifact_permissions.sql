IF @@TRANCOUNT=0 THROW 51003,'Use transactional migration runner.',1;
ALTER TABLE drp.Memberships ADD CanCreateArtifact bit NOT NULL CONSTRAINT DF_Memberships_CanCreateArtifact DEFAULT 0;
ALTER TABLE drp.ArtifactGrants ADD CanExport bit NOT NULL CONSTRAINT DF_ArtifactGrants_CanExport DEFAULT 0;
