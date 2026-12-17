using Medcore.Application;
using Npgsql;

namespace Medcore.Infrastructure;

public sealed partial class MedcoreStore
{
    private static long[] LabAdminScope(UserAccess access)
    {
        var ids = access.OrganizationIdsFor("organization_admin");
        if (!access.HasRole("organization_admin") || ids.Length == 0)
            throw new ApplicationFault(403,"Лаборатории подключает администратор учреждения");
        return ids;
    }

    public async Task<object> LabSetupAsync(UserAccess access, CancellationToken ct)
    {
        var options = await BatchRowsAsync([
            "SELECT id,name FROM project.medical_organizations WHERE is_active AND id=ANY(@ids) ORDER BY name",
            "SELECT id,name FROM project.laboratory_profiles ORDER BY name"
        ],new() { ["ids"]=LabAdminScope(access) },ct);
        return new { organizations=options[0], profiles=options[1] };
    }

    public async Task<long> CreateLabAsync(UserAccess access, LabSetupRequest input, string requestId, CancellationToken ct)
    {
        if (!LabAdminScope(access).Contains(input.OrganizationId))
            throw new ApplicationFault(403,"Учреждение вне области доступа");
        if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Length>200 ||
            string.IsNullOrWhiteSpace(input.Address) || input.Address.Length>300 ||
            string.IsNullOrWhiteSpace(input.ContractNumber) || input.ContractNumber.Length>80 ||
            input.ValidFrom==default || input.ValidUntil<input.ValidFrom)
            throw new ApplicationFault(400,"Проверьте название, адрес, номер и срок договора");
        await using var conn = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
        await SetAuditContext(conn,tx,access,requestId,ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT pg_advisory_xact_lock(1296389187,1)
            """,conn,tx);
        await cmd.ExecuteNonQueryAsync(ct);
        cmd.CommandText = """
            WITH lab AS (
                INSERT INTO project.laboratories(name,address)
                SELECT @name,@address
                WHERE EXISTS (SELECT FROM project.medical_organizations WHERE id=@org AND is_active)
                  AND EXISTS (SELECT FROM project.laboratory_profiles WHERE id=@profile)
                  AND NOT EXISTS (SELECT FROM project.laboratories
                      WHERE lower(name)=lower(@name) AND lower(address)=lower(@address))
                RETURNING id
            ), link AS (
                INSERT INTO project.laboratory_profile_links(laboratory_id,profile_id)
                SELECT id,@profile FROM lab RETURNING laboratory_id
            ), agreement AS (
                INSERT INTO project.laboratory_contracts(laboratory_id,organization_id,contract_number,valid_from,valid_until)
                SELECT laboratory_id,@org,@number,@start,@finish FROM link RETURNING laboratory_id
            )
            INSERT INTO project.audit_logs(actor_user_id,action,entity_type,entity_id,request_id,outcome)
            SELECT @actor,'create','laboratories',laboratory_id,@request,'success' FROM agreement RETURNING entity_id
            """;
        AddParameters(cmd,new() {
            ["name"]=input.Name.Trim(), ["address"]=input.Address.Trim(), ["org"]=input.OrganizationId,
            ["profile"]=input.ProfileId, ["number"]=input.ContractNumber.Trim(),
            ["start"]=input.ValidFrom, ["finish"]=input.ValidUntil, ["actor"]=access.UserId, ["request"]=requestId
        });
        if (await cmd.ExecuteScalarAsync(ct) is not long id)
            throw new ApplicationFault(409,"Лаборатория уже существует или учреждение и профиль недоступны");
        await tx.CommitAsync(ct);
        return id;
    }
}
