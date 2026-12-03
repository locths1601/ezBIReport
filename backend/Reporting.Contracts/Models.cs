using System.Text.Json;
using System.Text.Json.Serialization;

namespace Reporting.Contracts;

// ADR-034: what a permanent delete would take with it. Names and counts only; never report data.
public sealed record DeleteDependantArtifact(string Id, string Name, string Kind, bool Published);
public sealed record DeleteDependants(IReadOnlyList<DeleteDependantArtifact> Artifacts, int PublicLinkCount, int PublishedArtifactCount);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DatasetField(string Id, string Label, string DataType, string Role, IReadOnlyList<string> AllowedAggregations, bool Filterable, bool Sortable);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DatasetDefinition(int SchemaVersion, string Id, int Version, string Name, string Description, string Grain, IReadOnlyList<DatasetField> Fields,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<DatasetParameter>>))] IReadOnlyList<DatasetParameter>? Parameters = null);
/// <summary>ADR-024: a procedure parameter viewers may change; <c>DefaultValue</c> is the value fixed at approval.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DatasetParameter(string Name, string Label, string DataType, string DefaultValue);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryMeasure(string Field, string Aggregation,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Alias = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryFilter(string Field, string Op,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalJsonElementConverter))] JsonElement? Value = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QuerySort(string Field, string Direction);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryRequest(int SchemaVersion, string DatasetId, IReadOnlyList<string> Dimensions, IReadOnlyList<QueryMeasure> Measures, IReadOnlyList<QueryFilter> Filters, IReadOnlyList<QuerySort> Sort, int Limit,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyDictionary<string, string>>))] IReadOnlyDictionary<string, string>? TimeGrains = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<QueryTopN>))] QueryTopN? TopN = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ProcedureArgument>>))] IReadOnlyList<ProcedureArgument>? Parameters = null,
    /// <summary>ADR-037: "use" or "refresh" the design-time procedure result cache; honoured by POST /v1/query only.</summary>
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? SourceCache = null);
/// <summary>ADR-019: keep the n result rows with the highest (top) or lowest (bottom) value of a measure output.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryTopN(string By, int N, string Direction);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryColumn(string Id, string Label, string DataType);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryResult(IReadOnlyList<QueryColumn> Columns, IReadOnlyList<Dictionary<string, object?>> Rows, bool HasMore,
    /// <summary>ADR-037: when the stored procedure ran, if the result came from or was built into the design-time cache.</summary>
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? DataAsOf = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApiError(string Code, string Message, string CorrelationId);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ReportMargins(int TopMm, int RightMm, int BottomMm, int LeftMm);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ReportPage(string Size, string Orientation,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<ReportMargins>))] ReportMargins? MarginsMm = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Header = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Footer = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<bool>))] bool? ShowPageNumber = null,
    // ADR-036: only for Size == "custom" (portrait sense; landscape swaps them).
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<int>))] int? WidthMm = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<int>))] int? HeightMm = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ReportGrouping(string Field, bool ShowSubtotals, bool ShowGrandTotal);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ReportColumnFormat(string ColumnId, string Format,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<int>))] int? DecimalPlaces = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? CurrencyCode = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ReportComponent(string Id, string Type, QueryRequest Query);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record WidgetLayout(int X, int Y, int W, int H);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record WidgetOptions(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? ColorTheme = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? PrimaryColor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<bool>))] bool? ShowLegend = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? LegendPosition = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<bool>))] bool? ShowDataLabels = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<bool>))] bool? ShowTitle = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<bool>))] bool? ShowGridlines = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? XAxisTitle = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? YAxisTitle = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<double>))] double? GaugeMax = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNullableValueConverter<double>))] double? GaugeTarget = null);
/// <summary>Dashboard v2: which query output goes to which field well. Presentation only; the server runs the query.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DrillLevel(string Field,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? TimeGrain = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record WidgetEncoding(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<string>>))] IReadOnlyList<string>? Category = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Series = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<string>>))] IReadOnlyList<string>? Values = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<string>>))] IReadOnlyList<string>? SecondaryValues = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<string>>))] IReadOnlyList<string>? Tooltips = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Size = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<DrillLevel>>))] IReadOnlyList<DrillLevel>? DrillLevels = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DashboardWidget(string Id, string Type, QueryRequest Query, WidgetLayout Layout,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<WidgetOptions>))] WidgetOptions? Options = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? Title = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<WidgetEncoding>))] WidgetEncoding? Encoding = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DashboardPage(string Id, string Name, IReadOnlyList<DashboardWidget> Widgets,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<QueryFilter>>))] IReadOnlyList<QueryFilter>? Filters = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArtifactDefinition(int SchemaVersion, string Kind, string Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<ReportPage>))] ReportPage? Page = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ReportComponent>>))] IReadOnlyList<ReportComponent>? Components = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<DashboardWidget>>))] IReadOnlyList<DashboardWidget>? Widgets = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<ReportGrouping>))] ReportGrouping? Grouping = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ReportColumnFormat>>))] IReadOnlyList<ReportColumnFormat>? Formats = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<DashboardPage>>))] IReadOnlyList<DashboardPage>? Pages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<QueryFilter>>))] IReadOnlyList<QueryFilter>? Filters = null)
{
    /// <summary>All dashboard widgets: v1 `widgets`, or the widgets of every v2 page in order.</summary>
    [JsonIgnore]
    public IReadOnlyList<DashboardWidget> AllWidgets => Widgets ?? Pages?.Where(page => page is not null).SelectMany(page => page.Widgets ?? []).ToArray() ?? [];
}
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArtifactResponse(string Id, int Revision, string Status, ArtifactDefinition Definition, int? PublishedVersion);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateArtifactRequest(ArtifactDefinition Definition);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SaveArtifactRequest(int ExpectedRevision, ArtifactDefinition Definition);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublishArtifactRequest(int ExpectedRevision);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExecuteArtifactRequest(
    string ComponentId,
    int ExpectedPublishedVersion,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<QueryFilter>? Filters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<DrillRequest>))] DrillRequest? Drill = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ProcedureArgument>>))] IReadOnlyList<ProcedureArgument>? Parameters = null);
