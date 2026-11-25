using System.Globalization;
using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
namespace Reporting.Infrastructure;

// Explicitly development-only. No credentials, SQL connections, or business data.
public sealed class DemoStore : IReportingStore
{
    private readonly object gate = new();
    private readonly Dictionary<(string Tenant, string Dataset, int Version), DatasetDefinition> datasets = new();
    private readonly Dictionary<(string Tenant, string App, string Id), Entry> artifacts = new();
    private sealed class Entry(ArtifactResponse draft) { public ArtifactResponse Draft = draft; public ArtifactResponse? Published; public Dictionary<string, int> Pins = new(StringComparer.Ordinal); }
    private static readonly Dictionary<string, object?>[] TenantARows = [
        new() {{"region","North"},{"category","Hardware"},{"revenue",100m},{"orderDate","2026-01-01"}},
        new() {{"region","North"},{"category","Software"},{"revenue",200m},{"orderDate","2026-01-02"}},
        new() {{"region","South"},{"category","Hardware"},{"revenue",150m},{"orderDate","2026-01-03"}},
        new() {{"region","South"},{"category","Software"},{"revenue",50m},{"orderDate","2026-01-04"}}
    ];
    // Deliberately distinct values make wrong-tenant execution visible in tests.
    private static readonly Dictionary<string, object?>[] TenantBRows = [
        new() {{"region","Private"},{"category","Restricted"},{"revenue",2000m},{"orderDate","2026-01-04"}}
    ];
    public DemoStore()
    {
        var fields = new DatasetField[] { new("region", "Region", "string", "dimension", ["count", "countDistinct"], true, true), new("category", "Category", "string", "dimension", ["count", "countDistinct"], true, true), new("revenue", "Revenue", "decimal", "measure", ["sum", "avg", "min", "max", "count"], true, true), new("orderDate", "Order date", "date", "dimension", ["count"], true, true) };
        datasets.Add(("tenant-a", "sales.orders", 1), new(1, "sales.orders", 1, "Sample orders", "Development fixture: four orders, total revenue 500.", "One row per order", fields));
        datasets.Add(("tenant-b", "sales.private", 1), new(1, "sales.private", 1, "Private sample orders", "Tenant B fixture", "One row per order", fields));
        datasets.Add(("tenant-a", DemoHrFixture.DatasetId, 1), DemoHrFixture.Dataset);
        var definition = new ArtifactDefinition(1, "report", "Tenant B report", new("A4", "portrait"), [new("table-1", "table", new(1, "sales.private", ["region"], [new("revenue", "sum")], [], [], 100))]);
        artifacts.Add(("tenant-b", "studio", "tenant-b-report"), new(new("tenant-b-report", 1, "draft", definition, null)));
        SeedHrDashboard();
    }

    public const string HrDashboardId = "hr-records-dashboard";

