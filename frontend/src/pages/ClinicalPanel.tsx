import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ClipboardPlus, Plus, X } from 'lucide-react';
import { api, errorMessage } from '../api';
import { date } from '../format';
import type { PatientCase } from '../types';
import { Button, ErrorState, Loading, Panel, PanelHeading, useToast } from '../components/ui';
import { MedcoreDialog } from '../components/MedcoreDialog';
import './ClinicalPanel.css';

const titles = {
  appointment: 'Приём', examination: 'Осмотр', progress: 'Дневник лечения',
  discharge: 'Выписной эпикриз', prescription: 'Назначение', surgery: 'Операция',
  correction: 'Исправление', diagnosis: 'Диагноз',
};
type Kind = Exclude<keyof typeof titles, 'diagnosis'>;
type Entry = { id: number; kind: keyof typeof titles; at: string; content: string; author: string; canCorrect: boolean };
type Doctor = { id: number; name: string; specialtyId: number; specialtyCode: string; specialty: string; allowsSurgery: boolean };
type Chart = { doctorId: number | null; doctors: Doctor[]; events: Entry[]; canWrite: boolean };
const actions: Kind[] = ['appointment', 'examination', 'progress', 'prescription', 'surgery', 'discharge'];
const roles = { lead: 'Хирург', assistant: 'Ассистент', anesthetist: 'Анестезиолог' };
type Member = { doctorId: number; specialtyId: number; role: keyof typeof roles };
type FormChoice = { kind: Kind; original?: Entry };

export function ClinicalPanel({patientId}: {patientId: number}) {
  const [open, setOpen] = useState(false);
  const [selected, select] = useState<number>();
  const cases = useQuery({
    queryKey: ['patient-cases', patientId],
    queryFn: ({signal}) => api<{items: PatientCase[]}>(`/patients/${patientId}/cases`, {signal}),
    enabled: open, staleTime: 30_000, retry: false,
  });
  const options = cases.data?.items ?? [];
  const current = options.find(c => c.id === selected) ?? options[0];
  return <Panel className="clinical-panel">
    <PanelHeading title="Рабочее место врача" subtitle="Приёмы, записи, назначения и операции по случаю лечения"
      trailing={<Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ClipboardPlus size={17}/>{open ? 'Свернуть' : 'Открыть'}<ChevronDown size={15}/>
      </Button>} />
    {open && (cases.isPending ? <Loading label="Загружаем случаи лечения"/> :
      cases.isError ? <ErrorState error={cases.error} retry={() => void cases.refetch()}/> :
      !current ? <p>Нет случаев лечения, доступных этому врачу.</p> :
      <>
        <label className="field">Случай лечения
          <select value={current.id} onChange={e => select(Number(e.target.value))}>
            {options.map(c => <option key={c.id} value={c.id}>№ {c.id} · {date(c.openedAt)} · {c.organizationName} · {c.status === 'open' ? 'Открыт' : 'Закрыт'}</option>)}
          </select>
        </label>
        <CaseChart key={current.id} patientId={patientId} caseId={current.id}/>
      </>)}
  </Panel>;
}

type ChartProps = { patientId: number; caseId: number };
function CaseChart({patientId,caseId}: ChartProps) {
  const [form, setForm] = useState<FormChoice>();
  const query = useQuery({
    queryKey: ['clinical', patientId, caseId],
    queryFn: ({signal}) => api<Chart>(`/patients/${patientId}/clinical?caseId=${caseId}`, {signal}),
    retry: false, staleTime: 15_000,
  });
  if (query.isPending) return <Loading label="Загружаем записи врача"/>;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()}/>;
  const chart = query.data;
  return <>
    {chart.canWrite ? <div className="clinical-actions">{actions.map(kind =>
      <Button key={kind} variant="secondary" onClick={() => setForm({kind})}><Plus size={15}/>{titles[kind]}</Button>)}</div>
      : <p>Случай доступен только для чтения.</p>}
    {!chart.events.length && <p>В этом случае пока нет записей.</p>}
    <div className="clinical-list">{chart.events.map(e =>
      <article key={e.kind + e.id}>
        <div><strong>{titles[e.kind] ?? e.kind}</strong><time dateTime={e.at}>{date(e.at,true)}</time>{e.author}</div>
        <p>{e.content}</p>
        {chart.canWrite && e.canCorrect && <Button variant="ghost" onClick={() => setForm({kind:'correction', original:e})}>Исправить запись</Button>}
      </article>)}</div>
    {form && chart.canWrite && <EntryForm {...form} {...{patientId,caseId,chart}} close={() => setForm(undefined)}/>}
  </>;
}

