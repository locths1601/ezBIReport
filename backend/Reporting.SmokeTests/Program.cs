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
checks += await StudioHostingChecks.RunAsync();
checks += await EmbedChecks.RunAsync();
checks += CorsChecks.Run();
checks += await PlatformChecks.RunAsync();
checks += SourceObjectChecks.Run();
checks += ProcedureCacheChecks.Run();
checks += SourceManagementChecks.Run();
checks += ApprovedViewChecks.Run();
checks += RoleChecks.Run();
checks += IdentityChecks.Run();
checks += DeleteChecks.Run();
checks += SqlTransportChecks.Run();
checks += SigningKeyChecks.Run();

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
// ADR-037: a query may ask for the design-time procedure cache; a saved artifact never stores that choice.
Validation.Query(reportQuery with { SourceCache = "use" }, reportDataset);
Validation.Query(reportQuery with { SourceCache = "refresh" }, reportDataset);
Check(IsInvalid(() => Validation.Query(reportQuery with { SourceCache = "USE" }, reportDataset))
    && IsInvalid(() => Validation.Query(reportQuery with { SourceCache = "live" }, reportDataset))
    && IsInvalid(() => Validation.Query(reportQuery with { SourceCache = "" }, reportDataset))
    && IsInvalid(() => Validation.Queries(reportV2 with { Components = [new("sales-table", "table", reportQuery with { SourceCache = "use" })] })),
    "procedure cache: sourceCache accepts only use or refresh, and saved reports cannot store it");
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
// ADR-036: paper sizes.
foreach (var size in new[] { "A3", "A4", "A5", "Letter", "Legal" })
    Validation.Queries(reportV2 with { Page = reportV2.Page! with { Size = size } });
var customPage = reportV2 with { Page = reportV2.Page! with { Size = "custom", WidthMm = 200, HeightMm = 300 } };
Validation.Queries(customPage);
var customJson = JsonSerializer.Serialize(customPage, ContractJson.CreateOptions());
var customRoundTrip = JsonSerializer.Deserialize<ArtifactDefinition>(customJson, ContractJson.CreateOptions());
Check(customRoundTrip?.Page is { Size: "custom", WidthMm: 200, HeightMm: 300 }
    && !reportJson.Contains("\"widthMm\"", StringComparison.Ordinal),
    "report v2 accepts preset and custom paper sizes; custom dimensions round-trip and presets omit them");
Check(IsInvalid(() => Validation.Queries(reportV2 with { Page = reportV2.Page! with { Size = "B5" } }))
    && IsInvalid(() => Validation.Queries(reportV2 with { Page = reportV2.Page! with { Size = "custom", WidthMm = 200 } }))
    && IsInvalid(() => Validation.Queries(reportV2 with { Page = reportV2.Page! with { Size = "custom", WidthMm = 99, HeightMm = 300 } }))
    && IsInvalid(() => Validation.Queries(reportV2 with { Page = reportV2.Page! with { Size = "custom", WidthMm = 200, HeightMm = 601 } }))
    && IsInvalid(() => Validation.Queries(reportV2 with { Page = reportV2.Page! with { WidthMm = 210, HeightMm = 297 } }))
    && IsInvalid(() => Validation.Queries(reportV2 with { SchemaVersion = 1, Page = new("Letter", "portrait"), Grouping = null, Formats = null })),
    "report pages reject unknown sizes, incomplete or out-of-range custom sizes, dimensions on presets and non-A4 report v1");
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

Console.WriteLine($"Smoke suite passed: {checks} checks.");