    // Sample "Quản lý hồ sơ nhân sự" dashboard on the synthetic HR fixture, published for tenant A.
    // It goes through the same validation as an authored dashboard, so an invalid fixture fails at startup.
    void SeedHrDashboard()
    {
        using var stream = typeof(DemoStore).Assembly.GetManifestResourceStream("DRP.Demo.HrRecordsDashboard.json") ?? throw new InvalidOperationException("Missing HR dashboard fixture.");
        var hrDefinition = JsonSerializer.Deserialize<ArtifactDefinition>(stream, ContractJson.CreateOptions()) ?? throw new InvalidOperationException("Invalid HR dashboard fixture.");
        var fixtureContext = new RequestContext("fixture-seed", "tenant-a", "studio", "urn:drp:demo", [new("dataset", DemoHrFixture.DatasetId, ["read"])]);
        ValidateDefinition(fixtureContext, hrDefinition);
        var published = new ArtifactResponse(HrDashboardId, 2, "published", hrDefinition, 1);
        artifacts.Add(("tenant-a", "studio", HrDashboardId), new(published) { Published = published, Pins = new(StringComparer.Ordinal) { [DemoHrFixture.DatasetId] = 1 } });
    }
    static PlatformException NotFound() => new(404, "not_found", "Resource not found.");
    public IReadOnlyList<DatasetDefinition> ListDatasets(RequestContext context) { lock (gate) return datasets.Where(x => x.Key.Tenant == context.TenantId && context.Allows("dataset", x.Key.Dataset, "read")).GroupBy(x => x.Key.Dataset).Select(g => g.MaxBy(x => x.Key.Version).Value).ToArray(); }
    public DatasetDefinition GetDataset(RequestContext context, string id, int? version = null)
    {
        Validation.Id(id); context.Authorize("dataset", id, "read"); lock (gate) return version is int v ? datasets.GetValueOrDefault((context.TenantId, id, v)) ?? throw NotFound() : ListDatasets(context).FirstOrDefault(d => d.Id == id) ?? throw NotFound();
    }
    public IReadOnlyList<ArtifactResponse> ListArtifacts(RequestContext context) { lock (gate) return artifacts.Where(x => x.Key.Tenant == context.TenantId && x.Key.App == context.AppId && context.Allows("artifact", x.Key.Id, "read")).Select(x => x.Value.Draft).Where(a => Validation.Queries(a.Definition).All(q => context.Allows("dataset", q.Query.DatasetId, "read"))).ToArray(); }
    Entry Find(RequestContext context, string id, string action = "read") { Validation.Id(id); context.Authorize("artifact", id, action); return artifacts.GetValueOrDefault((context.TenantId, context.AppId, id)) ?? throw NotFound(); }
    public ArtifactResponse GetArtifact(RequestContext context, string id, bool published = false) { lock (gate) { var e = Find(context, id); var result = published ? e.Published ?? throw NotFound() : e.Draft; foreach (var q in Validation.Queries(result.Definition)) GetDataset(context, q.Query.DatasetId); return result; } }
    void ValidateDefinition(RequestContext context, ArtifactDefinition definition)
    {
        foreach (var (_, q) in Validation.Queries(definition)) Validation.Query(q, GetDataset(context, q.DatasetId));
        if (definition.Kind == "report" && definition.SchemaVersion == 2)
            Validation.ReportConfiguration(definition, GetDataset(context, definition.Components!.Single().Query.DatasetId));
        foreach (var datasetId in Validation.Queries(definition).Select(item => item.Query.DatasetId).Distinct(StringComparer.Ordinal))
            Validation.DashboardConfiguration(definition, datasetId, GetDataset(context, datasetId));
    }
    public ArtifactResponse Create(RequestContext context, ArtifactDefinition definition)
    {
        lock (gate) { context.Authorize("artifact", "*", "create"); ValidateDefinition(context, definition); Validation.Require(artifacts.Count(x => x.Key.Tenant == context.TenantId) < 1000, "Artifact quota exceeded."); var id = "a-" + Guid.NewGuid().ToString("N"); var response = new ArtifactResponse(id, 1, "draft", definition, null); artifacts.Add((context.TenantId, context.AppId, id), new(response)); return response; }
    }
    public ArtifactResponse Save(RequestContext context, string id, int revision, ArtifactDefinition definition)
    {
        lock (gate) { var e = Find(context, id, "edit"); CheckRevision(e, revision); ValidateDefinition(context, definition); return e.Draft = e.Draft with { Revision = revision + 1, Status = "draft", Definition = definition }; }
    }
    static void CheckRevision(Entry e, int revision) { if (e.Draft.Revision != revision) throw new PlatformException(409, "revision_conflict", "Artifact has changed. Reload before saving."); }
    public ArtifactResponse Publish(RequestContext context, string id, int revision)
    {
        lock (gate) { var e = Find(context, id, "publish"); CheckRevision(e, revision); ValidateDefinition(context, e.Draft.Definition); var pins = Validation.Queries(e.Draft.Definition).Select(x => x.Query.DatasetId).Distinct().ToDictionary(x => x, x => GetDataset(context, x).Version, StringComparer.Ordinal); e.Pins = pins; e.Published = e.Draft with { Revision = revision + 1, Status = "published", PublishedVersion = (e.Published?.PublishedVersion ?? 0) + 1 }; return e.Draft = e.Published; }
    }
    public QueryResult ExecutePublished(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null)
    {
        Validation.Require(expectedPublishedVersion >= 1); Validation.Id(componentId);
        lock (gate)
        {
            var e = Find(context, id, "execute");
            var published = e.Published ?? throw NotFound();
            if (published.PublishedVersion != expectedPublishedVersion) throw new PlatformException(409, "publication_conflict", "Publication changed. Reload before viewing.");
            var q = Validation.Queries(published.Definition).FirstOrDefault(x => x.Id == componentId).Query ?? throw NotFound();
            var effectiveQuery = Validation.EffectiveQuery(published.Definition, componentId, filters, drill, GetDataset(context, q.DatasetId, e.Pins[q.DatasetId]));
            // ADR-024: viewer parameter values travel with the query and are checked against the dataset version.
            if (parameters is not null) effectiveQuery = effectiveQuery with { Parameters = parameters };
            return Query(context, effectiveQuery, e.Pins[q.DatasetId], cancellationToken);
        }
    }
    public QueryResult Query(RequestContext context, QueryRequest request, int? version, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested(); Validation.Require(request is not null); context.Authorize("dataset", request.DatasetId, "query"); var dataset = GetDataset(context, request.DatasetId, version); Validation.Query(request, dataset);
        IEnumerable<Dictionary<string, object?>> source = (context.TenantId, dataset.Id) switch
        {
            ("tenant-a", "sales.orders") => TenantARows,
            ("tenant-b", "sales.private") => TenantBRows,
            ("tenant-a", DemoHrFixture.DatasetId) => DemoHrFixture.Rows,
            _ => throw NotFound()
        };
        foreach (var filter in request.Filters) source = source.Where(row => Matches(row[filter.Field], filter));
        if (request.TimeGrains is { Count: > 0 } grains)
            source = source.Select(row => grains.Aggregate(new Dictionary<string, object?>(row), (copy, grain) =>
            {
                if (copy[grain.Key] is string text) copy[grain.Key] = Validation.PeriodStart(DateOnly.ParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture), grain.Value).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                return copy;
            })).ToArray();
        var groups = source.GroupBy(row => JsonSerializer.Serialize(request.Dimensions.Select(d => row[d]).ToArray()));
        var result = new List<Dictionary<string, object?>>();
        // An aggregate without dimensions still produces one row for empty input.
        var materialized = groups.ToArray();
        if (request.Dimensions.Count == 0 && materialized.Length == 0) result.Add(Aggregate([], request));
        foreach (var group in materialized) { cancellationToken.ThrowIfCancellationRequested(); result.Add(Aggregate(group.ToArray(), request)); }
        if (request.TopN is { } top)
        {
            var comparer = Comparer<object?>.Create(Compare);
            result = (top.Direction == "top" ? result.OrderByDescending(row => row[top.By], comparer) : result.OrderBy(row => row[top.By], comparer)).Take(top.N).ToList();
        }
        IOrderedEnumerable<Dictionary<string, object?>>? sorted = null;
        foreach (var sort in request.Sort) { Func<Dictionary<string, object?>, object?> key = r => r[sort.Field]; var comparer = Comparer<object?>.Create(Compare); sorted = sorted is null ? (sort.Direction == "asc" ? result.OrderBy(key, comparer) : result.OrderByDescending(key, comparer)) : (sort.Direction == "asc" ? sorted.ThenBy(key, comparer) : sorted.ThenByDescending(key, comparer)); }
        var rows = (sorted is null ? (IEnumerable<Dictionary<string, object?>>)result : sorted).Take(request.Limit).ToArray();
        var columns = request.Dimensions.Select(id => { var f = dataset.Fields.Single(f => f.Id == id); return new QueryColumn(id, f.Label, f.DataType); }).Concat(request.Measures.Select(m =>
        {
            var field = dataset.Fields.Single(field => field.Id == m.Field);
            var resultType = m.Aggregation is "count" or "countDistinct" ? "integer" : m.Aggregation is "sum" or "avg" ? "decimal" : field.DataType;
            return new QueryColumn(m.Alias ?? $"{m.Aggregation}_{m.Field}", $"{m.Aggregation} {field.Label}", resultType);
        })).ToArray();
        return new(columns, rows, result.Count > request.Limit);
    }
    static Dictionary<string, object?> Aggregate(IReadOnlyList<Dictionary<string, object?>> rows, QueryRequest q)
    {
        var result = q.Dimensions.ToDictionary(d => d, d => rows[0][d], StringComparer.Ordinal);
        foreach (var m in q.Measures)
        {
            var values = rows.Select(r => r[m.Field]).Where(v => v is not null).ToArray();
            object? value = m.Aggregation == "count" ? (long)values.Length : m.Aggregation == "countDistinct" ? (long)values.Select(v => Convert.ToString(v, CultureInfo.InvariantCulture)).Distinct(StringComparer.Ordinal).Count() : values.Length == 0 ? null : m.Aggregation switch
            {
                "sum" => values.Sum(v => Convert.ToDecimal(v, CultureInfo.InvariantCulture)),
                "avg" => values.Average(v => Convert.ToDecimal(v, CultureInfo.InvariantCulture)),
                "min" when values[0] is long or int => values.Min(v => Convert.ToInt64(v, CultureInfo.InvariantCulture)),
                "max" when values[0] is long or int => values.Max(v => Convert.ToInt64(v, CultureInfo.InvariantCulture)),
                "min" => values.Min(v => Convert.ToDecimal(v, CultureInfo.InvariantCulture)),
                "max" => values.Max(v => Convert.ToDecimal(v, CultureInfo.InvariantCulture)),
                _ => throw new InvalidOperationException()
            };
            result.Add(m.Alias ?? $"{m.Aggregation}_{m.Field}", value);
        }
        return result;
    }
    static object? Value(JsonElement v) => v.ValueKind switch { JsonValueKind.Number => v.GetDecimal(), JsonValueKind.String => v.GetString(), _ => null };
    static int Compare(object? a, object? b) => a is decimal da && b is decimal db ? da.CompareTo(db) : StringComparer.Ordinal.Compare(Convert.ToString(a, CultureInfo.InvariantCulture), Convert.ToString(b, CultureInfo.InvariantCulture));
    static bool Matches(object? value, QueryFilter f)
    {
        if (f.Op == "isNull") return value is null;
        var input = f.Value!.Value; if (f.Op == "in") return value is not null && input.EnumerateArray().Any(v => v.ValueKind != JsonValueKind.Null && Compare(value, Value(v)) == 0);
        var comparison = Compare(value, Value(input)); return f.Op switch { "eq" => comparison == 0, "ne" => comparison != 0, "gt" => comparison > 0, "gte" => comparison >= 0, "lt" => comparison < 0, "lte" => comparison <= 0, _ => false };
    }
    // Test seam for immutable-version regression; never exposed over HTTP.
    public void AddFixtureVersion(string tenant, DatasetDefinition definition) { lock (gate) datasets.Add((tenant, definition.Id, definition.Version), definition); }
}
