using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure;
using Reporting.Api;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http.Features;
using Reporting.Infrastructure.SqlServer;
using Reporting.Rendering;

var app = ApiBootstrap.Build(args);
await app.RunAsync();

public static partial class ApiBootstrap
{
    [GeneratedRegex("^/v1/artifacts/[^/]{1,100}/export$", RegexOptions.CultureInvariant)] private static partial Regex ExportRoute();
    public static WebApplication Build(string[] args)
    {
        var builder = WebApplication.CreateBuilder(args);
        // Framework request-start logs include the complete URL before middleware
        // can reject a token/connection string supplied in a query. Do not emit it.
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
        var maxNonExcelRequestBodyBytes = builder.Configuration.GetValue<int?>("System:MaxNonExcelRequestBodyBytes") ?? 262144;
        var maxJsonDepth = builder.Configuration.GetValue<int?>("System:MaxJsonDepth") ?? 32;
        if (maxNonExcelRequestBodyBytes is < 1024 or > 10 * 1024 * 1024 || maxJsonDepth is < 1 or > 64)
            throw new InvalidOperationException("System request limits are invalid.");
        var excelLimits = new ExcelImportLimits(
            builder.Configuration.GetValue<int?>("ExcelImport:MaxFileBytes") ?? 5 * 1024 * 1024,
            builder.Configuration.GetValue<int?>("ExcelImport:MaxExpandedBytes") ?? 32 * 1024 * 1024,
            builder.Configuration.GetValue<int?>("ExcelImport:MaxRows") ?? 5000,
            builder.Configuration.GetValue<int?>("ExcelImport:MaxColumns") ?? 50,
            builder.Configuration.GetValue<int?>("ExcelImport:MaxCellCharacters") ?? 4000,
            builder.Configuration.GetValue<int?>("ExcelImport:MaxTotalCharacters") ?? 16 * 1024 * 1024);
        if (excelLimits.MaxFileBytes is < 1024 or > 50 * 1024 * 1024 || excelLimits.MaxExpandedBytes is < 1024 or > 64 * 1024 * 1024 ||
            excelLimits.MaxRows is < 1 or > 100000 || excelLimits.MaxColumns is < 1 or > 50 || excelLimits.MaxCellCharacters is < 1 or > 4000 ||
            excelLimits.MaxTotalCharacters is < 1 or > 64 * 1024 * 1024 || (long)excelLimits.MaxRows * excelLimits.MaxColumns > 250000)
            throw new InvalidOperationException("Excel import limits are invalid.");
        var excelReaderRole = builder.Configuration["ExcelImport:ReaderRole"] ?? "drp_query_reader";
        if (!Regex.IsMatch(excelReaderRole, "\\A[A-Za-z][A-Za-z0-9_]{0,127}\\z", RegexOptions.CultureInvariant))
            throw new InvalidOperationException("Excel import reader role is invalid.");
        builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = excelLimits.MaxFileBytes + 65536L);
        builder.Services.Configure<FormOptions>(options =>
        {
            options.MultipartBodyLengthLimit = excelLimits.MaxFileBytes + 65536L;
            options.ValueLengthLimit = 16384;
            options.MultipartHeadersLengthLimit = 8192;
        });
        builder.Services.ConfigureHttpJsonOptions(options =>
        {
            options.SerializerOptions.PropertyNameCaseInsensitive = false;
            options.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
            options.SerializerOptions.RespectRequiredConstructorParameters = true;
            options.SerializerOptions.RespectNullableAnnotations = true;
            options.SerializerOptions.MaxDepth = maxJsonDepth;
        });
        builder.Services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);
        builder.Services.AddSingleton<IReportFileRenderer, ReportFileRenderer>();
        builder.Services.AddSingleton<ReportExportService>();
        // Host applications calling /v1 from the browser; http:// and https:// origins (ADR-030 addendum).
        var cors = CorsConfiguration.Read(builder.Configuration);
        builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy.WithOrigins(cors.Origins).WithMethods(cors.Methods).WithHeaders(cors.Headers)));
        builder.Services.AddScoped<ContextAccessor>();
        builder.Services.AddScoped<Reporting.Infrastructure.Identity.EmbedAccessor>();
        // ADR-028: origins that may frame /embed pages; empty turns embedding off.
        var embedSettings = EmbedEndpoints.Read(builder.Configuration);
        // ADR-029: public links are off unless PublicLinks:Enabled is true.
        var publicLinks = PublicLinkEndpoints.Read(builder.Configuration);
        // ADR-026: DRP accounts; the signing key lives outside Git.
        var identitySettings = IdentityEndpoints.Read(builder.Configuration);
        Reporting.Infrastructure.Identity.TokenIssuer? tokenIssuer = null;
        if (identitySettings.Enabled)
        {
            tokenIssuer = IdentityEndpoints.CreateIssuer(identitySettings, builder.Configuration);
            builder.Services.AddSingleton(tokenIssuer);
            IdentityEndpoints.AddRateLimits(builder.Services, identitySettings);
        }
        var connectionString = builder.Configuration["Metadata:ConnectionString"];
        if (string.IsNullOrWhiteSpace(connectionString)) throw new InvalidOperationException("Server metadata connection must be configured.");
        var allowInsecure = builder.Configuration.GetValue<bool>("Metadata:AllowInsecureDevelopment");
        if (allowInsecure && !builder.Environment.IsDevelopment()) throw new InvalidOperationException("Insecure SQL transport is Development-only.");
        // ADR-030 addendum (2026-11-29): an explicit, temporary operator choice to accept a SQL Server certificate that
        // cannot be verified (TrustServerCertificate=True) outside Development. Encryption stays mandatory.
        var allowUnverifiedCertificate = builder.Configuration.GetValue<bool>("Metadata:AllowUnverifiedSqlCertificate");
        var timeout = builder.Configuration.GetValue<int?>("Metadata:CommandTimeoutSeconds") ?? 10;
        builder.Services.AddSingleton(new SqlMetadataConnectionFactory(connectionString, allowInsecure, timeout, allowUnverifiedCertificate));
        builder.Services.AddSingleton<SqlMetadataRepository>();
        builder.Services.AddSingleton<IDatasetCatalog>(services => services.GetRequiredService<SqlMetadataRepository>());
        builder.Services.AddSingleton<ISqlMembershipRepository>(services => services.GetRequiredService<SqlMetadataRepository>());
        builder.Services.AddSingleton<IDatasetSourceRepository>(services => services.GetRequiredService<SqlMetadataRepository>());
        // ADR-022: server-local connections file (never in Git); edits apply without a restart.
        var connectionsPath = builder.Configuration["ConnectionsFile:Path"];
        if (string.IsNullOrWhiteSpace(connectionsPath)) connectionsPath = Path.Combine(builder.Environment.ContentRootPath, "connections.json");
        var connectionsFile = ConnectionsFileSource.Load(connectionsPath, DataSourceEndpoints.ConfiguredAssignments(builder.Configuration),
            message => Console.Error.WriteLine("warn: " + message));
        builder.Services.AddSingleton(connectionsFile);
        builder.Services.AddSingleton<IConnectionSecretProvider>(new EnvironmentConnectionSecretProvider(connectionsFile));
        builder.Services.AddSingleton(services => new SqlDatasetAuthoringService(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IConnectionSecretProvider>(), allowInsecure));
        builder.Services.AddSingleton<IAdminDatasetService>(services => services.GetRequiredService<SqlDatasetAuthoringService>());
        builder.Services.AddSingleton<IDataSourceAdminService>(services => new SqlDataSourceAdminService(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IConnectionSecretProvider>(),
            () => connectionsFile.Assignments, allowInsecure, tokenIssuer?.Issuer));
        builder.Services.AddSingleton<ExcelWorkbookReader>(_ => new ExcelWorkbookReader(excelLimits));
        builder.Services.AddSingleton<IExcelImportService>(services => new SqlExcelImportService(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IConnectionSecretProvider>(),
            services.GetRequiredService<SqlDatasetAuthoringService>(),
            services.GetRequiredService<ExcelWorkbookReader>(),
            excelReaderRole,
            allowInsecure));
        builder.Services.AddSingleton<ITenantConnectionFactory>(services => new SqlTenantConnectionFactory(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IDatasetSourceRepository>(),
            services.GetRequiredService<IConnectionSecretProvider>(), allowInsecure));
        var queryTimeout = builder.Configuration.GetValue<int?>("Query:CommandTimeoutSeconds") ?? 10;
        var queryConcurrency = builder.Configuration.GetValue<int?>("Query:MaxConcurrentPerTenant") ?? 4;
        if (queryTimeout is < 1 or > 30 || queryConcurrency is < 1 or > 32) throw new InvalidOperationException("SQL query limits are invalid.");
        builder.Services.AddSingleton(services => new SqlDatasetSchemaInspector(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IConnectionSecretProvider>(), allowInsecure));
        // ADR-037: design-time cache of stored-procedure results (opt-in per query with sourceCache). On by default;
        // a source still runs live until its DBA set up reporting_cache and it has an Excel import writer.
        var procedureCacheEnabled = builder.Configuration.GetValue<bool?>("ProcedureCache:Enabled") ?? true;
        if (procedureCacheEnabled)
        {
            builder.Services.AddSingleton(services => new SqlProcedureResultCache(
                services.GetRequiredService<SqlMetadataConnectionFactory>(),
                services.GetRequiredService<IConnectionSecretProvider>(), allowInsecure));
            builder.Services.AddHostedService<ProcedureCacheCleanup>();
        }
        builder.Services.AddSingleton<IQueryExecutor>(services => new SqlQueryExecutor(
            services.GetRequiredService<IDatasetCatalog>(),
            services.GetRequiredService<IDatasetSourceRepository>(),
            services.GetRequiredService<ITenantConnectionFactory>(),
            services.GetRequiredService<SqlDatasetSchemaInspector>(),
            queryTimeout,
            queryConcurrency,
            resultCache: procedureCacheEnabled ? services.GetRequiredService<SqlProcedureResultCache>() : null));
        builder.Services.AddSingleton<IArtifactStore>(services => new SqlArtifactStore(
            services.GetRequiredService<SqlMetadataConnectionFactory>(),
            services.GetRequiredService<IDatasetCatalog>(),
            services.GetRequiredService<IQueryExecutor>()));
        builder.Services.AddHostedService<SqlMetadataStartupCheck>();
        if (tokenIssuer is not null)
        {
            builder.Services.AddSingleton(services => new Reporting.Infrastructure.Identity.SqlIdentityService(services.GetRequiredService<SqlMetadataConnectionFactory>(), tokenIssuer));
            builder.Services.AddSingleton(services => new Reporting.Infrastructure.Identity.SqlUserAdminService(services.GetRequiredService<SqlMetadataConnectionFactory>(), tokenIssuer.Issuer));
            // ADR-032: platform administration (workspaces), and the per-workspace public-link switch.
            var defaultAppId = builder.Configuration["Workspaces:DefaultAppId"];
            builder.Services.AddSingleton(services => new Reporting.Infrastructure.Identity.SqlPlatformService(services.GetRequiredService<SqlMetadataConnectionFactory>(), tokenIssuer.Issuer,
                string.IsNullOrWhiteSpace(defaultAppId) ? null : defaultAppId.Trim(), publicLinks.Enabled));
        }
        JwtConfiguration.Configure(new JwtBearerOptions(), builder.Configuration, tokenIssuer);
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options => JwtConfiguration.Configure(options, builder.Configuration, tokenIssuer));
        builder.Services.AddAuthorization();
        var app = builder.Build();
        // ADR-030: plain HTTP is an explicit operator choice; say so on every start.
        if (identitySettings.Enabled && builder.Configuration.GetValue<bool>("Identity:AllowHttp") && !builder.Environment.IsDevelopment())
            app.Logger.LogWarning("Identity:AllowHttp is on: over plain HTTP, passwords and the sign-in cookie travel unencrypted. Use HTTPS outside a trusted network.");
        if (allowUnverifiedCertificate && !builder.Environment.IsDevelopment())
            app.Logger.LogWarning("Metadata:AllowUnverifiedSqlCertificate is on: SQL connections are encrypted, but the SQL Server certificate is not verified, so a machine on the network could impersonate the database. Install a trusted certificate on the SQL Server and turn this off.");
        if (cors.HttpOriginCount > 0 && !builder.Environment.IsDevelopment())
            app.Logger.LogWarning("CorsSettings:AllowedOrigins lists {Count} http:// origin(s): tokens and report data on those pages travel unencrypted. Use HTTPS outside a trusted network.", cors.HttpOriginCount);
        app.Use(async (http, next) =>
        {
            var feature = http.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (feature is { IsReadOnly: false })
                feature.MaxRequestBodySize = http.Request.Path.StartsWithSegments("/v1/admin/excel-imports")
                    ? excelLimits.MaxFileBytes + 65536L
                    // ADR-025: a dashboard PDF carries the browser's pictures of the page.
                    : HttpMethods.IsPost(http.Request.Method) && ExportRoute().IsMatch(http.Request.Path.Value ?? "") ? 12L * 1024 * 1024
                    : maxNonExcelRequestBodyBytes;
            await next();
        });
        app.Use(async (context, next) =>
        {
            try { await next(); }
            catch (PlatformException e) { await Error(context, e.Status, e.Code, e.Message); }
            catch (InvalidDataException) when (context.Request.Path.StartsWithSegments("/v1/admin/excel-imports")) { await Error(context, 413, "excel_upload_too_large", "The XLSX upload exceeds the configured request limit."); }
            catch (BadHttpRequestException e)
            {
                var oversizedExcel = e.StatusCode == 413 && context.Request.Path.StartsWithSegments("/v1/admin/excel-imports");
                await Error(context, e.StatusCode, oversizedExcel ? "excel_upload_too_large" : "invalid_request", oversizedExcel ? "The XLSX upload exceeds the configured request limit." : "Invalid request.");
            }
            catch (JsonException) { await Error(context, 400, "invalid_request", "Invalid request."); }
            catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested) { context.Abort(); }
            catch (Exception) { app.Logger.LogError("Request failed. CorrelationId {CorrelationId}", context.TraceIdentifier); await Error(context, 500, "internal_error", "Request failed."); }
        });
        app.UseStatusCodePages(async status => { var code = status.HttpContext.Response.StatusCode; await Error(status.HttpContext, code, code == 404 ? "not_found" : code == 401 ? "unauthorized" : "request_rejected", "Request rejected."); });
        StudioHosting.Use(app, embedSettings, publicLinks);
        app.UseCors();
        ApiDocs.Use(app, builder.Configuration);
        app.UseAuthentication();
        // After authentication, so API clients are limited per client (ADR-026 phase 2).
        if (tokenIssuer is not null) app.UseRateLimiter();
        app.Use(async (http, next) =>
        {
            if (http.Request.Path.StartsWithSegments("/v1"))
            {
                if (http.Request.Query.Count > 0 || http.Request.Headers.Keys.Any(key => key.Equals("X-Tenant-Id", StringComparison.OrdinalIgnoreCase) || key.Equals("X-App-Id", StringComparison.OrdinalIgnoreCase))) throw new PlatformException(400, "context_override", "Client context overrides are prohibited.");
                if (http.User.Identity?.IsAuthenticated == true)
                {
                    // ADR-028 review: API client and embed tokens are only valid where DRP's identity service runs. A node
                    // with DRP accounts off (that still trusts DRP's key) must not treat them as a person's token.
                    if (tokenIssuer is null && Reporting.Infrastructure.Identity.EmbedTokens.NeedsDrpIdentity(http.User))
                        throw new PlatformException(401, "unauthorized", "Authentication required.");
                    // ADR-032: platform tokens reach only /v1/platform, which only platform tokens reach. They carry no tenant,
                    // so no workspace context is resolved for them.
                    if (PlatformEndpoints.Gate(http.User, http.Request.Path.Value ?? "", tokenIssuer?.Issuer) is { } refused) throw refused;
                    if (Reporting.Infrastructure.Identity.PlatformTokens.IsPlatform(http.User)) { await next(); return; }
                    var issuer = http.User.FindFirstValue("iss")!;
                    var subject = http.User.FindFirstValue("sub")!;
                    var tenant = http.User.FindFirstValue("tenant_id")!;
                    var application = http.User.FindFirstValue("app_id")!;
                    var trustedContext = await http.RequestServices.GetRequiredService<ISqlMembershipRepository>().ResolveAsync(issuer, subject, tenant, application, http.RequestAborted);
                    http.RequestServices.GetRequiredService<ContextAccessor>().Current = trustedContext;
                    // ADR-028: an embed token reaches only its own published artifact and that artifact's datasets.
                    if (tokenIssuer is not null && Reporting.Infrastructure.Identity.EmbedTokens.IsEmbed(http.User))
                    {
                        var grant = Reporting.Infrastructure.Identity.EmbedTokens.Read(http.User, tokenIssuer.Issuer)
                            ?? throw new PlatformException(401, "unauthorized", "Authentication required.");
                        // A public link's view token needs public links on for its tenant; an API client's embed token needs embed origins.
                        if (grant.Public && !await PublicLinkEndpoints.AllowsAsync(publicLinks, http.RequestServices, tenant, application, http.RequestAborted))
                            throw new PlatformException(404, "public_link_unavailable", "This link is not available.");
                        if (!grant.Public && !embedSettings.Enabled) throw new PlatformException(403, "embed_disabled", "Embedding is turned off on this server.");
                        if (Reporting.Infrastructure.Identity.EmbedTokens.Route(http.Request.Method, http.Request.Path.Value ?? "", grant) == Reporting.Infrastructure.Identity.EmbedRoute.Denied)
                            throw new PlatformException(403, "embed_scope", "This embedded view can only show its own report.");
                        // The issuing client's current state applies on every request: disabled or expired clients stop their
                        // links at once, and a scope removed from the client (export, say) stops that use of the link.
                        var client = await http.RequestServices.GetRequiredService<Reporting.Infrastructure.Identity.SqlIdentityService>().ClientStateAsync(subject, http.RequestAborted);
                        if (client is not { Active: true }) throw new PlatformException(401, "unauthorized", "Authentication required.");
                        var needed = Reporting.Infrastructure.Identity.ApiClientCredentials.RequiredScope(http.Request.Method, http.Request.Path.Value ?? "");
                        if (needed is null || !client.Scopes.Contains(needed, StringComparer.Ordinal))
                            throw new PlatformException(403, "insufficient_scope", "The website's API client no longer allows this.");
                        http.RequestServices.GetRequiredService<Reporting.Infrastructure.Identity.EmbedAccessor>().Current = grant;
                    }
                    // ADR-026 phase 2: API client tokens reach only the routes their scopes name; never authoring or administration.
                    else if (tokenIssuer is not null && IdentityEndpoints.IsApiClient(http.User, tokenIssuer.Issuer))
                    {
                        var required = Reporting.Infrastructure.Identity.ApiClientCredentials.RequiredScope(http.Request.Method, http.Request.Path.Value ?? "");
                        var granted = (http.User.FindFirstValue("scope") ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
                        if (required is null || !granted.Contains(required, StringComparer.Ordinal))
                            throw new PlatformException(403, "insufficient_scope", required is null ? "API clients cannot call this route." : $"This API client needs the '{required}' scope for this route.");
                    }
                }
            }
            await next();
        });
        app.UseAuthorization();
        app.MapGet("/health", () => new { status = "ok", mode = "sql-metadata" });
        var api = app.MapGroup("/v1").RequireAuthorization();
        if (tokenIssuer is not null)
        {
            IdentityEndpoints.Map(app, api, tokenIssuer);
            EmbedEndpoints.Map(api, tokenIssuer, embedSettings, publicLinks);
            PublicLinkEndpoints.Map(app, api, tokenIssuer, publicLinks);
            PlatformEndpoints.Map(api, tokenIssuer);
        }
        var administration = api.MapGroup("/admin");
        administration.MapGet("/views", (ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.ListViewsAsync(c.Require(), ct));
        administration.MapGet("/views/{id}", (string id, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.GetViewAsync(c.Require(), id, ct));
        administration.MapGet("/datasets", (ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.ListDraftsAsync(c.Require(), ct));
        administration.MapGet("/datasets/{id}", (string id, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.GetDraftAsync(c.Require(), id, ct));
        administration.MapPost("/datasets", async (CreateDatasetDraftRequest request, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) =>
        {
            var draft = await service.CreateDraftAsync(c.Require(), request, ct);
            return Results.Created($"/v1/admin/datasets/{draft.Id}", draft);
        });
        administration.MapPut("/datasets/{id}", (string id, SaveDatasetDraftRequest request, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.SaveDraftAsync(c.Require(), id, request, ct));
        administration.MapPost("/datasets/{id}/validate", (string id, ValidateDatasetDraftRequest request, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.ValidateDraftAsync(c.Require(), id, request, ct));
        administration.MapPost("/datasets/{id}/publish", (string id, PublishDatasetDraftRequest request, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.PublishDraftAsync(c.Require(), id, request, ct));
        // ADR-034: a dataset delete removes every version, so it is keyed by the logical dataset id, not by a draft.
        // The dependants route feeds the counted confirmation; the delete itself takes those dependants with it.
        administration.MapGet("/dataset-catalog/{datasetId}/dependants", (string datasetId, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) => service.GetDeleteDependantsAsync(c.Require(), datasetId, ct));
        administration.MapDelete("/dataset-catalog/{datasetId}", async (string datasetId, ContextAccessor c, IAdminDatasetService service, CancellationToken ct) =>
        {
            await service.DeleteDatasetAsync(c.Require(), datasetId, ct);
            return Results.NoContent();
        });
        ExcelImportEndpoints.Map(administration, excelLimits.MaxFileBytes);
        DataSourceEndpoints.Map(administration);
        api.MapGet("/datasets", (ContextAccessor c, IDatasetCatalog catalog, CancellationToken ct) => catalog.ListDatasetsAsync(c.Require(), ct));
        api.MapGet("/datasets/{id}", (string id, ContextAccessor c, IDatasetCatalog catalog, CancellationToken ct) => catalog.GetDatasetAsync(c.Require(), id, null, ct));
        api.MapPost("/query", (QueryRequest q, ContextAccessor c, IQueryExecutor executor, CancellationToken ct) => executor.ExecuteAsync(c.Require(), q, ct));
        api.MapGet("/artifacts", (ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.ListAsync(c.Require(), ct));
        api.MapPost("/artifacts", async (CreateArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) =>
        {
            var artifact = await s.CreateAsync(c.Require(), q.Definition, ct);
            return Results.Created($"/v1/artifacts/{artifact.Id}", artifact);
        });
        api.MapGet("/artifacts/{id}", (string id, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.GetAsync(c.Require(), id, false, ct));
        api.MapPut("/artifacts/{id}", (string id, SaveArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.SaveAsync(c.Require(), id, q.ExpectedRevision, q.Definition, ct));
        // ADR-034: a permanent delete, with its public links; the dependants route feeds the counted confirmation.
        api.MapGet("/artifacts/{id}/dependants", (string id, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.GetDeleteDependantsAsync(c.Require(), id, ct));
        api.MapDelete("/artifacts/{id}", async (string id, ContextAccessor c, IArtifactStore s, CancellationToken ct) =>
        {
            await s.DeleteAsync(c.Require(), id, ct);
            return Results.NoContent();
        });
        api.MapPost("/artifacts/{id}/publish", (string id, PublishArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.PublishAsync(c.Require(), id, q.ExpectedRevision, ct));
        api.MapGet("/artifacts/{id}/published", async (string id, ContextAccessor c, IArtifactStore s, Reporting.Infrastructure.Identity.EmbedAccessor embed, CancellationToken ct) =>
        {
            var artifact = await s.GetAsync(c.Require(), id, true, ct);
            // ADR-028: an embed token shows the version it was issued for; a newer publication needs a new link.
            if (embed.Current is { } grant && artifact.PublishedVersion != grant.PublishedVersion) throw EmbedVersionChanged();
            return artifact;
        });
        api.MapPost("/artifacts/{id}/query", (string id, ExecuteArtifactRequest q, ContextAccessor c, IArtifactStore s, Reporting.Infrastructure.Identity.EmbedAccessor embed, CancellationToken ct) =>
        {
            if (embed.Current is { } grant)
            {
                if (q.ExpectedPublishedVersion != grant.PublishedVersion) throw EmbedVersionChanged();
                // ADR-028: locked filters and parameters are added here, on the server, to every query of the embed.
                q = q with { Filters = Reporting.Infrastructure.Identity.EmbedTokens.MergeFilters(q.Filters, grant), Parameters = Reporting.Infrastructure.Identity.EmbedTokens.MergeParameters(q.Parameters, grant) };
            }
            return s.ExecutePublishedAsync(c.Require(), id, q.ComponentId, q.ExpectedPublishedVersion, q.Filters, ct, q.Drill, q.Parameters);
        });
        api.MapPost("/artifacts/{id}/export", async (string id, ExportArtifactRequest q, ContextAccessor c, IArtifactStore s, ReportExportService exports, Reporting.Infrastructure.Identity.EmbedAccessor embed, HttpContext http, CancellationToken ct) =>
        {
            var lockedBy = embed.Current;
            if (lockedBy is not null)
            {
                if (q.ExpectedPublishedVersion != lockedBy.PublishedVersion) throw EmbedVersionChanged();
                // A viewer filter on a locked field is refused up front; the locks themselves are added to every
                // query the export runs (reports take no request filters, so they cannot travel in the request).
                _ = Reporting.Infrastructure.Identity.EmbedTokens.MergeFilters(q.Filters, lockedBy);
                // The file header lists the parameters used, so it shows the locked values, never a refused viewer value.
                q = q with { Parameters = Reporting.Infrastructure.Identity.EmbedTokens.MergeParameters(q.Parameters, lockedBy) };
            }
            var context = c.Require();
            await s.AuthorizeExportAsync(context, id, ct);
            var artifact = await s.GetAsync(context, id, true, ct);
            var catalog = http.RequestServices.GetRequiredService<IDatasetCatalog>();
            var file = await exports.CreateAsync(artifact, q,
                (componentId, filters, parameters, token) => lockedBy is null
                    ? s.ExecutePublishedAsync(context, id, componentId, q.ExpectedPublishedVersion, filters, token, null, parameters)
                    : s.ExecutePublishedAsync(context, id, componentId, q.ExpectedPublishedVersion, Reporting.Infrastructure.Identity.EmbedTokens.MergeFilters(filters, lockedBy), token, null,
                        Reporting.Infrastructure.Identity.EmbedTokens.MergeParameters(parameters, lockedBy, refuseLocked: false)),
                async (datasetId, token) => { try { return await catalog.GetDatasetAsync(context, datasetId, null, token); } catch (PlatformException) { return null; } }, ct);
            http.Response.Headers["Cache-Control"] = "private, no-store";
            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            return Results.File(file.Content, file.ContentType, file.FileName);
        });
        return app;
    }
    private static PlatformException EmbedVersionChanged() => new(409, "embed_version_changed", "This report was published again. Reload the page that shows it.");

    internal static async Task Error(HttpContext http, int status, string code, string message)
    {
        if (http.Response.HasStarted) return;
        http.Response.StatusCode = status;
        await http.Response.WriteAsJsonAsync(new ApiError(code, message, http.TraceIdentifier));
    }
}
