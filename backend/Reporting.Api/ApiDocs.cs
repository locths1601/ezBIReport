using System.Text.Json;
using System.Text.Json.Nodes;

namespace Reporting.Api;

/// <summary>
/// ADR-026 phase 2: an interactive API reference at <c>/docs</c>, built from <c>contracts/openapi.v1.yaml</c> and the
/// JSON Schemas next to it. Swagger UI is served from the API itself (no CDN). <c>ApiDocs:Enabled=false</c> turns it off.
/// </summary>
public static class ApiDocs
{
    public const string DocumentPath = "/docs/openapi.json";

    public static void Use(WebApplication app, IConfiguration configuration)
    {
        if (!(configuration.GetValue<bool?>("ApiDocs:Enabled") ?? true)) return;
        var folder = Path.Combine(AppContext.BaseDirectory, "contracts");
        var document = new Lazy<string>(() => Bundle(folder).ToJsonString(new JsonSerializerOptions { WriteIndented = false }));
        app.Use(async (http, next) =>
        {
            if (HttpMethods.IsGet(http.Request.Method) && http.Request.Path == DocumentPath)
            {
                http.Response.ContentType = "application/json; charset=utf-8";
                http.Response.Headers.CacheControl = "no-cache";
                await http.Response.WriteAsync(document.Value, http.RequestAborted);
                return;
            }
            await next();
        });
        app.UseSwaggerUI(options =>
        {
            options.RoutePrefix = "docs";
            options.DocumentTitle = "DRP API reference";
            options.SwaggerEndpoint(DocumentPath, "DRP API v1");
            options.DisplayOperationId();
            options.DefaultModelsExpandDepth(0);
            options.EnablePersistAuthorization();
        });
    }

    /// <summary>
    /// Inlines every <c>*.schema.json</c> as <c>components/schemas/&lt;name&gt;</c> and rewrites file references
    /// (<c>query.v1.schema.json#/properties/x</c>) to local ones, so the document is self-contained. The server URL
    /// becomes relative, so "Try it out" calls the API that serves the page.
    /// </summary>
    public static JsonObject Bundle(string folder)
    {
        var root = JsonNode.Parse(File.ReadAllText(Path.Combine(folder, "openapi.v1.yaml")))!.AsObject();
        var components = root["components"] as JsonObject ?? (JsonObject)(root["components"] = new JsonObject());
        var schemas = components["schemas"] as JsonObject ?? (JsonObject)(components["schemas"] = new JsonObject());
        foreach (var file in Directory.GetFiles(folder, "*.schema.json").Order(StringComparer.Ordinal))
        {
            var schema = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
            schema.Remove("$id");
            schema.Remove("$schema");
            var name = Name(Path.GetFileName(file));
            Rewrite(schema, name);
            schemas[name] = schema;
        }
        Rewrite(root, null);
        root["servers"] = new JsonArray(new JsonObject { ["url"] = "/" });
        // The contracts use plain JSON Schema 2020-12; Swagger UI only knows the OpenAPI base dialect and would warn.
        root.Remove("jsonSchemaDialect");
        return root;
    }

    private static string Name(string file) => file[..^".schema.json".Length];

    /// <param name="owner">The schema the node belongs to; its own <c>#/$defs/x</c> references move with it.</param>
    private static void Rewrite(JsonNode? node, string? owner)
    {
        switch (node)
        {
            case JsonObject obj:
                if (obj["$ref"] is JsonValue local && local.TryGetValue<string>(out var own) && own.StartsWith('#') && owner is not null)
                    obj["$ref"] = $"#/components/schemas/{owner}{own[1..]}";
                else if (obj["$ref"] is JsonValue value && value.TryGetValue<string>(out var reference) && !reference.StartsWith('#'))
                {
                    var hash = reference.IndexOf('#');
                    var file = hash < 0 ? reference : reference[..hash];
                    var fragment = hash < 0 ? "" : reference[(hash + 1)..];
                    if (!file.EndsWith(".schema.json", StringComparison.Ordinal) || file.Contains('/')) throw new InvalidOperationException($"Unsupported contract reference {reference}.");
                    obj["$ref"] = $"#/components/schemas/{Name(file)}{fragment}";
                }
                foreach (var child in obj.Where(pair => pair.Key != "$ref").Select(pair => pair.Value).ToArray()) Rewrite(child, owner);
                break;
            case JsonArray array:
                foreach (var child in array.ToArray()) Rewrite(child, owner);
                break;
        }
    }
}
