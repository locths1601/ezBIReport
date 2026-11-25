using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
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
        var authMode = builder.Configuration["Authentication:Mode"] ?? "None";
        var storeMode = builder.Configuration["Store:Mode"] ?? "Unconfigured";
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
        if ((authMode == "Demo" || storeMode == "Demo") && !builder.Environment.IsDevelopment()) throw new InvalidOperationException("Development fixtures cannot run outside Development.");
        if (storeMode is not ("Demo" or "SqlServer")) throw new InvalidOperationException("No reporting store is configured. Fail closed.");
        if (authMode is not ("Demo" or "None" or "Jwt")) throw new InvalidOperationException("Unsupported authentication mode.");
        if (storeMode == "SqlServer" && authMode != "Jwt") throw new InvalidOperationException("SQL metadata requires validated JWT authentication.");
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
        var corsOrigins = builder.Configuration.GetSection("CorsSettings:AllowedOrigins").Get<string[]>() ?? [];
        var corsMethods = builder.Configuration.GetSection("CorsSettings:AllowedMethods").Get<string[]>() ?? [];
        var corsHeaders = builder.Configuration.GetSection("CorsSettings:AllowedHeaders").Get<string[]>() ?? [];
        if (corsOrigins.Any(origin => !Uri.TryCreate(origin, UriKind.Absolute, out var uri)
                || uri.AbsolutePath != "/" || uri.Query.Length != 0 || uri.Fragment.Length != 0
                || !string.Equals(uri.GetLeftPart(UriPartial.Authority), origin, StringComparison.OrdinalIgnoreCase)
                || !builder.Environment.IsDevelopment() && uri.Scheme != Uri.UriSchemeHttps)
            || corsMethods.Any(method => method is not ("GET" or "POST" or "PUT"))
            || corsHeaders.Any(header => header is not ("Authorization" or "Content-Type")))
            throw new InvalidOperationException("CORS settings are invalid.");
        builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy.WithOrigins(corsOrigins).WithMethods(corsMethods).WithHeaders(corsHeaders)));
        builder.Services.AddScoped<ContextAccessor>();
        // ADR-026: DRP accounts. Only with SQL metadata and validated JWTs; the signing key lives outside Git.
        var identitySettings = IdentityEndpoints.Read(builder.Configuration);
        Reporting.Infrastructure.Identity.TokenIssuer? tokenIssuer = null;
        if (identitySettings.Enabled)
        {
            if (storeMode != "SqlServer" || authMode != "Jwt") throw new InvalidOperationException("DRP accounts need SQL metadata and JWT authentication.");
            tokenIssuer = IdentityEndpoints.CreateIssuer(identitySettings, builder.Configuration);
            builder.Services.AddSingleton(tokenIssuer);
            IdentityEndpoints.AddRateLimits(builder.Services, identitySettings);
        }
        if (storeMode == "SqlServer")
        {
            var connectionString = builder.Configuration["Metadata:ConnectionString"];
            if (string.IsNullOrWhiteSpace(connectionString)) throw new InvalidOperationException("Server metadata connection must be configured.");
            var allowInsecure = builder.Configuration.GetValue<bool>("Metadata:AllowInsecureDevelopment");
            if (allowInsecure && !builder.Environment.IsDevelopment()) throw new InvalidOperationException("Insecure SQL transport is Development-only.");
            var timeout = builder.Configuration.GetValue<int?>("Metadata:CommandTimeoutSeconds") ?? 10;
            builder.Services.AddSingleton(new SqlMetadataConnectionFactory(connectionString, allowInsecure, timeout));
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
                () => connectionsFile.Assignments, allowInsecure));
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
            builder.Services.AddSingleton<IQueryExecutor>(services => new SqlQueryExecutor(
                services.GetRequiredService<IDatasetCatalog>(),
                services.GetRequiredService<IDatasetSourceRepository>(),
                services.GetRequiredService<ITenantConnectionFactory>(),
                services.GetRequiredService<SqlDatasetSchemaInspector>(),
                queryTimeout,
                queryConcurrency));
            builder.Services.AddSingleton<IArtifactStore>(services => new SqlArtifactStore(
                services.GetRequiredService<SqlMetadataConnectionFactory>(),
                services.GetRequiredService<IDatasetCatalog>(),
                services.GetRequiredService<IQueryExecutor>()));
            builder.Services.AddSingleton<IReportingStore, UnavailableSqlExecutionStore>();
            builder.Services.AddHostedService<SqlMetadataStartupCheck>();
            if (tokenIssuer is not null)
            {
                builder.Services.AddSingleton(services => new Reporting.Infrastructure.Identity.SqlIdentityService(services.GetRequiredService<SqlMetadataConnectionFactory>(), tokenIssuer));
                builder.Services.AddSingleton(services => new Reporting.Infrastructure.Identity.SqlUserAdminService(services.GetRequiredService<SqlMetadataConnectionFactory>(), tokenIssuer.Issuer));
            }
        }
        else
        {
            builder.Services.AddSingleton<IMembershipResolver, ConfigurationMembershipResolver>();
            builder.Services.AddSingleton<IReportingStore, DemoStore>();
            builder.Services.AddSingleton<IDatasetCatalog, DevelopmentDatasetCatalog>();
            builder.Services.AddSingleton<IDataSourceAdminService, DemoDataSourceAdmin>();
        }
        if (authMode == "Jwt")
        {
            JwtConfiguration.Configure(new JwtBearerOptions(), builder.Configuration, tokenIssuer);
            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options => JwtConfiguration.Configure(options, builder.Configuration, tokenIssuer));
        }
        else builder.Services.AddAuthentication("Development").AddScheme<AuthenticationSchemeOptions, DemoAuthenticationHandler>("Development", _ => { });
        builder.Services.AddAuthorization();
        var app = builder.Build();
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
                    var issuer = http.User.FindFirstValue("iss")!;
                    var subject = http.User.FindFirstValue("sub")!;
                    var tenant = http.User.FindFirstValue("tenant_id")!;
                    var application = http.User.FindFirstValue("app_id")!;
                    var trustedContext = storeMode == "SqlServer"
                        ? await http.RequestServices.GetRequiredService<ISqlMembershipRepository>().ResolveAsync(issuer, subject, tenant, application, http.RequestAborted)
                        : http.RequestServices.GetRequiredService<IMembershipResolver>().Resolve(issuer, subject, tenant, application);
                    http.RequestServices.GetRequiredService<ContextAccessor>().Current = trustedContext;
                    // ADR-026 phase 2: API client tokens reach only the routes their scopes name; never authoring or administration.
                    if (tokenIssuer is not null && IdentityEndpoints.IsApiClient(http.User, tokenIssuer.Issuer))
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
        app.MapGet("/health", () => new { status = "ok", mode = storeMode == "SqlServer" ? "sql-metadata" : "development-fixtures" });
        var api = app.MapGroup("/v1").RequireAuthorization();
        if (tokenIssuer is not null) IdentityEndpoints.Map(app, api, tokenIssuer);
        if (storeMode == "SqlServer")
        {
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
            ExcelImportEndpoints.Map(administration, excelLimits.MaxFileBytes);
            DataSourceEndpoints.Map(administration);
        }
        else
        {
            // ADR-021: a read-only fixture catalog; its write routes answer 501 from DemoDataSourceAdmin.
            DataSourceEndpoints.Map(api.MapGroup("/admin"));
            api.MapMethods("/admin/{**path}", ["GET", "POST", "PUT"], (HttpContext http) => Results.Json(
                new ApiError("capability_unavailable", "Dataset administration requires SQL metadata mode and Data Engineer authorization.", http.TraceIdentifier), statusCode: 501));
        }
        api.MapGet("/datasets", (ContextAccessor c, IDatasetCatalog catalog, CancellationToken ct) => catalog.ListDatasetsAsync(c.Require(), ct));
        api.MapGet("/datasets/{id}", (string id, ContextAccessor c, IDatasetCatalog catalog, CancellationToken ct) => catalog.GetDatasetAsync(c.Require(), id, null, ct));
        if (storeMode == "SqlServer")
            api.MapPost("/query", (QueryRequest q, ContextAccessor c, IQueryExecutor executor, CancellationToken ct) => executor.ExecuteAsync(c.Require(), q, ct));
        else
            api.MapPost("/query", (QueryRequest q, ContextAccessor c, IReportingStore store, CancellationToken ct) => store.Query(c.Require(), q, null, ct));
        if (storeMode == "SqlServer")
        {
            api.MapGet("/artifacts", (ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.ListAsync(c.Require(), ct));
            api.MapPost("/artifacts", async (CreateArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) =>
            {
                var artifact = await s.CreateAsync(c.Require(), q.Definition, ct);
                return Results.Created($"/v1/artifacts/{artifact.Id}", artifact);
            });
            api.MapGet("/artifacts/{id}", (string id, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.GetAsync(c.Require(), id, false, ct));
            api.MapPut("/artifacts/{id}", (string id, SaveArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.SaveAsync(c.Require(), id, q.ExpectedRevision, q.Definition, ct));
            api.MapPost("/artifacts/{id}/publish", (string id, PublishArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.PublishAsync(c.Require(), id, q.ExpectedRevision, ct));
            api.MapGet("/artifacts/{id}/published", (string id, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.GetAsync(c.Require(), id, true, ct));
            api.MapPost("/artifacts/{id}/query", (string id, ExecuteArtifactRequest q, ContextAccessor c, IArtifactStore s, CancellationToken ct) => s.ExecutePublishedAsync(c.Require(), id, q.ComponentId, q.ExpectedPublishedVersion, q.Filters, ct, q.Drill, q.Parameters));
            api.MapPost("/artifacts/{id}/export", async (string id, ExportArtifactRequest q, ContextAccessor c, IArtifactStore s, ReportExportService exports, HttpContext http, CancellationToken ct) =>
            {
                var context = c.Require();
                await s.AuthorizeExportAsync(context, id, ct);
                var artifact = await s.GetAsync(context, id, true, ct);
                var catalog = http.RequestServices.GetRequiredService<IDatasetCatalog>();
                var file = await exports.CreateAsync(artifact, q,
                    (componentId, filters, parameters, token) => s.ExecutePublishedAsync(context, id, componentId, q.ExpectedPublishedVersion, filters, token, null, parameters),
                    async (datasetId, token) => { try { return await catalog.GetDatasetAsync(context, datasetId, null, token); } catch (PlatformException) { return null; } }, ct);
                http.Response.Headers["Cache-Control"] = "private, no-store";
                http.Response.Headers["X-Content-Type-Options"] = "nosniff";
                return Results.File(file.Content, file.ContentType, file.FileName);
            });
        }
        else
        {
            api.MapGet("/artifacts", (ContextAccessor c, IReportingStore s) => s.ListArtifacts(c.Require()));
            api.MapPost("/artifacts", (CreateArtifactRequest q, ContextAccessor c, IReportingStore s) => { var artifact = s.Create(c.Require(), q.Definition); return Results.Created($"/v1/artifacts/{artifact.Id}", artifact); });
            api.MapGet("/artifacts/{id}", (string id, ContextAccessor c, IReportingStore s) => s.GetArtifact(c.Require(), id));
            api.MapPut("/artifacts/{id}", (string id, SaveArtifactRequest q, ContextAccessor c, IReportingStore s) => s.Save(c.Require(), id, q.ExpectedRevision, q.Definition));
            api.MapPost("/artifacts/{id}/publish", (string id, PublishArtifactRequest q, ContextAccessor c, IReportingStore s) => s.Publish(c.Require(), id, q.ExpectedRevision));
            api.MapGet("/artifacts/{id}/published", (string id, ContextAccessor c, IReportingStore s) => s.GetArtifact(c.Require(), id, true));
            api.MapPost("/artifacts/{id}/query", (string id, ExecuteArtifactRequest q, ContextAccessor c, IReportingStore s, CancellationToken ct) => s.ExecutePublished(c.Require(), id, q.ComponentId, q.ExpectedPublishedVersion, q.Filters, ct, q.Drill, q.Parameters));
            api.MapPost("/artifacts/{id}/export", async (string id, ExportArtifactRequest q, ContextAccessor c, IReportingStore s, ReportExportService exports, HttpContext http, CancellationToken ct) =>
            {
                var context = c.Require();
                context.Authorize("artifact", id, "export");
                var artifact = s.GetArtifact(context, id, true);
                var file = await exports.CreateAsync(artifact, q,
                    (componentId, filters, parameters, token) => Task.FromResult(s.ExecutePublished(context, id, componentId, q.ExpectedPublishedVersion, filters, token, null, parameters)),
                    (datasetId, _) => { try { return Task.FromResult<DatasetDefinition?>(s.GetDataset(context, datasetId)); } catch (PlatformException) { return Task.FromResult<DatasetDefinition?>(null); } }, ct);
                http.Response.Headers["Cache-Control"] = "private, no-store";
                http.Response.Headers["X-Content-Type-Options"] = "nosniff";
                return Results.File(file.Content, file.ContentType, file.FileName);
            });
        }
        return app;
    }
    internal static async Task Error(HttpContext http, int status, string code, string message)
    {
        if (http.Response.HasStarted) return;
        http.Response.StatusCode = status;
        await http.Response.WriteAsJsonAsync(new ApiError(code, message, http.TraceIdentifier));
    }
}

public sealed class DemoAuthenticationHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, IConfiguration configuration, IHostEnvironment environment) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (configuration["Authentication:Mode"] != "Demo" || !environment.IsDevelopment()) return Task.FromResult(AuthenticateResult.NoResult());
        if (Request.Headers.Authorization != "Bearer drp-demo") return Task.FromResult(AuthenticateResult.NoResult());
        var identity = new ClaimsIdentity([new("sub", "demo-user"), new("iss", "urn:drp:demo"), new("tenant_id", "tenant-a"), new("app_id", "studio")], Scheme.Name);
        return Task.FromResult(AuthenticateResult.Success(new(new ClaimsPrincipal(identity), Scheme.Name)));
    }
    protected override Task HandleChallengeAsync(AuthenticationProperties properties) => ApiBootstrap.Error(Context, 401, "unauthorized", "Authentication required.");
    protected override Task HandleForbiddenAsync(AuthenticationProperties properties) => ApiBootstrap.Error(Context, 403, "forbidden", "Access denied.");
}