function EntryForm({kind, original, patientId, caseId, chart, close}: FormChoice & ChartProps & {chart: Chart; close: () => void}) {
  const toast = useToast();
  const client = useQueryClient();
  const [content, setContent] = useState(original?.content.replace(/^Исправление записи №\d+\. /, '') ?? '');
  const [startedOn, start] = useState('');
  const [endedOn, end] = useState('');
  const [team, setTeam] = useState<Member[]>([]);
  const surgery = kind === 'surgery';
  const visit = kind === 'appointment';
  const lead = team.some(m => m.role === 'lead');
  const [role, setRole] = useState<Member['role']>('lead');
  const available = chart.doctors.filter(d => !team.some(m => m.doctorId === d.id) && (visit
    ? d.id !== chart.doctorId
    : role === 'anesthetist' ? d.specialtyCode === 'anesthesiologist' : d.allowsSurgery));
  const ready = !surgery || (lead && team.some(m => m.doctorId === chart.doctorId));
  const save = useMutation({
    mutationFn: () => api<{id:number}>(`/patients/${patientId}/clinical`, {
      method: 'POST', body: JSON.stringify({caseId, kind, content:content.trim(),
        correctsEntryId: original?.id,
        ...(kind === 'prescription' && {startedOn, endedOn:endedOn || null}),
        ...(visit && {doctorIds:team.map(m => m.doctorId)}),
        ...(surgery && {participants:team}),
      }),
    }),
    onSuccess: () => {
      for (const queryKey of [['clinical',patientId,caseId], ['patient',String(patientId)], ['patients'], ['dashboard'], ['reports']]) {
        void client.invalidateQueries({queryKey});
      }
      toast('Запись сохранена в истории лечения');
      close();
    },
  });
  return <MedcoreDialog open title={titles[kind]} eyebrow={`Карта № ${patientId} · Случай № ${caseId}`} busy={save.isPending} onClose={close}>
    <form className="patient-form clinical-form" onSubmit={e => {
      e.preventDefault();
      if (!save.isPending && ready && content.trim()) save.mutate();
    }}>
      <fieldset disabled={save.isPending}>
        {original && <p className="field-hint">Исходная запись от {date(original.at,true)} останется в истории.</p>}
        <label className="field">{surgery ? 'Название операции' : visit ? 'Итоги приёма' : kind === 'prescription' ? 'Что назначено' : 'Текст записи'}
          <textarea rows={surgery ? 2 : 5} required maxLength={2000} value={content} onChange={e => setContent(e.target.value)}/>
        </label>
        {kind === 'prescription' && <>
          <label className="field">Дата начала<input type="date" required value={startedOn} onChange={e => start(e.target.value)}/></label>
          <label className="field">Дата окончания, если известна<input type="date" min={startedOn} value={endedOn} onChange={e => end(e.target.value)}/></label>
        </>}
        {(surgery || visit) && <>
          <p className="field-hint">{visit ? 'Вы участвуете в приёме. Можно добавить до 11 коллег.' : 'Добавьте себя в бригаду и укажите одного ведущего хирурга.'}</p>
          {team.map(m => <div className="clinical-member" key={m.doctorId}>
            {chart.doctors.find(d => d.id === m.doctorId)?.name} {surgery && ' · ' + roles[m.role]}
            <Button variant="ghost" type="button" aria-label="Убрать участника" onClick={() => setTeam(team.filter(item => item !== m))}><X size={16}/></Button>
          </div>)}
          {surgery && <label className="field">Роль в бригаде
            <select value={role} onChange={e => setRole(e.target.value as Member['role'])}>
              <option value="lead" disabled={lead}>Ведущий хирург</option>
              <option value="assistant">Ассистент</option>
              <option value="anesthetist">Анестезиолог</option>
            </select>
          </label>}
          {(team.length < (visit ? 11 : 12)) && <label className="field">Добавить участника
            <select value="" disabled={!available.length} onChange={e => {
              const d = available[Number(e.target.value)];
              setTeam([...team,{doctorId:d.id,specialtyId:d.specialtyId,role}]);
              if (role === 'lead') setRole('assistant');
            }}>
              <option value="" disabled>{available.length ? 'Выберите врача' : 'Нет доступных специалистов'}</option>
              {available.map((d,i) => <option key={d.id + ':' + d.specialtyId} value={i}>{d.name}{d.id === chart.doctorId ? ' (вы)' : ''} · {d.specialty}</option>)}
            </select>
          </label>}
        </>}
      </fieldset>
      {save.isError && <div role="alert" className="form-error">{errorMessage(save.error)}</div>}
      <div className="dialog-actions">
        <Button variant="secondary" type="button" disabled={save.isPending} onClick={close}>Отмена</Button>
        <Button type="submit" disabled={save.isPending || !ready || !content.trim()}>{save.isPending ? 'Сохранение…' : 'Сохранить'}</Button>
      </div>
    </form>
  </MedcoreDialog>;
}
