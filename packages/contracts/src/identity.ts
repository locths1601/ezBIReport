// ADR-026 phase 1: DRP accounts, sign-in and user administration. No type carries a password hash,
// a refresh token or a signing key; the refresh token only lives in an HttpOnly cookie.

export interface AuthLoginRequest { loginName: string; password: string }
export interface AuthUser { id: string; loginName: string; displayName: string }
export interface AuthWorkspace { tenantId: string; tenantName: string; appId: string; appName: string; isAdmin: boolean }
export interface AuthSession { user: AuthUser; workspaces: AuthWorkspace[]; mustChangePassword: boolean }
export interface AuthTokenRequest { tenantId: string; appId: string }
export interface AuthToken { accessToken: string; tokenType: 'Bearer'; expiresIn: number; user: AuthUser; workspace: AuthWorkspace }
export interface AuthChangePasswordRequest { currentPassword: string; newPassword: string }

export interface AdminAuthorRights { discover: boolean; manage: boolean; publish: boolean; manageSources: boolean }
export interface AdminDatasetGrant { datasetId: string; canRead: boolean; canQuery: boolean }
export interface AdminArtifactGrant { artifactId: string; canRead: boolean; canEdit: boolean; canPublish: boolean; canExecute: boolean; canExport: boolean }
export interface AdminUser {
  id: string; loginName: string; displayName: string; email: string | null; enabled: boolean; locked: boolean; mustChangePassword: boolean;
  lastSignInAt: string | null; isAdmin: boolean; canCreateReports: boolean; author: AdminAuthorRights;
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[];
}
export interface AdminCreateUserRequest { loginName: string; displayName: string; email?: string }
export interface AdminUpdateUserRequest {
  displayName: string; email?: string; enabled: boolean; isAdmin: boolean; canCreateReports: boolean; author: AdminAuthorRights;
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[];
}
export interface AdminCreatedUser { user: AdminUser; temporaryPassword: string }
export interface AdminTemporaryPassword { temporaryPassword: string }
export interface AdminAccessCatalog { datasets: { id: string; name: string }[]; artifacts: { id: string; name: string; kind: 'report' | 'dashboard' }[] }

// ADR-026 phase 2: API clients for other systems. The secret appears only in AdminCreatedApiClient and
// AdminApiClientSecret, once.
export const API_CLIENT_SCOPES = ['datasets:read', 'query', 'artifacts:read', 'artifacts:execute', 'export'] as const;
export type ApiClientScope = typeof API_CLIENT_SCOPES[number];
export interface AdminApiClient {
  id: string; name: string; enabled: boolean; expired: boolean; scopes: ApiClientScope[]; expiresAt: string | null;
  createdAt: string; secretRotatedAt: string; lastUsedAt: string | null; datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[];
}
export interface AdminCreateApiClientRequest { name: string; scopes: ApiClientScope[]; expiresAt?: string }
export interface AdminUpdateApiClientRequest { name: string; enabled: boolean; scopes: ApiClientScope[]; expiresAt?: string; datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[] }
export interface AdminCreatedApiClient { client: AdminApiClient; clientSecret: string }
export interface AdminApiClientSecret { clientSecret: string }
/** OAuth 2.0 token response for the client credentials grant (RFC 6749 names). */
export interface OAuthTokenResponse { access_token: string; token_type: 'Bearer'; expires_in: number; scope: string }
