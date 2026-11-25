using System.Data;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;
using Reporting.Rendering;
using Reporting.SmokeTests;

var checks = 0;
void Check(bool condition, string name)
{
    if (!condition) throw new InvalidOperationException($"FAIL: {name}");
    Console.WriteLine($"PASS: {name}"); checks++;
}
bool IsInvalid(Action action)
{
    try { action(); return false; }
    catch (PlatformException) { return true; }
}
checks += ExcelWorkbookChecks.Run();
checks += await ReportExportChecks.RunAsync();
checks += await DashboardExportChecks.RunAsync();
checks += await ConnectionsFileChecks.RunAsync();
checks += SourceObjectChecks.Run();
checks += IdentityChecks.Run();

var compilerDataset = new DatasetDefinition(1, "sales.orders", 1, "Orders", "", "One row per order",
[
    new("region", "Region", "string", "dimension", ["count"], true, true),
    new("revenue", "Revenue", "decimal", "measure", ["sum"], true, true),
    new("orderId", "Order ID", "integer", "measure", ["sum"], true, true),
    new("orderDate", "Order date", "date", "dimension", ["count"], true, true)
]);
var compilerSource = new DatasetSource("tenant-a", "sales.orders", 1, "source-a", "env:test", "server", "tenant-a", "dbo", "Orders",
    new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["region"] = "Region",
        ["revenue"] = "Revenue",
        ["orderId"] = "OrderId",
        ["orderDate"] = "OrderDate"
    });
using var injectionValue = JsonDocument.Parse("\"North' OR 1=1--\"");
var compiled = SqlQueryCompiler.Compile(
    new(1, "sales.orders", ["region"], [new("revenue", "sum", "totalRevenue")],
        [new("region", "eq", injectionValue.RootElement.Clone())], [new("totalRevenue", "desc")], 10),
    compilerDataset, compilerSource);
Check(!compiled.CommandText.Contains("North' OR 1=1--", StringComparison.Ordinal)
    && compiled.Parameters.Single(parameter => parameter.Name == "@p0").Value.Equals("North' OR 1=1--"),
    "SQL compiler binds filter values as parameters");
Check(compiled.CommandText.Contains("SELECT TOP (@take)", StringComparison.Ordinal)
    && (int)compiled.Parameters.Single(parameter => parameter.Name == "@take").Value == 11
    && compiled.CommandText.Contains("ORDER BY [totalRevenue] DESC", StringComparison.Ordinal),
    "SQL compiler caps results with limit plus one and sorts by aggregate alias");
var quotedSource = compilerSource with
{
    SchemaName = "sales]",
    ObjectName = "Orders]",
    ColumnMappings = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["region"] = "Region]",
        ["revenue"] = "Revenue"
    }
};
var quoted = SqlQueryCompiler.Compile(
    new(1, "sales.orders", ["region"], [new("revenue", "sum")], [], [], 10), compilerDataset, quotedSource);
Check(quoted.CommandText.Contains("[sales]]].[Orders]]].[Region]]]", StringComparison.Ordinal),
    "SQL compiler safely quotes metadata-provided identifiers");
using var dateValue = JsonDocument.Parse("\"2026-01-03\"");
using var integerValue = JsonDocument.Parse("2");
var typedCompiled = SqlQueryCompiler.Compile(
    new(1, "sales.orders", [], [new("orderId", "sum")],
        [new("orderDate", "gte", dateValue.RootElement.Clone()), new("orderId", "gt", integerValue.RootElement.Clone())], [], 10),
    compilerDataset, compilerSource);
Check(typedCompiled.Parameters.Single(parameter => parameter.Name == "@p0").Type == DbType.Date
    && typedCompiled.Parameters.Single(parameter => parameter.Name == "@p1").Type == DbType.Int64
    && typedCompiled.Columns[0].DataType == "decimal",
    "SQL compiler uses typed date/integer filters and decimal-safe integer sum");
Check(compiled.Columns.Single(column => column.Id == "totalRevenue").Label == "sum Revenue",
    "SQL compiler labels aggregate columns independently from their internal aliases");

var reportDataset = compilerDataset with
{
    Fields =
    [
        compilerDataset.Fields[0],
        compilerDataset.Fields[1] with { AllowedAggregations = ["sum", "avg", "count"] },
        compilerDataset.Fields[2],
        compilerDataset.Fields[3]
    ]
};
var reportQuery = new QueryRequest(1, reportDataset.Id, ["region"],
    [new("revenue", "sum", "drp_m_0")], [], [], 500);
var reportV2 = new ArtifactDefinition(2, "report", "Sales by region",
    new("A4", "portrait", new(15, 15, 15, 15), "Sales summary", "Confidential", true),
    [new("sales-table", "table", reportQuery)], null,
    new("region", true, true),
    [new("drp_m_0", "currency", 2, "USD")]);
