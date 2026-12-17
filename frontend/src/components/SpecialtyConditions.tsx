import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Button, Dialog, ErrorState, Loading, useToast } from './ui';

type Condition = { id: number; name: string; coefficient: number; days: number; note: string | null; revision: string };

function EditCondition({ row, close }: { row: Condition; close: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (form: FormData) => api<void>(`/specialty-conditions/${row.id}`, {
      method: 'PUT',
      body: JSON.stringify({ coefficient: Number(form.get('coefficient')), days: Number(form.get('days')), revision: row.revision }),
    }),
    onSuccess: () => { toast('Условия сохранены'); close(); },
    onSettled: () => client.invalidateQueries({ queryKey: ['specialty-conditions'] }),
  });
  return <form onSubmit={e => { e.preventDefault(); save.mutate(new FormData(e.currentTarget)); }}>
    <h3>{row.name}</h3>
    <div className="form-grid">
      <label className="field">Коэффициент оплаты<input name="coefficient" type="number" required min="1" max="999.999" step="0.001" defaultValue={row.coefficient} /></label>
      <label className="field">Дополнительный отпуск, дней<input name="days" type="number" required min="0" step="1" defaultValue={row.days} /></label>
    </div>
    {save.isError && <p role="alert" className="field-error">{errorMessage(save.error)}</p>}
    <div className="form-actions">
      <Button variant="ghost" type="button" onClick={close} disabled={save.isPending}>Назад</Button>
      <Button disabled={save.isPending}>Сохранить</Button>
    </div>
  </form>;
}

export function SpecialtyConditions() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Condition | null>(null);
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['specialty-conditions'], enabled: open,
    queryFn: ({ signal }) => api<Condition[]>('/specialty-conditions', { signal }),
  });
  const canEdit = user?.roles.includes('system_admin');
  if (!user?.roles.some(role => ['system_admin', 'organization_admin', 'doctor', 'head_of_department', 'chief_physician', 'deputy_chief_physician'].includes(role))) return null;
  return <div style={{ marginBottom: 16 }}>
    <Button variant="secondary" onClick={() => setOpen(true)}>Оплата и отпуск по специальностям</Button>
    <Dialog open={open} onClose={() => { setOpen(false); setEditing(null); }} title="Условия работы"
      description="Учебные параметры для всей сети. Коэффициент применяется к базовой ставке, дни отпуска указаны сверх основного.">
      {editing ? <EditCondition row={editing} close={() => setEditing(null)} /> :
        isPending ? <Loading /> : isError ? <ErrorState error={error} retry={() => void refetch()} /> :
        <div className="table-scroll"><table className="data-table"><thead><tr>
          <th>Специальность</th><th>Ставка</th><th>Дни</th>{canEdit && <th>Действие</th>}
        </tr></thead><tbody>{data.map(row => <tr key={row.id}>
          <td className="cell-wrap">{row.name}</td><td>× {row.coefficient.toLocaleString('ru-RU')}</td><td>+{row.days}</td>
          {canEdit && <td><Button variant="ghost" aria-label={`Изменить условия — ${row.name}`} onClick={() => setEditing(row)}>Изменить</Button></td>}
        </tr>)}</tbody></table></div>}
    </Dialog>
  </div>;
}
