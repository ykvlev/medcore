using Medcore.Application;
using Medcore.Infrastructure;

namespace Medcore.Api;

public static class PatientLifecycleEndpoints
{
    private static UserAccess Actor(HttpContext context) =>
        (UserAccess)context.Items[SessionAuthenticationHandler.AccessItem]!;

    public static void MapPatientLifecycleEndpoints(this IEndpointRouteBuilder api)
    {
        api.MapGet("/patients/drafts", async (HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
            Results.Ok(await store.OwnDraftsAsync(Actor(ctx), ct)));
        api.MapPost("/patients/drafts", async (RegisterPatientRequest request, HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
        {
            var errors = RequestValidation.Errors(request);
            if (errors.Count > 0) return Results.ValidationProblem(errors, title: "Проверьте данные пациента");
            var id = await store.RegisterPatientAsync(Actor(ctx), request, ctx.TraceIdentifier, ct, draft: true);
            return Results.Ok(new { id });
        });
        api.MapPost("/patients/{id:long}/archive", async (long id, int version, HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
        {
            await store.ChangePatientStateAsync(Actor(ctx), id, version, true, null, ctx.TraceIdentifier, ct);
            return Results.NoContent();
        });
        api.MapPost("/patients/drafts/{id:long}/activate", async (long id, int version, long polyclinicId, HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
        {
            await store.ChangePatientStateAsync(Actor(ctx), id, version, false, polyclinicId, ctx.TraceIdentifier, ct);
            return Results.NoContent();
        });
        api.MapDelete("/patients/drafts/{id:long}", async (long id, int version, HttpContext ctx, MedcoreStore store, CancellationToken ct) =>
        {
            await store.ChangePatientStateAsync(Actor(ctx), id, version, false, null, ctx.TraceIdentifier, ct);
            return Results.NoContent();
        });
    }
}
