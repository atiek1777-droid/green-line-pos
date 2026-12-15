/* GREEN LINE - نسخة احتياطية: يقرأ كل الجداول (بصلاحية المدير نفسها عبر RLS) ويبنيها كملف Excel متعدد الأوراق.
   تصدير قراءة فقط: لا يغيّر أي بيانات، ولا يستبدل نسخ Supabase الاحتياطي التلقائي. */
(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'settings', admin: true });
  if (!ctx) return;
  if (typeof XLSX === 'undefined') { GL.showMsg($('#backupMsg'), 'تعذر تحميل مكتبة Excel (XLSX). تأكد من الاتصال بالإنترنت ثم أعد فتح الصفحة.'); $('#exportBtn').disabled = true; return; }

  var YES = 'نعم', NO = 'لا';
  var CAR_CLASS = { small: 'صغيرة', medium: 'وسط', large: 'كبيرة' };
  var PAY_METHOD = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل' };
  var PAY_STATUS = { paid: 'مدفوعة', unpaid: 'غير مدفوعة' };
  var INV_STATUS = { issued: 'صادرة', cancelled: 'ملغاة' };
  var ROLE = { admin: 'مدير', cashier: 'كاشير' };
  var EVENT = { earn: 'اكتساب', redeem: 'استخدام مجاني', reverse_earn: 'عكس اكتساب', reverse_redeem: 'عكس استخدام' };
  var ACTION = { INSERT: 'إضافة', UPDATE: 'تعديل', DELETE: 'حذف' };
  var yn = function (v) { return v ? YES : NO; };
  var num = function (v) { return v == null ? null : Number(v); };
  var dt = function (v) { return v ? GL.fmtDateTime(v) : ''; };
  var day = function (v) { return v ? GL.fmtDate(v) : ''; };
  var json = function (v) { if (v == null) return ''; var s = JSON.stringify(v); return s.length > 30000 ? s.slice(0, 30000) + '…' : s; };

  var PK = { invoices: 'id', invoice_items: 'id', vehicles: 'id', employees: 'id', employee_private: 'employee_id', employee_advances: 'id', employee_deductions: 'id', wash_jobs: 'id', services: 'id', expenses: 'id', discount_codes: 'id', discount_approvals: 'id', loyalty_events: 'id', app_settings: 'key', profiles: 'id', audit_log: 'id' };
  var PAGE = 1000;
  async function fetchAll(table, select, orderCol) {
    var all = [], offset = 0, pk = PK[table];
    for (;;) {
      var q = GL.sb.from(table).select(select).order(orderCol, { ascending: true });
      if (pk && pk !== orderCol) q = q.order(pk, { ascending: true });
      var rows = await GL.q(q.range(offset, offset + PAGE - 1));
      all = all.concat(rows);
      setStep(table, all.length);
      if (rows.length < PAGE) break;
      offset += PAGE;
    }
    return all;
  }
  var progress = $('#progress');
  function setStep(table, count) { progress.textContent = 'جارٍ جلب: ' + table + (count != null ? ' — ' + count + ' صف حتى الآن' : '…'); }

  var wb, sheets = {};
  function addSheet(name, header, rows) {
    var ws = XLSX.utils.aoa_to_sheet([header].concat(rows));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  async function run() {
    var btn = $('#exportBtn'), msg = $('#backupMsg');
    GL.showMsg(msg, ''); GL.busy(btn, true, 'جارٍ التصدير…'); progress.textContent = 'جارٍ البدء…';
    try {
      wb = XLSX.utils.book_new();

      var profiles = await fetchAll('profiles', 'id,username,full_name,role,is_active,created_at', 'created_at');
      var pMap = {}; profiles.forEach(function (p) { pMap[p.id] = p.username || p.full_name || p.id.slice(0, 8); });
      var uname = function (id) { return id ? (pMap[id] || id.slice(0, 8)) : ''; };

      var employees = await fetchAll('employees', 'id,full_name,status,created_at,updated_at', 'created_at');
      var eMap = {}; employees.forEach(function (e) { eMap[e.id] = e.full_name; });
      var empName = function (id) { return id ? (eMap[id] || id.slice(0, 8)) : ''; };
      var ePriv = await fetchAll('employee_private', 'employee_id,phone,base_salary,hired_at,notes', 'employee_id');
      var privMap = {}; ePriv.forEach(function (p) { privMap[p.employee_id] = p; });

      var vehicles = await fetchAll('vehicles', 'id,plate_display,car_type,phone_normalized,paid_counter,total_paid_washes,total_free_washes,created_at,updated_at', 'created_at');
      var vMap = {}; vehicles.forEach(function (v) { vMap[v.id] = v.plate_display; });
      var plateOf = function (id) { return id ? (vMap[id] || id.slice(0, 8)) : ''; };

      var services = await fetchAll('services', 'id,name,description,is_active,image,sort_order,price_small,price_medium,price_large,created_at,updated_at', 'sort_order');

      var codes = await fetchAll('discount_codes', 'id,label,max_percent,is_active,created_at', 'created_at');
      var cMap = {}; codes.forEach(function (c) { cMap[c.id] = c.label; });

      var invoices = await fetchAll('invoices', 'id,invoice_no,plate_snapshot,car_type_snapshot,phone_snapshot,car_class,employee_id,subtotal,discount_amount,loyalty_discount,total,payment_method,payment_status,status,is_free_wash,paid_at,paid_by,cancelled_at,cancelled_by,cancel_reason,created_by,created_at', 'created_at');
      var iMap = {}; invoices.forEach(function (i) { iMap[i.id] = i.invoice_no; });
      var invNo = function (id) { return id ? (iMap[id] != null ? iMap[id] : id.slice(0, 8)) : ''; };

      var items = await fetchAll('invoice_items', 'invoice_id,service_id,name_snapshot,is_custom,base_price,final_price,adjustment_reason', 'invoice_id');
      var washJobs = await fetchAll('wash_jobs', 'invoice_id,vehicle_id,employee_id,commission_amount,washed_at', 'washed_at');
      var loyalty = await fetchAll('loyalty_events', 'invoice_id,vehicle_id,event_type,counter_after,created_by,created_at', 'created_at');
      var approvals = await fetchAll('discount_approvals', 'invoice_id,code_id,used_by,amount,reason,created_at', 'created_at');
      var expenses = await fetchAll('expenses', 'category,description,amount,expense_date,created_by,created_at', 'expense_date');
      var advances = await fetchAll('employee_advances', 'employee_id,amount,advance_date,deduct_month,note,created_by,created_at', 'advance_date');
      var deductions = await fetchAll('employee_deductions', 'employee_id,amount,deduction_date,reason,created_by,created_at', 'deduction_date');
      var settings = await fetchAll('app_settings', 'key,value,is_public,updated_at', 'key');
      var audit = await fetchAll('audit_log', 'table_name,record_id,action,old_data,new_data,changed_by,changed_at', 'changed_at');

      progress.textContent = 'جارٍ بناء ملف Excel…';

      addSheet('الفواتير', ['رقم الفاتورة', 'التاريخ', 'اللوحة', 'نوع السيارة', 'الجوال', 'الفئة', 'الموظف', 'المجموع الفرعي', 'الخصم', 'خصم الولاء', 'الإجمالي', 'طريقة الدفع', 'حالة الدفع', 'الحالة', 'غسلة مجانية', 'أصدرها', 'تاريخ الدفع', 'دفعها', 'تاريخ الإلغاء', 'ألغاها', 'سبب الإلغاء'],
        invoices.map(function (i) { return [i.invoice_no, dt(i.created_at), i.plate_snapshot, i.car_type_snapshot || '', i.phone_snapshot || '', CAR_CLASS[i.car_class] || i.car_class, empName(i.employee_id), num(i.subtotal), num(i.discount_amount), num(i.loyalty_discount), num(i.total), PAY_METHOD[i.payment_method] || '', PAY_STATUS[i.payment_status] || i.payment_status, INV_STATUS[i.status] || i.status, yn(i.is_free_wash), uname(i.created_by), dt(i.paid_at), uname(i.paid_by), dt(i.cancelled_at), uname(i.cancelled_by), i.cancel_reason || '']; }));

      addSheet('تفاصيل الفواتير', ['رقم الفاتورة', 'اسم البند', 'مخصصة؟', 'السعر الأساسي', 'السعر النهائي', 'سبب الزيادة'],
        items.map(function (x) { return [invNo(x.invoice_id), x.name_snapshot, yn(x.is_custom), num(x.base_price), num(x.final_price), x.adjustment_reason || '']; }));

      addSheet('السيارات', ['اللوحة', 'نوع السيارة', 'الجوال', 'عدّاد المدفوعة الحالي', 'إجمالي المدفوعة', 'إجمالي المجانية', 'أول تسجيل', 'آخر تحديث'],
        vehicles.map(function (v) { return [v.plate_display, v.car_type || '', v.phone_normalized || '', v.paid_counter, v.total_paid_washes, v.total_free_washes, dt(v.created_at), dt(v.updated_at)]; }));

      addSheet('الموظفون', ['الاسم', 'الحالة', 'الجوال', 'الراتب الأساسي', 'تاريخ المباشرة', 'ملاحظات', 'تاريخ الإضافة'],
        employees.map(function (e) { var p = privMap[e.id] || {}; return [e.full_name, e.status === 'active' ? 'نشط' : 'غير نشط', p.phone || '', num(p.base_salary), day(p.hired_at), p.notes || '', dt(e.created_at)]; }));

      addSheet('السلف', ['الموظف', 'المبلغ', 'تاريخ السلفة', 'تُخصم من شهر', 'ملاحظة', 'أضافها', 'تاريخ الإضافة'],
        advances.map(function (a) { return [empName(a.employee_id), num(a.amount), day(a.advance_date), (a.deduct_month || '').slice(0, 7), a.note || '', uname(a.created_by), dt(a.created_at)]; }));

      addSheet('الخصومات', ['الموظف', 'المبلغ', 'التاريخ', 'السبب', 'أضافها', 'تاريخ الإضافة'],
        deductions.map(function (d) { return [empName(d.employee_id), num(d.amount), day(d.deduction_date), d.reason, uname(d.created_by), dt(d.created_at)]; }));

      addSheet('عمليات الغسيل', ['رقم الفاتورة', 'اللوحة', 'الموظف', 'مبلغ العمولة', 'تاريخ الغسلة'],
        washJobs.map(function (w) { return [invNo(w.invoice_id), plateOf(w.vehicle_id), empName(w.employee_id), num(w.commission_amount), dt(w.washed_at)]; }));

      addSheet('الخدمات والأسعار', ['الاسم', 'الوصف', 'مفعّلة؟', 'صغيرة', 'وسط', 'كبيرة', 'الصورة', 'الترتيب', 'تاريخ الإضافة', 'آخر تعديل'],
        services.map(function (s) { return [s.name, s.description || '', yn(s.is_active), num(s.price_small), num(s.price_medium), num(s.price_large), s.image || '', s.sort_order, dt(s.created_at), dt(s.updated_at)]; }));

      addSheet('المصروفات', ['البند', 'الوصف', 'المبلغ', 'التاريخ', 'أضافه', 'تاريخ الإضافة'],
        expenses.map(function (e) { return [e.category, e.description || '', num(e.amount), day(e.expense_date), uname(e.created_by), dt(e.created_at)]; }));

      addSheet('أكواد الخصم', ['الاسم الداخلي', 'أقصى نسبة %', 'مفعّل؟', 'تاريخ الإنشاء'],
        codes.map(function (c) { return [c.label, c.max_percent == null ? '' : num(c.max_percent), yn(c.is_active), dt(c.created_at)]; }));

      addSheet('استخدامات الخصم', ['رقم الفاتورة', 'الكود', 'استخدمه', 'المبلغ', 'السبب', 'التاريخ'],
        approvals.map(function (a) { return [invNo(a.invoice_id), cMap[a.code_id] || '', uname(a.used_by), num(a.amount), a.reason, dt(a.created_at)]; }));

      addSheet('أحداث الولاء', ['رقم الفاتورة', 'اللوحة', 'نوع الحدث', 'العدّاد بعد الحدث', 'بواسطة', 'التاريخ'],
        loyalty.map(function (l) { return [invNo(l.invoice_id), plateOf(l.vehicle_id), EVENT[l.event_type] || l.event_type, l.counter_after, uname(l.created_by), dt(l.created_at)]; }));

      addSheet('الإعدادات', ['المفتاح', 'القيمة', 'عام (يراه الكاشير)؟', 'آخر تحديث'],
        settings.map(function (s) { return [s.key, typeof s.value === 'string' ? s.value : JSON.stringify(s.value), yn(s.is_public), dt(s.updated_at)]; }));

      addSheet('المستخدمون', ['رقم الدخول', 'الاسم', 'الدور', 'مفعّل؟', 'تاريخ الإضافة'],
        profiles.map(function (p) { return [p.username || '', p.full_name || '', ROLE[p.role] || p.role, yn(p.is_active), dt(p.created_at)]; }));

      addSheet('سجل التدقيق', ['الجدول', 'المعرّف', 'العملية', 'بواسطة', 'التاريخ', 'البيانات قبل', 'البيانات بعد'],
        audit.map(function (a) { return [a.table_name, a.record_id || '', ACTION[a.action] || a.action, uname(a.changed_by), dt(a.changed_at), json(a.old_data), json(a.new_data)]; }));

      var stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
      XLSX.writeFile(wb, 'green-line-backup-' + stamp + '.xlsx');
      progress.textContent = '';
      GL.showMsg(msg, 'تم إنشاء الملف وتنزيله (' + invoices.length + ' فاتورة، ' + employees.length + ' موظف، ' + vehicles.length + ' سيارة).', true);
    } catch (e) {
      progress.textContent = '';
      GL.showMsg(msg, GL.errText(e));
    } finally { GL.busy(btn, false); }
  }
  $('#exportBtn').addEventListener('click', run);
})();
