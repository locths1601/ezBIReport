using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;
using Reporting.Migrations;

namespace Reporting.SqlTests;

// ADR-032 D4 / TASK-031: the administrator of one workspace cannot change the account of a person who is also in another.
internal sealed partial class SqlSuite
{
    private async Task CheckSharedAccountsAsync()
    {
        var metadata = databases.ConnectionString(databases.MetadataName);
        var admins = new SqlUserAdminService(metadataFactory, Issuer);
        var ownerA = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-a", "studio", "sh.owner-a", "Shared owner A", cancellationToken);
        var contextA = await repository.ResolveAsync(Issuer, ownerA.UserId.ToString("D"), "tenant-a", "studio", cancellationToken);
        var ownerB = await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-b", "studio", "sh.owner-b", "Shared owner B", cancellationToken);
        var contextB = await repository.ResolveAsync(Issuer, ownerB.UserId.ToString("D"), "tenant-b", "studio", cancellationToken);
        var person = (await admins.CreateAsync(contextA, new("sh.person", "Shared person", "person@example.test"), null, cancellationToken)).User;
        var userId = Guid.Parse(person.Id);
        AdminUpdateUserRequest Update(string name, string? email, bool enabled = true, string role = Roles.Viewer) =>
            new(name, enabled, false, false, new(false, false, false, false), [], [], email, role);
        Task<string> Hash() => ScalarAsync<string>("SELECT PasswordHash FROM drp.Users WHERE UserId=@u", ("@u", userId));
        Task<int> Refused(string action) => ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=@e AND Outcome=N'account_shared' AND UserId=@u AND TenantId=N'tenant-a'", ("@e", action), ("@u", userId));

        // Only in A: account-level actions work as before (AC-01).
        Check(!person.AccountShared, "a person in one workspace is not marked as shared");
        Check((await admins.ResetPasswordAsync(contextA, person.Id, null, cancellationToken)).TemporaryPassword.Length > 0, "an administrator resets the password of a person only in their workspace");
        Check((await admins.UpdateAsync(contextA, person.Id, Update("Shared person renamed", "person@example.test"), null, cancellationToken)).DisplayName == "Shared person renamed",
            "an administrator renames a person only in their workspace");

        // The operator adds the same account to B (the existing CLI path that creates shared accounts today).
        await AdminBootstrap.CreateAdminAsync(metadata, Issuer, "tenant-b", "studio", "sh.person", "ignored", cancellationToken);
        await SqlAsync("UPDATE drp.Users SET FailedAttempts=0, LockoutUntil=DATEADD(minute,15,SYSUTCDATETIME()) WHERE UserId=@u", ("@u", userId));
        await SqlAsync("INSERT drp.RefreshTokens(TokenHash,UserId,FamilyId,IssuedAt,ExpiresAt,FamilyExpiresAt) VALUES(CAST(CRYPT_GEN_RANDOM(32) AS binary(32)),@u,NEWID(),SYSUTCDATETIME(),DATEADD(day,1,SYSUTCDATETIME()),DATEADD(day,1,SYSUTCDATETIME()))", ("@u", userId));
        var hashBefore = await Hash();
        var listed = (await admins.ListAsync(contextA, cancellationToken)).Single(user => user.Id == person.Id);
        Check(listed.AccountShared && listed.Locked, "the user list marks an account also enabled in another workspace as shared");
        Check(!(await admins.ListAsync(contextA, cancellationToken)).Single(user => user.Id == ownerA.UserId.ToString("D")).AccountShared, "an account only in this workspace stays unshared in the list");

        // Shared: account-level actions are refused, audited and change nothing (AC-02).
        foreach (var (name, action) in new (string, Func<Task>)[]
        {
            ("password_reset", () => admins.ResetPasswordAsync(contextA, person.Id, null, cancellationToken)),
            ("user_unlock", () => admins.UnlockAsync(contextA, person.Id, null, cancellationToken)),
            ("user_update", () => admins.UpdateAsync(contextA, person.Id, Update("Taken over", "person@example.test"), null, cancellationToken)),
        })
        {
            try { await action(); throw new TestFailure($"FAIL: {name} on a shared account was not refused."); }
            catch (PlatformException error) when (error.Status == 409 && error.Code == "account_shared")
            {
                Check(!error.Message.Contains("tenant-b", StringComparison.OrdinalIgnoreCase) && !error.Message.Contains("Shared owner B", StringComparison.Ordinal),
                    $"{name} on a shared account is refused with account_shared and names no other workspace");
            }
            Check(await Refused(name) == 1, $"{name} refused on a shared account leaves one audit row");
        }
        await ExpectPlatformAsync(() => admins.UpdateAsync(contextA, person.Id, Update("Shared person renamed", "new@example.test"), null, cancellationToken), 409,
            "changing only the e-mail of a shared account is refused");
        Check(await Hash() == hashBefore
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.RefreshTokens WHERE UserId=@u AND RevokedAt IS NULL", ("@u", userId)) == 1
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Users WHERE UserId=@u AND LockoutUntil IS NOT NULL AND DisplayName=N'Shared person renamed' AND Email=N'person@example.test'", ("@u", userId)) == 1,
            "a refused action leaves the password, sessions, lockout, name and e-mail unchanged");

        // Shared: the membership in A is still managed from A (AC-04).
        var asCreator = await admins.UpdateAsync(contextA, person.Id, Update("Shared person renamed", "person@example.test", role: Roles.ReportCreator), null, cancellationToken);
        Check(asCreator.Role == Roles.ReportCreator && asCreator.AccountShared, "an administrator still changes the role of a shared account in their workspace");
        var disabledHere = await admins.UpdateAsync(contextA, person.Id, Update("Shared person renamed", "person@example.test", enabled: false), null, cancellationToken);
        Check(!disabledHere.Enabled
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Memberships WHERE TenantId=N'tenant-b' AND Subject=@s AND IsEnabled=1", ("@s", person.Id)) == 1
            && await ScalarAsync<bool>("SELECT IsEnabled FROM drp.Users WHERE UserId=@u", ("@u", userId)),
            "disabling a shared account in one workspace leaves it enabled in the other and as an account");
        Check((await admins.ListAsync(contextB, cancellationToken)).Single(user => user.Id == person.Id).AccountShared == false,
            "seen from the other workspace, an account whose only other membership is disabled is not shared");

        // B's administrator is refused the same way while A's membership is enabled.
        await admins.UpdateAsync(contextA, person.Id, Update("Shared person renamed", "person@example.test"), null, cancellationToken);
        await ExpectPlatformAsync(() => admins.ResetPasswordAsync(contextB, person.Id, null, cancellationToken), 409, "the other workspace's administrator is refused too");

        // A disabled membership elsewhere does not count (AC-03).
        await SqlAsync("UPDATE drp.Memberships SET IsEnabled=0 WHERE TenantId=N'tenant-b' AND AppId=N'studio' AND Subject=@s", ("@s", person.Id));
        Check(!(await admins.ListAsync(contextA, cancellationToken)).Single(user => user.Id == person.Id).AccountShared
            && (await admins.ResetPasswordAsync(contextA, person.Id, null, cancellationToken)).TemporaryPassword.Length > 0,
            "once the other membership is disabled the account is no longer shared and can be reset");

        // The operator resets any account from the command line, audited without an actor.
        await SqlAsync("UPDATE drp.Memberships SET IsEnabled=1 WHERE TenantId=N'tenant-b' AND AppId=N'studio' AND Subject=@s", ("@s", person.Id));
        var hashBeforeCli = await Hash();
        var temporary = await AdminBootstrap.ResetPasswordAsync(metadata, "sh.person", cancellationToken);
        Check(temporary.Length > 0 && await Hash() != hashBeforeCli
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'account_password_reset' AND Outcome=N'success' AND UserId=@u AND ActorUserId IS NULL", ("@u", userId)) == 1,
            "the operator resets a shared account from the command line, audited");
        await ExpectMigrationRejectedAsync(() => AdminBootstrap.ResetPasswordAsync(metadata, "sh.nobody", cancellationToken), "the command line refuses an unknown login name");
    }
}
