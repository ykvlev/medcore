using Medcore.Application;
using Npgsql;

namespace Medcore.Infrastructure;

public sealed partial class MedcoreStore
{
    private static Dictionary<string, object?> ClinicalParameters(UserAccess access, long patientId, long caseId)
    {
        if (!access.HasRole("doctor") || !access.EmployeeId.HasValue)
            throw new ApplicationFault(403, "Лечебные записи доступны врачу, участвующему в лечении");
        var parameters = AccessParameters(access);
        parameters["patient"] = patientId;
        parameters["cid"] = caseId;
        return parameters;
    }

    private static string ClinicalScope => """
        SELECT c.id, c.organization_id, (c.status='open' AND c.opened_at<=now() AND p.is_active) AS writable
        FROM project.medical_cases c JOIN project.patients p ON p.id=c.patient_id
        WHERE c.id=@cid AND c.patient_id=@patient AND (
        """ + CareCaseSql + ") AND (" + CurrentDoctorPatientSql + ")";

    private const string ClinicalTeam = """
        SELECT e.id, concat_ws(' ',e.last_name,e.first_name,e.middle_name) AS name,
            s.id AS "specialtyId",s.name AS specialty,s.code AS "specialtyCode",s.allows_surgery AS "allowsSurgery"
        FROM project.employees e
        JOIN project.doctor_specialties ds ON ds.doctor_id=e.id
        JOIN project.specialties s ON s.id=ds.specialty_id
        WHERE e.is_active AND ds.certified_on<=CURRENT_DATE AND (ds.valid_until IS NULL OR ds.valid_until>=CURRENT_DATE)
        AND (EXISTS (SELECT FROM project.employments em WHERE em.employee_id=e.id AND em.organization_id=scope.organization_id
                AND em.started_on<=CURRENT_DATE AND (em.ended_on IS NULL OR em.ended_on>CURRENT_DATE))
          OR EXISTS (SELECT FROM project.consultation_assignments ca WHERE ca.doctor_id=e.id AND ca.organization_id=scope.organization_id
                AND ca.started_on<=CURRENT_DATE AND (ca.ended_on IS NULL OR ca.ended_on>CURRENT_DATE)))
        """;

    private const string ClinicalHistory = """
        SELECT h.id,h.kind,h.at,h.content,coalesce(h.team,concat_ws(' ',e.last_name,e.first_name,e.middle_name)) AS author,
            coalesce(h.correctable AND h.doctor_id=@employee AND scope.writable,false) AS "canCorrect"
        FROM scope JOIN LATERAL (
          SELECT m.id,m.entry_type AS kind,m.recorded_at AS at,
            concat(CASE WHEN m.corrects_entry_id IS NOT NULL THEN 'Исправление записи №' || m.corrects_entry_id || '. ' END,m.content) AS content,
            m.doctor_id,NULL::text AS team,
            NOT EXISTS (SELECT FROM project.medical_record_entries x WHERE x.corrects_entry_id=m.id) AS correctable
          FROM project.medical_record_entries m WHERE m.case_id=scope.id
          UNION ALL
          SELECT d.id,'diagnosis',d.recorded_at,concat_ws(' — ',dx.code,dx.name,d.note),d.doctor_id,NULL,false
          FROM project.case_diagnoses d JOIN project.diagnoses dx ON dx.id=d.diagnosis_id WHERE d.case_id=scope.id
          UNION ALL
          SELECT p.id,'prescription',p.prescribed_at,
            concat(p.description,' · с ',to_char(p.started_on,'DD.MM.YYYY'),
              ' по ' || to_char(p.ended_on,'DD.MM.YYYY'),CASE p.status WHEN 'cancelled' THEN ' · отменено' WHEN 'completed' THEN ' · завершено' END),
            p.doctor_id,NULL,false FROM project.prescriptions p WHERE p.case_id=scope.id
          UNION ALL
          SELECT a.id,'appointment',coalesce(a.completed_at,a.scheduled_at),
            concat_ws(' · ',a.reason,CASE a.status WHEN 'scheduled' THEN 'Запланирован' WHEN 'completed' THEN 'Проведён'
                WHEN 'cancelled' THEN 'Отменён' ELSE 'Неявка' END),NULL,
            (SELECT string_agg(concat_ws(' ',d.last_name,d.first_name,d.middle_name),', ' ORDER BY d.id)
             FROM project.appointment_doctors ad JOIN project.employees d ON d.id=ad.doctor_id WHERE ad.appointment_id=a.id),false
          FROM project.appointments a WHERE a.case_id=scope.id
          UNION ALL
          SELECT s.id,'surgery',s.started_at,s.name,NULL,
            (SELECT string_agg(concat_ws(' ',d.last_name,d.first_name,d.middle_name,CASE sp.participation_role
                WHEN 'lead' THEN '(ведущий)' WHEN 'assistant' THEN '(ассистент)' ELSE '(анестезиолог)' END),', ' ORDER BY d.id)
             FROM project.surgery_participants sp JOIN project.employees d ON d.id=sp.doctor_id WHERE sp.surgery_id=s.id),false
          FROM project.surgeries s WHERE s.case_id=scope.id
        ) h ON true LEFT JOIN project.employees e ON e.id=h.doctor_id ORDER BY h.at DESC,h.id DESC
        """;

