using System.Data;
using System.Globalization;
using Medcore.Application;
using Npgsql;

namespace Medcore.Infrastructure;

// Снабжение (миграция 007): остатки и дефицит по организации пользователя, заказы,
// приём заказа с увеличением остатка. Остаток и минимум — numeric, поэтому суммы
// считаются на сервере, а приложение получает decimal.
public sealed partial class MedcoreStore
{
    private static readonly string[] SupplyCategories = ["medicine", "consumable"];

    private static readonly string[] SupplyOrderStatuses = ["ordered", "received", "cancelled"];

    private const string SupplyItemsSql = """
        SELECT item.id, item.code, item.name, item.category, item.unit,
            stock.quantity, stock.min_quantity AS "minQuantity",
            (stock.quantity < stock.min_quantity) AS deficit,
            organization.name AS "organizationName"
        FROM project.supply_stock stock
        JOIN project.supply_items item ON item.id = stock.item_id
        JOIN project.medical_organizations organization ON organization.id = stock.organization_id
        WHERE stock.organization_id = @org AND item.is_active
          AND (@search IS NULL OR item.code ILIKE @search OR item.name ILIKE @search)
          AND (@category IS NULL OR item.category = @category)
          AND (NOT @deficit_only OR stock.quantity < stock.min_quantity)
        ORDER BY (stock.quantity < stock.min_quantity) DESC, item.category, item.name, item.id
        """;

    // Организация снабжения: явный запрос обязан попадать в область роли, иначе берётся
    // первая организация по приоритету роли (администратор, главный врач, зам, зав.).
    private static long ResolveSupplyOrganization(long? requested, long[] organizations)
    {
        if (requested is > 0)
        {
            if (!organizations.Contains(requested.Value))
                throw new ApplicationFault(403, "Организация вне вашей области снабжения");
            return requested.Value;
        }
        if (organizations.Length == 0)
            throw new ApplicationFault(403, "Учётная запись не привязана к организации снабжения");
        return organizations[0];
    }

    private static SupplyItemRow ToSupplyItemRow(Dictionary<string, object?> row) => new(
        (long)row["id"]!, (string)row["code"]!, (string)row["name"]!, (string)row["category"]!,
        (string)row["unit"]!, (decimal)row["quantity"]!, (decimal)row["minQuantity"]!,
        (bool)row["deficit"]!, (string)row["organizationName"]!);

    private static SupplyOrderRow ToSupplyOrderRow(Dictionary<string, object?> row) => new(
        (long)row["id"]!, (string)row["supplier"]!, (string)row["status"]!,
        HospitalTimestamp(row["orderedAt"]!),
        row["expectedAt"] is null ? null : HospitalDate(row["expectedAt"]),
        HospitalTimestampOrNull(row["receivedAt"]), (int)row["itemCount"]!, (decimal)row["total"]!,
        row["note"] as string);


    public async Task<object> OrderItemsAsync(UserAccess access, long id, CancellationToken ct)
    {
        if (!AccessPolicies.CanReadSupplies(access)) throw new ApplicationFault(403, "Нет доступа к заказам");
        var org = ResolveSupplyOrganization(null, AccessPolicies.SupplyOrganizationIds(access));
        var rows = await RowsAsync("""
            SELECT i.name, i.unit, l.quantity, l.unit_price AS price
            FROM project.supply_orders o
            JOIN project.supply_order_items l ON l.order_id=o.id
            JOIN project.supply_items i ON i.id=l.item_id
            WHERE o.organization_id=@org AND o.id=@id ORDER BY l.id
            """, new Dictionary<string, object?> { ["org"]=org, ["id"]=id }, ct);
        if (rows.Count == 0) throw new ApplicationFault(404, "Позиции заказа не найдены");
        return rows;
    }

