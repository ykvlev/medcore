using System.Text.Json;
using System.Text.Json.Serialization;

namespace Medcore.Api;

// Display aliases for the generated fixtures. Leave stored values and incoming requests intact.
internal sealed class DisplayNames : JsonConverter<string>
{
    public override string? Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetString();
    public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) =>
        writer.WriteStringValue(Format(value));
    public override void WriteAsPropertyName(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WritePropertyName(value);
    public override string ReadAsPropertyName(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => reader.GetString()!;

    public static string Format(string value)
    {
        if (!value.Contains("учебн", StringComparison.OrdinalIgnoreCase)) return value;
        return value
            .Replace("Учебная городская больница №", "Городская больница №")
            .Replace("Учебная поликлиника №", "Городская поликлиника №")
            .Replace("Учебная лаборатория №", "Лаборатория №")
            .Replace("Учебное отделение №", "Отделение №")
            .Replace("Учебный город, ", "")
            .Replace("Учебное исследование — ", "")
            .Replace("Учебный диапазон", "Диапазон")
            .Replace("Учебная операция №", "Операция №")
            .Replace("Учебная выписка;", "Выписка;")
            .Replace("Учебное назначение:", "Назначение:")
            .Replace("Учебная квалификационная категория", "Квалификационная категория")
            .Replace("Учебные параметры MEDCORE", "Параметры MEDCORE")
            .Replace("Медснабжение — учебный поставщик", "Медснабжение")
            .Replace("Расходные материалы (учебный пример)", "Расходные материалы")
            .Replace("Учебный пример доставки на обследование", "Доставка на обследование")
            .Replace("Учебный заказ", "Заказ расходных материалов")
            .Replace("Учебная поставка", "Поставка")
            .Replace("Учебная фармкомпания", "Фармснаб")
            .Replace("Учебная закупка", "Закупка")
            .Replace("Учебный договор поставки", "Договор поставки");
    }
}
