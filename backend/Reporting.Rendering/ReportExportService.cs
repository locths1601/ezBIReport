using Reporting.Contracts;
using Reporting.Core;
using System.Text;

namespace Reporting.Rendering;

public sealed class ReportExportService(IReportFileRenderer renderer, TimeProvider? clock = null)
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private const int MaxResultRows = 5000;
    private const int MaxResultBytes = 16 * 1024 * 1024;
    private static readonly TimeSpan ExportTimeout = TimeSpan.FromSeconds(60);
    private readonly SemaphoreSlim capacity = new(2, 2);

    public Task<ReportExportFile> CreateAsync(
        ArtifactResponse artifact,
        ExportArtifactRequest request,
        Func<string, CancellationToken, Task<QueryResult>> executePublished,
        CancellationToken cancellationToken)
        => CreateAsync(artifact, request, (componentId, _, _, token) => executePublished(componentId, token), (_, _) => Task.FromResult<DatasetDefinition?>(null), cancellationToken);

    /// <param name="executePublished">Runs one published visual with the runtime filters and parameter values given.</param>
    /// <param name="dataset">The dataset a visual reads, for filter compatibility and labels; null when unknown.</param>
    public async Task<ReportExportFile> CreateAsync(
        ArtifactResponse artifact,
        ExportArtifactRequest request,
        Func<string, IReadOnlyList<QueryFilter>?, IReadOnlyList<ProcedureArgument>?, CancellationToken, Task<QueryResult>> executePublished,
        Func<string, CancellationToken, Task<DatasetDefinition?>> dataset,
        CancellationToken cancellationToken)
    {
        if (artifact.Definition.Kind == "dashboard")
            return await CreateDashboardAsync(artifact, request, executePublished, dataset, cancellationToken);
        if (request.Snapshot is not null || request.PageId is not null || request.Filters is not null)
            throw new PlatformException(400, "invalid_request", "Pictures, pages and filters apply to dashboard exports only.");
        if (request.ExpectedPublishedVersion < 1)
            throw new PlatformException(400, "invalid_request", "A published report version is required.");
        if (request.Format is not ("pdf" or "xlsx"))
            throw new PlatformException(400, "export_format_invalid", "Choose either PDF or XLSX.");
        if (artifact.Status != "published" || artifact.PublishedVersion != request.ExpectedPublishedVersion)
            throw new PlatformException(409, "publication_conflict", "Publication changed. Reload before exporting.");
        if (artifact.Definition.Kind != "report" || artifact.Definition.Components is not { Count: > 0 } components)
            throw new PlatformException(422, "export_not_supported", "Only published table reports can be exported.");
        if (components.Any(component => component.Type != "table"))
            throw new PlatformException(422, "export_not_supported", "Only published table reports can be exported.");
        if (!await capacity.WaitAsync(0, cancellationToken))
            throw new PlatformException(429, "export_limit_exceeded", "Exports are busy. Try again shortly.");

        try
        {
            using var timeout = new CancellationTokenSource(ExportTimeout);
            using var linkedCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeout.Token);
            var exportToken = linkedCancellation.Token;
            var tables = new List<ReportExportTable>(components.Count);
            var totalRows = 0;
            var estimatedBytes = 0;
            foreach (var component in components)
            {
                exportToken.ThrowIfCancellationRequested();
                var declared = request.Parameters is { Count: > 0 } ? (await dataset(component.Query.DatasetId, exportToken))?.Parameters : null;
                var parameters = declared is null ? null : request.Parameters!.Where(value => declared.Any(item => item.Name == value.Name)).ToArray() is { Length: > 0 } own ? own : null;
                var result = await executePublished(component.Id, null, parameters, exportToken);
                if (result.HasMore)
                    throw new PlatformException(422, "export_result_truncated", "The query reached its 500-row limit. Add filters before exporting so the file is complete.");
                totalRows += result.Rows.Count;
                if (totalRows > MaxResultRows)
                    throw new PlatformException(413, "export_row_limit_exceeded", "This report exceeds the maximum total export row count.");
                estimatedBytes += EstimateBytes(result);
                if (estimatedBytes > MaxResultBytes)
                    throw new PlatformException(413, "export_result_too_large", "The report result exceeds the maximum export data size.");
                tables.Add(new(component.Id, component.Query, result));
            }
            exportToken.ThrowIfCancellationRequested();
            var file = await Task.Run(() => renderer.Render(new(artifact.Definition, tables), request.Format, exportToken), exportToken);
            exportToken.ThrowIfCancellationRequested();
            return file;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new PlatformException(504, "export_timeout", "The report export exceeded its time limit.");
        }
        finally
        {
            capacity.Release();
        }
    }

    /// <summary>
    /// ADR-025: XLSX runs every visual of the page (slicers excluded) as the viewer does; PDF assembles the browser's
    /// pictures of the page. Both check the publication first and share the export capacity.
    /// </summary>
    private async Task<ReportExportFile> CreateDashboardAsync(
        ArtifactResponse artifact,
        ExportArtifactRequest request,
        Func<string, IReadOnlyList<QueryFilter>?, IReadOnlyList<ProcedureArgument>?, CancellationToken, Task<QueryResult>> executePublished,
        Func<string, CancellationToken, Task<DatasetDefinition?>> dataset,
        CancellationToken cancellationToken)
    {
        if (request.ExpectedPublishedVersion < 1)
            throw new PlatformException(400, "invalid_request", "A published version is required.");
        if (request.Format is not ("pdf" or "xlsx"))
            throw new PlatformException(400, "export_format_invalid", "Choose either PDF or XLSX.");
        if (artifact.Status != "published" || artifact.PublishedVersion != request.ExpectedPublishedVersion)
            throw new PlatformException(409, "publication_conflict", "Publication changed. Reload before exporting.");
        var definition = artifact.Definition;
        var pages = definition.Pages is { Count: > 0 } v2
            ? v2.Select(page => (page.Id, page.Name, page.Widgets)).ToArray()
            : [("dashboard", definition.Name, definition.Widgets ?? [])];
        if (request.PageId is not null)
        {
            pages = pages.Where(page => page.Id == request.PageId).ToArray();
            if (pages.Length == 0) throw new PlatformException(400, "invalid_request", "That dashboard page does not exist.");
        }
        if (request.Format == "pdf")
        {
            if (request.Snapshot is not { Count: > 0 } snapshot)
                throw new PlatformException(400, "export_snapshot_required", "A dashboard PDF is made from the page as shown. Export it from the dashboard viewer.");
            if (snapshot.Count > 10) throw new PlatformException(413, "export_snapshot_too_large", "The page is too long for one PDF. Export a shorter page.");
            if (request.Filters is not null) throw new PlatformException(400, "invalid_request", "Filters are part of the picture for a PDF.");
        }
        else if (request.Snapshot is not null) throw new PlatformException(400, "invalid_request", "Pictures apply to PDF exports only.");
        Validation.Require(request.Filters is null || request.Filters.Count <= 10, "At most 10 filters can be exported.");
        if (!await capacity.WaitAsync(0, cancellationToken))
            throw new PlatformException(429, "export_limit_exceeded", "Exports are busy. Try again shortly.");
        try
        {
            using var timeout = new CancellationTokenSource(ExportTimeout);
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeout.Token);
            var token = linked.Token;
            var now = time.GetUtcNow();
            if (request.Format == "pdf")
            {
                var slices = request.Snapshot!.Select(page => JpegImage.Parse(page?.Image, page?.Width ?? 0, page?.Height ?? 0)).ToArray();
                return await Task.Run(() => DashboardFileRenderer.RenderPdf(definition.Name, artifact.PublishedVersion!.Value, now, slices, token), token);
            }

            var widgets = pages.SelectMany(page => page.Widgets.Where(widget => widget.Type != "slicer").Select(widget => (Page: page.Name, Widget: widget))).ToArray();
            var datasets = new Dictionary<string, DatasetDefinition?>(StringComparer.Ordinal);
            foreach (var datasetId in widgets.Select(item => item.Widget.Query.DatasetId).Distinct(StringComparer.Ordinal))
                datasets[datasetId] = await dataset(datasetId, token);
            // The cross-filter applies where the visual groups by the field or its dataset can filter on it, as in the viewer.
            IReadOnlyList<QueryFilter>? FiltersFor(DashboardWidget widget) =>
                request.Filters is not { Count: > 0 } filters ? null
                : filters.Where(filter => widget.Query.Dimensions.Contains(filter.Field)
                    || datasets[widget.Query.DatasetId]?.Fields.Any(field => field.Id == filter.Field && field.Filterable) == true).ToArray() is { Length: > 0 } applied ? applied : null;
            // Each visual gets the parameters its dataset declares; a dashboard may mix datasets.
            IReadOnlyList<ProcedureArgument>? ParametersFor(DashboardWidget widget) =>
                request.Parameters is not { Count: > 0 } values ? null
                : datasets[widget.Query.DatasetId]?.Parameters is not { Count: > 0 } declared ? null
                : values.Where(value => declared.Any(parameter => parameter.Name == value.Name)).ToArray() is { Length: > 0 } own ? own : null;
            // Run together, so visuals on one procedure dataset share one run (ADR-023 amendment 2).
            var results = await Task.WhenAll(widgets.Select(item => executePublished(item.Widget.Id, FiltersFor(item.Widget), ParametersFor(item.Widget), token)));
            var totalRows = results.Sum(result => result.Rows.Count);
            if (totalRows > MaxResultRows * 4) throw new PlatformException(413, "export_row_limit_exceeded", "This page has too many rows to export at once. Export one page or add filters.");
            if (results.Sum(EstimateBytes) > MaxResultBytes) throw new PlatformException(413, "export_result_too_large", "The page data exceeds the maximum export size.");
            var sheets = widgets.Zip(results, (item, result) => new DashboardExportSheet(Title(item.Widget, datasets), item.Page, Relabel(item.Widget, result, datasets))).ToArray();
            var document = new DashboardExportDocument(definition.Name, artifact.PublishedVersion!.Value, ContextLines(request, datasets.Values), now, sheets);
            return await Task.Run(() => DashboardFileRenderer.RenderXlsx(document, token), token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new PlatformException(504, "export_timeout", "The export exceeded its time limit.");
        }
        finally
        {
            capacity.Release();
        }
    }

    private static string Title(DashboardWidget widget, IReadOnlyDictionary<string, DatasetDefinition?> datasets)
    {
        if (!string.IsNullOrWhiteSpace(widget.Title)) return widget.Title!;
        var fields = datasets.GetValueOrDefault(widget.Query.DatasetId)?.Fields;
        string Label(string id) => fields?.FirstOrDefault(field => field.Id == id)?.Label ?? id;
        var measures = widget.Query.Measures.Select(measure => Label(measure.Field));
        var dimensions = widget.Query.Dimensions.Select(Label);
        var text = string.Join(", ", measures) + (widget.Query.Dimensions.Count > 0 ? " by " + string.Join(", ", dimensions) : "");
        return string.IsNullOrWhiteSpace(text) ? widget.Type : text;
    }

    /// <summary>Column headings as the viewer shows them (same rules as the SDK's columnLabelsFor).</summary>
    private static QueryResult Relabel(DashboardWidget widget, QueryResult result, IReadOnlyDictionary<string, DatasetDefinition?> datasets)
    {
        var fields = datasets.GetValueOrDefault(widget.Query.DatasetId)?.Fields;
        if (fields is null) return result;
        string Field(string id) => fields.FirstOrDefault(field => field.Id == id)?.Label ?? id;
        var labels = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var dimension in widget.Query.Dimensions) labels[dimension] = Field(dimension);
        var shown = widget.Query.Measures.Where(measure => measure.Alias?.StartsWith(ReportFileRenderer.HelperPrefix, StringComparison.Ordinal) != true).ToArray();
        foreach (var measure in shown)
            labels[measure.Alias ?? $"{measure.Aggregation}_{measure.Field}"] = measure.Aggregation switch
            {
                "avg" => $"Average {Field(measure.Field)}",
                "count" => $"Count of {Field(measure.Field)}",
                "countDistinct" => $"Distinct count of {Field(measure.Field)}",
                "min" => $"Minimum {Field(measure.Field)}",
                "max" => $"Maximum {Field(measure.Field)}",
                _ => Field(measure.Field),
            };
        // A single-number card the author named reads its own name.
        if (!string.IsNullOrWhiteSpace(widget.Title) && widget.Type is "kpi" or "gauge" && shown.Length == 1)
            labels[shown[0].Alias ?? $"{shown[0].Aggregation}_{shown[0].Field}"] = widget.Title!.Trim();
        return result with { Columns = result.Columns.Select(column => labels.TryGetValue(column.Id, out var label) ? column with { Label = label } : column).ToArray() };
    }

    private static string Operator(string op, System.Text.Json.JsonElement? value) => op switch
    {
        "eq" => "=", "ne" => "≠", "gt" => ">", "gte" => "≥", "lt" => "<", "lte" => "≤", "isNull" => "is blank",
        "in" => value is { ValueKind: System.Text.Json.JsonValueKind.Array } list && list.GetArrayLength() == 1 ? "=" : "is one of",
        _ => op,
    };

    /// <summary>The parameters and cross-filter in force, with the labels viewers know them by.</summary>
    private static IReadOnlyList<string> ContextLines(ExportArtifactRequest request, IEnumerable<DatasetDefinition?> datasets)
    {
        var known = datasets.Where(item => item is not null).Select(item => item!).ToArray();
        var lines = new List<string>();
        if (request.Parameters is { Count: > 0 } parameters)
            lines.Add("Parameters: " + string.Join("; ", parameters.Select(parameter =>
                $"{known.SelectMany(item => item.Parameters ?? []).FirstOrDefault(item => item.Name == parameter.Name)?.Label ?? parameter.Name} = {parameter.Value}")));
        if (request.Filters is { Count: > 0 } filters)
            lines.Add("Filter: " + string.Join("; ", filters.Select(filter =>
                $"{known.SelectMany(item => item.Fields).FirstOrDefault(field => field.Id == filter.Field)?.Label ?? filter.Field} {Operator(filter.Op, filter.Value)} {(filter.Op == "isNull" ? "" : Describe(filter.Value))}")));
        return lines;
    }

    private static string Describe(System.Text.Json.JsonElement? value) => value is not { } element ? "" : element.ValueKind switch
    {
        System.Text.Json.JsonValueKind.Array => string.Join(", ", element.EnumerateArray().Select(item => item.ToString())),
        System.Text.Json.JsonValueKind.Null => "(blank)",
        _ => element.ToString(),
    };

    private static int EstimateBytes(QueryResult result)
    {
        var estimate = 0;
        foreach (var row in result.Rows)
        {
            foreach (var value in row.Values)
                estimate = checked(estimate + (value is string text ? Encoding.UTF8.GetByteCount(text) : 32));
        }
        return estimate;
    }
}
