using Reporting.Contracts;

namespace Reporting.Core;

/// <summary>ADR-036: report paper sizes and the page dimensions they produce.</summary>
public static class ReportPageGeometry
{
    public const string Custom = "custom";
    public const int MinCustomMm = 100;
    public const int MaxCustomMm = 600;

    /// <summary>Portrait width and height in millimetres of each preset size.</summary>
    private static readonly IReadOnlyDictionary<string, (double Width, double Height)> Presets = new Dictionary<string, (double, double)>(StringComparer.Ordinal)
    {
        ["A3"] = (297, 420),
        ["A4"] = (210, 297),
        ["A5"] = (148, 210),
        ["Letter"] = (215.9, 279.4),
        ["Legal"] = (215.9, 355.6),
    };

    public static bool IsPreset(string? size) => size is not null && Presets.ContainsKey(size);

    /// <summary>True when the size fields of a report v2 page are consistent.</summary>
    public static bool IsValidSize(ReportPage page) => page.Size == Custom
        ? page.WidthMm is >= MinCustomMm and <= MaxCustomMm && page.HeightMm is >= MinCustomMm and <= MaxCustomMm
        : IsPreset(page.Size) && page.WidthMm is null && page.HeightMm is null;

    /// <summary>The page as printed, in millimetres, after orientation. Callers validate the page first.</summary>
    public static (double WidthMm, double HeightMm) Dimensions(ReportPage page)
    {
        var (width, height) = page.Size == Custom && page.WidthMm is { } w && page.HeightMm is { } h
            ? (w, h)
            : Presets.TryGetValue(page.Size, out var preset) ? preset : Presets["A4"];
        return page.Orientation == "landscape" ? (height, width) : (width, height);
    }
}
