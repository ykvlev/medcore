using Medcore.Application;
using Medcore.Infrastructure;

namespace Medcore.Api;

public sealed record ConditionRequest(decimal Coefficient, int Days, string? Revision);

public static class ConditionsEndpoints
{
    public static void MapSpecialtyConditions(this IEndpointRouteBuilder api)
    {
        static UserAccess User(HttpContext ctx) => (UserAccess)ctx.Items[SessionAuthenticationHandler.AccessItem]!;
        api.MapGet("/specialty-conditions", async (HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
            Results.Ok(await store.SpecialtyConditionsAsync(User(ctx), ct)));
        api.MapPut("/specialty-conditions/{id:long}", async (long id, ConditionRequest body, HttpContext ctx,
            MedcoreStore store, CancellationToken ct) =>
        {
            await store.SaveConditionAsync(User(ctx), id, body.Coefficient, body.Days, body.Revision, ctx.TraceIdentifier, ct);
            return Results.NoContent();
        });
    }
}
