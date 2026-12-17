namespace Medcore.Application;

public sealed record LabSetupRequest(string Name, string Address, long OrganizationId, long ProfileId,
    string ContractNumber, DateOnly ValidFrom, DateOnly ValidUntil);
