// Только для одноразовой БД с database/seeds/demo.sql. Тест создаёт записи.
// Запускать после старта локального API на 127.0.0.1:5199 без внешнего .env.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = 'http://127.0.0.1:5199/api';
const password = process.env.MEDCORE_DEMO_PASSWORD;
if (!password) throw new Error('Не задан MEDCORE_DEMO_PASSWORD временного стенда');
const sessions = new Map();
const marker = 'Проверка ' + randomUUID();
let count = 0;
async function call(role, path, data, status = 200) {
  const response = await fetch(base + path, {
    redirect:'error', signal:AbortSignal.timeout(30000),
    method:data ? 'POST' : 'GET',
    headers:{'Content-Type':'application/json', Cookie:sessions.get(role) ?? ''},
    body: data ? JSON.stringify(data) : undefined
  });
  assert.equal(response.status,status,role + ' ' + path + ' HTTP ' + response.status + ' expected ' + status);
  if (path === '/auth/login') {
    const cookie = response.headers.getSetCookie().find(v=>v.startsWith('medcore_session='));
    assert.ok(cookie,'Отсутствует cookie сеанса');
    sessions.set(role,cookie.split(';')[0]);
  }
  count++;
  return response.status===204 ? null : response.json();
}

try {
  for (const login of ['doctor','registrar','manager'])
    await call(login,'/auth/login',{login,password});
  // На чистом seed госпитализация 401 проходит в первой больнице у врача №1.
  const patientPath = '/patients/401';
  const cases = (await call('doctor',patientPath+'/cases')).items;
  const open = cases.find(c=>c.status==='open');
  const closed = cases.find(c=>c.status==='closed');
  assert.ok(open && closed,'Нужна чистая учебная выборка с открытым и закрытым случаем пациента 401');
  const caseId = open.id;
  const write = patientPath+'/clinical';
  const read = write+'?caseId='+caseId;
  const chart = await call('doctor',read);
  assert.ok(chart.canWrite);
  const surgeon = chart.doctors.find(d=>d.id===chart.doctorId && d.allowsSurgery);
  const colleague = chart.doctors.find(d=>d.id!==chart.doctorId);
  assert.ok(surgeon && colleague,'Не найдены хирург и второй врач в области тестового случая');
  const initial = {caseId,kind:'examination',content:marker};
  await call('registrar',read,undefined,403);
  await call('registrar',write,initial,403);
  await call('manager',write,initial,403);
  await call('doctor','/patients/402/clinical',initial,404);
  await call('doctor',write,{...initial,caseId:closed.id},409);
  const note = await call('doctor',write,initial);
  const correction = {...initial,kind:'correction',correctsEntryId:note.id,content:marker+' исправлено'};
  await call('doctor',write,correction);
  await call('doctor',write,correction,409);
  await call('doctor',write,{...initial,kind:'prescription',startedOn:'2030-02-01',endedOn:'2030-01-01'},400);
  await call('doctor',write,{...initial,kind:'prescription',startedOn:new Date().toISOString().slice(0,10)});
  await call('doctor',write,{...initial,kind:'appointment',doctorIds:[colleague.id]});
  const lead = {doctorId:surgeon.id,specialtyId:surgeon.specialtyId,role:'lead'};
  await call('doctor',write,{...initial,kind:'surgery',participants:[{...lead,specialtyId:-1}]},400);
  await call('doctor',write,{...initial,kind:'surgery',participants:[lead]});
  const events = (await call('doctor',read)).events.filter(e=>e.content.includes(marker));
  assert.deepEqual(events.map(e=>e.kind).sort(),['appointment','correction','examination','prescription','surgery']);
  assert.equal(events.find(e=>e.kind==='examination').canCorrect,false);
  const authors = events.find(e=>e.kind==='appointment').author;
  assert.ok(authors.includes(surgeon.name) && authors.includes(colleague.name));
  console.log('PASS clinical chart, access denials, correction chain, prescription, team visit and surgery');
  const {organizations, profiles} = await call('manager','/laboratory-setup');
  const lab = {name:marker,address:'Учебная, 1',organizationId:organizations[0].id,profileId:profiles[0].id,
    contractNumber:randomUUID(),validFrom:'2024-01-01',validUntil:'2099-01-01'};
  await call('doctor','/laboratory-setup',undefined,403);
  await call('doctor','/laboratories',lab,403);
  await call('manager','/laboratories',{...lab,organizationId:-1},403);
  await call('manager','/laboratories',{...lab,validUntil:'2020-01-01'},400);
  const created = await call('manager','/laboratories',lab);
  await call('manager','/laboratories',lab,409);
  const found = (await call('manager','/laboratories')).items.find(l=>l.id===created.id);
  assert.ok(found && found.name===marker && found.profiles.includes(profiles[0].name) && found.activeContracts===1);
  console.log('PASS laboratory creation, scope, duplicate check, profile and contract;',count,'HTTP checks');
} finally {
  for (const role of sessions.keys()) await call(role,'/auth/logout',{},204);
}
