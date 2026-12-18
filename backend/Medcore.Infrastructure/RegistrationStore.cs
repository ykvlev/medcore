using System.Net.Mail;
using Medcore.Application;
using Npgsql;

namespace Medcore.Infrastructure;

public sealed partial class MedcoreStore
{
    public async Task RequestRegistrationAsync(RegistrationRequest request, CancellationToken ct)
    {
        var login = NormalizeLogin(request.Login);
        var name = request.FullName?.Trim() ?? "";
        var email = request.Email?.Trim() ?? "";
        if (login.Any(char.IsControl))
            throw new ApplicationFault(400, "Проверьте логин");
        if (name.Length is < 2 or > 150 || name.Any(char.IsControl)
            || name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length < 2)
            throw new ApplicationFault(400, "Укажите фамилию и имя");
        if (email.Length > 254 || email.Any(char.IsWhiteSpace) || email.Any(char.IsControl)
            || !MailAddress.TryCreate(email, out var address) || address.Address != email
            || !address.Host.Contains('.'))
            throw new ApplicationFault(400, "Проверьте адрес электронной почты");
        if (string.IsNullOrWhiteSpace(request.Password) || request.Password.Length is < 8 or > 128)
            throw new ApplicationFault(400, "Пароль должен содержать от 8 до 128 символов");
        if (request.Password != request.ConfirmPassword)
            throw new ApplicationFault(400, "Пароли не совпадают");

        await using var command = dataSource.CreateCommand("""
            INSERT INTO project.registration_requests (full_name, email, login, password_hash)
            SELECT @name, @email, @login, @hash
            WHERE NOT EXISTS (SELECT 1 FROM project.users WHERE lower(login) = lower(@login))
            ON CONFLICT DO NOTHING
            """);
        command.Parameters.AddWithValue("name", name);
        command.Parameters.AddWithValue("email", email);
        command.Parameters.AddWithValue("login", login);
        command.Parameters.AddWithValue("hash", AdminPasswords.HashPassword(new UserEntity(), request.Password));
        if (await command.ExecuteNonQueryAsync(ct) != 1)
            throw new ApplicationFault(409, "Логин уже занят или заявка с такими данными уже подана");
    }

    public Task<List<Dictionary<string, object?>>> PendingRegistrationsAsync(UserAccess access, CancellationToken ct)
    {
        RequireSystemAdmin(access);
        return RowsAsync("""
            SELECT id, full_name AS "fullName", email, login, created_at AS "createdAt"
            FROM project.registration_requests ORDER BY id LIMIT 200
            """, new(), ct);
    }

    public async Task<long> ApproveRegistrationAsync(UserAccess access, long id, ApproveRegistrationRequest request,
        string requestId, CancellationToken ct)
    {
        RequireSystemAdmin(access);
        var roles = NormalizeRoles(request.Roles);
        await ValidateEmployeeAsync(request.EmployeeId, ct);
        await ValidateScopeTargetsAsync(roles, ct);
        await using var connection = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await connection.BeginTransactionAsync(ct);
        // Атомарно забираем заявку. При ошибке назначения ролей откат вернёт её в очередь.
        await using var take = new NpgsqlCommand("""
            DELETE FROM project.registration_requests WHERE id = @id RETURNING login, password_hash
            """, connection, tx);
        take.Parameters.AddWithValue("id", id);
        await using var reader = await take.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
            throw new ApplicationFault(404, "Заявка уже обработана или не найдена");
        var login = reader.GetString(0);
        var hash = reader.GetString(1);
        await reader.CloseAsync();
        var userId = await InsertAccountAsync(connection, tx, access, login, hash, request.EmployeeId,
            roles, requestId, ct);
        await tx.CommitAsync(ct);
        return userId;
    }

    public async Task RejectRegistrationAsync(UserAccess access, long id, string requestId, CancellationToken ct)
    {
        RequireSystemAdmin(access);
        await using var command = dataSource.CreateCommand("""
            WITH removed AS (DELETE FROM project.registration_requests WHERE id = @id RETURNING id)
            INSERT INTO project.audit_logs(actor_user_id, action, entity_type, entity_id, request_id, outcome)
            SELECT @actor, 'reject', 'registration', id, @request, 'success' FROM removed
            """);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("actor", access.UserId);
        command.Parameters.AddWithValue("request", requestId);
        if (await command.ExecuteNonQueryAsync(ct) != 1)
            throw new ApplicationFault(404, "Заявка уже обработана или не найдена");
    }
}