    public async Task<long> RegisterSupplyAsync(UserAccess access, SupplyRegistration body, string requestId, CancellationToken ct)
    {
        if (!AccessPolicies.CanManageSupplyOrders(access)) throw new ApplicationFault(403, "Нет доступа к регистрации позиций");
        var org = ResolveSupplyOrganization(null, AccessPolicies.SupplyManagerOrganizationIds(access));
        if (body.Code?.Trim() is not { Length: > 0 and <= 60 } || body.Name?.Trim() is not { Length: > 0 and <= 200 }
            || body.Unit?.Trim() is not { Length: > 0 and <= 30 } || !SupplyCategories.Contains(body.Category)
            || !ValidStockMinimum(body.Minimum))
            throw new ApplicationFault(422, "Проверьте код, наименование, единицу измерения и минимальный остаток");
        await using var connection = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await SetAuditContext(connection, tx, access, requestId, ct);
        var values = new Dictionary<string, object?> { ["org"]=org, ["code"]=body.Code.Trim(), ["name"]=body.Name.Trim(),
            ["unit"]=body.Unit.Trim(), ["category"]=body.Category, ["minimum"]=body.Minimum.ToString(CultureInfo.InvariantCulture) };
        try
        {
            var id = await TxScalarAsync(connection, tx, """
                WITH added AS (
                    INSERT INTO project.supply_items(code,name,unit,category)
                    VALUES (@code,@name,@unit,@category) ON CONFLICT (code) DO NOTHING RETURNING id
                )
                INSERT INTO project.supply_stock(organization_id,item_id,min_quantity)
                SELECT @org, id, @minimum::numeric FROM added
                UNION ALL
                SELECT @org, id, @minimum::numeric FROM project.supply_items
                WHERE code=@code AND name=@name AND unit=@unit AND category=@category AND is_active
                RETURNING item_id
                """, values, ct);
            if (id <= 0) throw new ApplicationFault(409, "Код занят другой позицией");
            await HospitalAuditAsync(connection, tx, access.UserId, "insert", "supply_stock", id, requestId,
                ["organization_id", "item_id", "min_quantity"], ct);
            await tx.CommitAsync(ct);
            return id;
        }
        catch (PostgresException e) when (e.SqlState == "23505") { throw new ApplicationFault(409, "Позиция уже есть на складе"); }
    }

    private static bool ValidStockMinimum(decimal minimum) =>
        minimum is >= 0 and <= 9999999999.99m && decimal.Round(minimum, 2) == minimum;

    // Меняется строка склада организации, а не общая номенклатура. null передаёт только DELETE.
    public async Task ChangeStockAsync(UserAccess access, long id, decimal? minimum, string requestId, CancellationToken ct)
    {
        if (!AccessPolicies.CanManageSupplyOrders(access))
            throw new ApplicationFault(403, "Нет доступа к изменению склада");
        var org = ResolveSupplyOrganization(null, AccessPolicies.SupplyManagerOrganizationIds(access));
        if (minimum.HasValue && !ValidStockMinimum(minimum.Value))
            throw new ApplicationFault(422, "Проверьте минимальный остаток. Допустимо до двух знаков после запятой.");

        await using var connection = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await SetAuditContext(connection, tx, access, requestId, ct);
        var args = new Dictionary<string, object?> { ["org"] = org, ["id"] = id };
        if (minimum.HasValue)
        {
            args["minimum"] = minimum.Value.ToString(CultureInfo.InvariantCulture);
            if (await TxExecuteAsync(connection, tx, """
                UPDATE project.supply_stock SET min_quantity = @minimum::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE organization_id = @org AND item_id = @id
                """, args, ct) == 0)
                throw new ApplicationFault(404, "Позиция не найдена на складе");
        }
        else
        {
            // Дожидаемся оформления параллельного заказа до проверки его строк.
            var found = await TxScalarAsync(connection, tx, """
                SELECT count(*) FROM (SELECT 1 FROM project.supply_stock
                    WHERE organization_id = @org AND item_id = @id FOR UPDATE) locked
                """, args, ct);
            if (found == 0) throw new ApplicationFault(404, "Позиция не найдена на складе");
            if (await TxExecuteAsync(connection, tx, """
                DELETE FROM project.supply_stock
                WHERE organization_id = @org AND item_id = @id AND quantity = 0
                  AND NOT EXISTS (
                    SELECT 1 FROM project.supply_order_items l
                    JOIN project.supply_orders o ON o.id = l.order_id
                    WHERE o.organization_id = @org AND l.item_id = @id)
                """, args, ct) == 0)
                throw new ApplicationFault(409, "Можно удалить только позицию без остатка и связанных заказов.");
        }
        await HospitalAuditAsync(connection, tx, access.UserId, minimum.HasValue ? "update" : "delete",
            "supply_stock", id, requestId, minimum.HasValue ? ["min_quantity"] : ["organization_id", "item_id"], ct);
        await tx.CommitAsync(ct);
    }

