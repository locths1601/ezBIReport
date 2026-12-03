using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Rendering;

internal static class TrueTypePdfWriter
{
    private const double MmToPoints = 72d / 25.4d;
    private const int MaxEmbeddedFontBytes = 20 * 1024 * 1024;
    private static readonly Regex PdfName = new("[^A-Za-z0-9_-]", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static byte[] Render(ReportExportDocument document, CancellationToken cancellationToken)
    {
        var font = PdfFontMetrics.Load();
        var pages = new List<PdfPageCanvas>();
        var definition = document.Definition;
        var pageSettings = definition.Page!;
        var margins = definition.SchemaVersion == 2 ? pageSettings.MarginsMm! : new ReportMargins(15, 15, 15, 15);
        var left = margins.LeftMm * MmToPoints;
        var right = margins.RightMm * MmToPoints;
        var top = margins.TopMm * MmToPoints;
        var bottom = margins.BottomMm * MmToPoints;
        var (pageWidthMm, pageHeightMm) = ReportPageGeometry.Dimensions(pageSettings);
        var pageWidth = Math.Round(pageWidthMm * MmToPoints, 2);
        var pageHeight = Math.Round(pageHeightMm * MmToPoints, 2);
        var header = definition.SchemaVersion == 2 ? pageSettings.Header ?? "" : "";
        var footer = definition.SchemaVersion == 2 ? pageSettings.Footer ?? "" : "";
        var showPageNumber = definition.SchemaVersion == 2 && pageSettings.ShowPageNumber == true;

        PdfPageCanvas StartPage(int pageNumber, IReadOnlyList<QueryColumn> columns, double[] widths)
        {
            var canvas = new PdfPageCanvas(pageWidth, pageHeight, font);
            pages.Add(canvas);
            var contentWidth = pageWidth - left - right;
            canvas.OffsetX = left;
            var y = top;
            if (!string.IsNullOrWhiteSpace(header))
            {
                var headerLines = Wrap(header, font, 8, contentWidth);
                foreach (var line in headerLines)
                {
                    canvas.DrawText(line, left, y, 8);
                    y += 10;
                }
                y += 3;
            }
            foreach (var line in Wrap(definition.Name, font, 15, contentWidth))
            {
                canvas.DrawText(line, left, y, 15);
                y += 18;
            }
            y += 3;
            var pageFooter = showPageNumber
                ? string.IsNullOrWhiteSpace(footer) ? $"Page {pageNumber}" : $"{footer} · Page {pageNumber}"
                : footer;
            IReadOnlyList<string> footerLines = string.IsNullOrWhiteSpace(pageFooter) ? Array.Empty<string>() : Wrap(pageFooter, font, 8, contentWidth);
            for (var index = 0; index < footerLines.Count; index++)
                canvas.DrawText(footerLines[index], left, pageHeight - bottom - footerLines.Count * 10 + index * 10, 8);
            var tableHeaderHeight = DrawColumnHeaders(canvas, columns, widths, contentWidth, y);
            canvas.ContentY = y + tableHeaderHeight;
            canvas.ContentWidth = contentWidth;
            canvas.BodyBottom = pageHeight - bottom - footerLines.Count * 10 - (footerLines.Count > 0 ? 6 : 0);
            canvas.MaxRowHeight = canvas.BodyBottom - canvas.ContentY;
            return canvas;
        }

        var pageNumber = 0;
        foreach (var table in document.Tables)
        {
            var columns = ReportFileRenderer.VisibleColumns(table.Result);
            if (columns.Count == 0) throw new PlatformException(422, "export_result_invalid", "The report has no exportable columns.");
            var rows = ReportFileRenderer.BuildRows(definition, table);
            var widths = columns.Select(_ => 1d / columns.Count).ToArray();
            pageNumber++;
            var current = StartPage(pageNumber, columns, widths);
            foreach (var row in rows)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var formatted = columns.Select(column =>
                {
                    if (row.IsSummary && row.LabelColumn == column.Id) return row.Label;
                    var format = definition.SchemaVersion == 2
                        ? definition.Formats?.FirstOrDefault(item => item.ColumnId == column.Id)
                        : null;
                    return FormatValue(row.Values.GetValueOrDefault(column.Id), column.DataType, format);
                }).ToArray();
                var wrapped = formatted.Select((text, index) => Wrap(text, font, 8, widths[index] * current.ContentWidth)).ToArray();
                var lineCount = Math.Max(1, wrapped.Max(lines => lines.Count));
                var rowHeight = Math.Max(20, lineCount * 11 + 4);
                if (current.ContentY + rowHeight > current.BodyBottom)
                {
                    pageNumber++;
                    current = StartPage(pageNumber, columns, widths);
                }
                if (rowHeight > current.MaxRowHeight)
                    throw new PlatformException(413, "export_cell_too_large", "A cell is too long to fit safely in the PDF export.");
                DrawDataRow(current, columns, wrapped, widths, rowHeight, row.IsSummary);
                current.ContentY += rowHeight;
            }
        }

        return BuildPdf(font, pages);
    }

