using System.Text.RegularExpressions;
using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using Reporting.Contracts;
namespace Reporting.Core;

public static partial class Validation
{
    [GeneratedRegex("^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$", RegexOptions.CultureInvariant)] private static partial Regex Identifier();
    public static void Require([DoesNotReturnIf(false)] bool condition, string message = "Invalid request.") { if (!condition) throw new PlatformException(400, "invalid_request", message); }
    public static void Id(string? id) => Require(id is not null && Identifier().IsMatch(id), "Invalid identifier.");
    public static void Query(QueryRequest q, DatasetDefinition d)
    {
        Require(q is not null);
        Require(q.SchemaVersion == 1 && q.Limit is >= 1 and <= 500);
        Require(q.Dimensions is not null && q.Measures is not null && q.Filters is not null && q.Sort is not null);
        Require(q.Dimensions!.Count <= 50 && q.Measures!.Count <= 50 && q.Filters!.Count <= 50 && q.Sort!.Count <= 50);
        Require(q.Dimensions.Count + q.Measures!.Count > 0);
        var fields = d.Fields.ToDictionary(f => f.Id, StringComparer.Ordinal);
        var outputs = new HashSet<string>(StringComparer.Ordinal);
        var measureOutputs = new HashSet<string>(StringComparer.Ordinal);
        foreach (var id in q.Dimensions)
        {
            Id(id);
            Require(fields.TryGetValue(id, out var field) && field.Role == "dimension" && outputs.Add(id));
        }
        foreach (var measure in q.Measures)
        {
            Require(measure is not null); Id(measure!.Field); var alias = measure.Alias ?? $"{measure.Aggregation}_{measure.Field}"; Id(alias);
            Require(measure.Aggregation is "sum" or "avg" or "min" or "max" or "count" or "countDistinct");
            Require(fields.TryGetValue(measure.Field, out var field) && field.AllowedAggregations.Contains(measure.Aggregation) && outputs.Add(alias));
            Require(measure.Aggregation is "count" or "countDistinct" || field!.DataType is "decimal" or "integer");
            measureOutputs.Add(alias);
            Require(field!.DataType is "string" or "decimal" or "integer" or "date");
        }
        if (q.TimeGrains is not null)
        {
            // ADR-019: a grain groups a selected date dimension by period; the SQL comes from a fixed expression per grain.
            Require(q.TimeGrains.Count <= 10, "Too many time grains.");
            foreach (var (fieldId, grain) in q.TimeGrains)
                Require(fieldId is not null && q.Dimensions.Contains(fieldId, StringComparer.Ordinal) && fields[fieldId].DataType == "date" && TimeGrains.Contains(grain),
                    "A time grain needs a selected date field and one of year, quarter, month, week or day.");
        }
        if (q.TopN is not null)
            Require(q.TopN.N is >= 1 and <= 100 && q.TopN.Direction is "top" or "bottom" && q.TopN.By is not null && measureOutputs.Contains(q.TopN.By),
                "Top N needs a selected value and a count from 1 to 100.");
        foreach (var filter in q.Filters!) FilterOf(filter, fields);
        foreach (var sort in q.Sort!)
        {
            Require(sort is not null && outputs.Contains(sort.Field) && sort.Direction is "asc" or "desc");
            var fieldId = q.Measures.FirstOrDefault(m => (m.Alias ?? $"{m.Aggregation}_{m.Field}") == sort.Field)?.Field ?? sort.Field;
            Require(fields.TryGetValue(fieldId, out var sortField) && sortField.Sortable);
        }
        Parameters(q.Parameters, d);
        Require(q.SourceCache is null or "use" or "refresh", "sourceCache must be use or refresh.");
    }

    /// <summary>One filter against a dataset version: a filterable field, a known operator and values of the field's type.</summary>
    public static void Filter(QueryFilter? filter, DatasetDefinition d) => FilterOf(filter, d.Fields.ToDictionary(f => f.Id, StringComparer.Ordinal));

