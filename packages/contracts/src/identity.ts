// ADR-026 phase 1: DRP accounts, sign-in and user administration. No type carries a password hash,
// a refresh token or a signing key; the refresh token only lives in an HttpOnly cookie.

export interface AuthLoginRequest { loginName: string; password: string }
export interface AuthUser { id: string; loginName: string; displayName: string }
export interface AuthWorkspace { tenantId: string; tenantName: string; appId: string; appName: string; isAdmin: boolean }
/** ADR-032: `isPlatformAdmin` lets the person open the Platform area (workspace lifecycle, no data access). */
export interface AuthSession { user: AuthUser; workspaces: AuthWorkspace[]; mustChangePassword: boolean; isPlatformAdmin: boolean }
export interface AuthTokenRequest { tenantId: string; appId: string }
export interface AuthToken { accessToken: string; tokenType: 'Bearer'; expiresIn: number; user: AuthUser; workspace: AuthWorkspace }
export interface AuthChangePasswordRequest { currentPassword: string; newPassword: string }

export interface AdminAuthorRights { discover: boolean; manage: boolean; publish: boolean; manageSources: boolean }
export interface AdminDatasetGrant { datasetId: string; canRead: boolean; canQuery: boolean }
export interface AdminArtifactGrant { artifactId: string; canRead: boolean; canEdit: boolean; canPublish: boolean; canExecute: boolean; canExport: boolean }
/** ADR-031: preset roles. A role gives capabilities only; data access always comes from grants. */
export const ROLES = ['viewer', 'reportCreator', 'dataEngineer', 'admin'] as const;
export type Role = typeof ROLES[number];
export interface AdminUserGroupRef { id: string; name: string; role: Role; enabled: boolean }
/** Own role and grants together with those of every enabled group (read-only). */
export interface AdminEffectiveAccess { isAdmin: boolean; canCreateReports: boolean; author: AdminAuthorRights; datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[] }
export interface AdminUser {
  id: string; loginName: string; displayName: string; email: string | null; enabled: boolean; locked: boolean; mustChangePassword: boolean;
  lastSignInAt: string | null; isAdmin: boolean; canCreateReports: boolean; author: AdminAuthorRights;
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[];
  role: Role | 'custom'; groups: AdminUserGroupRef[]; effective: AdminEffectiveAccess;
  /** ADR-032 D4: also enabled in another workspace; password, lock, name and e-mail cannot be changed here (`account_shared`). */
  accountShared: boolean;
}
export interface AdminCreateUserRequest { loginName: string; displayName: string; email?: string }
export interface AdminUpdateUserRequest {
  displayName: string; email?: string; enabled: boolean; isAdmin: boolean; canCreateReports: boolean; author: AdminAuthorRights;
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[];
  /** When given, the server sets isAdmin, canCreateReports and author from the preset. */
  role?: Role;
}
export interface AdminCreatedUser { user: AdminUser; temporaryPassword: string }
export interface AdminTemporaryPassword { temporaryPassword: string }
export interface AdminAccessCatalog { datasets: { id: string; name: string }[]; artifacts: { id: string; name: string; kind: 'report' | 'dashboard' }[]; sources: { alias: string; name: string }[] }
export interface AdminGroupMember { userId: string; loginName: string; displayName: string }
export interface AdminSourceGrant { alias: string; access: 'use' | 'manage' }
export interface AdminGroup {
  id: string; name: string; description: string | null; role: Role; enabled: boolean; members: AdminGroupMember[];
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[]; sources: AdminSourceGrant[];
}
export interface AdminGroupWrite {
  name: string; description?: string; role: Role; enabled: boolean; memberIds: string[];
  datasets: AdminDatasetGrant[]; artifacts: AdminArtifactGrant[]; sources: AdminSourceGrant[];
}

