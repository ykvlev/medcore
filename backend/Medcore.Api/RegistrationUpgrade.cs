using Npgsql;

namespace Medcore.Api;

internal static class RegistrationUpgrade
{
    public static async Task ApplyAsync(NpgsqlDataSource source)
    {
        if (Environment.GetEnvironmentVariable("RENDER_EXTERNAL_HOSTNAME") != "medcore-api-k0no.onrender.com"
            || !new NpgsqlConnectionStringBuilder(source.ConnectionString).Host!.EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase))
            return;

        await using var db = await source.OpenConnectionAsync();
        await using var tx = await db.BeginTransactionAsync();
        async Task Run(string sql) => await new NpgsqlCommand(sql, db, tx).ExecuteNonQueryAsync();
        await Run("SET LOCAL lock_timeout='10s'; SELECT pg_advisory_xact_lock(975331032)");
        await using var check = new NpgsqlCommand("""
            SELECT current_database() <> 'db_a_s_yakovlev'
                AND has_schema_privilege('project','CREATE')
                AND pg_has_role((SELECT relowner FROM pg_class WHERE oid='project.users'::regclass),'USAGE')
                AND (SELECT count(*) FROM project.users WHERE login IN ('doctor','registrar','chief','lab','manager','admin'))=6
                AND to_regclass('project.appointment_slots') IS NOT NULL
                AND to_regclass('project.supply_stock') IS NOT NULL,
                to_regclass('project.registration_requests') IS NOT NULL
            """, db, tx);
        await using var reader = await check.ExecuteReaderAsync();
        await reader.ReadAsync();
        var allowed = reader.GetBoolean(0);
        var installed = reader.GetBoolean(1);
        await reader.CloseAsync();
        if (!installed)
        {
            if (!allowed) throw new InvalidOperationException("Unexpected registration migration target");
            var sql = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "009_registration.sql"));
            await Run(sql.Replace("BEGIN;", "").Replace("COMMIT;", ""));
        }
        await Run("SELECT id, full_name, email, login, password_hash, created_at FROM project.registration_requests LIMIT 0");
        await tx.CommitAsync();
    }
}
