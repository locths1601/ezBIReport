using System.Text.Json.Serialization;

namespace Reporting.Contracts;

// ADR-026 phase 1: DRP accounts, sign-in and user administration. No contract carries a password hash,
// a refresh token or a signing key; passwords only travel in requests, and temporary passwords once.

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthLoginRequest(string LoginName, string Password);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthUser(string Id, string LoginName, string DisplayName);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthWorkspace(string TenantId, string TenantName, string AppId, string AppName, bool IsAdmin);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
/// <summary>ADR-032: <c>IsPlatformAdmin</c> lets the person open the Platform area (workspace lifecycle, no data access).</summary>
public sealed record AuthSession(AuthUser User, IReadOnlyList<AuthWorkspace> Workspaces, bool MustChangePassword, bool IsPlatformAdmin = false);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthTokenRequest(string TenantId, string AppId);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthToken(string AccessToken, string TokenType, int ExpiresIn, AuthUser User, AuthWorkspace Workspace);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthChangePasswordRequest(string CurrentPassword, string NewPassword);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAuthorRights(bool Discover, bool Manage, bool Publish, bool ManageSources);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminDatasetGrant(string DatasetId, bool CanRead, bool CanQuery);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminArtifactGrant(string ArtifactId, bool CanRead, bool CanEdit, bool CanPublish, bool CanExecute, bool CanExport);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
/// <summary>
/// ADR-031: <c>Role</c> is the person's own preset (viewer, reportCreator, dataEngineer, admin) or custom; <c>Effective</c> adds their enabled groups.
/// ADR-032 D4: <c>AccountShared</c> is true when the account is also enabled in another workspace (which one is not disclosed);
/// its password, lock, display name and e-mail then cannot be changed from this workspace.
/// </summary>
public sealed record AdminUser(string Id, string LoginName, string DisplayName, string? Email, bool Enabled, bool Locked, bool MustChangePassword,
    DateTimeOffset? LastSignInAt, bool IsAdmin, bool CanCreateReports, AdminAuthorRights Author,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts,
    string Role, IReadOnlyList<AdminUserGroupRef> Groups, AdminEffectiveAccess Effective, bool AccountShared);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminUserGroupRef(string Id, string Name, string Role, bool Enabled);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminEffectiveAccess(bool IsAdmin, bool CanCreateReports, AdminAuthorRights Author,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreateUserRequest(string LoginName, string DisplayName,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Email = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminUpdateUserRequest(string DisplayName, bool Enabled, bool IsAdmin, bool CanCreateReports, AdminAuthorRights Author,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Email = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Role = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreatedUser(AdminUser User, string TemporaryPassword);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminTemporaryPassword(string TemporaryPassword);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessDataset(string Id, string Name);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessArtifact(string Id, string Name, string Kind);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessCatalog(IReadOnlyList<AdminAccessDataset> Datasets, IReadOnlyList<AdminAccessArtifact> Artifacts, IReadOnlyList<AdminAccessSource> Sources);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessSource(string Alias, string Name);

// ADR-031: user groups with a preset role, members and grants. Access is "use" or "manage" for data sources.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminGroupMember(string UserId, string LoginName, string DisplayName);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminSourceGrant(string Alias, string Access);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminGroup(string Id, string Name, string? Description, string Role, bool Enabled, IReadOnlyList<AdminGroupMember> Members,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts, IReadOnlyList<AdminSourceGrant> Sources);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminGroupWrite(string Name, string Role, bool Enabled, IReadOnlyList<string> MemberIds,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts, IReadOnlyList<AdminSourceGrant> Sources,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Description = null);

// ADR-026 phase 2: API clients for other systems. The client secret appears only in AdminCreatedApiClient and
// AdminApiClientSecret, once. Scopes: datasets:read, query, artifacts:read, artifacts:execute, export.

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminApiClient(string Id, string Name, bool Enabled, bool Expired, IReadOnlyList<string> Scopes, DateTimeOffset? ExpiresAt,
    DateTimeOffset CreatedAt, DateTimeOffset SecretRotatedAt, DateTimeOffset? LastUsedAt,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreateApiClientRequest(string Name, IReadOnlyList<string> Scopes,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ExpiresAt = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminUpdateApiClientRequest(string Name, bool Enabled, IReadOnlyList<string> Scopes,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ExpiresAt = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreatedApiClient(AdminApiClient Client, string ClientSecret);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminApiClientSecret(string ClientSecret);

/// <summary>OAuth 2.0 token response (RFC 6749 §5.1) for the client credentials grant; names follow the RFC.</summary>
public sealed record OAuthTokenResponse(
    [property: JsonPropertyName("access_token")] string AccessToken,
    [property: JsonPropertyName("token_type")] string TokenType,
    [property: JsonPropertyName("expires_in")] int ExpiresIn,
    [property: JsonPropertyName("scope")] string Scope);
/// <summary>OAuth 2.0 error response (RFC 6749 §5.2).</summary>
public sealed record OAuthError(
    [property: JsonPropertyName("error")] string Error,
    [property: JsonPropertyName("error_description")] string ErrorDescription);

// ADR-028: secure embed links. An API client with the embed:issue scope mints an embed token for one published
// artifact; locked filters and parameters are added by the server to every query and export of that embed.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmbedTokenRequest(string ArtifactId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<QueryFilter>? LockedFilters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ProcedureArgument>? LockedParameters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? AllowExport = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? LifetimeMinutes = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ViewerLabel = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmbedTokenResponse(string EmbedToken, string TokenType, DateTimeOffset ExpiresAt, string EmbedUrl, bool AllowExport);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EmbedSettings(bool Enabled, IReadOnlyList<string> AllowedOrigins, int DefaultLifetimeMinutes, int MaxLifetimeMinutes, bool PublicLinksEnabled);

// ADR-029: public links ("Publish to web"). The URL secret appears only in AdminCreatedPublicLink, once, and in the
// anonymous session request body.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminPublicLink(string Id, string Title, string ArtifactId, bool AllowExport, int LockedFilterCount,
    DateTimeOffset CreatedAt, DateTimeOffset? ExpiresAt, DateTimeOffset? RevokedAt, string State);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreatePublicLinkRequest(string ArtifactId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Title = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? AllowExport = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ExpiresAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<QueryFilter>? LockedFilters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ProcedureArgument>? LockedParameters = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreatedPublicLink(AdminPublicLink Link, string Url);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublicSessionRequest(string Secret);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublicSession(string EmbedToken, string TokenType, DateTimeOffset ExpiresAt, string ArtifactId, string Title);

// ADR-032 / TASK-032: platform administration. A platform token carries no tenant; these contracts carry no data of a
// workspace (counts only), no password hash and no secret apart from a temporary password shown once.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AuthPlatformToken(string AccessToken, string TokenType, int ExpiresIn, AuthUser User);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformApplication(string AppId, string Name);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformWorkspaceCounts(int Members, int ApiClients, int Datasets, int Reports, int DataSources);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformWorkspace(string TenantId, string TenantName, string AppId, string AppName, bool Enabled, bool PublicLinksEnabled,
    DateTimeOffset? CreatedAt, int Admins, PlatformWorkspaceCounts Counts);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformWorkspaceList(IReadOnlyList<PlatformWorkspace> Workspaces, IReadOnlyList<PlatformApplication> Applications, string? DefaultAppId, bool PublicLinksAvailable);
/// <summary>The first administrator: an existing account by login name, or a new one (display name required then).</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformFirstAdmin(string LoginName,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? DisplayName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Email = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformCreateWorkspaceRequest(string TenantId, string TenantName, string AppId, PlatformFirstAdmin FirstAdmin);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformWorkspaceAdmin(string UserId, string LoginName, string DisplayName, bool Enabled, bool ViaGroup);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformCreatedWorkspace(PlatformWorkspace Workspace, PlatformWorkspaceAdmin Admin, bool AccountCreated, string? TemporaryPassword);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformUpdateWorkspaceRequest(string TenantName, bool Enabled, bool PublicLinksEnabled);
/// <summary>An exact login name: adding an administrator or an existing account, or looking an account up. No search.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LoginNameRequest(string LoginName);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformAccount(string UserId, string LoginName, string DisplayName, string? Email, bool Enabled, bool Locked, int Workspaces, bool IsPlatformAdmin);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlatformUpdateAccountRequest(bool Enabled);
