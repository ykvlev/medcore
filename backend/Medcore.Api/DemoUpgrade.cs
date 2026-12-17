using Npgsql;

namespace Medcore.Api;

internal static class DemoUpgrade
{
    public static async Task ApplyAsync(NpgsqlDataSource source)
    {
        // Only the existing hosted demo, never the university server or a developer database.
        if (Environment.GetEnvironmentVariable("RENDER_EXTERNAL_HOSTNAME") != "medcore-api-k0no.onrender.com"
            || !new NpgsqlConnectionStringBuilder(source.ConnectionString).Host!.EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase))
            return;
        await using var db = await source.OpenConnectionAsync();
        await using var tx = await db.BeginTransactionAsync();
        async Task Run(string sql) {
            await using var cmd = new NpgsqlCommand(sql, db, tx);
            await cmd.ExecuteNonQueryAsync();
        }
        await Run("SET LOCAL lock_timeout='5s'; SELECT pg_advisory_xact_lock(975331032)");
        await using var check = new NpgsqlCommand("""
            SELECT (SELECT count(*) FROM project.users WHERE login IN ('doctor','registrar','chief','lab','manager','admin'))=6
                AND has_schema_privilege('project','CREATE')
                AND pg_has_role((SELECT relowner FROM pg_class WHERE oid='project.referrals'::regclass),'USAGE'),
              (SELECT count(*) FROM pg_class WHERE relnamespace='project'::regnamespace
                 AND relname IN ('supply_stock','supply_orders','supply_items','supply_order_items','patient_transports')),
              (SELECT count(*) FROM pg_class WHERE relnamespace='project'::regnamespace
                 AND relname IN ('suppliers','supplier_invoices','procurement_tenders','procurement_contracts','appointment_slots','doctor_schedules'))
            """,db,tx);
        await using var reader = await check.ExecuteReaderAsync();
        await reader.ReadAsync();
        var allowed = reader.GetBoolean(0);
        var first = reader.GetInt64(1);
        var second = reader.GetInt64(2);
        await reader.CloseAsync();
        if (!allowed || first is not (0 or 5) || second != 0) return;
        async Task Migrate(string file) {
            var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory,"upgrade",file));
            // Keep both scripts and the initial demo records in the same transaction.
            await Run(sql.Replace("BEGIN;", "").Replace("COMMIT;", ""));
        }
        if (first == 0) await Migrate("007_referrals_supplies_transport.sql");
        await Migrate("008_schedule_procurement_route.sql");
        if (first == 0) await Migrate("cloud-logistics.sql");
        await tx.CommitAsync();
    }
}