Validation.Queries(reportV2);
Validation.Query(reportQuery, reportDataset);
Validation.ReportConfiguration(reportV2, reportDataset);
Check(true, "report v2 accepts a valid grouped table with page and currency settings");
var reportJson = JsonSerializer.Serialize(reportV2, ContractJson.CreateOptions());
var reportRoundTrip = JsonSerializer.Deserialize<ArtifactDefinition>(reportJson, ContractJson.CreateOptions());
Check(reportRoundTrip?.SchemaVersion == 2 && reportRoundTrip.Page?.ShowPageNumber == true
    && !reportJson.Contains("\"widgets\"", StringComparison.Ordinal),
    "report v2 optional page values round-trip without adding dashboard properties");
Check(IsInvalid(() => Validation.ReportConfiguration(reportV2 with
{
    Grouping = new("revenue", true, true)
}, reportDataset)), "report v2 rejects a group field that is not a selected dimension");
// Dashboard v2 (ADR-018): pages, field-well encoding and type rules.
var v2Root = Directory.GetCurrentDirectory();
while (!File.Exists(Path.Combine(v2Root, "examples", "dashboard-v2.json")) && Directory.GetParent(v2Root) is { } v2Parent) v2Root = v2Parent.FullName;
var dashboardV2 = JsonSerializer.Deserialize<ArtifactDefinition>(File.ReadAllText(Path.Combine(v2Root, "examples", "dashboard-v2.json")), ContractJson.CreateOptions())!;
Check(Validation.Queries(dashboardV2).Count == 4 && dashboardV2.AllWidgets.Count == 4, "dashboard v2 example is valid and flattens its page widgets");
DashboardWidget V2Widget(int index) => dashboardV2.Pages![0].Widgets[index];
ArtifactDefinition WithWidget(int index, DashboardWidget widget) => dashboardV2 with
{
    Pages = [dashboardV2.Pages![0] with { Widgets = dashboardV2.Pages[0].Widgets.Select((item, at) => at == index ? widget : item).ToArray() }]
};
var stacked = V2Widget(0);
Check(IsInvalid(() => Validation.Queries(WithWidget(0, stacked with { Encoding = stacked.Encoding! with { Values = ["sum_revenue"] } }))),
    "dashboard v2 rejects an encoding id that is not a query output");
Check(IsInvalid(() => Validation.Queries(WithWidget(0, stacked with { Encoding = stacked.Encoding! with { Series = null } }))),
    "dashboard v2 rejects a query dimension that no well shows");
Check(IsInvalid(() => Validation.Queries(WithWidget(0, stacked with { Type = "pie" }))),
    "dashboard v2 rejects wells that do not fit the visual type");
Check(IsInvalid(() => Validation.Queries(WithWidget(2, V2Widget(2) with { Query = V2Widget(2).Query with { Measures = [new("revenue", "sum")] } }))),
    "dashboard v2 rejects a slicer that aggregates a measure");
Check(IsInvalid(() => Validation.Queries(WithWidget(1, V2Widget(1) with { Encoding = null }))),
    "dashboard v2 requires an encoding");
Check(IsInvalid(() => Validation.Queries(dashboardV2 with { Pages = [dashboardV2.Pages![0], dashboardV2.Pages[0] with { Id = "page-2" }] })),
    "dashboard v2 rejects widget ids repeated across pages");
Check(IsInvalid(() => Validation.Queries(dashboardV2 with { Pages = [dashboardV2.Pages![0], dashboardV2.Pages[0] with { Widgets = [V2Widget(0) with { Id = "copy" }] }] })),
    "dashboard v2 rejects repeated page ids");
Check(IsInvalid(() => Validation.Queries(dashboardV2 with { SchemaVersion = 1, Widgets = dashboardV2.AllWidgets, Pages = null })),
    "dashboard v1 rejects v2 widget properties");
Check(IsInvalid(() => Validation.Queries(dashboardV2 with { Widgets = dashboardV2.AllWidgets })),
    "dashboard v2 rejects a top-level widgets list");
var v2Json = JsonSerializer.Serialize(dashboardV2, ContractJson.CreateOptions());
Check(!v2Json.Contains("\"widgets\":null", StringComparison.Ordinal) && !v2Json.Contains("allWidgets", StringComparison.OrdinalIgnoreCase),
    "dashboard v2 serializes without null or computed properties");

