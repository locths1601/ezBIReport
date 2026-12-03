using System.Text.Json;
using Reporting.Contracts;

var root = Directory.GetCurrentDirectory();
while (!Directory.Exists(Path.Combine(root, "examples")))
    root = Directory.GetParent(root)?.FullName ?? throw new Exception("Repository root not found.");
var options = ContractJson.CreateOptions();
var fixtures = new Dictionary<string, Type>
{
    ["dataset"] = typeof(DatasetDefinition),
    ["query"] = typeof(QueryRequest),
    ["report"] = typeof(ArtifactDefinition),
    ["dashboard"] = typeof(ArtifactDefinition),
    ["dashboard-v2"] = typeof(ArtifactDefinition),
    ["query-result"] = typeof(QueryResult),
    ["error"] = typeof(ApiError),
    ["artifact-response"] = typeof(ArtifactResponse),
    ["create-artifact"] = typeof(CreateArtifactRequest),
    ["save-artifact"] = typeof(SaveArtifactRequest),
    ["publish-artifact"] = typeof(PublishArtifactRequest),
    ["execute-artifact"] = typeof(ExecuteArtifactRequest),
    ["admin-approved-view-summary"] = typeof(ApprovedViewSummary),
    ["admin-approved-view-details"] = typeof(ApprovedViewDetails),
    ["admin-draft-write"] = typeof(DatasetDraftWrite),
    ["admin-create-draft"] = typeof(CreateDatasetDraftRequest),
    ["admin-save-draft"] = typeof(SaveDatasetDraftRequest),
    ["admin-validate-draft"] = typeof(ValidateDatasetDraftRequest),
    ["admin-publish-draft"] = typeof(PublishDatasetDraftRequest),
    ["admin-draft-response"] = typeof(DatasetDraftResponse),
    ["admin-data-source-details"] = typeof(DataSourceDetails),
    ["admin-register-data-source"] = typeof(RegisterDataSourceRequest),
    ["admin-update-data-source"] = typeof(UpdateDataSourceRequest),
    ["admin-data-source-access"] = typeof(DataSourceAccess),
    ["admin-data-source-access-write"] = typeof(UpdateDataSourceAccessRequest),
    ["admin-data-source-activity"] = typeof(DataSourceActivity[]),
    ["admin-group"] = typeof(AdminGroup),
    ["admin-group-write"] = typeof(AdminGroupWrite),
    ["admin-register-view"] = typeof(RegisterApprovedViewRequest),
    ["admin-view-candidate-search"] = typeof(ViewCandidateSearchRequest),
    ["auth-login"] = typeof(AuthLoginRequest),
    ["auth-session"] = typeof(AuthSession),
    ["auth-token-request"] = typeof(AuthTokenRequest),
    ["auth-change-password"] = typeof(AuthChangePasswordRequest),
    ["admin-create-user"] = typeof(AdminCreateUserRequest),
    ["admin-update-user"] = typeof(AdminUpdateUserRequest),
    ["admin-create-api-client"] = typeof(AdminCreateApiClientRequest),
    ["admin-update-api-client"] = typeof(AdminUpdateApiClientRequest),
    ["embed-token-request"] = typeof(EmbedTokenRequest),
    ["embed-settings"] = typeof(EmbedSettings),
    ["public-session-request"] = typeof(PublicSessionRequest),
    ["platform-create-workspace"] = typeof(PlatformCreateWorkspaceRequest),
    ["platform-update-workspace"] = typeof(PlatformUpdateWorkspaceRequest),
    ["platform-workspace"] = typeof(PlatformWorkspace),
    ["login-name-request"] = typeof(LoginNameRequest),
    ["platform-update-account"] = typeof(PlatformUpdateAccountRequest)
};
var checks = 0;
foreach (var (fixture, type) in fixtures)
{
    var text = File.ReadAllText(Path.Combine(root, "examples", fixture + ".json"));
    var value = JsonSerializer.Deserialize(text, type, options) ?? throw new Exception("Null fixture " + fixture);
    using var original = JsonDocument.Parse(text);
    using var serialized = JsonDocument.Parse(JsonSerializer.Serialize(value, type, options));
    if (!JsonElement.DeepEquals(original.RootElement, serialized.RootElement))
        throw new Exception("Wire roundtrip mismatch " + fixture);
    checks++;
}

