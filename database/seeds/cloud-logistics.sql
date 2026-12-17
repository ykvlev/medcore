-- Только для нового комплекта демонстрационных таблиц 007–008.
INSERT INTO project.supply_items(code,name,category,unit) VALUES
('MED-001','Физраствор 200 мл','medicine','фл.'),
('MAT-002','Перчатки нитриловые','consumable','пар'),
('MAT-003','Салфетки стерильные','consumable','уп.');
INSERT INTO project.supply_stock(organization_id,item_id,quantity,min_quantity)
SELECT o.id,i.id,CASE WHEN i.code='MAT-002' THEN 8 ELSE 40 END,20
FROM project.medical_organizations o CROSS JOIN project.supply_items i;
INSERT INTO project.suppliers(name) VALUES ('Медснабжение — учебный поставщик');
INSERT INTO project.procurement_contracts(organization_id,supplier_id,number,signed_at,valid_until,amount)
SELECT o.id,s.id,'ДЕМО-'||o.id,current_date,current_date+90,80000
FROM project.medical_organizations o CROSS JOIN project.suppliers s;
INSERT INTO project.supplier_invoices(contract_id,number,issued_at,due_at,amount)
SELECT id,'УЧ-'||id,current_date,current_date+14,1200 FROM project.procurement_contracts;
INSERT INTO project.procurement_tenders(organization_id,title,closes_at,budget)
SELECT id,'Расходные материалы (учебный пример)',now()+interval '14 days',35000 FROM project.medical_organizations;
INSERT INTO project.supply_orders(organization_id,supplier,expected_at,contract_id,note)
SELECT c.organization_id,s.name,current_date+3,c.id,'Учебный заказ'
FROM project.procurement_contracts c JOIN project.suppliers s ON s.id=c.supplier_id;
INSERT INTO project.supply_order_items(order_id,item_id,quantity,unit_price)
SELECT o.id,i.id,40,30 FROM project.supply_orders o CROSS JOIN project.supply_items i WHERE i.code='MAT-002';
INSERT INTO project.patient_transports(patient_id,from_organization_id,to_organization_id,reason)
SELECT DISTINCT ON (a.polyclinic_id) a.patient_id,a.polyclinic_id,h.organization_id,'Учебный пример доставки на обследование'
FROM project.patient_attachments a CROSS JOIN project.hospitals h
WHERE a.ended_at IS NULL AND a.polyclinic_id<>h.organization_id ORDER BY a.polyclinic_id,a.patient_id,h.organization_id;
INSERT INTO project.doctor_schedules(doctor_id,organization_id,work_date,start_time,end_time,slot_minutes,cabinet)
SELECT d.employee_id,d.organization_id,current_date+day_no,'09:00','12:00',30,'101'
FROM (SELECT DISTINCT ON (e.employee_id) e.employee_id,e.organization_id FROM project.employments e
JOIN project.doctors doc ON doc.employee_id=e.employee_id WHERE e.ended_on IS NULL ORDER BY e.employee_id,e.started_on DESC) d
CROSS JOIN generate_series(0,6) day_no;
INSERT INTO project.appointment_slots(schedule_id,doctor_id,organization_id,starts_at,ends_at)
SELECT s.id,s.doctor_id,s.organization_id,t,t+interval '30 minutes' FROM project.doctor_schedules s
CROSS JOIN LATERAL generate_series(s.work_date+s.start_time,s.work_date+s.end_time-interval '30 minutes',interval '30 minutes') t;