    // ---------- Остатки ----------

    public async Task<SupplyItemList> SupplyItemsAsync(UserAccess access, long? organizationId, string? search,
        string? category, bool onlyDeficit, CancellationToken cancellationToken)
    {
        if (!AccessPolicies.CanReadSupplies(access))
            throw new ApplicationFault(403, "Нет доступа к остаткам снабжения");
        var normalizedCategory = string.IsNullOrWhiteSpace(category) ? null : category.Trim().ToLowerInvariant();
        if (normalizedCategory is not null && Array.IndexOf(SupplyCategories, normalizedCategory) < 0)
            throw new ApplicationFault(422, "Категория позиции: medicine или consumable");
        var query = string.IsNullOrWhiteSpace(search) ? null : search.Trim();
        if (query is { Length: > 100 }) throw new ApplicationFault(422, "Слишком длинный поисковый запрос");
        var organization = ResolveSupplyOrganization(organizationId, AccessPolicies.SupplyOrganizationIds(access));
        var parameters = new Dictionary<string, object?>
        {
            ["org"] = organization,
            ["search"] = query is null ? null : $"%{query}%",
            ["category"] = normalizedCategory,
            ["deficit_only"] = onlyDeficit
        };
        var rows = await RowsAsync(SupplyItemsSql, parameters, cancellationToken);
        return new(rows.Select(ToSupplyItemRow).ToArray());
    }

    // ---------- Заказы ----------

    public async Task<PageResult<SupplyOrderRow>> SupplyOrdersPageAsync(UserAccess access, long? organizationId,
        string? status, int page, int pageSize, CancellationToken cancellationToken)
    {
        if (!AccessPolicies.CanReadSupplies(access))
            throw new ApplicationFault(403, "Нет доступа к заказам снабжения");
        if (page < 1 || pageSize is < 1 or > 100 || (long)(page - 1) * pageSize > int.MaxValue)
            throw new ApplicationFault(400, "Некорректные параметры страницы");
        var normalizedStatus = string.IsNullOrWhiteSpace(status) ? null : status.Trim().ToLowerInvariant();
        if (normalizedStatus is not null && Array.IndexOf(SupplyOrderStatuses, normalizedStatus) < 0)
            throw new ApplicationFault(422, "Статус заказа: ordered, received или cancelled");
        var organization = ResolveSupplyOrganization(organizationId, AccessPolicies.SupplyOrganizationIds(access));
        var parameters = new Dictionary<string, object?>
        {
            ["org"] = organization,
            ["status"] = normalizedStatus,
            ["limit"] = pageSize,
            ["offset"] = (page - 1) * pageSize
        };
        const string orderSql = """
            SELECT o.id, o.supplier, o.status, o.ordered_at AS "orderedAt", o.expected_at AS "expectedAt",
                o.received_at AS "receivedAt", o.note,
                (SELECT count(*)::int FROM project.supply_order_items i WHERE i.order_id = o.id) AS "itemCount",
                (SELECT coalesce(sum(i.quantity * i.unit_price), 0)
                    FROM project.supply_order_items i WHERE i.order_id = o.id) AS total
            """;
        const string filter = """
            FROM project.supply_orders o
            WHERE o.organization_id = @org AND (@status IS NULL OR o.status = @status)
            """;
        // COUNT и страница уходят одним пакетом: один round-trip на список заказов.
        var batch = await BatchRowsAsync([
            "SELECT count(*)::bigint AS total " + filter,
            $"{orderSql} {filter} ORDER BY o.ordered_at DESC, o.id DESC LIMIT @limit OFFSET @offset"
        ], parameters, cancellationToken);
        var total = (int)(long)batch[0][0]["total"]!;
        return new(batch[1].Select(ToSupplyOrderRow).ToArray(), total, page, pageSize);
    }