    private static double DrawColumnHeaders(PdfPageCanvas canvas, IReadOnlyList<QueryColumn> columns, double[] widths, double contentWidth, double y)
    {
        var wrapped = columns.Select((column, index) => Wrap(column.Label, canvas.Font, 8, contentWidth * widths[index] - 6)).ToArray();
        var headerHeight = Math.Max(22, wrapped.Max(lines => lines.Count) * 10 + 4);
        var x = canvas.OffsetX;
        for (var index = 0; index < columns.Count; index++)
        {
            var width = contentWidth * widths[index];
            if (width < 24)
                throw new PlatformException(422, "export_layout_too_wide", "The report has too many columns to fit on an A4 page.");
            canvas.FillRectangle(x, y, width, headerHeight, .88);
            canvas.StrokeRectangle(x, y, width, headerHeight);
            for (var line = 0; line < wrapped[index].Count; line++)
                canvas.DrawText(wrapped[index][line], x + 3, y + 2 + line * 10, 8);
            x += width;
        }
        return headerHeight;
    }

    private static void DrawDataRow(PdfPageCanvas canvas, IReadOnlyList<QueryColumn> columns, IReadOnlyList<IReadOnlyList<string>> wrapped,
        double[] widths, double height, bool summary)
    {
        var x = canvas.OffsetX;
        for (var index = 0; index < columns.Count; index++)
        {
            var width = canvas.ContentWidth * widths[index];
            if (summary) canvas.FillRectangle(x, canvas.ContentY, width, height, .93);
            canvas.StrokeRectangle(x, canvas.ContentY, width, height);
            for (var line = 0; line < wrapped[index].Count; line++)
                canvas.DrawText(wrapped[index][line], x + 3, canvas.ContentY + 3 + line * 11, 8);
            x += width;
        }
    }

    /// <summary>
    /// ADR-025: a dashboard as the viewer saw it. Each JPEG slice becomes one A4 page (landscape for wide slices),
    /// fitted inside 10 mm margins under the server's header, above the server's footer.
    /// </summary>
    public static byte[] RenderSnapshot(string title, string footer, IReadOnlyList<JpegImage> slices, CancellationToken cancellationToken)
    {
        var font = PdfFontMetrics.Load();
        var pages = new List<PdfPageCanvas>(slices.Count);
        const double margin = 10 * MmToPoints;
        for (var index = 0; index < slices.Count; index++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var image = slices[index];
            var landscape = image.Width >= image.Height;
            var canvas = new PdfPageCanvas(landscape ? 841.89 : 595.28, landscape ? 595.28 : 841.89, font);
            pages.Add(canvas);
            var width = canvas.Width - 2 * margin;
            var titleLine = Wrap(title, font, 10, width).FirstOrDefault() ?? "";
            canvas.DrawText(titleLine, margin, margin, 10);
            var footerText = $"{footer} · {index + 1}/{slices.Count}";
            canvas.DrawText(Wrap(footerText, font, 7, width).FirstOrDefault() ?? "", margin, canvas.Height - margin - 8, 7);
            var top = margin + 16;
            var available = canvas.Height - top - margin - 14;
            var scale = Math.Min(width / image.Width, available / image.Height);
            var drawWidth = image.Width * scale;
            var drawHeight = image.Height * scale;
            canvas.DrawImage(image, margin + (width - drawWidth) / 2, top, drawWidth, drawHeight);
        }
        return BuildPdf(font, pages);
    }

