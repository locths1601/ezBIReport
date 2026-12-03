using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;
using Reporting.Migrations;

namespace Reporting.SqlTests;

// ADR-031 / TASK-029: per-source Use/Manage grants, editing a source, credential rotation, access lists and activity.
internal sealed partial class SqlSuite
{
    private string RotatedAEnvironment => $"DRP_SOURCE_TEST_{databases.RunId.ToUpperInvariant()}_A_ROT";
    private string OtherTargetAEnvironment => $"DRP_SOURCE_TEST_{databases.RunId.ToUpperInvariant()}_A_OTHER";
    private string OtherImportAEnvironment => $"DRP_IMPORT_TEST_{databases.RunId.ToUpperInvariant()}_A_OTHER";

    private async Task CheckSourceManagementAsync()
    {
        var names = new[] { SourceAEnvironment, SourceBEnvironment, RotatedAEnvironment, OtherTargetAEnvironment, OtherImportAEnvironment };
        var previous = names.ToDictionary(name => name, Environment.GetEnvironmentVariable);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(SourceBEnvironment, databases.ConnectionString(databases.TenantBName));
        Environment.SetEnvironmentVariable(RotatedAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(OtherTargetAEnvironment, databases.ConnectionString(databases.TenantBName));
        Environment.SetEnvironmentVariable(OtherImportAEnvironment, databases.ConnectionString(databases.TenantBName));
        var assignments = new SourceSecretAssignments([
            ("tenant-a", $"env:{SourceAEnvironment}"), ("tenant-a", $"env:{RotatedAEnvironment}"), ("tenant-a", $"env:{OtherTargetAEnvironment}"),
            ("tenant-a", $"env:{OtherImportAEnvironment}"), ("tenant-b", $"env:{SourceBEnvironment}")]);
        var service = new SqlDataSourceAdminService(metadataFactory, secrets, assignments, allowInsecureDevelopment: true, drpIssuer: Issuer);
        var authoring = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
        try
        {
            Check(await ScalarAsync<int>("""
                EXECUTE AS USER=N'drp_test_author';
                SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.DataSourceGrants',N'OBJECT',N'INSERT')=1 AND HAS_PERMS_BY_NAME(N'drp.DataSourceGrants',N'OBJECT',N'DELETE')=1
                  AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'UPDATE',N'SecretReference',N'COLUMN')=1
                  AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'UPDATE',N'DisplayName',N'COLUMN')=1
                  AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'UPDATE',N'ServerName',N'COLUMN')=0
                  AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'UPDATE',N'DatabaseName',N'COLUMN')=0
                  AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'UPDATE',N'Alias',N'COLUMN')=0 THEN 1 ELSE 0 END;
                REVERT;
                EXECUTE AS USER=N'drp_test_runtime';
                SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.EffectiveDataSourceGrants',N'OBJECT',N'SELECT')=1 AND HAS_PERMS_BY_NAME(N'drp.DataSourceGrants',N'OBJECT',N'SELECT')=0
                  AND HAS_PERMS_BY_NAME(N'drp.DataSourceGrants',N'OBJECT',N'INSERT')=0 THEN 1 ELSE 0 END;
                REVERT;
                """) == 1, "migration 014: the author role writes grants and the editable source columns only; runtime reads effective access only");

            // No grant: the source and its approved objects are invisible, including to dataset authoring and Excel import.
            await SqlAsync("DELETE drp.DataSourceGrants WHERE MembershipId=@a", ("@a", MemberA));
            Check((await service.ListAsync(tenantA, cancellationToken)).Count == 0, "without a source grant the source is not listed");
            await ExpectPlatformAsync(async () => { await service.GetAsync(tenantA, "source-a", cancellationToken); }, 404, "without a source grant the source looks unknown");
            Check((await authoring.ListViewsAsync(tenantA, cancellationToken)).All(view => view.Id != ApprovedA.ToString("D")), "without a source grant its approved objects are not offered for datasets");
            await ExpectPlatformAsync(async () => { await authoring.GetViewAsync(tenantA, ApprovedA.ToString("D"), cancellationToken); }, 404, "without a source grant an approved object cannot be opened");
            await ExpectPlatformAsync(async () => { await authoring.GetExcelImportSourceAsync(tenantA, ApprovedA.ToString("D"), cancellationToken); }, 404, "without a source grant Excel import is refused");

            // Use: read and build datasets, nothing else.
            await SqlAsync("INSERT drp.DataSourceGrants(TenantId,AppId,Alias,MembershipId,CanManage,GrantedBy) VALUES(N'tenant-a',N'studio',N'source-a',@a,0,N'sql-suite')", ("@a", MemberA));
            Check((await service.GetAsync(tenantA, "source-a", cancellationToken)).Source.YourAccess == "use"
                && (await authoring.GetViewAsync(tenantA, ApprovedA.ToString("D"), cancellationToken)).Id == ApprovedA.ToString("D"), "a Use grant opens the source and its approved objects");
            foreach (var manage in new Func<Task>[] {
                async () => await service.UpdateAsync(tenantA, "source-a", new(DisplayName: "Nope"), cancellationToken),
                async () => await service.ListViewCandidatesAsync(tenantA, "source-a", null, cancellationToken),
                async () => await service.RegisterViewAsync(tenantA, "source-a", new("reporting", "SourceCatalogUnbound", "Nope"), cancellationToken) })
                await ExpectPlatformAsync(manage, 404, "a Use grant cannot edit the source or approve objects");

            // Manage: edit, test and activity on this source only.
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=1 WHERE MembershipId=@a AND Alias=N'source-a'", ("@a", MemberA));
            var edited = await service.UpdateAsync(tenantA, "source-a", new(DisplayName: "Orders warehouse", Description: "Synthetic orders.\nSecond line."), cancellationToken);
            Check(edited is { DisplayName: "Orders warehouse", Description: "Synthetic orders.\nSecond line.", YourAccess: "manage", Alias: "source-a" }, "a Manage grant edits the display name and description");
            var cleared = await service.UpdateAsync(tenantA, "source-a", new(DisplayName: ""), cancellationToken);
            Check(cleared.DisplayName is null && cleared.Description is not null, "an empty display name clears it and leaves other fields unchanged");
            foreach (var invalid in new UpdateDataSourceRequest[] { new(), new(DisplayName: " padded"), new(Description: new string('x', 501)), new(SecretReference: "env:DRP_IMPORT_X"),
                new(SecretReference: "env:DRP_SOURCE_NOT_ASSIGNED"), new(SecretReference: $"env:{SourceBEnvironment}"), new(ImportSecretReference: $"env:{SourceAEnvironment}") })
                await ExpectPlatformAsync(async () => { await service.UpdateAsync(tenantA, "source-a", invalid, cancellationToken); }, 400, "an empty, malformed, unassigned or foreign edit is refused");
            await ExpectPlatformAsync(async () => { await service.GetAccessAsync(tenantA, "source-a", cancellationToken); }, 404, "a Manage grant does not open the access list");
            await ExpectPlatformAsync(async () => { await service.ListSecretReferencesAsync(tenantA, cancellationToken); }, 404, "a Manage grant cannot register sources");

            // Credential rotation on a source with a published dataset: same target only.
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE TenantId=N'tenant-a' AND SourceAlias=N'source-a' AND Status=N'Published'") > 0, "source-a has a published dataset");
            await service.UpdateAsync(tenantA, "source-a", new(SecretReference: $"env:{RotatedAEnvironment}"), cancellationToken);
            Check(await ScalarAsync<string>("SELECT SecretReference FROM drp.TenantDataSources WHERE TenantId=N'tenant-a' AND Alias=N'source-a'") == $"env:{RotatedAEnvironment}"
                && (await service.TestAsync(tenantA, "source-a", cancellationToken)).Status == "healthy", "the credential of a published source rotates to a reference for the same database");
            foreach (var other in new UpdateDataSourceRequest[] { new(SecretReference: $"env:{OtherTargetAEnvironment}"), new(ImportSecretReference: $"env:{OtherImportAEnvironment}") })
            {
                try { await service.UpdateAsync(tenantA, "source-a", other, cancellationToken); throw new TestFailure("FAIL: a reference to another database was accepted."); }
                catch (PlatformException failure) when (failure.Status == 409)
                {
                    Check(failure.Code == "source_target_changed" && !failure.Message.Contains(databases.TenantBName, StringComparison.Ordinal) && !failure.Message.Contains(databases.TenantAName, StringComparison.Ordinal),
                        "a reference to another server or database is refused without naming either target");
                }
            }
            await service.UpdateAsync(tenantA, "source-a", new(SecretReference: $"env:{SourceAEnvironment}"), cancellationToken);
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.TenantDataSources SET DatabaseName=N'Elsewhere' WHERE TenantId=N'tenant-a' AND Alias=N'source-a'"), 51002, "the trigger keeps a published source's database fixed");
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.TenantDataSources SET ServerName=N'elsewhere' WHERE TenantId=N'tenant-a' AND Alias=N'source-a'"), 51002, "the trigger keeps a published source's server fixed");
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.TenantDataSources SET LastTestStatus=N'broken',LastTestedAt=SYSUTCDATETIME() WHERE TenantId=N'tenant-a' AND Alias=N'source-a'"), 547, "the last test status is healthy or unavailable");

            var activity = await service.ListActivityAsync(tenantA, "source-a", cancellationToken);
            Check(activity.Any(entry => entry is { Action: "source.update", Detail: "displayName,description" }) && activity.Any(entry => entry is { Action: "source.update", Detail: "secretReference" })
                && activity.All(entry => entry.Detail is null || !entry.Detail.Contains("env:", StringComparison.Ordinal)) && activity.Zip(activity.Skip(1)).All(pair => pair.First.OccurredAt >= pair.Second.OccurredAt),
                "activity lists edits newest first by field name, never by secret reference");
            await ExpectPlatformAsync(async () => { await service.ListActivityAsync(tenantB, "source-a", cancellationToken); }, 404, "another tenant cannot read a source's activity");

            // Access lists: only "All data sources" engineers; grantees are this workspace's DRP Data Engineers.
            var metadata = databases.ConnectionString(databases.MetadataName);
            var owner = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-a", "studio", "ds.owner", "Source owner", cancellationToken);
            var engineer = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-a", "studio", "ds.engineer", "Source engineer", cancellationToken);
            var foreign = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-b", "studio", "ds.foreign", "Foreign engineer", cancellationToken);
            await SqlAsync("""
                UPDATE p SET CanManageSources=0 FROM drp.DatasetAuthorPermissions p JOIN drp.Memberships m ON m.TenantId=p.TenantId AND m.AppId=p.AppId AND m.MembershipId=p.MembershipId WHERE m.Subject=@engineer;
                UPDATE drp.Memberships SET CanManageUsers=0 WHERE Subject=@engineer;
                """, ("@engineer", engineer.UserId.ToString("D")));
            var ownerContext = await repository.ResolveAsync(Issuer, owner.UserId.ToString("D"), "tenant-a", "studio", cancellationToken);
            var engineerContext = await repository.ResolveAsync(Issuer, engineer.UserId.ToString("D"), "tenant-a", "studio", cancellationToken);
            Check((await service.ListAsync(engineerContext, cancellationToken)).Count == 0, "a new Data Engineer without grants sees no source");
            var access = await service.GetAccessAsync(ownerContext, "source-a", cancellationToken);
            Check(access.AllSources.Any(person => person.UserId == owner.UserId.ToString("D")) && access.Candidates.Any(person => person.UserId == engineer.UserId.ToString("D"))
                && access.Grants.Count == 0 && access.Candidates.Concat(access.AllSources).All(person => person.UserId != foreign.UserId.ToString("D")),
                "the access list shows engineers of this workspace only (non-account memberships are not listed)");
            var granted = await service.SetAccessAsync(ownerContext, "source-a", new([new(engineer.UserId.ToString("D"), "use")]), cancellationToken);
            Check(granted.Grants.Single() is { Access: "use" } grant && grant.UserId == engineer.UserId.ToString("D") && granted.Candidates.All(person => person.UserId != grant.UserId)
                && (await service.ListAsync(engineerContext, cancellationToken)).Single().YourAccess == "use", "an access grant gives the engineer Use on that source");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DataSourceGrants WHERE MembershipId=@a AND Alias=N'source-a'", ("@a", MemberA)) == 1,
                "replacing the access list keeps grants of memberships it does not list");
            await service.SetAccessAsync(ownerContext, "source-a", new([new(engineer.UserId.ToString("D"), "manage")]), cancellationToken);
            Check((await service.UpdateAsync(engineerContext, "source-a", new(Description: "Edited by the engineer."), cancellationToken)).YourAccess == "manage", "a Manage grant from the access list lets the engineer edit");
            foreach (var invalid in new UpdateDataSourceAccessRequest[] {
                new([new(foreign.UserId.ToString("D"), "use")]), new([new(Guid.NewGuid().ToString("D"), "use")]), new([new("user-a", "use")]),
                new([new(engineer.UserId.ToString("D"), "owner")]), new([new(engineer.UserId.ToString("D"), "use"), new(engineer.UserId.ToString("D"), "manage")]) })
                await ExpectPlatformAsync(async () => { await service.SetAccessAsync(ownerContext, "source-a", invalid, cancellationToken); }, 400, "another tenant's user, an unknown id or a bad access value is refused");
            await ExpectPlatformAsync(async () => { await service.SetAccessAsync(engineerContext, "source-a", new([]), cancellationToken); }, 404, "a Manage grant cannot change who has access");
            await ExpectPlatformAsync(async () => { await service.GetAccessAsync(ownerContext, "source-b", cancellationToken); }, 404, "another tenant's source has no access list here");
            await service.SetAccessAsync(ownerContext, "source-a", new([]), cancellationToken);
            Check((await service.ListAsync(engineerContext, cancellationToken)).Count == 0, "removing the grant takes effect on the next request");
            var trail = await service.ListActivityAsync(ownerContext, "source-a", cancellationToken);
            Check(trail.Count(entry => entry.Action == "source.access") == 3 && trail.First(entry => entry.Action == "source.access").Actor == "Source owner",
                "access changes are audited with the actor's display name");
        }
        finally
        {
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=0 WHERE MembershipId=@a", ("@a", MemberA));
            await SqlAsync("UPDATE drp.TenantDataSources SET SecretReference=@secret WHERE TenantId=N'tenant-a' AND Alias=N'source-a'", ("@secret", $"env:{SourceAEnvironment}"));
            foreach (var (name, value) in previous) Environment.SetEnvironmentVariable(name, value);
        }
    }
}
