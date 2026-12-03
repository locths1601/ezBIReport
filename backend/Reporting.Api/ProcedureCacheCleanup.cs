using Reporting.Infrastructure.SqlServer;

namespace Reporting.Api;

/// <summary>
/// ADR-037 D4: every minute, drops expired design-time procedure results and dead builds; at start-up and then
/// hourly, drops cache tables a crash left without a registry row. Failures are logged without detail and retried.
/// </summary>
internal sealed class ProcedureCacheCleanup(SqlProcedureResultCache cache, ILogger<ProcedureCacheCleanup> logger) : BackgroundService
{
    private static readonly TimeSpan Every = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan OrphansEvery = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Let the start-up schema check and the first requests go first.
        try { await Task.Delay(TimeSpan.FromSeconds(20), stoppingToken); }
        catch (OperationCanceledException) { return; }
        var nextOrphanSweep = DateTimeOffset.MinValue;
        using var timer = new PeriodicTimer(Every);
        do
        {
            try
            {
                if (DateTimeOffset.UtcNow >= nextOrphanSweep)
                {
                    nextOrphanSweep = DateTimeOffset.UtcNow + OrphansEvery;
                    var orphans = await cache.SweepOrphansAsync(stoppingToken);
                    if (orphans > 0) logger.LogInformation("Procedure result cache: dropped {Count} orphaned cache table(s).", orphans);
                }
                await cache.SweepExpiredAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception error)
            {
                logger.LogWarning("Procedure result cache cleanup failed ({Error}); it runs again in a minute.", error.GetType().Name);
            }
        }
        while (await WaitAsync(timer, stoppingToken));
    }

    private static async Task<bool> WaitAsync(PeriodicTimer timer, CancellationToken stoppingToken)
    {
        try { return await timer.WaitForNextTickAsync(stoppingToken); }
        catch (OperationCanceledException) { return false; }
    }
}
