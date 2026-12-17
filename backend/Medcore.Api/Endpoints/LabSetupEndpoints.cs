using Medcore.Application;
using Medcore.Infrastructure;

namespace Medcore.Api;

public static class LabSetupEndpoints
{
    public static void MapLabSetupEndpoints(this IEndpointRouteBuilder api)
    {
        api.MapGet("/laboratory-setup", async (HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
            Results.Ok(await store.LabSetupAsync(Access(ctx),ct)));
        api.MapPost("/laboratories", async (LabSetupRequest request, HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
            Results.Ok(new { id = await store.CreateLabAsync(Access(ctx),request,ctx.TraceIdentifier,ct) }));
    }

    private static UserAccess Access(HttpContext context) =>
        (UserAccess)context.Items[SessionAuthenticationHandler.AccessItem]!;
}
