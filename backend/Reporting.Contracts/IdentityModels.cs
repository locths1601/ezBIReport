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
public sealed record AuthSession(AuthUser User, IReadOnlyList<AuthWorkspace> Workspaces, bool MustChangePassword);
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
public sealed record AdminUser(string Id, string LoginName, string DisplayName, string? Email, bool Enabled, bool Locked, bool MustChangePassword,
    DateTimeOffset? LastSignInAt, bool IsAdmin, bool CanCreateReports, AdminAuthorRights Author,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreateUserRequest(string LoginName, string DisplayName,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Email = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminUpdateUserRequest(string DisplayName, bool Enabled, bool IsAdmin, bool CanCreateReports, AdminAuthorRights Author,
    IReadOnlyList<AdminDatasetGrant> Datasets, IReadOnlyList<AdminArtifactGrant> Artifacts,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Email = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminCreatedUser(AdminUser User, string TemporaryPassword);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminTemporaryPassword(string TemporaryPassword);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessDataset(string Id, string Name);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessArtifact(string Id, string Name, string Kind);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AdminAccessCatalog(IReadOnlyList<AdminAccessDataset> Datasets, IReadOnlyList<AdminAccessArtifact> Artifacts);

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
