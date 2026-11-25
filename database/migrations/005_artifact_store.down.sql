IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
DROP TABLE drp.ArtifactVersionDatasetPins;
DROP TABLE drp.ArtifactVersions;
DROP TABLE drp.ArtifactGrants;
DROP TABLE drp.Artifacts;
