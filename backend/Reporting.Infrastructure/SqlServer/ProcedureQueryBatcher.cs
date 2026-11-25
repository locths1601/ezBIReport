using Reporting.Contracts;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-023 amendment 2: queries on the same stored-procedure dataset that arrive together (a dashboard
/// opening, a cross-filter click) share one run of the procedure. The first query of a key waits a few
/// milliseconds for the others, then runs them all in one batch; each query still gets its own result
/// or its own error. Nothing is cached after the batch: the next request runs the procedure again.
/// </summary>
public sealed class ProcedureQueryBatcher(TimeSpan window, int maxBatch = ProcedureQueryBatcher.DefaultMaxBatch, TimeSpan? maxWait = null)
{
    public const int DefaultMaxBatch = 16;
    /// <summary>Quiet time after the last arrival before a batch runs; short next to a procedure run.</summary>
    public static readonly TimeSpan DefaultWindow = TimeSpan.FromMilliseconds(60);
    /// <summary>The longest a batch waits for more queries, however many keep arriving.</summary>
    public static readonly TimeSpan DefaultMaxWait = TimeSpan.FromMilliseconds(300);
    private readonly TimeSpan longest = maxWait ?? DefaultMaxWait;

    private readonly object gate = new();
    private readonly Dictionary<string, Batch> open = new(StringComparer.Ordinal);

    private sealed class Batch
    {
        public readonly List<Item> Items = [];
    }

    private sealed record Item(QueryRequest Request, TaskCompletionSource<QueryResult> Done);

    /// <summary>One outcome per request, in the order given: a result or the error for that request alone.</summary>
    public delegate Task<IReadOnlyList<(QueryResult? Result, Exception? Error)>> BatchRunner(IReadOnlyList<QueryRequest> requests);

    /// <param name="key">Requests share a run only when tenant, app, dataset version and schema evidence are equal.</param>
    /// <param name="slot">The caller's concurrency lease. A request that joins a batch gives its slot back while it waits.</param>
    public async Task<QueryResult> RunAsync(string key, QueryRequest request, IDisposable slot, BatchRunner run, CancellationToken cancellationToken)
    {
        var item = new Item(request, new TaskCompletionSource<QueryResult>(TaskCreationOptions.RunContinuationsAsynchronously));
        Batch batch;
        bool leader;
        lock (gate)
        {
            if (open.TryGetValue(key, out var current) && current.Items.Count < maxBatch)
            {
                batch = current;
                leader = false;
            }
            else
            {
                batch = new Batch();
                open[key] = batch;
                leader = true;
            }
            batch.Items.Add(item);
        }
        if (!leader)
        {
            // The leader holds a slot for the shared run; waiting requests do not.
            slot.Dispose();
            return await item.Done.Task.WaitAsync(cancellationToken);
        }

        // The run is shared, so one caller cancelling must not cancel it for the others. The batch waits
        // until no query has joined for one window (queries of a dashboard arrive a little apart), up to the maximum.
        var started = DateTime.UtcNow;
        var seen = 1; // the leader itself
        while (true)
        {
            await Task.Delay(window, CancellationToken.None);
            int count;
            lock (gate) count = batch.Items.Count;
            if (count == seen || count >= maxBatch || DateTime.UtcNow - started >= longest) break;
            seen = count;
        }
        List<Item> items;
        lock (gate)
        {
            if (open.TryGetValue(key, out var current) && ReferenceEquals(current, batch)) open.Remove(key);
            items = [.. batch.Items];
        }
        try
        {
            var outcomes = await run(items.Select(entry => entry.Request).ToArray());
            for (var index = 0; index < items.Count; index++)
            {
                var (result, error) = index < outcomes.Count ? outcomes[index] : (null, new InvalidOperationException("The batch returned too few results."));
                if (error is not null) items[index].Done.TrySetException(error);
                else items[index].Done.TrySetResult(result!);
            }
        }
        catch (Exception error)
        {
            foreach (var entry in items) entry.Done.TrySetException(error);
        }
        return await item.Done.Task.WaitAsync(cancellationToken);
    }
}