    private static IReadOnlyList<string> Wrap(string text, PdfFontMetrics font, double fontSize, double width)
    {
        if (width < 24) throw new PlatformException(422, "export_layout_too_wide", "The report has too many columns to fit on an A4 page.");
        var lines = new List<string>();
        var line = "";
        foreach (var word in text.Replace("\r\n", "\n", StringComparison.Ordinal).Split([' ', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = line.Length == 0 ? word : $"{line} {word}";
            if (font.Measure(candidate, fontSize) <= width)
            {
                line = candidate;
                continue;
            }
            if (line.Length > 0) lines.Add(line);
            line = "";
            var remainder = word;
            while (font.Measure(remainder, fontSize) > width)
            {
                var prefixLength = 0;
                var runeCount = 0;
                foreach (var rune in remainder.EnumerateRunes())
                {
                    runeCount += rune.Utf16SequenceLength;
                    if (font.Measure(remainder[..runeCount], fontSize) > width) break;
                    prefixLength = runeCount;
                }
                if (prefixLength == 0)
                    throw new PlatformException(422, "export_layout_too_wide", "A character cannot fit in the configured PDF page width.");
                lines.Add(remainder[..prefixLength]);
                remainder = remainder[prefixLength..];
                if (lines.Count > 40)
                    throw new PlatformException(413, "export_cell_too_large", "A cell is too long to fit safely in the PDF export.");
            }
            line = remainder;
        }
        if (line.Length > 0) lines.Add(line);
        if (lines.Count > 40)
            throw new PlatformException(413, "export_cell_too_large", "A cell is too long to fit safely in the PDF export.");
        return lines.Count == 0 ? [""] : lines;
    }

    private static string FormatValue(object? value, string dataType, ReportColumnFormat? format)
    {
        if (value is null) return "—";
        if (dataType == "date" && DateTime.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal, out var date))
            return date.ToString("MMM d, yyyy", CultureInfo.GetCultureInfo("en-US"));
        if (value is string text) return text.Replace("\t", "    ", StringComparison.Ordinal);
        if (value is bool boolean) return boolean ? "True" : "False";
        try
        {
            var number = Convert.ToDecimal(value, CultureInfo.InvariantCulture);
            return format?.Format == "currency"
                ? number.ToString($"C{format.DecimalPlaces ?? 2}", CurrencyCulture(format.CurrencyCode))
                : number.ToString(format?.DecimalPlaces is int places ? $"N{places}" : "N2", CultureInfo.GetCultureInfo("en-US"));
        }
        catch (Exception error) when (error is InvalidCastException or FormatException or OverflowException)
        {
            return Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
        }
    }

    private static CultureInfo CurrencyCulture(string? currencyCode) => currencyCode switch
    {
        "CHF" => CultureInfo.GetCultureInfo("de-CH"),
        "CAD" => CultureInfo.GetCultureInfo("en-CA"),
        "AUD" => CultureInfo.GetCultureInfo("en-AU"),
        "INR" => CultureInfo.GetCultureInfo("en-IN"),
        "CNY" => CultureInfo.GetCultureInfo("zh-CN"),
        "EUR" => CultureInfo.GetCultureInfo("de-DE"),
        "GBP" => CultureInfo.GetCultureInfo("en-GB"),
        "JPY" => CultureInfo.GetCultureInfo("ja-JP"),
        "VND" => CultureInfo.GetCultureInfo("vi-VN"),
        _ => CultureInfo.GetCultureInfo("en-US")
    };

    private static byte[] BuildPdf(PdfFontMetrics font, IReadOnlyList<PdfPageCanvas> pages)
    {
        var objects = new List<byte[]>();
        var pageObjectIds = new List<int>();
        const int catalogId = 1;
        const int pagesTreeId = 2;
        const int fontFileId = 3;
        const int descriptorId = 4;
        const int cidMapId = 5;
        const int cidFontId = 6;
        const int toUnicodeId = 7;
        const int type0FontId = 8;
        foreach (var _ in Enumerable.Range(0, 8)) objects.Add([]);
        objects[fontFileId - 1] = StreamObject($"<< /Length {font.Bytes.Length} /Length1 {font.Bytes.Length} >>", font.Bytes);
        objects[descriptorId - 1] = Ascii(
            $"<< /Type /FontDescriptor /FontName /{font.PostScriptName} /Flags 32 /FontBBox [{font.BoundingBox}] " +
            $"/ItalicAngle 0 /Ascent {font.Ascent} /Descent {font.Descent} /CapHeight {font.Ascent} /StemV 80 /FontFile2 {fontFileId} 0 R >>");
        objects[cidMapId - 1] = StreamObject("<< /Length " + font.CidToGlyphMap().Length.ToString(CultureInfo.InvariantCulture) + " >>", font.CidToGlyphMap());
        objects[cidFontId - 1] = Ascii(
            $"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{font.PostScriptName} " +
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> " +
            $"/FontDescriptor {descriptorId} 0 R /DW 1000 /W {font.WidthArray()} /CIDToGIDMap {cidMapId} 0 R >>");
        objects[toUnicodeId - 1] = StreamObject("<< /Length " + font.ToUnicodeCMap().Length.ToString(CultureInfo.InvariantCulture) + " >>", font.ToUnicodeCMap());
        objects[type0FontId - 1] = Ascii(
            $"<< /Type /Font /Subtype /Type0 /BaseFont /{font.PostScriptName} /Encoding /Identity-H " +
            $"/DescendantFonts [{cidFontId} 0 R] /ToUnicode {toUnicodeId} 0 R >>");

        foreach (var page in pages)
        {
            var imageIds = new List<int>(page.Images.Count);
            foreach (var image in page.Images)
            {
                imageIds.Add(objects.Count + 1);
                var colorSpace = image.Components == 1 ? "/DeviceGray" : "/DeviceRGB";
                objects.Add(StreamObject(
                    $"<< /Type /XObject /Subtype /Image /Width {image.Width} /Height {image.Height} /ColorSpace {colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length {image.Bytes.Length} >>",
                    image.Bytes));
            }
            var xObjects = imageIds.Count == 0 ? "" : " /XObject << " + string.Join(' ', imageIds.Select((id, index) => $"/Im{index + 1} {id} 0 R")) + " >>";
            var contentId = objects.Count + 1;
            objects.Add(StreamObject("<< /Length " + page.Content.Length.ToString(CultureInfo.InvariantCulture) + " >>", Ascii(page.Content.ToString())));
            var pageId = objects.Count + 1;
            pageObjectIds.Add(pageId);
            objects.Add(Ascii(
                $"<< /Type /Page /Parent {pagesTreeId} 0 R /MediaBox [0 0 {Number(page.Width)} {Number(page.Height)}] " +
                $"/Resources << /Font << /F1 {type0FontId} 0 R >>{xObjects} >> /Contents {contentId} 0 R >>"));
        }
        objects[catalogId - 1] = Ascii($"<< /Type /Catalog /Pages {pagesTreeId} 0 R >>");
        objects[pagesTreeId - 1] = Ascii(
            $"<< /Type /Pages /Count {pageObjectIds.Count} /Kids [{string.Join(' ', pageObjectIds.Select(id => $"{id} 0 R"))}] >>");

        using var output = new MemoryStream();
        WriteAscii(output, "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
        var offsets = new long[objects.Count + 1];
        for (var index = 0; index < objects.Count; index++)
        {
            offsets[index + 1] = output.Position;
            WriteAscii(output, $"{index + 1} 0 obj\n");
            output.Write(objects[index]);
            WriteAscii(output, "\nendobj\n");
        }
        var xrefOffset = output.Position;
        WriteAscii(output, $"xref\n0 {objects.Count + 1}\n0000000000 65535 f \n");
        for (var index = 1; index < offsets.Length; index++)
            WriteAscii(output, $"{offsets[index]:D10} 00000 n \n");
        WriteAscii(output, $"trailer\n<< /Size {objects.Count + 1} /Root {catalogId} 0 R >>\nstartxref\n{xrefOffset}\n%%EOF\n");
        return output.ToArray();
    }

    private static byte[] StreamObject(string dictionary, byte[] stream)
    {
        using var output = new MemoryStream();
        WriteAscii(output, dictionary + "\nstream\n");
        output.Write(stream);
        WriteAscii(output, "\nendstream");
        return output.ToArray();
    }

    private static byte[] Ascii(string value) => Encoding.ASCII.GetBytes(value);
    private static void WriteAscii(Stream stream, string value) => stream.Write(Encoding.Latin1.GetBytes(value));
    private static string Number(double value) => value.ToString("0.##", CultureInfo.InvariantCulture);

    private sealed class PdfPageCanvas(double width, double height, PdfFontMetrics font)
    {
        public double Width { get; } = width;
        public double Height { get; } = height;
        public PdfFontMetrics Font { get; } = font;
        public StringBuilder Content { get; } = new();
        public double ContentY { get; set; }
        public double ContentWidth { get; set; }
        public double BodyBottom { get; set; }
        public double MaxRowHeight { get; set; }
        public double OffsetX { get; set; }

        public void DrawText(string text, double x, double top, double fontSize)
        {
            if (string.IsNullOrEmpty(text)) return;
            var baseline = Height - top - fontSize * .85;
            Content.Append("0 g BT /F1 ").Append(Number(fontSize)).Append(" Tf 1 0 0 1 ")
                .Append(Number(x)).Append(' ').Append(Number(baseline)).Append(" Tm <")
                .Append(Font.Encode(text)).Append("> Tj ET\n");
        }

        public List<JpegImage> Images { get; } = [];

        public void DrawImage(JpegImage image, double x, double top, double width, double height)
        {
            Images.Add(image);
            var y = Height - top - height;
            Content.Append("q ").Append(Number(width)).Append(" 0 0 ").Append(Number(height)).Append(' ').Append(Number(x)).Append(' ').Append(Number(y))
                .Append(" cm /Im").Append(Images.Count.ToString(CultureInfo.InvariantCulture)).Append(" Do Q\n");
        }

        public void FillRectangle(double x, double top, double width, double height, double gray)
        {
            var y = Height - top - height;
            Content.Append(Number(gray)).Append(" g ").Append(Number(x)).Append(' ').Append(Number(y)).Append(' ')
                .Append(Number(width)).Append(' ').Append(Number(height)).Append(" re f\n");
        }

        public void StrokeRectangle(double x, double top, double width, double height)
        {
            var y = Height - top - height;
            Content.Append("0.75 G ").Append(Number(x)).Append(' ').Append(Number(y)).Append(' ')
                .Append(Number(width)).Append(' ').Append(Number(height)).Append(" re S\n");
        }
    }

    private sealed class PdfFontMetrics
    {
        private readonly Dictionary<int, ushort> codepointToGlyph;
        private readonly Dictionary<int, ushort> advanceWidths;
        private readonly Dictionary<int, ushort> runeToCid = [];
        private readonly List<(int CodePoint, ushort Glyph)> cidEntries = [];

        private PdfFontMetrics(byte[] bytes, string postScriptName, Dictionary<int, ushort> codepointToGlyph,
            Dictionary<int, ushort> advanceWidths, ushort unitsPerEm, short ascent, short descent,
            short xMin, short yMin, short xMax, short yMax)
        {
            Bytes = bytes;
            var safeName = PdfName.Replace(postScriptName, "");
            PostScriptName = string.IsNullOrWhiteSpace(safeName) ? "DRPEmbeddedFont" : safeName;
            this.codepointToGlyph = codepointToGlyph;
            this.advanceWidths = advanceWidths;
            UnitsPerEm = unitsPerEm;
            Ascent = Scale(ascent);
            Descent = Scale(descent);
            BoundingBox = $"{Scale(xMin)} {Scale(yMin)} {Scale(xMax)} {Scale(yMax)}";
        }

        public byte[] Bytes { get; }
        public string PostScriptName { get; }
        public int Ascent { get; }
        public int Descent { get; }
        public string BoundingBox { get; }
        private ushort UnitsPerEm { get; }

        public static PdfFontMetrics Load()
        {
            var configured = Environment.GetEnvironmentVariable("DRP_PDF_FONT_FILE");
            var fontPath = string.IsNullOrWhiteSpace(configured) ? FindDefaultFont() : configured;
            try
            {
                var info = new FileInfo(fontPath);
                if (!info.Exists || info.Length is < 1024 or > MaxEmbeddedFontBytes) throw FontUnavailable();
                var bytes = File.ReadAllBytes(fontPath);
                return Parse(bytes);
            }
            catch (PlatformException) { throw; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
            {
                throw FontUnavailable();
            }
            catch (Exception error) when (error is InvalidDataException or IndexOutOfRangeException or OverflowException)
            {
                throw FontUnavailable();
            }
        }

        public double Measure(string value, double fontSize)
        {
            var width = 0d;
            foreach (var rune in value.EnumerateRunes())
            {
                var glyph = Glyph(rune);
                width += advanceWidths.GetValueOrDefault(glyph, (ushort)0) * fontSize / UnitsPerEm;
            }
            return width;
        }

        public string Encode(string value)
        {
            var result = new StringBuilder(value.Length * 4);
            foreach (var rune in value.EnumerateRunes())
            {
                if (rune.Value < 32 && !Rune.IsWhiteSpace(rune))
                    throw new PlatformException(422, "export_text_unsupported", "The report contains control characters that cannot be represented in PDF.");
                var glyph = Glyph(rune);
                if (!runeToCid.TryGetValue(rune.Value, out var cid))
                {
                    if (cidEntries.Count >= ushort.MaxValue - 1)
                        throw new PlatformException(413, "export_text_too_large", "The PDF contains too many distinct characters.");
                    cid = checked((ushort)(cidEntries.Count + 1));
                    runeToCid.Add(rune.Value, cid);
                    cidEntries.Add((rune.Value, glyph));
                }
                result.Append(cid.ToString("X4", CultureInfo.InvariantCulture));
            }
            return result.ToString();
        }

        public byte[] CidToGlyphMap()
        {
            var result = new byte[(cidEntries.Count + 1) * 2];
            foreach (var (index, entry) in cidEntries.Select((item, index) => (index, item)))
            {
                result[(index + 1) * 2] = (byte)(entry.Glyph >> 8);
                result[(index + 1) * 2 + 1] = (byte)entry.Glyph;
            }
            return result;
        }

        public string WidthArray()
        {
            var widths = cidEntries.Select(entry => Number(advanceWidths.GetValueOrDefault(entry.Glyph, (ushort)0) * 1000d / UnitsPerEm));
            return $"[1 [{string.Join(' ', widths)}]]";
        }

        public byte[] ToUnicodeCMap()
        {
            var map = new StringBuilder();
            map.Append("/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n")
                .Append("/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n")
                .Append("/CMapName /DRP-Identity-UCS def\n/CMapType 2 def\n")
                .Append("1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n");
            for (var start = 0; start < cidEntries.Count; start += 100)
            {
                var count = Math.Min(100, cidEntries.Count - start);
                map.Append(count).Append(" beginbfchar\n");
                for (var index = start; index < start + count; index++)
                {
                    var cid = index + 1;
                    var unicode = Encoding.BigEndianUnicode.GetBytes(char.ConvertFromUtf32(cidEntries[index].CodePoint));
                    map.Append('<').Append(cid.ToString("X4", CultureInfo.InvariantCulture)).Append("> <")
                        .Append(Convert.ToHexString(unicode)).Append(">\n");
                }
                map.Append("endbfchar\n");
            }
            map.Append("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend");
            return Encoding.ASCII.GetBytes(map.ToString());
        }

        private ushort Glyph(Rune rune)
        {
            if (!codepointToGlyph.TryGetValue(rune.Value, out var glyph) || glyph == 0)
                throw new PlatformException(422, "export_font_missing_glyph", "The configured PDF font does not contain a character used in this report.");
            return glyph;
        }

        private int Scale(short value) => (int)Math.Round(value * 1000d / UnitsPerEm, MidpointRounding.AwayFromZero);

        private static PdfFontMetrics Parse(byte[] bytes)
        {
            var tables = ReadTables(bytes);
            var os2 = Table(tables, "OS/2");
            var fsType = U16(bytes, os2.Offset + 8);
            // OS/2 fsType: 0x0002 = Restricted License embedding, 0x0100 = No subsetting (DRP always subsets).
            // Bit 0 is reserved and is not an embedding restriction.
            if ((fsType & 0x0002) != 0 || (fsType & 0x0100) != 0)
                throw new PlatformException(503, "export_font_embedding_restricted", "The configured PDF font does not permit embedding.");
            var head = Table(tables, "head");
            var hhea = Table(tables, "hhea");
            var maxp = Table(tables, "maxp");
            var hmtx = Table(tables, "hmtx");
            var unitsPerEm = U16(bytes, head.Offset + 18);
            var xMin = I16(bytes, head.Offset + 36);
            var yMin = I16(bytes, head.Offset + 38);
            var xMax = I16(bytes, head.Offset + 40);
            var yMax = I16(bytes, head.Offset + 42);
            var ascent = I16(bytes, hhea.Offset + 4);
            var descent = I16(bytes, hhea.Offset + 6);
            var metricCount = U16(bytes, hhea.Offset + 34);
            var glyphCount = U16(bytes, maxp.Offset + 4);
            if (unitsPerEm == 0 || metricCount == 0 || glyphCount == 0)
                throw FontUnavailable();
            var advanceWidths = new Dictionary<int, ushort>(glyphCount);
            ushort lastAdvance = 0;
            for (var glyph = 0; glyph < glyphCount; glyph++)
            {
                if (glyph < metricCount)
                    lastAdvance = U16(bytes, hmtx.Offset + glyph * 4);
                advanceWidths.Add(glyph, lastAdvance);
            }
            var cmap = ReadCmap(bytes, Table(tables, "cmap"));
            var name = ReadPostScriptName(bytes, Table(tables, "name"));
            return new PdfFontMetrics(bytes, name, cmap, advanceWidths, unitsPerEm, ascent, descent, xMin, yMin, xMax, yMax);
        }

        private static Dictionary<string, (int Offset, int Length)> ReadTables(byte[] bytes)
        {
            var count = U16(bytes, 4);
            var result = new Dictionary<string, (int Offset, int Length)>(StringComparer.Ordinal);
            for (var index = 0; index < count; index++)
            {
                var entry = 12 + index * 16;
                var tag = Encoding.ASCII.GetString(bytes, entry, 4);
                var offset = checked((int)U32(bytes, entry + 8));
                var length = checked((int)U32(bytes, entry + 12));
                CheckRange(bytes, offset, length);
                result.TryAdd(tag, (offset, length));
            }
            return result;
        }

        private static (int Offset, int Length) Table(Dictionary<string, (int Offset, int Length)> tables, string name) =>
            tables.TryGetValue(name, out var table) ? table : throw FontUnavailable();

        private static Dictionary<int, ushort> ReadCmap(byte[] bytes, (int Offset, int Length) cmap)
        {
            var count = U16(bytes, cmap.Offset + 2);
            var candidates = new List<(int Score, int Offset, ushort Format)>();
            for (var index = 0; index < count; index++)
            {
                var record = cmap.Offset + 4 + index * 8;
                var platform = U16(bytes, record);
                var encoding = U16(bytes, record + 2);
                var subtable = checked(cmap.Offset + (int)U32(bytes, record + 4));
                var format = U16(bytes, subtable);
                var score = format == 12 ? 2 : format == 4 ? 1 : 0;
                if (platform == 0 || platform == 3 && encoding is 1 or 10) score += 4;
                if (score > 0) candidates.Add((score, subtable, format));
            }
            var best = candidates.OrderByDescending(candidate => candidate.Score).FirstOrDefault();
            if (best.Score == 0) throw FontUnavailable();
            return best.Format == 12 ? ReadCmap12(bytes, best.Offset) : ReadCmap4(bytes, best.Offset);
        }

        private static Dictionary<int, ushort> ReadCmap12(byte[] bytes, int offset)
        {
            var groups = U32(bytes, offset + 12);
            if (groups > 1_000_000) throw FontUnavailable();
            var result = new Dictionary<int, ushort>();
            for (var index = 0; index < groups; index++)
            {
                var record = checked(offset + 16 + (int)index * 12);
                var first = U32(bytes, record);
                var last = U32(bytes, record + 4);
                var firstGlyph = U32(bytes, record + 8);
                if (last < first || last - first > ushort.MaxValue) continue;
                for (var codepoint = first; codepoint <= last; codepoint++)
                {
                    var glyph = firstGlyph + codepoint - first;
                    if (glyph is > 0 and <= ushort.MaxValue) result.TryAdd((int)codepoint, (ushort)glyph);
                }
            }
            return result;
        }

        private static Dictionary<int, ushort> ReadCmap4(byte[] bytes, int offset)
        {
            var segments = U16(bytes, offset + 6) / 2;
            var endCodes = offset + 14;
            var startCodes = endCodes + segments * 2 + 2;
            var deltas = startCodes + segments * 2;
            var rangeOffsets = deltas + segments * 2;
            var result = new Dictionary<int, ushort>();
            for (var segment = 0; segment < segments; segment++)
            {
                var first = U16(bytes, startCodes + segment * 2);
                var last = U16(bytes, endCodes + segment * 2);
                var delta = I16(bytes, deltas + segment * 2);
                var rangeAddress = rangeOffsets + segment * 2;
                var range = U16(bytes, rangeAddress);
                if (last < first || last == ushort.MaxValue) continue;
                for (var codepoint = first; codepoint <= last; codepoint++)
                {
                    var glyph = range == 0
                        ? (codepoint + delta) & 0xffff
                        : ReadGlyphAt(bytes, rangeAddress + range + (codepoint - first) * 2, delta);
                    if (glyph > 0) result.TryAdd(codepoint, (ushort)glyph);
                }
            }
            return result;
        }

        private static int ReadGlyphAt(byte[] bytes, int offset, short delta)
        {
            var glyph = U16(bytes, offset);
            return glyph == 0 ? 0 : (glyph + delta) & 0xffff;
        }

        private static string ReadPostScriptName(byte[] bytes, (int Offset, int Length) name)
        {
            var count = U16(bytes, name.Offset + 2);
            var stringsStart = name.Offset + U16(bytes, name.Offset + 4);
            for (var index = 0; index < count; index++)
            {
                var record = name.Offset + 6 + index * 12;
                if (U16(bytes, record + 6) != 6) continue;
                var length = U16(bytes, record + 8);
                var start = stringsStart + U16(bytes, record + 10);
                CheckRange(bytes, start, length);
                var platform = U16(bytes, record);
                return platform is 0 or 3
                    ? Encoding.BigEndianUnicode.GetString(bytes, start, length)
                    : Encoding.ASCII.GetString(bytes, start, length);
            }
            return "DRPEmbeddedFont";
        }

        private static ushort U16(byte[] bytes, int offset)
        {
            CheckRange(bytes, offset, 2);
            return (ushort)((bytes[offset] << 8) | bytes[offset + 1]);
        }
        private static short I16(byte[] bytes, int offset) => unchecked((short)U16(bytes, offset));
        private static uint U32(byte[] bytes, int offset)
        {
            CheckRange(bytes, offset, 4);
            return ((uint)bytes[offset] << 24) | ((uint)bytes[offset + 1] << 16) | ((uint)bytes[offset + 2] << 8) | bytes[offset + 3];
        }
        private static void CheckRange(byte[] bytes, int offset, int length)
        {
            if (offset < 0 || length < 0 || offset > bytes.Length - length) throw FontUnavailable();
        }
        private static PlatformException FontUnavailable() =>
            new(503, "export_font_unavailable", "Configure an embeddable TrueType font using DRP_PDF_FONT_FILE or install a supported system font.");
        private static string FindDefaultFont()
        {
            var candidates = OperatingSystem.IsWindows()
                ? new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), "arial.ttf") }
                : OperatingSystem.IsMacOS()
                    ? new[] { "/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf" }
                    : new[] { "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf" };
            return candidates.FirstOrDefault(File.Exists) ?? throw FontUnavailable();
        }
    }
}
