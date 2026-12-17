import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { MedcoreDialog } from '../components/MedcoreDialog';
import { Button, ErrorState, Loading, useToast } from '../components/ui';

type Option = {id: number; name: string};
type Options = {organizations: Option[]; profiles: Option[]};

export function LabSetup() {
  const { user } = useAuth();
  const [open,setOpen] = useState(false);
  const [from,setFrom] = useState('');
  const allowed = user?.roles.includes('organization_admin');
  const toast = useToast();
  const client = useQueryClient();
  const options = useQuery({
    queryKey: ['laboratory-setup',user?.id], enabled: open && !!allowed,
    queryFn: () => api<Options>('/laboratory-setup'),
  });
  const create = useMutation({
    mutationFn: (form: FormData) => api('/laboratories',{method:'POST',body:JSON.stringify({
      ...Object.fromEntries(form), organizationId:Number(form.get('organizationId')), profileId:Number(form.get('profileId'))
    })}),
    onSuccess: () => {
      void client.invalidateQueries({queryKey:['laboratories']});
      void client.invalidateQueries({queryKey:['dictionaries']});
      toast('Лаборатория и договор сохранены');
      setOpen(false);
    },
  });
  if (!allowed) return null;
  return <div>
    <Button onClick={() => {create.reset();setFrom('');setOpen(true);}}><Plus size={16}/>Добавить лабораторию</Button>
    {open && <MedcoreDialog open title="Новая лаборатория" eyebrow="Диагностика / Договор"
        onClose={() => setOpen(false)} busy={create.isPending}>
      {options.isPending ? <Loading label="Загружаем учреждения и профили"/> :
        options.isError ? <ErrorState error={options.error} retry={() => void options.refetch()}/> :
        !options.data.organizations.length || !options.data.profiles.length ? <p>Нет доступных учреждений или профилей.</p> :
        <form className="lab-form" onSubmit={event => {
          event.preventDefault();
          if (!create.isPending) create.mutate(new FormData(event.currentTarget));
        }}>
          <fieldset disabled={create.isPending}>
            <div className="form-grid">
              <label className="field field-wide">Название<input name="name" required maxLength={200}/></label>
              <label className="field field-wide">Адрес<input name="address" required maxLength={300}/></label>
              <label className="field field-wide">Профиль<select required name="profileId" defaultValue="">
                <option value="">Выберите профиль</option>
                {options.data.profiles.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
              </select></label>
              <label className="field field-wide">Учреждение<select required name="organizationId">
                {options.data.organizations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
              </select></label>
              <label className="field field-wide">Номер договора<input name="contractNumber" required maxLength={80}/></label>
              <label className="field">Начало договора<input type="date" name="validFrom" required value={from} onChange={e=>setFrom(e.target.value)}/></label>
              <label className="field">Окончание договора<input type="date" name="validUntil" required min={from}/></label>
            </div>
            {create.isError && <p role="alert">{errorMessage(create.error)}</p>}
            <Button type="submit" disabled={create.isPending}>{create.isPending?'Сохраняем…':'Добавить лабораторию и договор'}</Button>
          </fieldset>
        </form>}
    </MedcoreDialog>}
  </div>;
}
