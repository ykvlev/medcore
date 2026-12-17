import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight, BedDouble, Building2, ChartNoAxesCombined, CircleDot, Clock3, Eye, Search, HeartPulse,
  Layers3, LogIn, LogOut, Microscope, Pencil, Plus, ShieldCheck, Stethoscope, Trash2, Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { date, hasRole, number, percent, roleNames } from '../format';
import type { Dashboard, Paged, Patient } from '../types';
import { Empty, ErrorState, Panel, PanelHeading, SkeletonCards } from '../components/ui';
import { MonthlyChart } from '../components/MonthlyChart';
import type { DashboardDockAction } from '../components/DashboardDock';
import './Dashboard.css';

type StatTone = 'mint' | 'blue' | 'purple' | 'amber';

const actionLabels: Record<string, string> = {
  insert: 'Создана запись', update: 'Изменена запись', delete: 'Удалена запись', read: 'Просмотр данных',
  login: 'Вход в систему', logout: 'Выход из системы',
  login_success: 'Вход в систему', login_failed: 'Неудачная попытка входа',
};
const actionIcons: Record<string, LucideIcon> = {
  insert: Plus, update: Pencil, delete: Trash2, read: Eye, login: LogIn, logout: LogOut,
};
const entityLabels: Record<string, string> = {
  patients: 'Пациенты', patient: 'Пациенты', users: 'Пользователи', user: 'Пользователи',
  session: 'Авторизация', auth: 'Авторизация',
  hospitalizations: 'Госпитализации', hospitalization: 'Госпитализации',
  lab_orders: 'Направления на исследование', lab_order: 'Направления на исследование',
  lab_results: 'Результаты исследований', lab_result: 'Результаты исследований',
  employees: 'Сотрудники', employee: 'Сотрудники', employment: 'Трудоустройство',
  doctor_specialty: 'Специальности врача', consultation_assignment: 'Консультации',
  organizations: 'Организации', organization: 'Организации',
  buildings: 'Корпуса', building: 'Корпуса', departments: 'Отделения', department: 'Отделения',
  wards: 'Палаты', ward: 'Палаты', beds: 'Койки', bed: 'Койки', referral: 'Направления',
};

function PatientDesk({ department }: { department: boolean }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const id = window.setTimeout(() => setSearch(input.trim()), 250);
    return () => window.clearTimeout(id);
  }, [input]);
  const result = useQuery({
    queryKey: ['patients','desk',department,search],
    queryFn: ({signal}) => api<Paged<Patient>>('/patients?' + new URLSearchParams({
      search, page:'1', pageSize:'6', departmentOnly:String(department),
    }), {signal}),
  });
  return <section className="desk-list">
    <div className="desk-section"><h2>{department ? 'В отделении' : 'Пациенты'}</h2><Link to="/patients">Весь список</Link></div>
    <label className="desk-search"><Search size={16}/><input type="search" maxLength={100} placeholder="Фамилия, имя или отчество" aria-label="Поиск пациента" value={input} onChange={e=>setInput(e.target.value)}/></label>
    {result.isError ? <ErrorState error={result.error} retry={()=>void result.refetch()}/> :
     result.isPending ? <p role="status">Загрузка списка…</p> : result.data.items.length === 0 ?
     <p>{search ? 'По этому запросу пациентов нет' : 'Список пациентов пуст'}</p> :
     <table><thead><tr><th>Карта</th><th>Пациент</th><th>Дата рождения</th></tr></thead>
      <tbody>{result.data.items.map(row=><tr key={row.id}><td>{row.id}</td>
        <td><Link to={'/patients/'+row.id}>{[row.lastName,row.firstName,row.middleName].filter(Boolean).join(' ')}</Link></td>
        <td>{date(row.birthDate)}</td></tr>)}</tbody></table>}
  </section>;
}

