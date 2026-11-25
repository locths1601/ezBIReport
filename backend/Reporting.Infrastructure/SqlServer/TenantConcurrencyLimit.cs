using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

internal sealed class TenantConcurrencyLimit(int perTenant, int global, string errorCode)
{
    private readonly Dictionary<string, int> active = new(StringComparer.Ordinal);
    private int total;

    public IDisposable Enter(string tenant) => TryEnter(tenant) ?? throw Limited();

    /// <summary>
    /// Waits up to <paramref name="wait"/> for a slot instead of refusing at once, so a dashboard that
    /// asks for more visuals than the limit at the same moment queues briefly. The limit itself is unchanged.
    /// </summary>
    public async Task<IDisposable> EnterAsync(string tenant, TimeSpan wait, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + wait;
        while (true)
        {
            if (TryEnter(tenant) is { } lease) return lease;
            if (DateTime.UtcNow >= deadline) throw Limited();
            await Task.Delay(20, cancellationToken);
        }
    }

    private IDisposable? TryEnter(string tenant)
    {
        lock (active)
        {
            int count = active.GetValueOrDefault(tenant);
            if (count >= perTenant || total >= global) return null;
            active[tenant] = count + 1;
            total++;
            return new Lease(this, tenant);
        }
    }

    private PlatformException Limited() => new(429, errorCode, "The concurrency limit has been reached. Try again shortly.");

    private sealed class Lease(TenantConcurrencyLimit owner, string tenant) : IDisposable
    {
        private bool released;
        public void Dispose()
        {
            lock (owner.active)
            {
                if (released) return;
                released = true;
                if (--owner.active[tenant] == 0) owner.active.Remove(tenant);
                owner.total--;
            }
        }
    }
}
