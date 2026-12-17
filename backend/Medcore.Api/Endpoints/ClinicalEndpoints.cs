using Medcore.Application;
using Medcore.Infrastructure;

namespace Medcore.Api;

public static class ClinicalEndpoints
{
    public static void MapClinicalEndpoints(this IEndpointRouteBuilder api)
    {
        api.MapGet("/patients/{id:long}/clinical", async (long id, long caseId, HttpContext context,
            MedcoreStore store, CancellationToken ct) => Results.Ok(await store.ClinicalAsync(
                Access(context), id, caseId, context.TraceIdentifier, ct)));
        api.MapPost("/patients/{id:long}/clinical", async (long id, ClinicalRequest request, HttpContext context,
            MedcoreStore store, CancellationToken ct) => Results.Ok(new {
                id = await store.AddClinicalAsync(Access(context), id, request, context.TraceIdentifier, ct)
            }));
    }

    private static UserAccess Access(HttpContext context) =>
        (UserAccess)context.Items[SessionAuthenticationHandler.AccessItem]!;
}
