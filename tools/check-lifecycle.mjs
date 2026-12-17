// Disposable local demo only. Leaves one explicitly archived fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:5199/api';
const password = process.env.MEDCORE_DEMO_PASSWORD;
assert(password, 'MEDCORE_DEMO_PASSWORD required');
const sessions = new Map();
async function check(login, method, path, expected, payload) {
  const r = await fetch(base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {
      Origin:'http://127.0.0.1:5199',
      ...(sessions.has(login) && {Cookie:sessions.get(login)}),
      ...(payload && {'Content-Type':'application/json'}),
    },
    body:payload ? JSON.stringify(payload) : undefined,
  });
  assert.equal(r.status, expected, login+' '+method+' '+path+' returned '+r.status);
  console.log('PASS', login, method, path, r.status);
  if (path === '/auth/login') sessions.set(login,r.headers.getSetCookie()[0].split(';')[0]);
  if (expected === 200) return r.json();
}
const get = path => check('registrar','GET',path,200);
const drafts = '/patients/drafts';
try {
  for (const login of ['registrar', 'doctor']) await check(login,'POST','/auth/login',200,{login,password});
  await check('doctor','GET',drafts,403);
  const {id:polyclinicId} = (await get('/organizations')).items.find(o=>o.organizationType==='polyclinic' && o.isActive);
  for (const remove of [true,false]) {
    const data = {lastName:'Проверка-'+randomUUID().slice(0,8),firstName:'Учебный',birthDate:'1997-06-15',sex:'unknown',polyclinicId};
    const {id} = await check('registrar','POST',drafts,200,data);
    const draft = (await get(drafts)).items.find(d=>d.id===id);
    assert(draft?.name.includes(data.lastName));
    const path = drafts+'/'+id;
    const del = path+'?version='+draft.version;
    await check('doctor','DELETE',del,403);
    await check('registrar','DELETE',path+'?version='+(draft.version+1),409);
    if (remove) await check('registrar','DELETE',del,204);
    else {
      await check('registrar','POST',path+'/activate?version='+draft.version+'&polyclinicId='+polyclinicId,204);
      const card = '/patients/'+id;
      const {patient} = await get(card);
      assert.equal(patient.status,'active');
      await check('registrar','DELETE',del,404);
      const archive = card+'/archive?version='+patient.version;
      await check('doctor','POST',archive,403);
      await check('registrar','POST',archive,204);
      const archived = (await get(card)).patient;
      assert.equal(archived.status,'archived');
      await check('registrar','DELETE',path+'?version='+archived.version,404);
    }
    assert(!(await get(drafts)).items.some(d=>d.id===id));
  }
} finally {
  for (const login of sessions.keys()) await check(login,'POST','/auth/logout',204);
}
