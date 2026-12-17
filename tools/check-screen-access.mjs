// Одноразовый стенд PostgreSQL с демонстрационным наполнением. Порт привязан к локальной тестовой копии API.
import assert from 'node:assert/strict';
const password=process.env.MEDCORE_DEMO_PASSWORD;
assert(password);
const base='http://127.0.0.1:5196/api';
let count=0;
for (const login of ['admin','doctor','registrar','analyst','governor','head','manager','chief']) {
  let cookie='';
  async function request(path,status=200,method='GET',body) {
    const response=await fetch(base+path,{method, redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{'Content-Type':'application/json',Cookie:cookie}, body:JSON.stringify(body)});
    assert.equal(response.status,status,login+' '+method+' '+path+' '+response.status);
    count++;
    if(path==='/auth/login') cookie=response.headers.getSetCookie()[0].split(';')[0];
    if(status===200) return response.json();
  }
  await request('/auth/login',200,'POST',{login,password});
  try {
    const hr=await request('/specialty-conditions',['analyst','governor','registrar'].includes(login)?403:200);
    if(hr){
      assert(hr.length);
      const {id,coefficient,days,revision}=hr[0];
      const path='/specialty-conditions/'+id;
      const edit={coefficient,days:days+1,revision};
      if(login==='admin'){
        await request(path,204,'PUT',edit);
        await request(path,409,'PUT',edit);
        const saved=(await request('/specialty-conditions')).find(x=>x.id===id);
        assert.equal(saved.days,days+1);
        await request(path,204,'PUT',{coefficient,days,revision:saved.revision});
      }else await request(path,403,'PUT',edit);
    }
    if(['doctor','registrar','head','manager','chief'].includes(login)){
      const {items}=await request('/employees?pageSize=5');
      assert(items.length,login+' staff');
      const {employee}=await request('/employees/'+items[0].id);
      if(['registrar','doctor','head'].includes(login))assert(!employee.phone && !employee.birthDate);
    }
    if(['analyst','governor','manager','head','chief'].includes(login)){
      for(const report of ['occupancy','patients','hospitalizations','doctors','surgeries','laboratory']){
        const r=await request('/reports/'+report+'?from=2026-01-01&to=2026-12-31');
        if(['analyst','governor','manager'].includes(login))
          assert(!/patientName|doctorName|fullName/i.test(JSON.stringify(r.columns)),login+' '+report);
      }
    }
  }finally{await request('/auth/logout',204,'POST')}
  console.log(login,count);
}