// ADR-019: time grain, distinct count and Top N compile from fixed expressions.
var analysisDataset = compilerDataset with { Fields = [compilerDataset.Fields[0] with { AllowedAggregations = ["count", "countDistinct"] }, .. compilerDataset.Fields.Skip(1)] };
foreach (var (grain, expected) in new[]
{
    ("year", "DATEFROMPARTS(YEAR([dbo].[Orders].[OrderDate]), 1, 1)"),
    ("quarter", "DATEFROMPARTS(YEAR([dbo].[Orders].[OrderDate]), (DATEPART(QUARTER, [dbo].[Orders].[OrderDate]) - 1) * 3 + 1, 1)"),
    ("month", "DATEFROMPARTS(YEAR([dbo].[Orders].[OrderDate]), MONTH([dbo].[Orders].[OrderDate]), 1)"),
    ("week", "DATEADD(DAY, -((DATEPART(WEEKDAY, [dbo].[Orders].[OrderDate]) + @@DATEFIRST - 2) % 7), CAST([dbo].[Orders].[OrderDate] AS date))"),
    ("day", "CAST([dbo].[Orders].[OrderDate] AS date)"),
})
{
    var grained = SqlQueryCompiler.Compile(new(1, "sales.orders", ["orderDate"], [new("revenue", "sum", "total")], [], [new("orderDate", "asc")], 100,
        new Dictionary<string, string> { ["orderDate"] = grain }), analysisDataset, compilerSource);
    Check(grained.CommandText.Contains($"{expected} AS [orderDate]", StringComparison.Ordinal) && grained.CommandText.Contains($"GROUP BY {expected}", StringComparison.Ordinal)
        && grained.Columns[0].DataType == "date", $"SQL compiler groups dates by {grain} with a fixed expression");
}
var distinctTop = SqlQueryCompiler.Compile(new(1, "sales.orders", ["orderDate"], [new("region", "countDistinct", "regions"), new("revenue", "sum", "total")], [], [new("orderDate", "asc")], 50,
    null, new QueryTopN("total", 5, "top")), analysisDataset, compilerSource);
Check(distinctTop.CommandText.Contains("COUNT_BIG(DISTINCT [dbo].[Orders].[Region]) AS [regions]", StringComparison.Ordinal)
    && distinctTop.Columns.Single(column => column.Id == "regions").DataType == "integer",
    "SQL compiler counts distinct values as integers");
Check(distinctTop.CommandText.StartsWith("SELECT TOP (@take) * FROM (SELECT TOP (@topn) ", StringComparison.Ordinal)
    && distinctTop.CommandText.Contains("ORDER BY [total] DESC) AS [top_n] ORDER BY [orderDate] ASC", StringComparison.Ordinal)
    && (int)distinctTop.Parameters.Single(parameter => parameter.Name == "@topn").Value == 5,
    "SQL compiler applies Top N before the author's sort and limit");
Check(IsInvalid(() => Validation.Query(new(1, "sales.orders", ["region"], [new("revenue", "sum")], [], [], 10, new Dictionary<string, string> { ["region"] = "month" }), analysisDataset)),
    "query rejects a time grain on a non-date field");
Check(IsInvalid(() => Validation.Query(new(1, "sales.orders", ["orderDate"], [new("revenue", "sum")], [], [], 10, new Dictionary<string, string> { ["orderDate"] = "decade" }), analysisDataset)),
    "query rejects an unknown time grain");
Check(IsInvalid(() => Validation.Query(new(1, "sales.orders", [], [new("revenue", "countDistinct")], [], [], 10), analysisDataset)),
    "query rejects a distinct count the dataset does not allow");
Check(IsInvalid(() => Validation.Query(new(1, "sales.orders", ["region"], [new("revenue", "sum", "total")], [], [], 10, null, new QueryTopN("region", 5, "top")), analysisDataset)),
    "query rejects Top N by something that is not a selected value");
Check(IsInvalid(() => Validation.Query(new(1, "sales.orders", ["region"], [new("revenue", "sum", "total")], [], [], 10, null, new QueryTopN("total", 101, "top")), analysisDataset)),
    "query rejects Top N above 100");

// ADR-019: report/page filters and drill-down are rebuilt from the pinned widget.
var drillDataset = analysisDataset with { Fields = [.. analysisDataset.Fields, new DatasetField("category", "Category", "string", "dimension", ["count"], true, true)] };
var drillWidget = new DashboardWidget("by-month", "column",
    new QueryRequest(1, "sales.orders", ["orderDate"], [new("revenue", "sum", "total")], [], [new("orderDate", "asc")], 100, new Dictionary<string, string> { ["orderDate"] = "month" }),
    new WidgetLayout(0, 0, 6, 4), Encoding: new WidgetEncoding(Category: ["orderDate"], Values: ["total"],
        DrillLevels: [new DrillLevel("orderDate", "month"), new DrillLevel("orderDate", "day"), new DrillLevel("category")]));
using var northFilter = JsonDocument.Parse("\"North\"");
using var positive = JsonDocument.Parse("0");
var drillDashboard = new ArtifactDefinition(2, "dashboard", "Drill", Pages: [new DashboardPage("page-1", "Overview", [drillWidget], [new QueryFilter("revenue", "gt", positive.RootElement.Clone())])],
    Filters: [new QueryFilter("region", "eq", northFilter.RootElement.Clone()), new QueryFilter("unknownField", "eq", northFilter.RootElement.Clone())]);