void Reject<T>(string text)
{
    try { JsonSerializer.Deserialize<T>(text, options); }
    catch (JsonException) { checks++; return; }
    throw new Exception("Invalid DTO accepted: " + typeof(T).Name);
}
Reject<QueryRequest>("{}");
Reject<QueryRequest>("{\"SchemaVersion\":1}");
Reject<CreateArtifactRequest>("{\"definition\":null}");
Reject<ExecuteArtifactRequest>("{\"componentId\":\"table-1\"}");
Reject<CreateDatasetDraftRequest>("{\"draft\":null}");
Reject<ValidateDatasetDraftRequest>("{}");
Reject<PublishDatasetDraftRequest>("{\"expectedRevision\":1,\"tenantId\":\"other\"}");
Reject<DraftFieldInput>("{\"sourceFieldId\":\"c1\",\"id\":\"amount\",\"label\":\"Amount\",\"role\":\"measure\",\"allowedAggregations\":[\"sum\"],\"filterable\":true,\"sortable\":true,\"dataType\":\"decimal\"}");
Reject<QueryMeasure>("{\"field\":\"revenue\",\"aggregation\":\"sum\",\"alias\":null}");
// ADR-021: registration carries an alias and secret reference names only.
foreach (var hostile in new[] { "connectionString", "serverName", "databaseName", "password", "tenantId" })
    Reject<RegisterDataSourceRequest>($"{{\"alias\":\"sales\",\"secretReference\":\"env:DRP_SOURCE_SALES\",\"{hostile}\":\"x\"}}");
Reject<RegisterDataSourceRequest>("{\"alias\":\"sales\"}");
// ADR-031: an edit never names a target, tenant or alias; access grants carry a user id and use|manage only.
foreach (var hostile in new[] { "alias", "serverName", "databaseName", "connectionString", "tenantId" })
    Reject<UpdateDataSourceRequest>($"{{\"displayName\":\"Sales\",\"{hostile}\":\"x\"}}");
Reject<UpdateDataSourceRequest>("{\"enabled\":\"yes\"}");
Reject<UpdateDataSourceAccessRequest>("{\"grants\":[{\"userId\":\"6f1d2c8e-3b4a-4c5d-9e6f-7a8b9c0d1e2f\",\"access\":\"use\",\"tenantId\":\"t\"}]}");
Reject<UpdateDataSourceAccessRequest>("{}");
// ADR-031: a group write names its own members and grants only; it carries no tenant and no effective access.
foreach (var hostile in new[] { "tenantId", "appId", "effective", "groupId" })
    Reject<AdminGroupWrite>($"{{\"name\":\"HR\",\"role\":\"viewer\",\"enabled\":true,\"memberIds\":[],\"datasets\":[],\"artifacts\":[],\"sources\":[],\"{hostile}\":\"x\"}}");
Reject<AdminGroupWrite>("{\"name\":\"HR\",\"role\":\"viewer\",\"enabled\":true,\"datasets\":[],\"artifacts\":[],\"sources\":[]}");
if (JsonSerializer.Serialize(new UpdateDataSourceRequest(Enabled: false), options) != "{\"enabled\":false}") throw new Exception("Omitted edit fields must stay omitted.");
checks++;
Reject<RegisterApprovedViewRequest>("{\"schemaName\":\"reporting\",\"objectName\":\"v_sales\",\"name\":\"Sales\",\"sql\":\"SELECT 1\"}");
Reject<ViewCandidateSearchRequest>("{\"objectType\":\"view\",\"search\":\"x\",\"schemaName\":\"dbo\"}");
Reject<ViewCandidateSearchRequest>("{\"search\":\"x\"}");
Reject<RegisterApprovedViewRequest>("{\"schemaName\":\"dbo\",\"objectName\":\"usp_x\",\"name\":\"X\",\"objectType\":\"procedure\",\"parameters\":[{\"name\":\"@a\",\"value\":\"1\",\"sqlType\":\"int\"}]}");
var registration = JsonSerializer.Deserialize<RegisterDataSourceRequest>("{\"alias\":\"sales\",\"secretReference\":\"env:DRP_SOURCE_SALES\"}", options)!;
if (registration.ImportSecretReference is not null || JsonSerializer.Serialize(registration, options).Contains("importSecretReference"))
    throw new Exception("Omitted import secret reference must remain omitted.");
checks++;
foreach (var optional in new[] { "page", "components", "widgets", "pages" })
    foreach (var kind in new[] { "report", "dashboard" })
        Reject<ArtifactDefinition>($"{{\"schemaVersion\":1,\"kind\":\"{kind}\",\"name\":\"Example\",\"{optional}\":null}}");
Reject<DatasetDefinition>("{\"schemaVersion\":1,\"id\":\"x\",\"version\":1,\"name\":\"x\",\"description\":\"\",\"grain\":\"one row\",\"fields\":[],\"source\":{}}");
foreach (var attack in new[] { "raw-sql", "connection-string", "tenant-override", "nested-sql" })
    Reject<QueryRequest>(File.ReadAllText(Path.Combine(root, "examples", "attacks", attack + ".json")));
var explicitNull = JsonSerializer.Deserialize<QueryFilter>("{\"field\":\"region\",\"op\":\"eq\",\"value\":null}", options)!;
var omittedValue = JsonSerializer.Deserialize<QueryFilter>("{\"field\":\"region\",\"op\":\"isNull\"}", options)!;
var omittedAlias = JsonSerializer.Deserialize<QueryMeasure>("{\"field\":\"revenue\",\"aggregation\":\"sum\"}", options)!;
if (omittedAlias.Alias is not null || JsonSerializer.Serialize(omittedAlias, options).Contains("\"alias\""))
    throw new Exception("Omitted optional alias must remain omitted.");
