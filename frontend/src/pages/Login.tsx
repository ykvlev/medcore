import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, Database, Eye, EyeOff, HeartPulse, LoaderCircle, LockKeyhole, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../auth';
import { api, errorMessage } from '../api';
import { Scene } from '../components/Layout';
import { Button, Loading, Submitting } from '../components/ui';

const schema = z.object({ login: z.string().trim().min(1, 'Введите логин'), password: z.string().min(1, 'Введите пароль') });
type LoginValues = z.infer<typeof schema>;
const registrationSchema = z.object({
  fullName: z.string().trim().max(150, 'Не более 150 символов').regex(/^\S+\s+\S+/, 'Укажите фамилию и имя'),
  email: z.string().trim().email('Введите адрес электронной почты').max(254, 'Не более 254 символов'),
  login: z.string().trim().regex(/^\S{3,128}$/, 'От 3 до 128 символов без пробелов'),
  password: z.string().min(8, 'Не менее 8 символов').max(128, 'Не более 128 символов'),
  confirmPassword: z.string(),
}).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Пароли не совпадают' });

const registrationFields = [
  ['fullName', 'Фамилия, имя и отчество', 'text', 'name'],
  ['email', 'Электронная почта', 'email', 'email'],
  ['login', 'Логин', 'text', 'username'],
  ['password', 'Пароль', 'password', 'new-password'],
  ['confirmPassword', 'Повторите пароль', 'password', 'new-password'],
] as const;

function RegisterForm({ onBack }: { onBack: (login?: string) => void }) {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof registrationSchema>>({
    resolver: zodResolver(registrationSchema),
  });
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState('');
  if (submitted) return <>
    <h2 role="status">Заявка отправлена</h2>
    <p>После одобрения администратором войдите с&nbsp;логином <strong style={{overflowWrap: 'anywhere'}}>{submitted}</strong> и выбранным паролем.</p>
    <Button className="login-submit" onClick={() => onBack(submitted)}>Ко входу</Button>
  </>;
  return <>
    <h2>Регистрация</h2>
    <p>Администратор проверит заявку и назначит права доступа.</p>
    <form noValidate onSubmit={handleSubmit(async values => {
      setError('');
      try {
        await api<void>('/auth/register', {method: 'POST', body: JSON.stringify(values)});
        setSubmitted(values.login);
      } catch (err) { setError(errorMessage(err)); }
    })}>
      {registrationFields.map(([key, label, type, autoComplete]) => <div className="field" key={key}>
        <label htmlFor={key}>{label}</label>
        <input id={key} type={type} autoComplete={autoComplete} autoFocus={key === 'fullName'}
          placeholder={key === 'password' ? 'Не менее 8 символов' : undefined}
          {...register(key)} disabled={isSubmitting} aria-invalid={!!errors[key]}
          aria-describedby={errors[key] ? key + '-error' : undefined} />
        {errors[key] && <span className="field-error" id={key + '-error'}>{errors[key].message}</span>}
      </div>)}
      {error && <div className="form-error" role="alert">{error}</div>}
      <Button type="submit" className="login-submit" disabled={isSubmitting}><Submitting busy={isSubmitting}>Отправить заявку</Submitting></Button>
      <Button variant="ghost" type="button" disabled={isSubmitting} onClick={() => onBack()}>Вернуться ко входу</Button>
    </form>
  </>;
}

export function LoginPage() {
  const { user, isPending, login } = useAuth();
  const [registering, setRegistering] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const form = useForm<LoginValues>({ resolver: zodResolver(schema), defaultValues: { login: '', password: '' } });
  if (isPending) return <div className="connection-screen"><Loading label="Открываем MEDCORE" /></div>;
  if (user) return <Navigate to="/dashboard" replace />;
  async function submit(values: LoginValues) {
    setError('');
    try {
      await login(values);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from?.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/dashboard', { replace: true });
    } catch (error) { setError(errorMessage(error)); }
  }
  return <div className="login-page"><Scene /><header className="login-header"><a className="login-brand" href="/login"><span className="brand-mark"><HeartPulse size={26} /></span>MED<span>CORE</span></a><span className="login-edition">Медицинская информационная система</span></header><main className="login-main"><div className="login-intro"><div className="eyebrow"><span className="status-dot" /> Единое рабочее пространство</div><h1>Забота о данных.<br /><span>Внимание к людям.</span></h1><p>Пациенты, медицинские организации и история лечения — в одной системе с доступом по вашей роли.</p><div className="login-features"><span><Database size={17} /> Единая история</span><span><Users size={17} /> Работа команды</span><span><ShieldCheck size={17} /> Разделение доступа</span></div><div className="login-art" aria-hidden="true"><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-cross"><HeartPulse size={67} strokeWidth={1.1} /></div><span className="art-point point-one" /><span className="art-point point-two" /><span className="art-point point-three" /></div></div><section className="login-card glass-panel">
    {registering ? <RegisterForm onBack={login => {
      form.reset({ login: login ?? '', password: '' });
      setRegistering(false);
    }} /> : <><div className="login-card-icon"><LockKeyhole size={23} strokeWidth={1.5} /></div><h2>Вход в MEDCORE</h2><p>Войдите в своё рабочее пространство</p><form onSubmit={form.handleSubmit(submit)} noValidate><div className="field"><label htmlFor="login">Логин</label><input id="login" autoComplete="username" placeholder="Введите логин" autoFocus {...form.register('login')} aria-invalid={!!form.formState.errors.login} aria-describedby={form.formState.errors.login ? 'login-error' : undefined} />{form.formState.errors.login && <span className="field-error" id="login-error">{form.formState.errors.login.message}</span>}</div><div className="field"><label htmlFor="password">Пароль</label><div className="input-with-action"><input id="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Введите пароль" {...form.register('password')} aria-invalid={!!form.formState.errors.password} aria-describedby={form.formState.errors.password ? 'password-error' : undefined} /><button type="button" className="input-action" onClick={() => setVisible(previous => !previous)} aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>{form.formState.errors.password && <span className="field-error" id="password-error">{form.formState.errors.password.message}</span>}</div>{error && <div className="form-error" role="alert">{error}</div>}<Button type="submit" className="login-submit" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? <><LoaderCircle size={18} className="spin" />Входим…</> : <>Войти в систему<ArrowRight size={18} /></>}</Button></form><div className="login-note">
      <Button type="button" variant="ghost" disabled={form.formState.isSubmitting} onClick={() => {
        form.reset();
        setVisible(false);
        setError('');
        setRegistering(true);
      }}>Зарегистрироваться</Button>
    </div></>}
  </section></main><footer className="login-footer"><span>MEDCORE</span><span>Демонстрационный стенд · Данные вымышлены</span></footer></div>;
}
