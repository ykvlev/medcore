using Medcore.Application;
using Npgsql;

namespace Medcore.Infrastructure;

public sealed partial class MedcoreStore
{
    // Условия общие для сети. Руководители учреждений читают их, но не меняют для других больниц.
    public async Task<List<Dictionary<string, object?>>> SpecialtyConditionsAsync(UserAccess access, CancellationToken ct)
    {
        if (!access.HasRole("system_admin") && !access.HasRole("organization_admin")
            && !access.HasRole("doctor") && !AccessPolicies.IsHospitalReader(access))
            throw new ApplicationFault(403, "Нет доступа к условиям работы");
        return await RowsAsync("""
            SELECT s.id, s.name, coalesce(c.pay_coefficient, 1) AS coefficient,
                   coalesce(c.extra_leave_days, 0) AS days, c.configuration_note AS note,
                   coalesce(c.xmin::text, '') AS revision
              FROM project.specialties s
              LEFT JOIN project.specialty_conditions c ON c.specialty_id = s.id
             ORDER BY s.name
            """, new(), ct);
    }

    public async Task SaveConditionAsync(UserAccess access, long id, decimal coefficient, int days,
        string? revision, string requestId, CancellationToken ct)
    {
        if (!access.HasRole("system_admin")) throw new ApplicationFault(403, "Общие условия меняет системный администратор");
        if (coefficient is < 1 or > 999.999m || decimal.Round(coefficient, 3) != coefficient ||
            days < 0 || revision is null)
            throw new ApplicationFault(422, "Проверьте коэффициент и количество дополнительных дней");
        await using var connection = await dataSource.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("""
            WITH saved AS (
                INSERT INTO project.specialty_conditions(specialty_id, pay_coefficient, extra_leave_days, configuration_note)
                SELECT id, @coefficient, @days, 'Учебные параметры MEDCORE'
                  FROM project.specialties WHERE id = @id
                ON CONFLICT (specialty_id) DO UPDATE SET pay_coefficient=excluded.pay_coefficient,
                    extra_leave_days=excluded.extra_leave_days
                  WHERE specialty_conditions.xmin::text=@revision
                RETURNING specialty_id
            )
            INSERT INTO project.audit_logs(actor_user_id, action, entity_type, entity_id, request_id, outcome)
            SELECT @actor,'update','specialty_conditions',specialty_id,@request,'success' FROM saved
            """, connection);
        command.Parameters.AddWithValue("coefficient", coefficient);
        command.Parameters.AddWithValue("days", days);
        command.Parameters.AddWithValue("actor", access.UserId);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("request", requestId);
        if (await command.ExecuteNonQueryAsync(ct) != 1)
            throw new ApplicationFault(409, "Данные изменились. Обновите справочник и повторите действие");
    }
}
