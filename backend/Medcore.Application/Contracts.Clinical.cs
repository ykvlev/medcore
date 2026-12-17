namespace Medcore.Application;

public sealed record ClinicalParticipant(long DoctorId, long SpecialtyId, string Role);
public sealed record ClinicalRequest(long CaseId, string Kind, string Content, long? CorrectsEntryId = null,
    DateOnly? StartedOn = null, DateOnly? EndedOn = null, long[]? DoctorIds = null,
    ClinicalParticipant[]? Participants = null);
