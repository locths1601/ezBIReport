using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;
using Reporting.Infrastructure.SqlServer;
using Reporting.Migrations;

namespace Reporting.SqlTests;

// ADR-031 / TASK-030: user groups, preset roles and effective access on every path.
internal sealed partial class SqlSuite
{
    private static AdminGroupWrite Group(string name, string role, IReadOnlyList<string> members, IReadOnlyList<AdminDatasetGrant>? datasets = null,
        IReadOnlyList<AdminArtifactGrant>? artifacts = null, IReadOnlyList<AdminSourceGrant>? sources = null, bool enabled = true) =>
        new(name, role, enabled, members, datasets ?? [], artifacts ?? [], sources ?? []);

    private async Task CheckGroupsAsync()
    {
        Check(await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_runtime';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.UserGroups',N'OBJECT',N'UPDATE')=1 AND HAS_PERMS_BY_NAME(N'drp.UserGroupMembers',N'OBJECT',N'INSERT')=1
              AND HAS_PERMS_BY_NAME(N'drp.UserGroupMembers',N'OBJECT',N'UPDATE')=0 AND HAS_PERMS_BY_NAME(N'drp.GroupDatasetGrants',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.UserGroups',N'OBJECT',N'ALTER')=0
              AND HAS_PERMS_BY_NAME(N'drp.EffectiveMembershipCapabilities',N'OBJECT',N'SELECT')=1 AND HAS_PERMS_BY_NAME(N'drp.EffectiveDatasetGrants',N'OBJECT',N'SELECT')=1
              AND HAS_PERMS_BY_NAME(N'drp.EffectiveArtifactGrants',N'OBJECT',N'SELECT')=1 AND HAS_PERMS_BY_NAME(N'drp.EffectiveDataSourceGrants',N'OBJECT',N'SELECT')=1 THEN 1 ELSE 0 END;
            REVERT;
            """) == 1 && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=15") == 1,
            "migration 015: runtime manages group rows and reads the effective-access views, without DDL");

        var metadata = databases.ConnectionString(databases.MetadataName);
        var admins = new SqlUserAdminService(metadataFactory, Issuer);
        var sources = new SqlDataSourceAdminService(metadataFactory, secrets, SourceSecretAssignments.Empty, allowInsecureDevelopment: true, drpIssuer: Issuer);
        var authoring = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
        var artifacts = new SqlArtifactStore(metadataFactory, repository, new CapturingQueryExecutor());
        var owner = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-a", "studio", "grp.owner", "Group owner", cancellationToken);
        var ownerContext = await repository.ResolveAsync(Issuer, owner.UserId.ToString("D"), "tenant-a", "studio", cancellationToken);
        var foreign = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-b", "studio", "grp.foreign", "Foreign admin", cancellationToken);
        var foreignContext = await repository.ResolveAsync(Issuer, foreign.UserId.ToString("D"), "tenant-b", "studio", cancellationToken);
        var member = (await admins.CreateAsync(ownerContext, new("grp.member", "Group member"), null, cancellationToken)).User;
        // Each call resolves the context again, as every API request does.
        Task<RequestContext> Member() => repository.ResolveAsync(Issuer, member.Id, "tenant-a", "studio", cancellationToken);
        var memberContext = await Member();
        var artifactId = await ScalarAsync<Guid>("SELECT TOP 1 ArtifactId FROM drp.Artifacts WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND DraftJson LIKE N'%\"datasetId\":\"sales.orders\"%' AND DraftJson NOT LIKE N'%\"datasetId\":\"author.%' ORDER BY CreatedAt");
        var artifactKey = "a-" + artifactId.ToString("N");
        var created = new List<string>();
        try
        {
            // A new person is a Viewer with nothing granted.
            Check(member.Role == "viewer" && member.Groups.Count == 0 && !member.Effective.IsAdmin, "a new user is a Viewer in no group");
            Check((await repository.ListDatasetsAsync(memberContext, cancellationToken)).Count == 0 && (await artifacts.ListAsync(memberContext, cancellationToken)).Count == 0,
                "without grants a Viewer sees no dataset or report");
            await ExpectPlatformAsync(() => admins.ListGroupsAsync(memberContext, cancellationToken), 403, "a non-administrator cannot list groups");
            // Alias (binary collation) and DisplayName (database default) are sorted together; this failed on a server whose
            // default collation differs (browser check, 2026-11-27).
            var catalog = await admins.CatalogAsync(ownerContext, cancellationToken);
            Check(catalog.Sources.Count > 0 && catalog.Sources.All(item => item.Name.Length > 0) && catalog.Datasets.Any(item => item.Id == "sales.orders"),
                "the access catalog lists the workspace's datasets and data sources by name");
            await ExpectPlatformAsync(() => admins.CatalogAsync(memberContext, cancellationToken), 403, "a non-administrator cannot read the access catalog");

            // Access through a group only, on catalog, query and reports.
            var analysts = await admins.CreateGroupAsync(ownerContext, Group("Analysts", Roles.ReportCreator, [member.Id],
                [new("sales.orders", true, true)], [new(artifactKey, true, false, false, true, false)]), null, cancellationToken);
            created.Add(analysts.Id);
            Check(analysts.Members.Single().UserId == member.Id && analysts.Role == "reportCreator", "an administrator creates a group with a role, a member and grants");
            Check((await repository.ListDatasetsAsync(await Member(), cancellationToken)).Any(item => item.Id == "sales.orders"), "a group dataset grant opens the dataset in the catalog on the next request");
            var source = await repository.GetSourceAsync(await Member(), "sales.orders", null, cancellationToken);
            Check(source.SourceAlias == "source-a", "a group dataset grant with query lets members query the dataset");
            var reports = await artifacts.ListAsync(await Member(), cancellationToken);
            Check(reports.Any(item => item.Id == artifactKey), "a group report grant opens a report whose datasets the group can also read");
            Check(await ScalarAsync<bool>("SELECT c.CanCreateArtifact FROM drp.EffectiveMembershipCapabilities c JOIN drp.Memberships m ON m.MembershipId=c.MembershipId WHERE m.Subject=@s", ("@s", member.Id)),
                "the Report Creator role of a group lets members create reports");
            var listed = (await admins.ListAsync(ownerContext, cancellationToken)).Single(user => user.Id == member.Id);
            Check(listed.Role == "viewer" && listed.Datasets.Count == 0 && listed.Groups.Single().Name == "Analysts" && listed.Effective.CanCreateReports
                && listed.Effective.Datasets.Single().DatasetId == "sales.orders", "a person shows their own role and grants apart from what their groups add");

            // Disabling the group or leaving it takes access away; direct grants stay untouched.
            await admins.UpdateGroupAsync(ownerContext, analysts.Id, Group("Analysts", Roles.ReportCreator, [member.Id], [new("sales.orders", true, true)], enabled: false), null, cancellationToken);
            Check((await repository.ListDatasetsAsync(await Member(), cancellationToken)).Count == 0, "a disabled group gives nothing");
            await admins.UpdateGroupAsync(ownerContext, analysts.Id, Group("Analysts", Roles.ReportCreator, [], [new("sales.orders", true, true)]), null, cancellationToken);
            Check((await repository.ListDatasetsAsync(await Member(), cancellationToken)).Count == 0, "leaving a group takes its access away");
            Check((await repository.ListDatasetsAsync(tenantA, cancellationToken)).Any(item => item.Id == "sales.orders"), "direct grants are untouched by groups");

            // Data Engineer and source grants through a group.
            var engineers = await admins.CreateGroupAsync(ownerContext, Group("Engineers", Roles.DataEngineer, [member.Id], sources: [new("source-a", "use")]), null, cancellationToken);
            created.Add(engineers.Id);
            Check((await sources.ListAsync(await Member(), cancellationToken)).Single() is { Alias: "source-a", YourAccess: "use" }
                && (await authoring.ListViewsAsync(await Member(), cancellationToken)).Any(view => view.Id == ApprovedA.ToString("D")),
                "a Data Engineer group with Use on a source lets members build datasets on it");
            await admins.UpdateGroupAsync(ownerContext, engineers.Id, Group("Engineers", Roles.DataEngineer, [member.Id]), null, cancellationToken);
            Check((await sources.ListAsync(await Member(), cancellationToken)).Count == 0, "without the group's source grant the source is hidden again");
            Check((await sources.GetAccessAsync(ownerContext, "source-a", cancellationToken)).Groups.Count == 0, "the source access list shows no group after the grant is removed");

            // Admin through a group.
            await admins.UpdateGroupAsync(ownerContext, engineers.Id, Group("Engineers", Roles.Admin, [member.Id]), null, cancellationToken);
            Check((await admins.ListGroupsAsync(await Member(), cancellationToken)).Count >= 2 && (await sources.ListAsync(await Member(), cancellationToken)).Single().YourAccess == "all",
                "the Admin role of a group administers users, groups and every data source");

            // No lock-out: the member is Admin only through Engineers.
            foreach (var change in new Func<Task>[] {
                async () => await admins.UpdateGroupAsync(await Member(), engineers.Id, Group("Engineers", Roles.Admin, []), null, cancellationToken),
                async () => await admins.UpdateGroupAsync(await Member(), engineers.Id, Group("Engineers", Roles.Viewer, [member.Id]), null, cancellationToken),
                async () => await admins.UpdateGroupAsync(await Member(), engineers.Id, Group("Engineers", Roles.Admin, [member.Id], enabled: false), null, cancellationToken),
                async () => await admins.DeleteGroupAsync(await Member(), engineers.Id, null, cancellationToken) })
                await ExpectPlatformAsync(change, 409, "an administrator cannot remove their own Admin rights through a group");
            var self = (await admins.ListAsync(await Member(), cancellationToken)).Single(user => user.Id == member.Id);
            var kept = await admins.UpdateAsync(await Member(), member.Id, new(self.DisplayName, true, false, false, new(false, false, false, false), [], [], Role: Roles.Viewer), null, cancellationToken);
            Check(kept.Role == "viewer" && kept.Effective.IsAdmin, "an administrator through a group may set their own role, because the group keeps them Admin");
            await ExpectPlatformAsync(() => admins.UpdateAsync(ownerContext, owner.UserId.ToString("D"), new("Group owner", true, false, false, new(false, false, false, false), [], [], Role: Roles.Viewer), null, cancellationToken),
                409, "a direct administrator cannot drop their own Admin role");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.UserGroupMembers WHERE GroupId=@g", ("@g", Guid.Parse(engineers.Id))) == 1, "refused changes leave the group unchanged");

            // Preset roles on a person.
            var engineer = await admins.UpdateAsync(ownerContext, member.Id, new("Group member", true, false, false, new(false, false, false, true), [], [], Role: Roles.DataEngineer), null, cancellationToken);
            Check(engineer is { Role: "dataEngineer", IsAdmin: false, CanCreateReports: true } && engineer.Author == new AdminAuthorRights(true, true, true, true),
                "a Data Engineer role sets the matching rights and may keep All data sources");
            await ExpectPlatformAsync(() => admins.UpdateAsync(ownerContext, member.Id, new("Group member", true, false, false, new(false, false, false, false), [], [], Role: "superuser"), null, cancellationToken),
                400, "an unknown role is refused");

            // Isolation and validation.
            foreach (var invalid in new[] {
                Group("Bad", Roles.Viewer, [foreign.UserId.ToString("D")]), Group("Bad", Roles.Viewer, [Guid.NewGuid().ToString("D")]), Group("Bad", Roles.Viewer, ["user-a"]),
                Group("Bad", Roles.Viewer, [], [new("sales.private", true, true)]), Group("Bad", Roles.Viewer, [], sources: [new("source-b", "use")]),
                Group("Bad", Roles.Viewer, [], sources: [new("source-a", "owner")]), Group("Bad", "superuser", []), Group(" ", Roles.Viewer, []),
                Group("Bad", Roles.Viewer, [], artifacts: [new("a-" + Guid.NewGuid().ToString("N"), true, false, false, false, false)]) })
                await ExpectPlatformAsync(() => admins.CreateGroupAsync(ownerContext, invalid, null, cancellationToken), 400, "another tenant's user or resource, an unknown id or a bad value is refused");
            var client = await admins.CreateClientAsync(ownerContext, new("Group probe client", ["query"]), null, cancellationToken);
            await ExpectPlatformAsync(() => admins.CreateGroupAsync(ownerContext, Group("Clients", Roles.Viewer, [client.Client.Id]), null, cancellationToken), 400, "an API client cannot be a group member");
            await ExpectPlatformAsync(() => admins.CreateGroupAsync(ownerContext, Group("analysts", Roles.Viewer, []), null, cancellationToken), 409, "group names are unique in a workspace, ignoring case");
            await ExpectPlatformAsync(() => admins.UpdateGroupAsync(foreignContext, analysts.Id, Group("Stolen", Roles.Admin, [foreign.UserId.ToString("D")]), null, cancellationToken), 404, "another tenant cannot change a group");
            await ExpectPlatformAsync(() => admins.DeleteGroupAsync(foreignContext, analysts.Id, null, cancellationToken), 404, "another tenant cannot delete a group");
            Check((await admins.ListGroupsAsync(foreignContext, cancellationToken)).All(group => group.Id != analysts.Id), "groups are listed only in their own workspace");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event IN(N'group_create',N'group_update') AND TenantId=N'tenant-a'") >= 5, "group changes are audited");

            // Delete.
            await admins.DeleteGroupAsync(ownerContext, analysts.Id, null, cancellationToken);
            created.Remove(analysts.Id);
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.UserGroups WHERE GroupId=@g", ("@g", Guid.Parse(analysts.Id))) == 0
                && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.GroupDatasetGrants WHERE GroupId=@g", ("@g", Guid.Parse(analysts.Id))) == 0, "deleting a group removes its members and grants");
        }
        finally
        {
            await SqlAsync("""
                DELETE drp.UserGroupMembers WHERE TenantId=N'tenant-a';
                DELETE drp.GroupDatasetGrants WHERE TenantId=N'tenant-a';
                DELETE drp.GroupArtifactGrants WHERE TenantId=N'tenant-a';
                DELETE drp.GroupDataSourceGrants WHERE TenantId=N'tenant-a';
                DELETE drp.UserGroups WHERE TenantId=N'tenant-a';
                """);
        }
    }
}
