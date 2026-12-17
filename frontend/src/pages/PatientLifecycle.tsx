import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import { date, fullName } from '../format';
import type { Patient, Organization, ItemList } from '../types';
import { Button, Dialog, ErrorState, Loading, useToast } from '../components/ui';

interface Draft {id:number; name:string; birthDate:string; version:number}

function useTransition(close:()=>void) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({url,remove}:{url:string; remove?:boolean; message:string}) =>
      api<void>(url, {method:remove ? 'DELETE' : 'POST'}),
    onSuccess: (_, {message}) => {
      for (const key of ['patient-drafts','patients','patient','dashboard','patient-lookup']) {
        void client.invalidateQueries({queryKey:[key]});
      }
      toast(message);
      close();
    },
  });
}

export function DraftList() {
  const [open,setOpen] = useState(false);
  const [choice,setChoice] = useState<{draft:Draft; remove:boolean}>();
  const [clinic,setClinic] = useState('');
  const drafts = useQuery({queryKey:['patient-drafts'],enabled:open,
    queryFn:()=>api<ItemList<Draft>>('/patients/drafts')});
  const orgs = useQuery({queryKey:['organizations'],enabled:open,
    queryFn:()=>api<ItemList<Organization>>('/organizations')});
  const clinics = orgs.data?.items.filter(o => o.isActive && o.organizationType === 'polyclinic') ?? [];
  const mutation = useTransition(()=>setChoice(undefined));
  function submit(){
    if (!choice) return;
    const {draft,remove} = choice;
    mutation.mutate({
      url:`/patients/drafts/${draft.id}${remove ? '' : '/activate'}?version=${draft.version}${remove ? '' : '&polyclinicId='+clinic}`,
      remove, message:remove ? 'Черновик удалён' : 'Пациент зарегистрирован',
    });
  }
  return <>
    <Button variant="secondary" onClick={()=>{setOpen(true);setChoice(undefined)}}>Мои черновики</Button>
    {open && <Dialog open busy={mutation.isPending} title={choice ? choice.remove ? 'Удалить черновик?' : 'Завершить регистрацию' : 'Мои черновики'}
      onClose={()=>setOpen(false)}>
      <div className="patient-form">
        {choice ? <>
          <p>{choice.draft.name} · {date(choice.draft.birthDate)}</p>
          {choice.remove ? <p>Восстановить этот черновик будет нельзя.</p> :
            orgs.isError ? <ErrorState error={orgs.error} retry={()=>void orgs.refetch()}/> :
            <label className="field">Поликлиника прикрепления
              <select value={clinic} onChange={e=>setClinic(e.target.value)} disabled={mutation.isPending}>
                <option value="">{orgs.isPending ? 'Загрузка…' : 'Выберите поликлинику'}</option>
                {clinics.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>}
          {mutation.isError && <p className="form-error" role="alert">{errorMessage(mutation.error)}</p>}
          <div className="dialog-actions">
            <Button variant="secondary" disabled={mutation.isPending} onClick={()=>setChoice(undefined)}>Назад</Button>
            <Button disabled={mutation.isPending || (!choice.remove && !clinic)} onClick={submit}>{choice.remove ? 'Удалить' : 'Зарегистрировать'}</Button>
          </div>
        </> : drafts.isPending ? <Loading label="Загружаем черновики"/> :
          drafts.isError ? <ErrorState error={drafts.error} retry={()=>void drafts.refetch()}/> :
          !drafts.data.items.length ? <p>У вас нет незавершённых регистраций.</p> :
          drafts.data.items.map(draft=><article key={draft.id}>
            <p>№ {draft.id} · {draft.name} · {date(draft.birthDate)}</p>
            <div className="dialog-actions">
              <Button variant="ghost" onClick={()=>{mutation.reset();setChoice({draft,remove:true})}}>Удалить</Button>
              <Button variant="secondary" onClick={()=>{mutation.reset();setClinic('');setChoice({draft,remove:false})}}>Продолжить</Button>
            </div>
          </article>)}
      </div>
    </Dialog>}
  </>;
}

export function ArchivePatient({patient}:{patient:Patient}) {
  const [open,setOpen] = useState(false);
  const mutation = useTransition(()=>setOpen(false));
  return <>
    <Button variant="secondary" disabled={mutation.isPending} onClick={()=>{mutation.reset();setOpen(true)}}>В архив</Button>
    {open && <Dialog open title="Архивировать карточку?" busy={mutation.isPending} onClose={()=>setOpen(false)}>
      <div className="patient-form">
        <p>{fullName(patient)} · {date(patient.birthDate)}</p>
        <p>История сохранится. Изменять контакты будет нельзя. Завершите все открытые случаи лечения, записи и перевозки до архивации.</p>
        {mutation.isError && <p role="alert" className="form-error">{errorMessage(mutation.error)}</p>}
        <div className="dialog-actions">
          <Button variant="secondary" disabled={mutation.isPending} onClick={()=>setOpen(false)}>Отмена</Button>
          <Button disabled={mutation.isPending} onClick={()=>mutation.mutate({
            url:`/patients/${patient.id}/archive?version=${patient.version}`,message:'Карточка перенесена в архив',
          })}>Архивировать</Button>
        </div>
      </div>
    </Dialog>}
  </>;
}