/// <summary>ADR-019: one value per drill level above the requested one.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DrillRequest(IReadOnlyList<JsonElement> Path);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExportArtifactRequest(string Format, int ExpectedPublishedVersion,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ProcedureArgument>>))] IReadOnlyList<ProcedureArgument>? Parameters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<QueryFilter>>))] IReadOnlyList<QueryFilter>? Filters = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<string>))] string? PageId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    [property: JsonConverter(typeof(OptionalNonNullConverter<IReadOnlyList<ExportSnapshotPage>>))] IReadOnlyList<ExportSnapshotPage>? Snapshot = null);
/// <summary>ADR-025: one page slice of a dashboard as the viewer's browser drew it, as a base64 JPEG.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExportSnapshotPage(string Image, int Width, int Height);

public static class ContractJson
{
    public static JsonSerializerOptions CreateOptions() => new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        PropertyNameCaseInsensitive = false
    };
}

// Preserve the distinction between omitted filter values and an explicit JSON null.
public sealed class OptionalJsonElementConverter : JsonConverter<JsonElement?>
{
    public override bool HandleNull => true;
    public override JsonElement? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        using var document = JsonDocument.ParseValue(ref reader);
        return document.RootElement.Clone();
    }
    public override void Write(Utf8JsonWriter writer, JsonElement? value, JsonSerializerOptions options)
    {
        if (value.HasValue) value.Value.WriteTo(writer);
        else writer.WriteNullValue();
    }
}

// Nullable constructor defaults represent omitted optional properties; a supplied
// null is a different wire shape and is forbidden by these properties' schemas.
public sealed class OptionalNonNullConverter<T> : JsonConverter<T?> where T : class
{
    public override bool HandleNull => true;
    public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.Null)
            throw new JsonException("Optional property must be omitted rather than null.");
        return JsonSerializer.Deserialize<T>(ref reader, options)
            ?? throw new JsonException("Optional property is missing a value.");
    }

    public override void Write(Utf8JsonWriter writer, T? value, JsonSerializerOptions options)
    {
        if (value is null) throw new JsonException("Optional property must be omitted rather than null.");
        JsonSerializer.Serialize(writer, value, options);
    }
}

public sealed class OptionalNullableValueConverter<T> : JsonConverter<T?> where T : struct
{
    public override bool HandleNull => true;
    public override T? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.Null)
            throw new JsonException("Optional property must be omitted rather than null.");
        return JsonSerializer.Deserialize<T>(ref reader, options);
    }

    public override void Write(Utf8JsonWriter writer, T? value, JsonSerializerOptions options)
    {
        if (value is null) throw new JsonException("Optional property must be omitted rather than null.");
        JsonSerializer.Serialize(writer, value.Value, options);
    }
}