    private static void FilterOf(QueryFilter? filter, IReadOnlyDictionary<string, DatasetField> fields)
    {
        Require(filter is not null); Require(fields.TryGetValue(filter!.Field, out var field) && field.Filterable);
        Require(new[] { "eq", "ne", "gt", "gte", "lt", "lte", "in", "isNull" }.Contains(filter.Op));
        if (filter.Op == "isNull") { Require(filter.Value is null); return; }
        Require(filter.Value is not null);
        if (filter.Value.Value.ValueKind == JsonValueKind.Null) { Require(filter.Op is "eq" or "ne"); return; }
        if (filter.Op == "in") { Require(filter.Value!.Value.ValueKind == System.Text.Json.JsonValueKind.Array && filter.Value.Value.GetArrayLength() is >= 1 and <= 100); foreach (var v in filter.Value.Value.EnumerateArray()) ValidateValue(field!, v); }
        else ValidateValue(field!, filter.Value!.Value);
    }

    /// <summary>
    /// ADR-024: values for procedure parameters the dataset version lets viewers choose. Each name is declared
    /// by the dataset (case-insensitive) and given at most once; each value parses as the declared type.
    /// </summary>
    public static void Parameters(IReadOnlyList<ProcedureArgument>? values, DatasetDefinition d)
    {
        if (values is null) return;
        Require(values.Count <= 20, "Too many parameter values.");
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var value in values)
        {
            Require(value is not null && value.Name is not null && value.Value is not null && seen.Add(value.Name), "Each parameter needs one value.");
            var declared = d.Parameters?.FirstOrDefault(item => string.Equals(item.Name, value!.Name, StringComparison.OrdinalIgnoreCase));
            Require(declared is not null, $"This dataset has no parameter {value!.Name} that viewers may change.");
            Require(value.Value.Length <= 4000 && !value.Value.Any(char.IsControl), $"The value of {declared!.Label} is too long or has control characters.");
            Require(ParameterValueParses(declared.DataType, value.Value), declared.DataType switch
            {
                "date" => $"{declared.Label} must be a date as yyyy-MM-dd.",
                "integer" => $"{declared.Label} must be a whole number.",
                "decimal" => $"{declared.Label} must be a number such as 1234.5.",
                _ => $"{declared.Label} has an invalid value."
            });
        }
    }

    public static bool ParameterValueParses(string dataType, string value) => dataType switch
    {
        "string" => true,
        "integer" => long.TryParse(value, System.Globalization.NumberStyles.AllowLeadingSign, System.Globalization.CultureInfo.InvariantCulture, out _),
        "decimal" => decimal.TryParse(value, System.Globalization.NumberStyles.AllowLeadingSign | System.Globalization.NumberStyles.AllowDecimalPoint, System.Globalization.CultureInfo.InvariantCulture, out _),
        "date" => DateOnly.TryParseExact(value, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _),
        _ => false
    };
    static void ValidateValue(DatasetField field, System.Text.Json.JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Null) return;
        Require(field.DataType switch
        {
            "decimal" => value.ValueKind == System.Text.Json.JsonValueKind.Number && value.TryGetDecimal(out _),
            "integer" => value.ValueKind == System.Text.Json.JsonValueKind.Number && value.TryGetInt64(out _),
            "date" => value.ValueKind == System.Text.Json.JsonValueKind.String && DateOnly.TryParseExact(value.GetString(), "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _),
            _ => value.ValueKind == System.Text.Json.JsonValueKind.String && value.GetString()!.Length <= 256
        });
    }
    public static IReadOnlyList<(string Id, QueryRequest Query)> Queries(ArtifactDefinition a)
    {
        Require(a is not null);
        Require(a.SchemaVersion is 1 or 2 && !string.IsNullOrWhiteSpace(a.Name) && a.Name.Length <= 200);
        IReadOnlyList<(string, QueryRequest)> queries;
        if (a.Kind == "report")
        {
            Require(a.SchemaVersion == 1 || a.SchemaVersion == 2);
            Require(a.Page is not null && a.Page.Orientation is "portrait" or "landscape" && a.Components is not null && a.Widgets is null && a.Pages is null && a.Filters is null);
            if (a.SchemaVersion == 1)
                Require(a.Page!.Size == "A4" && a.Page.WidthMm is null && a.Page.HeightMm is null
                    && a.Page.MarginsMm is null && a.Page.Header is null && a.Page.Footer is null && a.Page.ShowPageNumber is null && a.Grouping is null && a.Formats is null);
            else
            {
                // ADR-036: preset paper sizes, or a custom size with both dimensions.
                Require(ReportPageGeometry.IsValidSize(a.Page!));
                Require(a.Components!.Count == 1 && a.Formats is not null && a.Formats.Count <= 100);
                Require(a.Page.MarginsMm is { TopMm: >= 5 and <= 40, RightMm: >= 5 and <= 40, BottomMm: >= 5 and <= 40, LeftMm: >= 5 and <= 40 });
                Require(a.Page.Header is { Length: <= 200 } && a.Page.Footer is { Length: <= 200 } && a.Page.ShowPageNumber.HasValue);
                if (a.Grouping is not null)
                {
                    Id(a.Grouping.Field);
                    Require(a.Grouping.ShowSubtotals || a.Grouping.ShowGrandTotal);
                }
                var ids = new HashSet<string>(StringComparer.Ordinal);
                foreach (var format in a.Formats!)
                {
                    Require(format is not null);
                    Id(format!.ColumnId);
                    Require(ids.Add(format.ColumnId));
                    Require(format.Format is "number" or "currency" or "date");
                    Require(format.DecimalPlaces is null or >= 0 and <= 4);
                    if (format.Format == "currency")
                        Require(format.CurrencyCode is not null && new[] { "USD", "EUR", "GBP", "VND", "JPY", "CAD", "AUD", "CHF", "CNY", "INR" }.Contains(format.CurrencyCode, StringComparer.Ordinal));
                    else
                        Require(format.CurrencyCode is null);
                    if (format.Format == "date")
                        Require(format.DecimalPlaces is null);
                }
            }
            Require(a.Components!.All(c => c is not null && c.Type == "table"));
            queries = a.Components.Select(c => (c.Id, c.Query)).ToArray();
        }
        else
        {
            Require(a.Kind == "dashboard" && a.Page is null && a.Components is null && a.Grouping is null && a.Formats is null);
            IReadOnlyList<DashboardWidget> widgets;
            if (a.SchemaVersion == 1)
            {
                Require(a.Widgets is not null && a.Pages is null && a.Filters is null);
                widgets = a.Widgets!;
                Require(widgets.All(w => w is not null && DashboardV1Types.Contains(w.Type) && w.Title is null && w.Encoding is null
                    && (w.Options is null || w.Options is { ShowTitle: null, ShowGridlines: null, XAxisTitle: null, YAxisTitle: null, GaugeMax: null, GaugeTarget: null })));
            }
            else
            {
                Require(a.Widgets is null && a.Pages is { Count: >= 1 and <= 10 });
                Require(a.Filters is null || (a.Filters.Count <= 20 && a.Filters.All(filter => filter is not null)));
                var pageIds = new HashSet<string>(StringComparer.Ordinal);
                foreach (var page in a.Pages!)
                {
                    Require(page is not null && page.Widgets is { Count: >= 1 and <= 20 } && !string.IsNullOrWhiteSpace(page.Name) && page.Name.Length <= 100);
                    Require(page!.Filters is null || (page.Filters.Count <= 20 && page.Filters.All(filter => filter is not null)));
                    Id(page!.Id);
                    Require(pageIds.Add(page.Id));
                }
                widgets = a.AllWidgets;
                Require(widgets.All(w => w is not null && DashboardV2Types.Contains(w.Type) && w.Encoding is not null
                    && (w.Title is null || (w.Title.Length is >= 1 and <= 200 && !string.IsNullOrWhiteSpace(w.Title)))
                    && (w.Options is null || (w.Options.XAxisTitle is null or { Length: <= 100 } && w.Options.YAxisTitle is null or { Length: <= 100 }
                        && (w.Options.GaugeMax is null || double.IsFinite(w.Options.GaugeMax.Value)) && (w.Options.GaugeTarget is null || double.IsFinite(w.Options.GaugeTarget.Value))))));
            }
            Require(widgets.All(w => w.Layout is not null && w.Layout.X is >= 0 and <= 11 && w.Layout.Y >= 0 && w.Layout.W is >= 1 and <= 12 && w.Layout.X + w.Layout.W <= 12 && w.Layout.H is >= 1 and <= 100));
            queries = widgets.Select(w => (w.Id, w.Query)).ToArray();
        }
        var maxQueries = a.Kind == "dashboard" && a.SchemaVersion == 2 ? 60 : 20;
        Require(queries.Count >= 1 && queries.Count <= maxQueries && queries.Select(q => q.Item1).Distinct(StringComparer.Ordinal).Count() == queries.Count);
        // ADR-024: parameter values are chosen by each viewer at run time and are never stored in an artifact.
        foreach (var (id, query) in queries) { Id(id); Require(query is not null); Require(query!.Parameters is null, "Saved reports and dashboards cannot store parameter values.");
            // ADR-037: the design-time cache is a choice of the request, never of a saved artifact.
            Require(query.SourceCache is null, "Saved reports and dashboards cannot store a source cache choice."); }
        if (a.Kind == "dashboard" && a.SchemaVersion == 2)
            foreach (var widget in a.AllWidgets) WidgetEncoding(widget);
        return queries;
    }

    static readonly string[] DashboardV1Types = ["kpi", "table", "bar", "line", "pie"];
    static readonly string[] DashboardV2Types = ["kpi", "card", "table", "matrix", "bar", "column", "stackedBar", "stackedColumn", "percentStackedColumn",
        "line", "area", "stackedArea", "combo", "pie", "donut", "scatter", "treemap", "funnel", "gauge", "slicer"];

    /// <summary>
    /// Dashboard v2 field wells (ADR-018): every id is an output of the widget's query, every query dimension is
    /// shown as a category or series, and the wells fit the visual type.
    /// </summary>
    static void WidgetEncoding(DashboardWidget widget)
    {
        var encoding = widget.Encoding!;
        var query = widget.Query;
        Require(query.Dimensions is not null && query.Measures is not null && query.Measures.All(m => m is not null));
        var dimensions = new HashSet<string>(query.Dimensions!, StringComparer.Ordinal);
        var measures = new HashSet<string>(query.Measures!.Select(m => m.Alias ?? $"{m.Aggregation}_{m.Field}"), StringComparer.Ordinal);
        IReadOnlyList<string> category = encoding.Category ?? [], values = encoding.Values ?? [], secondary = encoding.SecondaryValues ?? [], tooltips = encoding.Tooltips ?? [];
        foreach (var list in new[] { category, values, secondary, tooltips })
            Require(list.All(id => id is not null) && list.Distinct(StringComparer.Ordinal).Count() == list.Count);
        Require(category.Count <= 50 && values.Count <= 50 && secondary.Count <= 10 && tooltips.Count <= 10);
        var invalid = $"The fields of visual '{widget.Id}' do not match its query.";
        Require(category.All(dimensions.Contains) && (encoding.Series is null || (dimensions.Contains(encoding.Series) && !category.Contains(encoding.Series))), invalid);
        Require(values.Concat(secondary).Concat(tooltips).All(measures.Contains) && (encoding.Size is null || measures.Contains(encoding.Size)), invalid);
        Require(query.Dimensions!.All(id => category.Contains(id) || id == encoding.Series), invalid);
        int c = category.Count, v = values.Count, sv = secondary.Count;
        var series = encoding.Series is not null;
        var size = encoding.Size is not null;
        var fits = widget.Type switch
        {
            "kpi" or "gauge" => c == 0 && !series && v == 1 && sv == 0 && !size,
            "card" => c == 0 && !series && v is >= 1 and <= 10 && sv == 0 && !size,
            "table" => !series && sv == 0 && !size && c + v >= 1,
            "matrix" => c >= 1 && v >= 1 && sv == 0 && !size,
            "bar" or "column" or "line" or "area" => c is >= 1 and <= 4 && v >= 1 && (!series || v == 1) && sv == 0 && !size,
            "stackedBar" or "stackedColumn" or "percentStackedColumn" or "stackedArea" => c is >= 1 and <= 4 && (series ? v == 1 : v >= 2) && sv == 0 && !size,
            "combo" => c is >= 1 and <= 4 && !series && v >= 1 && sv >= 1 && !size,
            "pie" or "donut" or "treemap" or "funnel" => c is >= 1 and <= 4 && !series && v == 1 && sv == 0 && !size,
            "scatter" => c == 1 && v == 2 && sv == 0,
            "slicer" => c == 1 && !series && v == 0 && sv == 0 && tooltips.Count == 0 && !size && query.Measures!.Count == 0,
            _ => false,
        };
        Require(fits, $"The fields of visual '{widget.Id}' do not fit a {widget.Type} visual.");
        if (encoding.DrillLevels is { } levels)
        {
            // ADR-019: level 0 is the category as saved; deeper levels are what drill-down may switch to.
            Require(DrillTypes.Contains(widget.Type) && levels.Count is >= 2 and <= 4 && levels.All(level => level is not null), $"Visual '{widget.Id}' cannot drill down.");
            foreach (var level in levels) { Id(level.Field); Require(level.TimeGrain is null || TimeGrains.Contains(level.TimeGrain)); }
            Require(levels.Select(level => $"{level.Field}|{level.TimeGrain}").Distinct(StringComparer.Ordinal).Count() == levels.Count, "Drill levels must differ.");
            string? savedGrain = null;
            var first = category.FirstOrDefault();
            if (first is not null) query.TimeGrains?.TryGetValue(first, out savedGrain);
            Require(first is not null && levels[0].Field == first && levels[0].TimeGrain == savedGrain, $"The first drill level of visual '{widget.Id}' must be its category.");
        }
    }

    static readonly string[] DrillTypes = ["bar", "column", "stackedBar", "stackedColumn", "percentStackedColumn", "line", "area", "stackedArea", "combo", "pie", "donut", "treemap", "funnel"];

    public static void ReportConfiguration(ArtifactDefinition artifact, DatasetDefinition dataset)
    {
        if (artifact.Kind != "report" || artifact.SchemaVersion != 2) return;
        var component = artifact.Components!.Single();
        var query = component.Query;
        if (artifact.Grouping is not null)
            Require(query.Dimensions.Contains(artifact.Grouping.Field, StringComparer.Ordinal), "The group field must be selected as a report dimension.");
        var columns = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var id in query.Dimensions)
            columns.Add(id, dataset.Fields.Single(field => field.Id == id).DataType);
        foreach (var measure in query.Measures)
        {
            var field = dataset.Fields.Single(item => item.Id == measure.Field);
            var columnId = measure.Alias ?? $"{measure.Aggregation}_{measure.Field}";
            var type = measure.Aggregation == "count" ? "integer" : measure.Aggregation is "sum" or "avg" ? "decimal" : field.DataType;
            columns.Add(columnId, type);
        }
        if (artifact.Grouping is { } grouping && (grouping.ShowSubtotals || grouping.ShowGrandTotal))
        {
            foreach (var average in query.Measures.Where(measure => measure.Aggregation == "avg"))
                Require(query.Measures.Any(measure => measure.Field == average.Field && measure.Aggregation == "count"),
                    "Average totals require an approved count aggregation for the same measure.");
        }
        foreach (var format in artifact.Formats!)
        {
            Require(columns.TryGetValue(format.ColumnId, out var type), "A format must target a selected report column.");
            Require(format.Format == "date" ? type == "date" : type is "decimal" or "integer",
                "The selected format is not compatible with this report column.");
        }
    }
}
