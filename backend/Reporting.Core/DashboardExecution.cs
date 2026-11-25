using System.Globalization;
using System.Text.Json;
using Reporting.Contracts;

namespace Reporting.Core;

/// <summary>
/// ADR-019: how a published widget runs. The server starts from the pinned widget query and adds the
/// report and page filters, the viewer's runtime filters and an optional drill path. Nothing in the
/// request can add a field that the pinned definition does not name.
/// </summary>
public static partial class Validation
{
    public static readonly string[] TimeGrains = ["year", "quarter", "month", "week", "day"];

    public static QueryRequest EffectiveQuery(ArtifactDefinition definition, string componentId, IReadOnlyList<QueryFilter>? runtime, DrillRequest? drill, DatasetDefinition dataset)
    {
        var query = Queries(definition).FirstOrDefault(item => item.Id == componentId).Query ?? throw new PlatformException(404, "not_found", "Resource not found.");
        var filters = new List<QueryFilter>(query.Filters);
        DashboardWidget? widget = null;
        if (definition.Kind == "dashboard" && definition.SchemaVersion == 2)
        {
            widget = definition.AllWidgets.Single(item => item.Id == componentId);
            var page = definition.Pages!.Single(item => item.Widgets.Any(candidate => candidate.Id == componentId));
            // Report and page filters apply where the widget's dataset has the field, as cross-filters do.
            foreach (var filter in (definition.Filters ?? []).Concat(page.Filters ?? []))
                if (dataset.Fields.Any(field => field.Id == filter.Field && field.Filterable)) filters.Add(filter);
        }
        if (runtime is { Count: > 0 }) filters.AddRange(runtime);
        var effective = query with { Filters = filters };
        if (drill is null) return effective;

        Require(widget?.Encoding?.DrillLevels is { Count: >= 2 } && drill.Path is { Count: >= 1 }, "This visual cannot drill down.");
        var levels = widget!.Encoding!.DrillLevels!;
        var path = drill.Path!;
        Require(path.Count < levels.Count && path.Count <= 3, "This visual has no deeper level.");
        var target = levels[path.Count];
        var category = widget.Encoding.Category?.FirstOrDefault();
        foreach (var (level, value) in levels.Take(path.Count).Zip(path))
        {
            if (level.TimeGrain is null)
            {
                filters.Add(new QueryFilter(level.Field, "eq", value));
                continue;
            }
            var start = default(DateOnly);
            var parsed = value.ValueKind == JsonValueKind.String && DateOnly.TryParseExact(value.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out start);
            Require(parsed && PeriodStart(start, level.TimeGrain) == start, "A drill value must be the first day of its period.");
            var end = NextPeriod(start, level.TimeGrain);
            filters.Add(new QueryFilter(level.Field, "gte", JsonSerializer.SerializeToElement(start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))));
            filters.Add(new QueryFilter(level.Field, "lt", JsonSerializer.SerializeToElement(end.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))));
        }
        var dimensions = query.Dimensions.Select(id => id == category ? target.Field : id).Distinct(StringComparer.Ordinal).ToArray();
        var grains = new Dictionary<string, string>(query.TimeGrains ?? new Dictionary<string, string>(), StringComparer.Ordinal);
        if (category is not null) grains.Remove(category);
        if (target.TimeGrain is not null) grains[target.Field] = target.TimeGrain;
        var outputs = dimensions.Concat(query.Measures.Select(m => m.Alias ?? $"{m.Aggregation}_{m.Field}")).ToHashSet(StringComparer.Ordinal);
        return effective with
        {
            Dimensions = dimensions,
            Filters = filters,
            TimeGrains = grains.Count > 0 ? grains : null,
            Sort = query.Sort.Select(sort => sort.Field == category ? sort with { Field = target.Field } : sort).Where(sort => outputs.Contains(sort.Field)).ToArray(),
        };
    }

    /// <summary>Checks the parts of a dashboard v2 that need its datasets: report/page filters and drill levels.</summary>
    public static void DashboardConfiguration(ArtifactDefinition definition, string datasetId, DatasetDefinition dataset)
    {
        if (definition.Kind != "dashboard" || definition.SchemaVersion != 2) return;
        foreach (var widget in definition.AllWidgets.Where(item => item.Query.DatasetId == datasetId))
        {
            Query(EffectiveQuery(definition, widget.Id, null, null, dataset), dataset);
            foreach (var level in widget.Encoding?.DrillLevels ?? [])
            {
                var field = dataset.Fields.FirstOrDefault(item => item.Id == level.Field);
                Require(field is { Role: "dimension" } && (level.TimeGrain is null || field.DataType == "date"), $"A drill level of visual '{widget.Id}' is not a dimension of its dataset.");
            }
        }
    }

    public static DateOnly PeriodStart(DateOnly date, string grain) => grain switch
    {
        "year" => new DateOnly(date.Year, 1, 1),
        "quarter" => new DateOnly(date.Year, (date.Month - 1) / 3 * 3 + 1, 1),
        "month" => new DateOnly(date.Year, date.Month, 1),
        "week" => date.AddDays(-(((int)date.DayOfWeek + 6) % 7)),
        "day" => date,
        _ => throw new PlatformException(400, "invalid_request", "Invalid request."),
    };

    public static DateOnly NextPeriod(DateOnly start, string grain) => grain switch
    {
        "year" => start.AddYears(1),
        "quarter" => start.AddMonths(3),
        "month" => start.AddMonths(1),
        "week" => start.AddDays(7),
        "day" => start.AddDays(1),
        _ => throw new PlatformException(400, "invalid_request", "Invalid request."),
    };
}
