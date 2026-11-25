using System.Text.Json;
using Reporting.Core;
using Reporting.Infrastructure;

namespace Reporting.SmokeTests;

public delegate Task<JsonElement> SendAsync(string method, string path, int expected, string? body = null, bool authenticate = true, string? contextHeader = null);

/// <summary>
/// HR records sample (test cases TC-HR-01…TC-HR-14 in docs/test-cases/TC-HR-DASHBOARD.md). Expected numbers come from
/// tests/fixtures/hr-expected.json, which scripts/generate-hr-sample.py computes independently from the same rows.
/// </summary>
public static class HrSampleChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private static string Query(string dimensions, string measures, string filters = "[]", string extra = "") =>
        $$"""{"schemaVersion":1,"datasetId":"hr.employees","dimensions":{{dimensions}},"measures":{{measures}},"filters":{{filters}},"sort":[],"limit":500{{extra}}}""";
    private const string Headcount = """[{"field":"headcount","aggregation":"sum","alias":"headcount"}]""";
    private const string Active = """[{"field":"employmentStatus","op":"eq","value":"Đang làm việc"}]""";

    private static Dictionary<string, decimal> ByKey(JsonElement result, string key, string value = "headcount") =>
        result.GetProperty("rows").EnumerateArray().ToDictionary(row => row.GetProperty(key).GetString()!, row => row.GetProperty(value).GetDecimal(), StringComparer.Ordinal);
    private static bool Same(Dictionary<string, decimal> actual, JsonElement expected) =>
        actual.Count == expected.EnumerateObject().Count() && expected.EnumerateObject().All(item => actual.TryGetValue(item.Name, out var value) && value == item.Value.GetDecimal());

    public static async Task<int> RunAsync(SendAsync send)
    {
        checks = 0;
        var root = Directory.GetCurrentDirectory();
        while (!File.Exists(Path.Combine(root, "tests", "fixtures", "hr-expected.json")))
            root = Directory.GetParent(root)?.FullName ?? throw new InvalidOperationException("Repository root not found.");
        using var expectedDocument = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "tests", "fixtures", "hr-expected.json")));
        var expected = expectedDocument.RootElement;

        // TC-HR-01..06: dataset and query totals.
        var dataset = await send("GET", "/v1/datasets/hr.employees", 200);
        Check(dataset.GetProperty("fields").GetArrayLength() == 12 && !dataset.GetRawText().Contains("column", StringComparison.Ordinal), "TC-HR-01 HR dataset exposes 12 curated fields and no physical binding");
        var total = await send("POST", "/v1/query", 200, Query("[]", Headcount));
        Check(total.GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == expected.GetProperty("employees").GetInt32(), "TC-HR-02 total employee records match the generated sample");
        var active = await send("POST", "/v1/query", 200, Query("[]", Headcount, Active));
        Check(active.GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == expected.GetProperty("active").GetInt32(), "TC-HR-03 active headcount matches");
        Check(Same(ByKey(await send("POST", "/v1/query", 200, Query("""["department"]""", Headcount, Active)), "department"), expected.GetProperty("activeByDepartment")), "TC-HR-04 active headcount by department matches");
        Check(Same(ByKey(await send("POST", "/v1/query", 200, Query("""["recordStatus"]""", Headcount, Active)), "recordStatus"), expected.GetProperty("activeByRecordStatus")), "TC-HR-05 record status breakdown matches");
        var seniority = await send("POST", "/v1/query", 200, Query("[]", """[{"field":"seniorityYears","aggregation":"avg","alias":"avgSeniority"},{"field":"missingDocuments","aggregation":"sum","alias":"missing"}]""", Active));
        Check(Math.Abs(seniority.GetProperty("rows")[0].GetProperty("avgSeniority").GetDecimal() - expected.GetProperty("activeAverageSeniority").GetDecimal()) < 0.001m
            && seniority.GetProperty("rows")[0].GetProperty("missing").GetDecimal() == expected.GetProperty("activeMissingDocuments").GetInt32(), "TC-HR-06 average seniority and missing documents match");
        var hires = await send("POST", "/v1/query", 200, Query("""["hireDate"]""", Headcount, extra: ""","timeGrains":{"hireDate":"year"}"""));
        Check(Same(hires.GetProperty("rows").EnumerateArray().ToDictionary(row => row.GetProperty("hireDate").GetString()![..4], row => row.GetProperty("headcount").GetDecimal()), expected.GetProperty("hiresByYear")),
            "TC-HR-07 hires grouped by year match");

        // TC-HR-08..10: rejected inputs.
        await send("POST", "/v1/query", 400, Query("""["fullName"]""", Headcount));
        await send("POST", "/v1/query", 400, Query("[]", """[{"field":"seniorityYears","aggregation":"countDistinct","alias":"x"}]"""));
        await send("POST", "/v1/query", 400, Query("[]", """[{"field":"department","aggregation":"sum","alias":"x"}]"""));
        Check(true, "TC-HR-08 unknown fields and disallowed aggregations are rejected");
        var store = new DemoStore();
        var foreign = new RequestContext("intruder", "tenant-b", "studio", "urn:drp:demo", [new("dataset", "*", ["read", "query"])]);
        var hidden = false;
        try { store.GetDataset(foreign, "hr.employees"); } catch (PlatformException error) when (error.Status == 404) { hidden = true; }
        Check(hidden && store.ListDatasets(foreign).All(item => item.Id != "hr.employees"), "TC-HR-09 tenant B cannot see the tenant A HR dataset even with a wildcard grant");

        // TC-HR-11..14: the published sample dashboard.
        var artifacts = await send("GET", "/v1/artifacts", 200);
        Check(artifacts.EnumerateArray().Any(item => item.GetProperty("id").GetString() == DemoStore.HrDashboardId && item.GetProperty("publishedVersion").GetInt32() == 1), "TC-HR-11 the HR dashboard is listed as published");
        var dashboard = await send("GET", $"/v1/artifacts/{DemoStore.HrDashboardId}/published", 200);
        var pages = dashboard.GetProperty("definition").GetProperty("pages");
        var widgets = pages.EnumerateArray().SelectMany(page => page.GetProperty("widgets").EnumerateArray()).Select(widget => widget.GetProperty("id").GetString()!).ToArray();
        Check(dashboard.GetProperty("definition").GetProperty("name").GetString() == "Quản lý hồ sơ nhân sự" && pages.GetArrayLength() == 3 && widgets.Length == 18, "TC-HR-11 dashboard has 3 pages and 18 visuals");
        foreach (var widget in widgets)
            await send("POST", $"/v1/artifacts/{DemoStore.HrDashboardId}/query", 200, $$"""{"componentId":"{{widget}}","expectedPublishedVersion":1}""");
        Check(true, "TC-HR-12 every visual of the HR dashboard executes");
        async Task<JsonElement> Execute(string widget, string extra = "") => await send("POST", $"/v1/artifacts/{DemoStore.HrDashboardId}/query", 200, $$"""{"componentId":"{{widget}}","expectedPublishedVersion":1{{extra}}}""");
        var figures = (await Execute("hr-key-figures")).GetProperty("rows")[0];
        Check(figures.GetProperty("headcount").GetDecimal() == expected.GetProperty("active").GetInt32()
            && figures.GetProperty("missingDocuments").GetDecimal() == expected.GetProperty("activeMissingDocuments").GetInt32(), "TC-HR-12 the overview page filter keeps active employees only");
        var statuses = expected.GetProperty("activeByRecordStatus");
        Check((await Execute("hr-records-missing")).GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == statuses.GetProperty("Thiếu giấy tờ").GetInt32()
            && (await Execute("hr-records-complete")).GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == statuses.GetProperty("Đầy đủ").GetInt32()
            && (await Execute("hr-records-pending")).GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == statuses.GetProperty("Chờ duyệt").GetInt32(), "TC-HR-12 record status KPI cards match");
        var missingTable = await Execute("hr-missing-documents");
        Check(missingTable.GetProperty("rows").GetArrayLength() == expected.GetProperty("activeWithMissingDocuments").GetInt32()
            && missingTable.GetProperty("rows").EnumerateArray().Select(row => row.GetProperty("missingDocuments").GetDecimal()).Zip(missingTable.GetProperty("rows").EnumerateArray().Skip(1).Select(row => row.GetProperty("missingDocuments").GetDecimal())).All(pair => pair.First >= pair.Second),
            "TC-HR-12 the follow-up table lists every active employee with missing documents, most missing first");
        Check((await Execute("hr-all-employees")).GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == expected.GetProperty("employees").GetInt32()
            && (await Execute("hr-resigned")).GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == expected.GetProperty("resigned").GetInt32(), "TC-HR-12 the movement page includes resigned employees");
        var department = expected.GetProperty("activeByDepartment").EnumerateObject().First();
        var sliced = await Execute("hr-key-figures", $$""","filters":[{"field":"department","op":"eq","value":"{{department.Name}}"}]""");
        Check(sliced.GetProperty("rows")[0].GetProperty("headcount").GetDecimal() == department.Value.GetInt32(), "TC-HR-13 the department slicer filters the key figures");
        var busiestYear = expected.GetProperty("hiresByYear").EnumerateObject().MaxBy(item => item.Value.GetInt32());
        var drilled = await Execute("hr-hires-by-year", $$""","drill":{"path":["{{busiestYear.Name}}-01-01"]}""");
        Check(drilled.GetProperty("rows").EnumerateArray().Sum(row => row.GetProperty("headcount").GetDecimal()) == busiestYear.Value.GetInt32()
            && drilled.GetProperty("rows").EnumerateArray().All(row => row.GetProperty("hireDate").GetString()!.StartsWith(busiestYear.Name, StringComparison.Ordinal) && row.GetProperty("hireDate").GetString()!.EndsWith("-01", StringComparison.Ordinal)),
            "TC-HR-14 drilling into a hire year shows its months with the same total");
        await send("POST", $"/v1/artifacts/{DemoStore.HrDashboardId}/query", 400, """{"componentId":"hr-key-figures","expectedPublishedVersion":1,"filters":[{"field":"salary","op":"gt","value":0}]}""");
        Check(true, "TC-HR-13 filters on fields outside the dataset are rejected");
        var export = await send("POST", $"/v1/artifacts/{DemoStore.HrDashboardId}/export", 400, """{"format":"pdf","expectedPublishedVersion":1}""");
        Check(export.GetProperty("code").GetString() == "export_snapshot_required", "TC-HR-20 a dashboard PDF without the page picture is refused with a clear error (ADR-025)");
        return checks;
    }
}
