using Reporting.Migrations;
using Microsoft.Data.SqlClient;
using System.Security.Cryptography;
using System.Text;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckMigrationsAsync()
    {
        var metadata = databases.ConnectionString(databases.MetadataName);
        var empty = databases.ConnectionString(databases.EmptyName);
        await MetadataMigrator.ApplyToVersionAsync(metadata, 1, cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'drp')") == 9, "v1 migration creates exactly the original owned metadata tables");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=1") == 1, "clean migration records a single version/checksum ledger");
        var checksum = await ScalarAsync<byte[]>("SELECT ScriptChecksum FROM drp.SchemaMigrations WHERE Version=1");
        var originalFingerprint = await ScalarAsync<byte[]>("SELECT SchemaChecksum FROM drp.SchemaMigrations WHERE Version=1");
        await SqlAsync("INSERT drp.Tenants(TenantId,Name,IsEnabled) VALUES(N'upgrade-probe',N'Preserved v1 tenant',1)");
        await MetadataMigrator.ApplyToVersionAsync(metadata, 2, cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'drp')") == 14, "v2 upgrade adds exactly five authoring tables");
        Check(await ScalarAsync<string>("SELECT Name FROM drp.Tenants WHERE TenantId=N'upgrade-probe'") == "Preserved v1 tenant", "populated v1 tenant row survives additive v2 upgrade");
        Check((await ScalarAsync<byte[]>("SELECT SchemaChecksum FROM drp.SchemaMigrations WHERE Version=1")).SequenceEqual(originalFingerprint), "v2 preserves the original v1 schema ledger fingerprint");
        await MetadataMigrator.ApplyToVersionAsync(metadata, 4, cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=3") == 1
            && await ScalarAsync<int>("SELECT HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION')") == 1,
            "v3 grants runtime only database metadata-definition visibility");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=4") == 1
            && await ScalarAsync<int>("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID(N'drp.TenantDataSources') AND name=N'ImportSecretReference'") == 1,
            "v4 adds writer-secret references and immutable Excel snapshot lineage");
        await SqlAsync("""
            DROP INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources;
            CREATE UNIQUE INDEX UX_TenantDataSources_ImportSecretReference
                ON drp.TenantDataSources(ImportSecretReference)
                WHERE ImportSecretReference IS NOT NULL AND ImportSecretReference<>N'';
            """);
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(metadata, cancellationToken),
            "v5 upgrade refuses to adopt a tampered v4 filtered-index predicate");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=5") == 0
            && await ScalarAsync<int>("SELECT COUNT(*) FROM sys.tables WHERE object_id=OBJECT_ID(N'drp.Artifacts')") == 0,
            "failed fingerprint correction rolls back all v5 artifact DDL");
        await SqlAsync("""
            DROP INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources;
            CREATE UNIQUE INDEX UX_TenantDataSources_ImportSecretReference
                ON drp.TenantDataSources(ImportSecretReference)
                WHERE ImportSecretReference IS NOT NULL;
            """);
        await SqlAsync("DELETE drp.Tenants WHERE TenantId=N'upgrade-probe'");
        // ADR-031: migration 014 gives existing Data Engineers Use on existing sources, so nobody loses access.
        await MetadataMigrator.ApplyToVersionAsync(metadata, 13, cancellationToken);
        var engineerProbe = Guid.NewGuid(); var ownerProbe = Guid.NewGuid(); var customerProbe = Guid.NewGuid();
        await SqlAsync("""
            INSERT drp.Tenants(TenantId,Name,IsEnabled) VALUES(N'seed-probe',N'Seed probe',1);
            INSERT drp.Applications(AppId,Name,IsEnabled) VALUES(N'seed-app',N'Seed app',1);
            INSERT drp.ApplicationTenants(TenantId,AppId,IsEnabled) VALUES(N'seed-probe',N'seed-app',1);
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled) VALUES
              (N'seed-probe',N'seed-app',@engineer,N'https://seed.test',N'engineer',1),(N'seed-probe',N'seed-app',@owner,N'https://seed.test',N'owner',1),
              (N'seed-probe',N'seed-app',@customer,N'https://seed.test',N'customer',1);
            INSERT drp.DatasetAuthorPermissions(TenantId,AppId,MembershipId,CanDiscover,CanManage,CanPublish,IsEnabled,CanManageSources) VALUES
              (N'seed-probe',N'seed-app',@engineer,1,1,0,1,0),(N'seed-probe',N'seed-app',@owner,1,1,1,1,1);
            INSERT drp.TenantDataSources(TenantId,Alias,SecretReference,ServerName,DatabaseName,IsEnabled) VALUES
              (N'seed-probe',N'seed-one',N'env:DRP_SOURCE_SEED_ONE',N'seed-server',N'SeedOne',1),(N'seed-probe',N'seed-two',N'env:DRP_SOURCE_SEED_TWO',N'seed-server',N'SeedTwo',1);
            """, ("@engineer", engineerProbe), ("@owner", ownerProbe), ("@customer", customerProbe));
        await MetadataMigrator.ApplyAsync(metadata, cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DataSourceGrants WHERE MembershipId=@m AND CanManage=0 AND GrantedBy=N'migration:014'", ("@m", engineerProbe)) == 2
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DataSourceGrants WHERE MembershipId IN(@o,@c)", ("@o", ownerProbe), ("@c", customerProbe)) == 0
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.EffectiveDataSourceGrants WHERE MembershipId=@o AND CanManage=1", ("@o", ownerProbe)) == 2,
            "migration 014 keeps existing Data Engineers on existing sources (Use), and CanManageSources still manages every source");
        await SqlAsync("""
            DELETE drp.DataSourceGrants WHERE TenantId=N'seed-probe';
            DELETE drp.DatasetAuthorPermissions WHERE TenantId=N'seed-probe';
            DELETE drp.TenantDataSources WHERE TenantId=N'seed-probe';
            DELETE drp.Memberships WHERE TenantId=N'seed-probe';
            DELETE drp.ApplicationTenants WHERE TenantId=N'seed-probe';
            DELETE drp.Applications WHERE AppId=N'seed-app';
            DELETE drp.Tenants WHERE TenantId=N'seed-probe';
            """);
        await MetadataMigrator.ApplyAsync(metadata, cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations") == 19
            && await ScalarAsync<int>("SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'drp') AND name IN(N'Artifacts',N'ArtifactGrants',N'ArtifactVersions',N'ArtifactVersionDatasetPins')") == 4
            && (await ScalarAsync<byte[]>("SELECT ScriptChecksum FROM drp.SchemaMigrations WHERE Version=1")).SequenceEqual(checksum),
            "v5 adds the SQL artifact store and reapplying exact migrations is an unchanged no-op");
        await SqlAsync("UPDATE drp.SchemaMigrations SET ScriptChecksum=0x00 WHERE Version=1");
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(metadata, cancellationToken), "tampered script checksum fails closed");
        await SqlAsync("UPDATE drp.SchemaMigrations SET ScriptChecksum=@checksum WHERE Version=1", ("@checksum", checksum));
        await SqlAsync("ALTER TABLE drp.Tenants ADD IntegrityProbe int NULL");
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(metadata, cancellationToken), "structural metadata drift fails closed");
        await SqlAsync("ALTER TABLE drp.Tenants DROP COLUMN IntegrityProbe");
        await MetadataMigrator.ApplyAsync(metadata, cancellationToken);
        Check(true, "restoring exact structural metadata permits checksum verification");
        await SqlAsync("""
            DROP INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources;
            CREATE UNIQUE INDEX UX_TenantDataSources_ImportSecretReference
                ON drp.TenantDataSources(ImportSecretReference)
                WHERE ImportSecretReference IS NOT NULL AND ImportSecretReference<>N'';
            """);
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(metadata, cancellationToken), "filtered-index predicate drift fails closed");
        await SqlAsync("""
            DROP INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources;
            CREATE UNIQUE INDEX UX_TenantDataSources_ImportSecretReference
                ON drp.TenantDataSources(ImportSecretReference)
                WHERE ImportSecretReference IS NOT NULL;
            """);
        await MetadataMigrator.ApplyAsync(metadata, cancellationToken);
        Check(true, "restoring exact filtered-index predicate permits checksum verification");

        // Deliberately collide at the last DDL step to prove preceding DDL rolls back.
        await databases.ExecuteAsync(databases.EmptyName, "CREATE ROLE drp_runtime AUTHORIZATION dbo", cancellationToken);
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(empty, cancellationToken), "mid-migration DDL failure is surfaced");
        Check(await databases.ScalarAsync<int>(databases.EmptyName, "SELECT COUNT(*) FROM sys.schemas WHERE name=N'drp'", cancellationToken) == 0, "mid-migration transaction leaves no partial drp schema");
        Check(await databases.ScalarAsync<int>(databases.EmptyName, "SELECT COUNT(*) FROM sys.database_principals WHERE name=N'drp_runtime'", cancellationToken) == 1, "failed migration preserves the preexisting test role");
        await databases.ExecuteAsync(databases.EmptyName, "DROP ROLE drp_runtime", cancellationToken);
        await MetadataMigrator.ApplyAsync(empty, cancellationToken);
        await MetadataMigrator.RollbackEmptyAsync(empty, cancellationToken);
        Check(await databases.ScalarAsync<int>(databases.EmptyName, "SELECT COUNT(*) FROM sys.schemas WHERE name=N'drp'", cancellationToken) == 0, "explicit empty-metadata rollback removes the owned schema");
        await databases.ExecuteAsync(databases.EmptyName, "CREATE SCHEMA drp AUTHORIZATION dbo", cancellationToken);
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(empty, cancellationToken), "migration refuses to adopt an unknown preexisting schema");
        await databases.ExecuteAsync(databases.EmptyName, "DROP SCHEMA drp", cancellationToken);
        await databases.ExecuteAsync(databases.EmptyName, "CREATE TABLE dbo.UnrelatedAppData(Id int NOT NULL); INSERT dbo.UnrelatedAppData VALUES(1);", cancellationToken);
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(empty, cancellationToken), "initial migration refuses a database containing unrelated application objects");
        Check(await databases.ScalarAsync<int>(databases.EmptyName, "SELECT COUNT(*) FROM dbo.UnrelatedAppData", cancellationToken) == 1, "wrong-database refusal preserves unrelated application rows");
        Check(await databases.ScalarAsync<int>(databases.EmptyName, "SELECT COUNT(*) FROM sys.schemas WHERE name=N'drp'", cancellationToken) == 0, "wrong-database refusal creates no partial metadata schema");
        await databases.ExecuteAsync(databases.EmptyName, "DROP TABLE dbo.UnrelatedAppData", cancellationToken);
    }

    private async Task CheckSchemaBoundariesAsync()
    {
        await ExpectMigrationRejectedAsync(() => MetadataMigrator.RollbackEmptyAsync(databases.ConnectionString(databases.MetadataName), cancellationToken), "populated metadata rollback refuses instead of deleting records");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Tenants") == 2, "refused rollback preserves populated metadata");
        await ExpectSqlAsync(() => SqlAsync("INSERT drp.DatasetVersions(TenantId,DatasetId,Version,Status,DefinitionJson,SourceAlias,SchemaName,ObjectName,ColumnMappingsJson) SELECT TenantId,DatasetId,99,N'Draft',JSON_MODIFY(DefinitionJson,'$.version',99),N'source-b',SchemaName,ObjectName,ColumnMappingsJson FROM drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1"), 547, "cross-tenant source alias is rejected by composite FK");
        await ExpectSqlAsync(() => SqlAsync("INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(N'tenant-b',N'studio',@member,N'sales.orders',1,1,1)", ("@member", MemberA)), 547, "cross-tenant membership in a dataset grant is rejected by composite FK");
        await ExpectSqlAsync(() => SqlAsync("UPDATE drp.DatasetVersions SET DefinitionJson=JSON_MODIFY(DefinitionJson,'$.name',N'Illegal rewrite') WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1"), 51001, "published dataset definition cannot be overwritten");
        await ExpectSqlAsync(() => SqlAsync("DELETE drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1"), 51001, "published dataset version cannot be deleted");
        await ExpectSqlAsync(() => SqlAsync("UPDATE drp.DatasetVersions SET Status=N'Draft' WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1"), 51001, "published dataset cannot revert to draft");
        await ExpectSqlAsync(() => SqlAsync("UPDATE drp.TenantDataSources SET DatabaseName=N'other-database' WHERE TenantId=N'tenant-a' AND Alias=N'source-a'"), 51002, "published source database binding cannot be retargeted");
        Check(await ScalarAsync<string>("SELECT JSON_VALUE(DefinitionJson,'$.name') FROM drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1") == "A orders", "failed immutable updates leave the original published definition intact");
        await SqlAsync("DISABLE TRIGGER drp.TR_DatasetVersions_Immutable ON drp.DatasetVersions");
        try
        {
            await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(databases.ConnectionString(databases.MetadataName), cancellationToken), "disabled immutability trigger is detected by migration verification");
            await ExpectPlatformAsync(() => repository.ValidateSchemaAsync(cancellationToken), 503, "runtime schema verification rejects a disabled immutable trigger");
        }
        finally { await SqlAsync("ENABLE TRIGGER drp.TR_DatasetVersions_Immutable ON drp.DatasetVersions"); }
        await SqlAsync("GRANT INSERT ON OBJECT::drp.Datasets TO drp_runtime");
        try
        {
            await ExpectMigrationRejectedAsync(() => MetadataMigrator.ApplyAsync(databases.ConnectionString(databases.MetadataName), cancellationToken), "unexpected runtime write grant is detected by migration verification");
            await ExpectPlatformAsync(() => repository.ValidateSchemaAsync(cancellationToken), 503, "runtime schema verification rejects an unexpected write grant");
        }
        finally { await SqlAsync("REVOKE INSERT ON OBJECT::drp.Datasets FROM drp_runtime"); }
        await repository.ValidateSchemaAsync(cancellationToken);
        Check(true, "restoring triggers and runtime permissions restores exact schema verification");
        await SqlAsync("CREATE USER drp_test_runtime WITHOUT LOGIN; ALTER ROLE drp_runtime ADD MEMBER drp_test_runtime");
        var leastPrivilege = await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_runtime';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'SELECT')=1
              AND HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION')=1
              AND HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'INSERT')=0
              AND HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'UPDATE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'ALTER')=0 THEN 1 ELSE 0 END;
            REVERT;
            """);
        Check(leastPrivilege == 1, "runtime metadata role permits SELECT but not mutation or DDL");
        await using (var connection = new SqlConnection(databases.ConnectionString(databases.MetadataName)))
        {
            await connection.OpenAsync(cancellationToken);
            await using var command = new SqlCommand("EXECUTE AS USER=N'drp_test_runtime'; SELECT SchemaChecksum FROM drp.SchemaMigrations WHERE Version=19", connection) { CommandTimeout = 10 };
            var recorded = (byte[])(await command.ExecuteScalarAsync(cancellationToken) ?? throw new TestFailure("Runtime could not read the migration ledger."));
            await using var resource = typeof(Reporting.Infrastructure.SqlServer.SqlMetadataRepository).Assembly.GetManifestResourceStream("DRP.Metadata.Fingerprint.002.sql") ?? throw new TestFailure("Missing runtime schema fingerprint resource.");
            using var reader = new StreamReader(resource, Encoding.UTF8);
            var fingerprintSql = await reader.ReadToEndAsync(cancellationToken);
            command.CommandText = fingerprintSql;
            var runtimeLines = new List<string>();
            await using (var sqlReader = await command.ExecuteReaderAsync(cancellationToken))
                while (await sqlReader.ReadAsync(cancellationToken)) runtimeLines.Add(sqlReader.GetString(0));
            command.CommandText = "REVERT";
            await command.ExecuteNonQueryAsync(cancellationToken);
            command.CommandText = fingerprintSql;
            var ownerLines = new List<string>();
            await using (var sqlReader = await command.ExecuteReaderAsync(cancellationToken))
                while (await sqlReader.ReadAsync(cancellationToken)) ownerLines.Add(sqlReader.GetString(0));
            using var runtimeDigest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            foreach (var line in runtimeLines) runtimeDigest.AppendData(Encoding.UTF8.GetBytes(line + "\n"));
            using var ownerDigest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            foreach (var line in ownerLines) ownerDigest.AppendData(Encoding.UTF8.GetBytes(line + "\n"));
            var runtimeHash = runtimeDigest.GetHashAndReset();
            var ownerHash = ownerDigest.GetHashAndReset();
            var omitted = ownerLines.Except(runtimeLines, StringComparer.Ordinal).Take(8);
            Check(recorded.SequenceEqual(runtimeHash), $"least-privilege runtime role can read the complete exact schema fingerprint (runtime {runtimeLines.Count}, owner {ownerLines.Count}, owner hash matches {recorded.SequenceEqual(ownerHash)}, omitted {string.Join(" || ", omitted)})");
        }
        Check(await ScalarAsync<int>("SELECT CASE WHEN OBJECT_ID(N'dbo.TestSentinel',N'U') IS NULL THEN 1 ELSE 0 END") == 1, "business sentinel rows exist only in tenant databases");
    }
}