Validation.Queries(drillDashboard);
Check(IsInvalid(() => Validation.DashboardConfiguration(drillDashboard, "sales.orders", drillDataset)) == false,
    "dashboard configuration accepts filters and drill levels that fit the dataset");
var withFilters = Validation.EffectiveQuery(drillDashboard, "by-month", null, null, drillDataset);
Check(withFilters.Filters.Select(filter => filter.Field).SequenceEqual(["region", "revenue"]),
    "report and page filters apply where the widget dataset has the field");
using var april = JsonDocument.Parse("\"2026-04-01\"");
var toDays = Validation.EffectiveQuery(drillDashboard, "by-month", null, new DrillRequest([april.RootElement.Clone()]), drillDataset);
Check(toDays.Dimensions.SequenceEqual(["orderDate"]) && toDays.TimeGrains!["orderDate"] == "day"
    && toDays.Filters.Any(filter => filter.Op == "gte" && filter.Value!.Value.GetString() == "2026-04-01")
    && toDays.Filters.Any(filter => filter.Op == "lt" && filter.Value!.Value.GetString() == "2026-05-01")
    && IsInvalid(() => Validation.Query(toDays, drillDataset)) == false,
    "drill-down from a month to days filters that month by date range");
using var day = JsonDocument.Parse("\"2026-04-03\"");
var toCategory = Validation.EffectiveQuery(drillDashboard, "by-month", null, new DrillRequest([april.RootElement.Clone(), day.RootElement.Clone()]), drillDataset);
Check(toCategory.Dimensions.SequenceEqual(["category"]) && toCategory.TimeGrains is null && toCategory.Sort.Single().Field == "category",
    "drill-down switches to the next pinned level, drops the old grain and keeps the sort on the category");
using var midMonth = JsonDocument.Parse("\"2026-04-15\"");
Check(IsInvalid(() => Validation.EffectiveQuery(drillDashboard, "by-month", null, new DrillRequest([midMonth.RootElement.Clone()]), drillDataset)),
    "drill-down rejects a date that is not the start of its period");
Check(IsInvalid(() => Validation.EffectiveQuery(drillDashboard, "by-month", null, new DrillRequest([april.RootElement.Clone(), day.RootElement.Clone(), northFilter.RootElement.Clone()]), drillDataset)),
    "drill-down cannot go below the pinned levels");
Check(IsInvalid(() => Validation.Queries(drillDashboard with { Pages = [drillDashboard.Pages![0] with { Widgets = [drillWidget with { Encoding = drillWidget.Encoding! with { DrillLevels = [new DrillLevel("category"), new DrillLevel("orderDate", "day")] } }] }] })),
    "drill levels must start at the widget category");
Check(IsInvalid(() => Validation.DashboardConfiguration(drillDashboard with { Pages = [drillDashboard.Pages![0] with { Widgets = [drillWidget with { Encoding = drillWidget.Encoding! with { DrillLevels = [new DrillLevel("orderDate", "month"), new DrillLevel("revenue")] } }] }] }, "sales.orders", drillDataset)),
    "drill levels must be dimensions of the widget dataset");

Check(IsInvalid(() => Validation.ReportConfiguration(reportV2 with
{
    Formats = [new("unknown", "number")]
}, reportDataset)), "report v2 rejects formats that target absent columns");
Check(IsInvalid(() => Validation.Queries(reportV2 with
{
    Formats = [new("drp_m_0", "currency", 2, "XYZ")]
})), "report v2 rejects unsupported currency codes");
var averageWithoutCount = reportV2 with
{
    Components = [new("sales-table", "table", reportQuery with { Measures = [new("revenue", "avg", "drp_m_0")] })]
};
Check(IsInvalid(() => Validation.ReportConfiguration(averageWithoutCount, reportDataset)),
    "report v2 rejects subtotal averages without an approved count aggregation");

foreach (var modes in new[] {
    new[] { "--Authentication:Mode=Demo", "--Store:Mode=Demo" },
    new[] { "--Authentication:Mode=None", "--Store:Mode=Demo" },
    new[] { "--Authentication:Mode=Demo", "--Store:Mode=Unconfigured" },
    new[] { "--Authentication:Mode=None", "--Store:Mode=Unconfigured" } })
{
    var refused = false;
    try { await using var invalid = ApiBootstrap.Build(["--environment=Production", .. modes]); }
    catch (InvalidOperationException) { refused = true; }
    Check(refused, $"production refuses configuration {string.Join(' ', modes)}");
}

await using var app = ApiBootstrap.Build([
    "--environment=Development", "--Authentication:Mode=Demo", "--Store:Mode=Demo",
    "--urls=http://127.0.0.1:0", "--Logging:LogLevel:Default=Warning"]);
