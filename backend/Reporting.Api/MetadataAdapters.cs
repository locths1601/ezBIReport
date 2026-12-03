using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.Api;

internal sealed class SqlMetadataStartupCheck(SqlMetadataRepository repository) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken) => repository.ValidateSchemaAsync(cancellationToken);
    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