function StatCard({ label, value, subtitle, icon: Icon, color, to, index }: { label: string; value: number | null; subtitle: string; icon: LucideIcon; color: StatTone; to?: string; index: number }) {
  const display = value === null ? '—' : number(value);
  const content = (
    <div className="dash-stat-body">
      <div className="dash-stat-top">
        <span className={`dash-stat-icon dash-tone-${color}`}><Icon size={19} strokeWidth={1.6} aria-hidden="true" /></span>
        {to && <ArrowUpRight size={15} className="dash-stat-arrow" aria-hidden="true" />}
      </div>
      <div className="dash-stat-label">{label}</div>
      <div className="dash-stat-value">{display}</div>
      <div className="dash-stat-subtitle"><span className="dash-dot" aria-hidden="true" />{value === null ? 'Недоступно по вашей роли' : subtitle}</div>
    </div>
  );
  return (
    <Panel className={`dash-card dash-stat ${to ? 'dash-stat-link' : ''}`} delay={index * 0.04}>
      {to ? <Link to={to} className="dash-stat-anchor" aria-label={`${label}: ${display}`}>{content}</Link> : content}
      <span className={`dash-stat-glow dash-glow-${color}`} aria-hidden="true" />
    </Panel>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard/summary') });
  if (!user) return null;

  const data = query.data;
  const technicalOnly = user.roles.every(role => role === 'system_admin');
  const laboratoryOnly = user.roles.every(role => role === 'lab_staff');
  const aggregateScope = hasRole(user.roles, ['minister_of_health', 'governor']);
  const chiefScope = hasRole(user.roles, ['chief_physician', 'deputy_chief_physician']);
  const departmentScope = hasRole(user.roles, ['head_of_department']);
  const patientAccess = hasRole(user.roles, ['doctor', 'registrar', 'chief_physician', 'deputy_chief_physician', 'head_of_department']);
  const employeeAccess = hasRole(user.roles, ['organization_admin', 'doctor', 'registrar', 'chief_physician', 'deputy_chief_physician', 'head_of_department']);
  const hospitalAccess = hasRole(user.roles, ['organization_admin', 'doctor', 'registrar', 'chief_physician', 'deputy_chief_physician', 'head_of_department']);
  const reportsAccess = hasRole(user.roles, ['organization_admin', 'analyst', 'chief_physician', 'deputy_chief_physician', 'head_of_department', 'minister_of_health', 'governor']);

  const scopeName = user.roles.includes('minister_of_health') ? 'города' : 'региона';
  const capacity = data && data.beds !== null && data.occupiedBeds !== null && data.occupancyPercent !== null
    ? { beds: data.beds, occupiedBeds: data.occupiedBeds, occupancyPercent: data.occupancyPercent }
    : null;

  const dockActions: DashboardDockAction[] = [];
  const add = (to: string, label: string, icon: LucideIcon) => {
    if (!dockActions.some(a => a.to === to)) dockActions.push({ to, label, icon });
  };
  if (user.roles.includes('registrar')) {
    add('/patients?action=create', 'Новый пациент', Plus);
    add('/appointments', 'Записать на приём', Clock3);
    add('/patients', 'Найти пациента', Users);
  }
  if (user.roles.includes('doctor')) {
    add('/appointments?action=visits', 'Мои приёмы', Clock3);
    add('/patients', 'Открыть карту пациента', Users);
    add('/laboratories?action=order', 'Назначить исследование', Microscope);
    add('/hospitalizations?action=admit', 'Оформить поступление', BedDouble);
  }
  if (user.roles.includes('lab_staff')) {
    add('/laboratories?status=pending', 'Внести результаты', Microscope);
    add('/laboratories?status=completed', 'Готовые исследования', Layers3);
  }
  if (user.roles.includes('system_admin')) {
    add('/admin?action=create', 'Новый пользователь', Plus);
    add('/admin', 'Управление ролями', Users);
    add('/admin?action=audit', 'Журнал аудита', ShieldCheck);
  }
  if (chiefScope || user.roles.includes('organization_admin')) {
    add('/appointments?action=schedule', 'Добавить расписание', Clock3);
    add('/supplies?action=order', 'Заказать поставку', Plus);
    add('/procurement', 'Закупки', Layers3);
    add('/reports?kind=doctors', 'Нагрузка врачей', Stethoscope);
  }
  if (departmentScope) {
    add('/hospitalizations', 'Пациенты стационара', BedDouble);
    add('/employees', 'Сотрудники отделения', Users);
    add('/supplies', 'Остатки на складе', Layers3);
  }
  if (reportsAccess && !chiefScope && !user.roles.includes('organization_admin')) {
    add('/reports?kind=occupancy', 'Занятость коек', BedDouble);
    if (!departmentScope) {
      add('/reports?kind=patients', 'Пациенты по учреждениям', ChartNoAxesCombined);
      add('/reports?kind=surgeries', 'Операции', Stethoscope);
    }
  }

  const desk = departmentScope || hasRole(user.roles, ['doctor','registrar']);
  const title = user.roles.includes('doctor') ? 'Приём пациентов' : user.roles.includes('registrar') ? 'Регистратура'
    : departmentScope ? 'Отделение' : technicalOnly ? 'Администрирование' : laboratoryOnly ? 'Лаборатория'
    : aggregateScope ? 'Сводка по учреждениям' : chiefScope ? 'Больница' : 'Обзор';
  return (
    <div className="dash">
      <h1 className="desk-title">{title}</h1>
      <div className={desk ? 'desk-grid' : 'desk-grid desk-wide'}>
        {desk && <PatientDesk department={departmentScope}/>}
        <section className="work-actions" aria-label="Быстрые действия">
          {desk && <h2>Действия</h2>}
          {dockActions.map(({to,label,icon:Icon})=><Link key={to} to={to}><Icon size={17} strokeWidth={1.6} aria-hidden="true"/>{label}</Link>)}
        </section>
      </div>
      {query.isPending ? <SkeletonCards /> : query.isError ? <Panel className="dash-card dash-panel"><ErrorState error={query.error} retry={() => void query.refetch()} /></Panel> : data && <>
        <div className={`dash-kpis ${technicalOnly ? 'dash-kpis-technical' : ''}`}>
          <StatCard index={0} label={aggregateScope ? 'Медорганизации' : chiefScope ? 'Организации больницы' : 'Медорганизации'} value={data.organizations} subtitle={aggregateScope ? `Учреждения ${scopeName}` : chiefScope ? 'Больница и её поликлиники' : 'В вашей области доступа'} icon={Building2} color="mint" to="/organizations" />
          {laboratoryOnly && data.laboratory && <>
            <StatCard index={1} label="Лаборатории" value={data.laboratory.laboratories} subtitle="В вашей области доступа" icon={Microscope} color="blue" to="/laboratories" />
            <StatCard index={2} label="В работе" value={data.laboratory.pending} subtitle="Ожидают результата" icon={Clock3} color="amber" to="/laboratories?status=pending" />
            <StatCard index={3} label="Завершено" value={data.laboratory.completed} subtitle="Исследования за всё время" icon={ShieldCheck} color="purple" to="/laboratories?status=completed" />
          </>}
          {!technicalOnly && !laboratoryOnly && <>
            <StatCard index={1} label={aggregateScope ? 'Активные врачи' : chiefScope ? 'Врачи больницы' : departmentScope ? 'Врачи больницы' : 'Активные врачи'} value={data.activeDoctors} subtitle={aggregateScope ? `Медицинский персонал ${scopeName}` : chiefScope ? 'Медицинский персонал больницы' : 'Медицинский персонал'} icon={Stethoscope} color="blue" to={employeeAccess ? '/employees' : reportsAccess ? '/reports?kind=doctors' : undefined} />
            <StatCard index={2} label={aggregateScope ? 'Пациенты' : chiefScope ? 'Пациенты больницы' : 'Пациенты'} value={data.patients} subtitle={aggregateScope ? `Наблюдаются в учреждениях ${scopeName}` : 'Зарегистрировано в системе'} icon={Users} color="purple" to={patientAccess ? '/patients' : reportsAccess ? '/reports?kind=patients' : undefined} />
            <StatCard index={3} label="В стационаре" value={data.activeHospitalizations} subtitle={aggregateScope ? `Текущие госпитализации ${scopeName}` : 'Текущие госпитализации'} icon={BedDouble} color="amber" to={hospitalAccess ? '/hospitalizations' : reportsAccess ? '/reports?kind=hospitalizations' : undefined} />
          </>}
          {technicalOnly && (
            <Panel className="dash-card dash-access" delay={0.04}>
              <span className="dash-stat-icon dash-tone-blue"><Layers3 size={20} strokeWidth={1.6} aria-hidden="true" /></span>
              <h2>Доступ по роли</h2>
              <p>{user.roles.map(role => roleNames[role]).join(', ')}</p>
              <small>Медицинские сведения доступны только сотрудникам с соответствующими полномочиями.</small>
            </Panel>
          )}
        </div>

        {!technicalOnly && !laboratoryOnly && <div className="dash-split">
          <Panel className="dash-card dash-panel dash-chart-panel" delay={0.12}>
            <PanelHeading title="Динамика обращений" subtitle={aggregateScope ? `Обращения и госпитализации ${scopeName}` : 'Обращения и госпитализации по месяцам'} trailing={<span className="dash-period">{data.monthlyActivity.length ? `${data.monthlyActivity.length} мес.` : 'За период'}</span>} />
            <MonthlyChart data={data.monthlyActivity} />
            {data.monthlyActivity.length > 0 && <div className="chart-legend"><span><i className="legend-blue" aria-hidden="true" />Обращения</span><span><i className="legend-mint" aria-hidden="true" />Госпитализации</span></div>}
          </Panel>
          <Panel className="dash-card dash-panel" delay={0.16}>
            <PanelHeading title="Загрузка отделений" subtitle={aggregateScope ? `Занятость коечного фонда ${scopeName}` : departmentScope ? 'Занятость вашего отделения' : 'Занятость коечного фонда'} trailing={<span className="dash-panel-icon"><BedDouble size={16} strokeWidth={1.6} aria-hidden="true" /></span>} />
            {data.departmentOccupancy.length ? <ul className="dash-departments">
              {data.departmentOccupancy.slice(0, 5).map((department, index) => {
                const value = department.totalBeds ? department.occupiedBeds / department.totalBeds * 100 : 0;
                return <li className="dash-department" key={`${department.name}-${index}`}>
                  <div className="dash-department-head"><span>{department.name}</span><strong>{percent(value)}</strong></div>
                  <div className={`dash-bar ${value >= 90 ? 'dash-bar-alert' : ''}`} aria-hidden="true"><span style={{ width: `${Math.min(value, 100)}%` }} /></div>
                  <p className="dash-department-note">{number(department.occupiedBeds)} из {number(department.totalBeds)} коек занято</p>
                </li>;
              })}
            </ul> : <Empty small title="Нет отделений" description="Данные появятся после настройки стационара." />}
          </Panel>
        </div>}

        <div className={`dash-split ${technicalOnly || !capacity || aggregateScope ? 'dash-split-single' : ''}`}>
          {!aggregateScope && <Panel className="dash-card dash-panel" delay={0.18}>
            <PanelHeading title="Последние события" subtitle="Изменения в доступной рабочей области" trailing={<span className="dash-panel-icon"><Clock3 size={16} strokeWidth={1.6} aria-hidden="true" /></span>} />
            {data.recentEvents.length ? <ul className="dash-events">
              {data.recentEvents.slice(0, 5).map((event, index) => {
                const Icon = actionIcons[event.action] || CircleDot;
                return <li className="dash-event" key={event.id}>
                  <span className={`dash-event-icon dash-event-tone-${index % 3}`}><Icon size={16} strokeWidth={1.7} aria-hidden="true" /></span>
                  <div className="dash-event-body"><strong>{actionLabels[event.action] || event.action}</strong><span>{entityLabels[event.entityType] || event.entityType}</span></div>
                  <time dateTime={event.occurredAt}>{date(event.occurredAt, true)}</time>
                </li>;
              })}
            </ul> : <Empty small title="Событий пока нет" description="Здесь будет отображаться история изменений." />}
          </Panel>}

          {!technicalOnly && capacity && <Panel className="dash-card dash-panel dash-capacity" delay={0.22}>
            <PanelHeading title="Коечный фонд" subtitle={aggregateScope ? `Стационарная сеть ${scopeName}` : 'Доступная стационарная сеть'} trailing={<span className="dash-panel-icon"><HeartPulse size={16} strokeWidth={1.6} aria-hidden="true" /></span>} />
            <div className="dash-capacity-body">
              <div className="dash-ring" style={{ '--dash-ring': `${Math.min(Math.max(capacity.occupancyPercent, 0), 100)}%` } as CSSProperties} role="img" aria-label={`Занятость коечного фонда ${percent(capacity.occupancyPercent)}`}>
                <div><strong>{percent(capacity.occupancyPercent)}</strong><span>занятость</span></div>
              </div>
              <dl className="dash-capacity-stats">
                <div><dt><i className="dash-legend dash-legend-blue" aria-hidden="true" />Занято</dt><dd>{number(capacity.occupiedBeds)}</dd></div>
                <div><dt><i className="dash-legend dash-legend-mint" aria-hidden="true" />Свободно</dt><dd>{number(Math.max(0, capacity.beds - capacity.occupiedBeds))}</dd></div>
                <div className="dash-capacity-total"><dt>Всего коек</dt><dd>{number(capacity.beds)}</dd></div>
              </dl>
            </div>
          </Panel>}
        </div>
      </>}


    </div>
  );
}