    public async Task<object> ClinicalAsync(UserAccess access, long patientId, long caseId, string requestId, CancellationToken ct)
    {
        var parameters = ClinicalParameters(access, patientId, caseId);
        var scope = $"WITH scope AS ({ClinicalScope}) ";
        var rows = await BatchRowsAsync([
            scope + "SELECT writable FROM scope",
            scope + $"SELECT t.* FROM scope CROSS JOIN LATERAL ({ClinicalTeam}) t WHERE scope.writable ORDER BY t.name,t.specialty",
            scope + ClinicalHistory
        ], parameters, ct);
        if (rows[0].Count != 1) throw new ApplicationFault(404, "Случай лечения недоступен");
        await AuditAsync(access.UserId,"read","medical_cases",caseId,"success",requestId,ct);
        return new { canWrite = (bool)rows[0][0]["writable"]!, doctorId = access.EmployeeId, doctors = rows[1], events = rows[2] };
    }

    public async Task<long> AddClinicalAsync(UserAccess access, long patientId, ClinicalRequest request,
        string requestId, CancellationToken ct)
    {
        var args = ClinicalParameters(access, patientId, request.CaseId);
        var doctor = access.EmployeeId!.Value;
        if (string.IsNullOrWhiteSpace(request.Content) || request.Content.Length > 2000)
            throw new ApplicationFault(400, "Введите текст длиной до 2000 символов");
        args["content"] = request.Content.Trim();
        args["kind"] = request.Kind;
        await using var conn = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
        async Task<object?> Scalar(string sql)
        {
            await using var cmd = new NpgsqlCommand(sql,conn,tx);
            AddParameters(cmd,args);
            return await cmd.ExecuteScalarAsync(ct);
        }
        await SetAuditContext(conn,tx,access,requestId,ct);
        // Тот же порядок блокировок, что в миграции 002. Повторное исправление
        // проверяется после ожидания конкурирующей транзакции.
        await Scalar("SELECT pg_advisory_xact_lock(1296389187, 1)");
        var writable = await Scalar("SELECT writable FROM (" + ClinicalScope + " FOR UPDATE OF c,p) AS scope");
        if (writable is null) throw new ApplicationFault(404,"Случай лечения недоступен");
        if (writable is not true)
            throw new ApplicationFault(409,"Записи разрешены только для активного пациента и открытого случая");
        long id;
        switch (request.Kind)
        {
            case "examination": case "progress": case "discharge": case "correction":
                if ((request.Kind == "correction") != request.CorrectsEntryId.HasValue)
                    throw new ApplicationFault(400,"Укажите исходную запись только для исправления");
                args["previous"] = request.CorrectsEntryId ?? 0L;
                if (request.Kind == "correction" && await Scalar("""
                    SELECT 1 FROM project.medical_record_entries m
                    WHERE m.id=@previous AND m.case_id=@cid AND m.doctor_id=@employee
                      AND NOT EXISTS (SELECT FROM project.medical_record_entries x WHERE x.corrects_entry_id=m.id)
                    """) is null) throw new ApplicationFault(409,"Выберите последнюю версию собственной записи этого случая");
                id = (long)(await Scalar("""
                    INSERT INTO project.medical_record_entries(case_id,doctor_id,entry_type,content,corrects_entry_id)
                    VALUES (@cid,@employee,@kind,@content,nullif(@previous,0)) RETURNING id
                    """))!;
                break;
            case "prescription":
                if (request.StartedOn is null || request.EndedOn < request.StartedOn)
                    throw new ApplicationFault(400,"Проверьте даты назначения");
                args["start"] = request.StartedOn;
                args["end"] = request.EndedOn;
                id = (long)(await Scalar("""
                    INSERT INTO project.prescriptions(case_id,doctor_id,description,started_on,ended_on)
                    VALUES(@cid,@employee,@content,@start,CAST(@end AS date)) RETURNING id
                    """))!;
                break;
            case "appointment": case "surgery":
                var surgery = request.Kind == "surgery";
                ClinicalParticipant[] team = surgery ? request.Participants ?? [] : [];
                if (surgery && (team.Length is 0 or > 12 || team.Any(p => p is null || p.Role is not ("lead" or "assistant" or "anesthetist"))
                    || team.Count(p => p.Role=="lead")!=1 || !team.Any(p => p.DoctorId==doctor)))
                    throw new ApplicationFault(400,"Нужны один ведущий врач и ваше участие в операции");
                var ids = surgery ? team.Select(p=>p.DoctorId).ToArray() : (request.DoctorIds ?? []).Where(idValue => idValue != doctor).Prepend(doctor).ToArray();
                if (ids.Length>12 || ids.Distinct().Count()!=ids.Length)
                    throw new ApplicationFault(400,"Допускается до 12 разных участников");
                args["ids"] = ids;
                args["specialties"] = team.Select(p=>p.SpecialtyId).ToArray();
                args["anesthetists"] = team.Where(p=>p.Role=="anesthetist").Select(p=>p.DoctorId).ToArray();
                args["leads"] = team.Where(p=>p.Role=="lead").Select(p=>p.DoctorId).ToArray();
                var eligible = $"WITH scope AS ({ClinicalScope}), team AS (SELECT t.* FROM scope CROSS JOIN LATERAL ({ClinicalTeam}) t) ";
                var check = surgery ? """
                    SELECT count(*) FROM unnest(@ids,@specialties) AS p(id,sid)
                    JOIN team t ON t.id=p.id AND t."specialtyId"=p.sid
                    WHERE CASE WHEN p.id=ANY(@anesthetists) THEN t."specialtyCode"='anesthesiologist' ELSE t."allowsSurgery" END
                    """ : "SELECT count(DISTINCT id) FROM team WHERE id=ANY(@ids)";
                if ((long)(await Scalar(eligible+check))! != ids.Length)
                    throw new ApplicationFault(400,"Проверьте место работы и действующий допуск каждого участника");
                id = (long)(await Scalar(surgery ? """
                    INSERT INTO project.surgeries(case_id,name,started_at) VALUES(@cid,@content,now()) RETURNING id
                    """ : """
                    INSERT INTO project.appointments(case_id,reason,scheduled_at,status,completed_at)
                    VALUES(@cid,@content,now(),'completed',now()) RETURNING id
                    """))!;
                args["eventid"] = id;
                await Scalar(surgery ? """
                    INSERT INTO project.surgery_participants(surgery_id,doctor_id,specialty_id,participation_role)
                    SELECT @eventid,id,sid,CASE WHEN id=ANY(@leads) THEN 'lead' WHEN id=ANY(@anesthetists) THEN 'anesthetist' ELSE 'assistant' END
                    FROM unnest(@ids,@specialties) AS p(id,sid)
                    """ : """
                    INSERT INTO project.appointment_doctors(appointment_id,doctor_id) SELECT @eventid,unnest(@ids)
                    """);
                break;
            default: throw new ApplicationFault(400,"Неизвестный тип события");
        }
        args["eventid"] = id;
        args["actor"] = access.UserId;
        args["request"] = requestId;
        await Scalar("""
            INSERT INTO project.audit_logs(actor_user_id,action,entity_type,entity_id,request_id,outcome)
            VALUES(@actor,'create',@kind,@eventid,@request,'success')
            """);
        await tx.CommitAsync(ct);
        return id;
    }
}