// ADR-026 phase 2: API clients for other systems. The secret appears only in AdminCreatedApiClient and
// AdminApiClientSecret, once.
export const API_CLIENT_SCOPES = ['datasets:read', 'query', 'artifacts:read', 'artifacts:execute', 'export', 'embed:issue'] as const;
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

// ADR-028: secure embed links. Minted server-to-server by an API client with the embed:issue scope.
export interface EmbedLockedFilter { field: string; op: 'eq' | 'in'; value: string | number | boolean | null | (string | number | boolean | null)[] }
export interface EmbedTokenRequest {
  artifactId: string; lockedFilters?: EmbedLockedFilter[]; lockedParameters?: { name: string; value: string }[];
  allowExport?: boolean; lifetimeMinutes?: number; viewerLabel?: string;
}
export interface EmbedTokenResponse { embedToken: string; tokenType: 'Bearer'; expiresAt: string; embedUrl: string; allowExport: boolean }
export interface EmbedSettings { enabled: boolean; allowedOrigins: string[]; defaultLifetimeMinutes: number; maxLifetimeMinutes: number; publicLinksEnabled: boolean }

// ADR-029: public links ("Publish to web"). The URL (with its secret) is returned once, at creation.
export type PublicLinkState = 'active' | 'expired' | 'revoked';
export interface AdminPublicLink {
  id: string; title: string; artifactId: string; allowExport: boolean; lockedFilterCount: number;
  createdAt: string; expiresAt: string | null; revokedAt: string | null; state: PublicLinkState;
}
export interface AdminCreatePublicLinkRequest {
  artifactId: string; title?: string; allowExport?: boolean; expiresAt?: string;
  lockedFilters?: EmbedLockedFilter[]; lockedParameters?: { name: string; value: string }[];
}
export interface AdminCreatedPublicLink { link: AdminPublicLink; url: string }
export interface PublicSessionRequest { secret: string }
export interface PublicSession { embedToken: string; tokenType: 'Bearer'; expiresAt: string; artifactId: string; title: string }

// ADR-032 / TASK-032: platform administration. Counts only, never names of datasets or reports.
/** A platform token names no workspace and works only on /v1/platform. */
export interface AuthPlatformToken { accessToken: string; tokenType: 'Bearer'; expiresIn: number; user: AuthUser }
export interface PlatformApplication { appId: string; name: string }
export interface PlatformWorkspaceCounts { members: number; apiClients: number; datasets: number; reports: number; dataSources: number }
export interface PlatformWorkspace {
  tenantId: string; tenantName: string; appId: string; appName: string; enabled: boolean;
  /** The workspace's own switch; public links also need the deployment switch (`publicLinksAvailable`). */
  publicLinksEnabled: boolean;
  createdAt: string | null; admins: number; counts: PlatformWorkspaceCounts;
}
export interface PlatformWorkspaceList { workspaces: PlatformWorkspace[]; applications: PlatformApplication[]; defaultAppId: string | null; publicLinksAvailable: boolean }
/** An existing account by exact login name, or a new account (displayName required then). */
export interface PlatformFirstAdmin { loginName: string; displayName?: string; email?: string }
export interface PlatformCreateWorkspaceRequest { tenantId: string; tenantName: string; appId: string; firstAdmin: PlatformFirstAdmin }
export interface PlatformWorkspaceAdmin { userId: string; loginName: string; displayName: string; enabled: boolean; viaGroup: boolean }
export interface PlatformCreatedWorkspace { workspace: PlatformWorkspace; admin: PlatformWorkspaceAdmin; accountCreated: boolean; temporaryPassword: string | null }
export interface PlatformUpdateWorkspaceRequest { tenantName: string; enabled: boolean; publicLinksEnabled: boolean }
export interface LoginNameRequest { loginName: string }
export interface PlatformAccount { userId: string; loginName: string; displayName: string; email: string | null; enabled: boolean; locked: boolean; workspaces: number; isPlatformAdmin: boolean }
export interface PlatformUpdateAccountRequest { enabled: boolean }