checks++;
if (explicitNull.Value is not { ValueKind: JsonValueKind.Null } || omittedValue.Value is not null)
    throw new Exception("Explicit null must remain distinguishable from an omitted value.");
if (!JsonSerializer.Serialize(explicitNull, options).Contains("\"value\":null"))
    throw new Exception("Explicit null must survive serialization.");
checks += 2;
var adminDraft = new DatasetDraftWrite("sales.curated", "771fd594-30ba-45d2-b25f-f8b57c7d0cba", "Curated sales", "", "", [new("c1", "amount", "Amount", "measure", ["sum"], true, true)]);
var adminResponse = new DatasetDraftResponse("771fd594-30ba-45d2-b25f-f8b57c7d0cba", 1, "Draft", null, adminDraft);
var adminJson = JsonSerializer.Serialize(adminResponse, options);
var adminRoundtrip = JsonSerializer.Deserialize<DatasetDraftResponse>(adminJson, options)!;
if (adminRoundtrip.PublishedVersion is not null || adminRoundtrip.Draft.Grain != "" || adminRoundtrip.Draft.Fields.Count != 1)
    throw new Exception("Admin draft nullable publication/incomplete grain roundtrip mismatch.");
checks++;
// ADR-025: export requests take only the viewer's state and JPEG pictures; omitted options stay omitted.
Reject<ExportArtifactRequest>("{\"format\":\"pdf\",\"expectedPublishedVersion\":1,\"snapshot\":[{\"image\":\"/9j/\",\"width\":1,\"height\":1,\"url\":\"http://x\"}]}");
Reject<ExportArtifactRequest>("{\"format\":\"xlsx\",\"expectedPublishedVersion\":1,\"tenantId\":\"other\"}");
if (JsonSerializer.Serialize(new ExportArtifactRequest("xlsx", 1), options) != "{\"format\":\"xlsx\",\"expectedPublishedVersion\":1}") throw new Exception("Export options must stay omitted.");
checks++;
// ADR-026 phase 2: API client requests accept no authoring, admin or tenant fields; the OAuth response keeps RFC names.
foreach (var hostile in new[] { "isAdmin", "author", "tenantId", "clientSecret" })
    Reject<AdminUpdateApiClientRequest>($"{{\"name\":\"HR portal\",\"enabled\":true,\"scopes\":[\"query\"],\"datasets\":[],\"artifacts\":[],\"{hostile}\":true}}");
Reject<AdminCreateApiClientRequest>("{\"name\":\"HR portal\",\"scopes\":[\"query\"],\"secret\":\"x\"}");
var oauth = JsonSerializer.Serialize(new OAuthTokenResponse("e", "Bearer", 900, "query"), options);
if (oauth != "{\"access_token\":\"e\",\"token_type\":\"Bearer\",\"expires_in\":900,\"scope\":\"query\"}") throw new Exception("OAuth token response must use RFC 6749 names: " + oauth);
checks++;
// ADR-028: embed token requests carry no tenant, app or token fields; omitted options stay omitted.
foreach (var hostile in new[] { "tenantId", "appId", "scopes", "expiresAt" })
    Reject<EmbedTokenRequest>($"{{\"artifactId\":\"a\",\"{hostile}\":\"x\"}}");
Reject<EmbedTokenRequest>("{\"lockedFilters\":[]}");
// ADR-029: public link requests carry no tenant or secret hash; session requests only the secret.
// ADR-032: platform requests take no tenant context or secret beyond what they name.
Reject<LoginNameRequest>("{\"loginName\":\"acme.admin\",\"tenantId\":\"acme\"}");
Reject<PlatformUpdateAccountRequest>("{\"enabled\":true,\"isPlatformAdmin\":true}");
Reject<PlatformCreateWorkspaceRequest>("{\"tenantId\":\"acme\",\"tenantName\":\"Acme\",\"appId\":\"studio\",\"firstAdmin\":{\"loginName\":\"a.b\",\"password\":\"x\"}}");
Reject<PlatformCreateWorkspaceRequest>("{\"tenantId\":\"acme\",\"tenantName\":\"Acme\",\"appId\":\"studio\"}");
Reject<AdminCreatePublicLinkRequest>("{\"artifactId\":\"a\",\"tenantId\":\"x\"}");
Reject<PublicSessionRequest>("{\"secret\":\"x\",\"artifactId\":\"a\"}");
if (JsonSerializer.Serialize(new EmbedTokenRequest("a"), options) != "{\"artifactId\":\"a\"}") throw new Exception("Embed token options must stay omitted.");
checks++;
Console.WriteLine($"PASS: {checks} C# contract serialization/strict deserialization checks.");
