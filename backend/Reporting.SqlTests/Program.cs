using Microsoft.Data.SqlClient;
using Reporting.Core;
using Reporting.SqlTests;

var adminConnection = Environment.GetEnvironmentVariable("DRP_SQL_TEST_ADMIN_CONNECTION");
if (string.IsNullOrWhiteSpace(adminConnection))
{
    Console.Error.WriteLine("SQL integration tests require DRP_SQL_TEST_ADMIN_CONNECTION. No tests were skipped or reported green.");
    Console.Error.WriteLine("Use a dedicated test SQL Server login permitted to create new DRP_Task004_* databases. Never use customer databases.");
    return 2;
}

try
{
    using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(4));
    await using var databases = new DatabaseFixture(adminConnection);
    await databases.CreateAsync(deadline.Token);
    var suite = new SqlSuite(databases, deadline.Token);
    await suite.RunAsync();
    Console.WriteLine($"SQL metadata/routing integration suite passed: {suite.Checks} checks.");
    return 0;
}
catch (TestFailure failure) { Console.Error.WriteLine(failure.Message); return 1; }
catch (PlatformException failure) { Console.Error.WriteLine($"FAIL: unexpected platform error {failure.Status}/{failure.Code}."); return 1; }
catch (SqlException failure) { Console.Error.WriteLine($"FAIL: unexpected SQL error number {failure.Number}. No connection/credential details logged."); Console.Error.WriteLine(failure.StackTrace); return 1; }
catch (Exception failure) { Console.Error.WriteLine($"FAIL: unexpected {failure.GetType().Name}. No connection/credential details logged."); Console.Error.WriteLine(failure.StackTrace); return 1; }