await app.StartAsync();
try
{
    var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
    using var client = new HttpClient { BaseAddress = new Uri(address), Timeout = TimeSpan.FromSeconds(15) };
    async Task<JsonElement> Send(string method, string path, int expected, string? body = null, bool authenticate = true, string? contextHeader = null)
    {
        using var request = new HttpRequestMessage(new HttpMethod(method), path);
        if (authenticate) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "drp-demo");
        if (contextHeader is not null) request.Headers.Add(contextHeader, "tenant-b");
        if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        Check((int)response.StatusCode == expected, $"{method} {path} => {expected} (actual {(int)response.StatusCode})");
        using var json = JsonDocument.Parse(text);
        if (expected >= 400)
            Check(json.RootElement.TryGetProperty("code", out _) && json.RootElement.TryGetProperty("message", out _) && json.RootElement.GetProperty("correlationId").GetString()!.Length > 0 && !text.Contains("drp-demo", StringComparison.Ordinal), "structured redacted error");
        return json.RootElement.Clone();
    }
    async Task<byte[]> ExportFile(string artifactId, string format, int version, string contentType)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/v1/artifacts/{artifactId}/export");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "drp-demo");
        request.Content = new StringContent(Json(new ExportArtifactRequest(format, version)), Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        Check(response.StatusCode == System.Net.HttpStatusCode.OK, $"POST export {format} => 200");
        Check(response.Content.Headers.ContentType?.MediaType == contentType, $"export {format} returns its correct media type");
        Check(response.Headers.CacheControl is { Private: true, NoStore: true }, $"export {format} is not cached by browsers or proxies");
        Check(response.Headers.GetValues("X-Content-Type-Options").SingleOrDefault() == "nosniff", $"export {format} disables content type sniffing");
        return await response.Content.ReadAsByteArrayAsync();
    }
    async Task<(int Status, string? ContentType, byte[] Body)> PostExport(string artifactId, ExportArtifactRequest body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/v1/artifacts/{artifactId}/export");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "drp-demo");
        request.Content = new StringContent(Json(body), Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        return ((int)response.StatusCode, response.Content.Headers.ContentType?.MediaType, await response.Content.ReadAsByteArrayAsync());
    }
    var query = """{"schemaVersion":1,"datasetId":"sales.orders","dimensions":[],"measures":[{"field":"revenue","aggregation":"sum","alias":"total"}],"filters":[],"sort":[],"limit":100}""";
    await Send("GET", "/health", 200, authenticate: false);
    foreach (var endpoint in new[] { "/v1/datasets", "/v1/datasets/sales.orders", "/v1/artifacts", "/v1/artifacts/tenant-b-report", "/v1/artifacts/tenant-b-report/published" })
        await Send("GET", endpoint, 401, authenticate: false);
    await Send("POST", "/v1/query", 401, query, false);
    var datasets = await Send("GET", "/v1/datasets", 200);
    Check(datasets.EnumerateArray().Select(item => item.GetProperty("id").GetString()).Order(StringComparer.Ordinal).SequenceEqual(["hr.employees", "sales.orders"]), "catalog is scoped to tenant A");
    Check(!datasets.GetRawText().Contains("source", StringComparison.OrdinalIgnoreCase) && !datasets.GetRawText().Contains("connectionString", StringComparison.OrdinalIgnoreCase), "catalog omits source binding and credentials");
    var result = await Send("POST", "/v1/query", 200, query);
    Check(result.GetProperty("rows")[0].GetProperty("total").GetDecimal() == 500m, "decimal fixture total equals 500");
    var grouped = JsonNode.Parse(query)!; grouped["dimensions"] = new JsonArray("region");
    var groups = await Send("POST", "/v1/query", 200, grouped.ToJsonString());
    Check(groups.GetProperty("rows").GetArrayLength() == 2 && groups.GetProperty("rows").EnumerateArray().Sum(row => row.GetProperty("total").GetDecimal()) == 500m, "grouped totals preserve decimal total");
    foreach (var attack in new[] { "sql", "connectionString", "tenantId", "appId" })
    {
        var malicious = JsonNode.Parse(query)!; malicious[attack] = "unauthorized";
        await Send("POST", "/v1/query", 400, malicious.ToJsonString());
    }
    foreach (var limit in new[] { 0, 501 }) { var invalid = JsonNode.Parse(query)!; invalid["limit"] = limit; await Send("POST", "/v1/query", 400, invalid.ToJsonString()); }
    foreach (var mutation in new[] { "null-dimension", "null-measure", "null-filter", "null-sort", "unsupported-operation", "duplicate-output", "missing-value", "sql-field", "measure-as-dimension", "aggregate-string" })
    {
        var invalid = JsonNode.Parse(query)!;
        switch (mutation)
        {
            case "null-dimension": invalid["dimensions"] = new JsonArray((JsonNode?)null); break;
            case "null-measure": invalid["measures"] = new JsonArray((JsonNode?)null); break;
            case "null-filter": invalid["filters"] = new JsonArray((JsonNode?)null); break;
            case "null-sort": invalid["sort"] = new JsonArray((JsonNode?)null); break;
            case "unsupported-operation": invalid["filters"] = JsonNode.Parse("""[{"field":"region","op":"contains","value":"North"}]"""); break;
            case "duplicate-output": invalid["dimensions"] = new JsonArray("region", "region"); break;
            case "missing-value": invalid["filters"] = JsonNode.Parse("""[{"field":"region","op":"eq"}]"""); break;
            case "sql-field": invalid["dimensions"] = new JsonArray("region;DROP TABLE orders"); break;
            case "measure-as-dimension": invalid["dimensions"] = new JsonArray("revenue"); break;
            case "aggregate-string": invalid["measures"] = JsonNode.Parse("""[{"field":"region","aggregation":"sum"}]"""); break;
        }
        await Send("POST", "/v1/query", 400, invalid.ToJsonString());
    }
    var nullFilter = JsonNode.Parse(query)!; nullFilter["filters"] = JsonNode.Parse("""[{"field":"region","op":"eq","value":null}]""");
    await Send("POST", "/v1/query", 200, nullFilter.ToJsonString());
    await Send("GET", "/v1/datasets?tenantId=tenant-b", 400);
    await Send("GET", "/v1/datasets", 400, contextHeader: "X-Tenant-Id");
    await Send("GET", "/v1/datasets/sales.private", 404);
    await Send("GET", "/v1/artifacts/tenant-b-report", 404);
    await Send("GET", "/v1/artifacts/tenant-b-report/published", 404);
    var foreignQuery = JsonNode.Parse(query)!; foreignQuery["datasetId"] = "sales.private";
    await Send("POST", "/v1/query", 404, foreignQuery.ToJsonString());

    // ADR-021: data source catalog in the Development demo (read-only fixtures).
    await Send("GET", "/v1/admin/sources", 401, authenticate: false);
    var sources = await Send("GET", "/v1/admin/sources", 200);
    Check(sources.GetArrayLength() == 2 && sources[0].GetProperty("alias").GetString() == "development-fixtures" && sources[1].GetProperty("alias").GetString() == "hr-records"
        && sources.EnumerateArray().All(item => item.GetProperty("credential").GetString() == "notRequired" && item.GetProperty("datasetCount").GetInt32() == 1),
        "demo lists the sales and HR fixture sources for the caller's tenant");
    foreach (var forbidden in new[] { "secretReference", "connectionString", "password", "tenant-b", "sales.private" })
        Check(!sources.GetRawText().Contains(forbidden, StringComparison.OrdinalIgnoreCase), $"source list omits {forbidden}");
    var sourceDetails = await Send("GET", "/v1/admin/sources/development-fixtures", 200);
    var sourceViews = sourceDetails.GetProperty("views");
    Check(sourceViews.GetArrayLength() == 1 && sourceViews[0].GetProperty("datasets")[0].GetProperty("datasetId").GetString() == "sales.orders"
        && sourceViews[0].GetProperty("datasets")[0].GetProperty("draftId").ValueKind == JsonValueKind.Null,
        "source details list the datasets of each approved view");
    Check(!sourceDetails.GetRawText().Contains("sales.private", StringComparison.Ordinal), "source details exclude another tenant's datasets");
    var hrSource = await Send("GET", "/v1/admin/sources/hr-records", 200);
    Check(hrSource.GetProperty("views")[0].GetProperty("datasets")[0].GetProperty("datasetId").GetString() == "hr.employees", "the HR source lists the HR records dataset");
    var sourceTest = await Send("POST", "/v1/admin/sources/development-fixtures/test", 200);
    Check(sourceTest.GetProperty("status").GetString() == "healthy", "fixture source test reports healthy without a SQL connection");
    foreach (var path in new[] { "/v1/admin/sources/unknown-source", "/v1/admin/sources/bad%20alias", "/v1/admin/sources/x/test" })
        await Send(path.EndsWith("/test", StringComparison.Ordinal) ? "POST" : "GET", path, 404);
    await Send("GET", "/v1/admin/source-secrets", 501);
    await Send("POST", "/v1/admin/sources", 501, """{"alias":"sales-primary","secretReference":"env:DRP_SOURCE_SALES"}""");
    await Send("PUT", "/v1/admin/sources/development-fixtures", 501, """{"enabled":false}""");
    await Send("GET", "/v1/admin/sources/development-fixtures/view-candidates", 501);
    await Send("POST", "/v1/admin/sources/development-fixtures/views", 501, """{"schemaName":"reporting","objectName":"v_sales","name":"Sales"}""");
    foreach (var attack in new[] { "connectionString", "serverName", "databaseName", "password", "tenantId" })
    {
        var hostile = JsonNode.Parse("""{"alias":"sales-primary","secretReference":"env:DRP_SOURCE_SALES"}""")!; hostile[attack] = "Server=evil;Database=master";
        await Send("POST", "/v1/admin/sources", 400, hostile.ToJsonString());
    }
    await Send("GET", "/v1/admin/sources?tenantId=tenant-b", 400);
    await Send("GET", "/v1/admin/sources", 400, contextHeader: "X-Tenant-Id");
    await Send("GET", "/v1/admin/views", 501);
    Check(IsInvalid(() => DataSourceRules.Registration(new("bad alias", "env:DRP_SOURCE_SALES"))) && IsInvalid(() => DataSourceRules.Registration(new("sales", "Server=evil;Password=x")))
        && IsInvalid(() => DataSourceRules.Registration(new("sales", "env:DRP_IMPORT_SALES"))) && IsInvalid(() => DataSourceRules.Registration(new("sales", "env:DRP_SOURCE_SALES", "env:DRP_SOURCE_OTHER")))
        && !IsInvalid(() => DataSourceRules.Registration(new("sales-primary", "env:DRP_SOURCE_SALES", "env:DRP_IMPORT_SALES"))),
        "registration accepts only an alias and server secret reference names");
    Check(IsInvalid(() => DataSourceRules.ViewRegistration(new("sys", "objects", "System"))) && IsInvalid(() => DataSourceRules.ViewRegistration(new("reporting_import", "v_1", "Excel")))
        && IsInvalid(() => DataSourceRules.ViewRegistration(new(" reporting", "v_sales", "Sales"))) && IsInvalid(() => DataSourceRules.ViewRegistration(new("reporting", "v_sales", "")))
        && !IsInvalid(() => DataSourceRules.ViewRegistration(new("reporting", "v_sales", "Sales"))),
        "view registration rejects system schemas, padded names and empty display names");
    var assignments = new SourceSecretAssignments([("tenant-a", "env:DRP_SOURCE_SALES"), ("tenant-b", "env:DRP_SOURCE_PRIVATE")]);
    Check(assignments.For("tenant-a").SequenceEqual(["env:DRP_SOURCE_SALES"]) && !assignments.IsAssigned("tenant-a", "env:DRP_SOURCE_PRIVATE") && assignments.For("tenant-c").Count == 0,
        "secret references are visible and bindable only by their assigned tenant");
    var duplicateAssignment = false;
    try { _ = new SourceSecretAssignments([("tenant-a", "env:DRP_SOURCE_SALES"), ("tenant-b", "env:DRP_SOURCE_SALES")]); }
    catch (InvalidOperationException) { duplicateAssignment = true; }
    Check(duplicateAssignment, "one secret reference cannot be assigned to two tenants");

    checks += await HrSampleChecks.RunAsync(Send);

    var definition = new ArtifactDefinition(1, "report", "Smoke report", new("A4", "portrait"), [new("table-1", "table", JsonSerializer.Deserialize<QueryRequest>(query, ContractJson.CreateOptions())!)]);
    var options = ContractJson.CreateOptions();
    string Json(object value) => JsonSerializer.Serialize(value, options);
    await Send("POST", "/v1/artifacts", 400, """{"definition":null}""");
    var malformedArtifact = JsonNode.Parse(Json(new CreateArtifactRequest(definition)))!;
    malformedArtifact["definition"]!["components"] = new JsonArray((JsonNode?)null);
    await Send("POST", "/v1/artifacts", 400, malformedArtifact.ToJsonString());
    var created = await Send("POST", "/v1/artifacts", 201, Json(new CreateArtifactRequest(definition)));
    var id = created.GetProperty("id").GetString()!;
    await Send("PUT", $"/v1/artifacts/{id}", 409, Json(new SaveArtifactRequest(99, definition)));
    var saved = await Send("PUT", $"/v1/artifacts/{id}", 200, Json(new SaveArtifactRequest(1, definition with { Name = "Saved report" })));
    Check(saved.GetProperty("revision").GetInt32() == 2, "save increments revision");
    await Send("POST", $"/v1/artifacts/{id}/publish", 409, Json(new PublishArtifactRequest(1)));
    var published = await Send("POST", $"/v1/artifacts/{id}/publish", 200, Json(new PublishArtifactRequest(2)));
    Check(published.GetProperty("publishedVersion").GetInt32() == 1, "publish creates version one");
    await Send("POST", $"/v1/artifacts/{id}/export", 401, Json(new ExportArtifactRequest("pdf", 1)), false);
    await Send("POST", "/v1/artifacts/tenant-b-report/export", 404, Json(new ExportArtifactRequest("pdf", 1)));
    await Send("POST", $"/v1/artifacts/{id}/export", 409, Json(new ExportArtifactRequest("pdf", 99)));
    await Send("POST", $"/v1/artifacts/{id}/export", 400, Json(new ExportArtifactRequest("docx", 1)));
    var pdfExport = await ExportFile(id, "pdf", 1, "application/pdf");
    Check(Encoding.Latin1.GetString(pdfExport.AsSpan(0, Math.Min(pdfExport.Length, 8))).StartsWith("%PDF-", StringComparison.Ordinal),
        "authorized published export returns a PDF document");
    var xlsxExport = await ExportFile(id, "xlsx", 1, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    // ADR-025 over HTTP: the HR dashboard exports to Excel, and a PDF picture larger than the usual 256 KiB body limit is accepted.
    var hrXlsx = await PostExport(Reporting.Infrastructure.DemoStore.HrDashboardId, new ExportArtifactRequest("xlsx", 1));
    using (var workbook = new ClosedXML.Excel.XLWorkbook(new MemoryStream(hrXlsx.Body)))
        Check(hrXlsx.Status == 200 && hrXlsx.ContentType == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && workbook.Worksheets.Count >= 3,
            "ADR-025: the published HR dashboard exports to Excel with one sheet per visual");
    var smallJpeg = Convert.FromBase64String("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAYACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDjKKKKD44KKKKACiiigAooooAKKKKACiiigD//2Q==");
    // Five 64 KB comment segments after the start marker make a valid 320 KB JPEG.
    var comment = new byte[65000]; var padded = new List<byte>(smallJpeg[..2]);
    for (var segment = 0; segment < 5; segment++) { padded.AddRange([0xFF, 0xFE, (byte)((comment.Length + 2) >> 8), (byte)((comment.Length + 2) & 0xFF)]); padded.AddRange(comment); }
    padded.AddRange(smallJpeg[2..]);
    var hrPdf = await PostExport(Reporting.Infrastructure.DemoStore.HrDashboardId, new ExportArtifactRequest("pdf", 1, Snapshot: [new(Convert.ToBase64String(padded.ToArray()), 40, 24)]));
    Check(hrPdf.Status == 200 && hrPdf.ContentType == "application/pdf" && Encoding.Latin1.GetString(hrPdf.Body).Contains("/DCTDecode", StringComparison.Ordinal),
        "ADR-025: a dashboard PDF built from a 320 KB page picture passes the export route's larger body limit");
    var otherRoute = await PostExport(Reporting.Infrastructure.DemoStore.HrDashboardId, new ExportArtifactRequest("xlsx", 1));
    Check(otherRoute.Status == 200, "ADR-025: exports still work after a large request");
    await Send("POST", "/v1/query", 413, "{\"pad\":\"" + new string('x', 300_000) + "\"}");
    Check(true, "ADR-025: other routes keep the 256 KiB body limit");
    Check(xlsxExport.Length > 2 && xlsxExport[0] == (byte)'P' && xlsxExport[1] == (byte)'K',
        "authorized published export returns an XLSX package");
    await Send("GET", $"/v1/artifacts/{id}/published", 200);
    var executed = await Send("POST", $"/v1/artifacts/{id}/query", 200, Json(new ExecuteArtifactRequest("table-1", 1)));
    Check(executed.GetProperty("rows")[0].GetProperty("total").GetDecimal() == 500m, "published execution uses stored query");
    await Send("POST", $"/v1/artifacts/{id}/query", 409, Json(new ExecuteArtifactRequest("table-1", 99)));
    await Send("PUT", $"/v1/artifacts/{id}", 200, Json(new SaveArtifactRequest(3, definition with { Name = "Edited draft" })));
    var retained = await Send("GET", $"/v1/artifacts/{id}/published", 200);
    Check(retained.GetProperty("definition").GetProperty("name").GetString() == "Saved report", "draft edit preserves published definition");
    await Send("POST", $"/v1/artifacts/{id}/query", 200, Json(new ExecuteArtifactRequest("table-1", 1)));
    await Send("POST", $"/v1/artifacts/{id}/publish", 200, Json(new PublishArtifactRequest(4)));
    await Send("POST", $"/v1/artifacts/{id}/query", 409, Json(new ExecuteArtifactRequest("table-1", 1)));
    await Send("POST", $"/v1/artifacts/{id}/query", 200, Json(new ExecuteArtifactRequest("table-1", 2)));
    var filtered = await Send("POST", $"/v1/artifacts/{id}/query", 200, Json(new ExecuteArtifactRequest("table-1", 2, [new("region", "eq", JsonDocument.Parse("\"North\"").RootElement)])));
    Check(filtered.GetProperty("rows").GetArrayLength() == 1, "published execution accepts valid cross-filters");
    await Send("POST", $"/v1/artifacts/{id}/query", 400, Json(new ExecuteArtifactRequest("table-1", 2, [new("forbidden_column", "eq", JsonDocument.Parse("\"North\"").RootElement)])));
    await Send("PUT", "/v1/artifacts/tenant-b-report", 404, Json(new SaveArtifactRequest(1, definition)));
    await Send("POST", "/v1/artifacts/tenant-b-report/publish", 404, Json(new PublishArtifactRequest(1)));
    await Send("POST", "/v1/artifacts/tenant-b-report/query", 404, Json(new ExecuteArtifactRequest("table-1", 1)));
    Console.WriteLine($"Smoke suite passed: {checks} checks.");
}
finally { await app.StopAsync(); }