    public async Task<long> CreateSupplyOrderAsync(UserAccess access, CreateSupplyOrderRequest request,
        string requestId, CancellationToken cancellationToken)
    {
        if (!AccessPolicies.CanManageSupplyOrders(access))
            throw new ApplicationFault(403,
                "Заказ снабжения оформляет администратор организации, главный врач или заместитель");
        var supplier = (request.Supplier ?? string.Empty).Trim();
        if (supplier.Length == 0) throw new ApplicationFault(422, "Укажите поставщика");
        if (supplier.Length > 200) throw new ApplicationFault(422, "Название поставщика длиннее 200 символов");
        var note = request.Note?.Trim();
        if (note is { Length: 0 }) note = null;
        if (note is { Length: > 2000 }) throw new ApplicationFault(422, "Примечание длиннее 2000 символов");
        var items = request.Items ?? [];
        if (items.Length == 0) throw new ApplicationFault(422, "Добавьте хотя бы одну позицию заказа");
        if (items.Length > 200) throw new ApplicationFault(422, "В заказе не больше 200 позиций");
        if (items.Any(item => item.Quantity <= 0))
            throw new ApplicationFault(422, "Количество позиции должно быть больше нуля");
        if (items.Any(item => item.UnitPrice < 0))
            throw new ApplicationFault(422, "Цена позиции не может быть отрицательной");
        var itemIds = items.Select(item => item.ItemId).Distinct().ToArray();
        if (itemIds.Length != items.Length)
            throw new ApplicationFault(422, "Позиции заказа не должны повторяться");
        var organization = ResolveSupplyOrganization(null, AccessPolicies.SupplyManagerOrganizationIds(access));
        var parameters = new Dictionary<string, object?>
        {
            ["org"] = organization,
            ["supplier"] = supplier,
            ["note"] = note,
            ["expected"] = request.ExpectedAt,
            ["item_ids"] = itemIds
        };
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        await SetAuditContext(connection, transaction, access, requestId, cancellationToken);
        try
        {
            var known = await TxScalarAsync(connection, transaction, """
                SELECT count(*) FROM (
                    SELECT stock.item_id FROM project.supply_stock stock
                    JOIN project.supply_items item ON item.id = stock.item_id
                    WHERE stock.organization_id = @org AND stock.item_id = ANY(@item_ids) AND item.is_active
                    ORDER BY stock.item_id FOR KEY SHARE OF stock
                ) locked
                """, parameters, cancellationToken);
            if (known != itemIds.Length)
                throw new ApplicationFault(422, "Некоторые позиции отсутствуют на складе организации");
            var orderId = await TxScalarAsync(connection, transaction, """
                INSERT INTO project.supply_orders(organization_id, supplier, status, ordered_at, expected_at, note)
                VALUES (@org, @supplier, 'ordered', CURRENT_TIMESTAMP, @expected::date, @note)
                RETURNING id
                """, parameters, cancellationToken);
            // Позиции вставляются одним пакетом: одна команда на позицию, все значения — параметры.
            await using (var batch = new NpgsqlBatch(connection, transaction))
            {
                foreach (var item in items)
                {
                    var command = new NpgsqlBatchCommand("""
                        INSERT INTO project.supply_order_items(order_id, item_id, quantity, unit_price)
                        VALUES (@order, @item, @quantity::numeric, @price::numeric)
                        """);
                    AddParameters(command, new Dictionary<string, object?>
                    {
                        ["order"] = orderId, ["item"] = item.ItemId,
                        ["quantity"] = item.Quantity.ToString(CultureInfo.InvariantCulture),
                        ["price"] = item.UnitPrice.ToString(CultureInfo.InvariantCulture)
                    });
                    batch.BatchCommands.Add(command);
                }
                await batch.ExecuteNonQueryAsync(cancellationToken);
            }
            await HospitalAuditAsync(connection, transaction, access.UserId, "insert", "supply_order", orderId,
                requestId, ["organization_id", "supplier", "items"], cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return orderId;
        }
        catch (PostgresException error)
        {
            throw HospitalWriteFault(error);
        }
    }

    // Приём заказа: статус received, received_at и приход остатка одной транзакцией.
    // Повторный приём отклоняется 409: остаток не должен увеличиться дважды.
    public async Task ReceiveSupplyOrderAsync(UserAccess access, long id, string requestId,
        CancellationToken cancellationToken)
    {
        if (!AccessPolicies.CanManageSupplyOrders(access))
            throw new ApplicationFault(403,
                "Приём заказа доступен администратору организации, главному врачу и заместителю");
        var organizations = AccessPolicies.SupplyManagerOrganizationIds(access);
        if (organizations.Length == 0)
            throw new ApplicationFault(403, "Учётная запись не привязана к организации снабжения");
        var parameters = new Dictionary<string, object?>
        {
            ["id"] = id, ["orgs"] = organizations, ["org"] = organizations[0]
        };
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        await SetAuditContext(connection, transaction, access, requestId, cancellationToken);
        try
        {
            var rows = await TxRowsAsync(connection, transaction, """
                SELECT o.id, o.organization_id AS "organizationId", o.status
                FROM project.supply_orders o
                WHERE o.id = @id AND o.organization_id = ANY(@orgs)
                FOR UPDATE OF o
                """, parameters, cancellationToken);
            if (rows.Count == 0)
                throw new ApplicationFault(404, "Заказ снабжения не найден в вашей организации");
            var status = (string)rows[0]["status"]!;
            if (status == "received") throw new ApplicationFault(409, "Заказ уже получен");
            if (status == "cancelled") throw new ApplicationFault(409, "Отменённый заказ нельзя получить");
            parameters["org"] = (long)rows[0]["organizationId"]!;
            await using (var batch = new NpgsqlBatch(connection, transaction))
            {
                var update = new NpgsqlBatchCommand("""
                    UPDATE project.supply_orders SET status = 'received', received_at = CURRENT_TIMESTAMP
                    WHERE id = @id AND status = 'ordered'
                    """);
                AddParameters(update, parameters);
                batch.BatchCommands.Add(update);
                // Остаток приходит прибавлением к существующей строке; неснижаемый минимум
                // при первом появлении позиции остаётся нулевым до настройки.
                var stock = new NpgsqlBatchCommand("""
                    INSERT INTO project.supply_stock(organization_id, item_id, quantity, min_quantity, updated_at)
                    SELECT @org, item.item_id, item.quantity, 0, CURRENT_TIMESTAMP
                    FROM project.supply_order_items item
                    WHERE item.order_id = @id
                    ON CONFLICT (organization_id, item_id) DO UPDATE
                    SET quantity = supply_stock.quantity + EXCLUDED.quantity,
                        updated_at = CURRENT_TIMESTAMP
                    """);
                AddParameters(stock, parameters);
                batch.BatchCommands.Add(stock);
                await batch.ExecuteNonQueryAsync(cancellationToken);
            }
            await HospitalAuditAsync(connection, transaction, access.UserId, "receive", "supply_order", id, requestId,
                ["status", "received_at", "supply_stock"], cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (PostgresException error)
        {
            throw HospitalWriteFault(error);
        }
    }
}
