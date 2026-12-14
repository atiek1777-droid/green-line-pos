(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'employees', admin: true });
  if (!ctx) return;
  var emps = [], payRows = [];
  function priv(e) { var p = e.employee_private; return (Array.isArray(p) ? p[0] : p) || {}; }
  function empOptions(activeOnly) {
    return emps.filter(function (e) { return !activeOnly || e.status === 'active'; }).map(function (e) { return { value: e.id, label: e.full_name }; });
  }

  /* ---------- التبويبات ---------- */
  function showTab(k) {
    GL.$$('#tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === k)); });
    ['emp', 'pay', 'adv', 'ded'].forEach(function (t) { $('#tab-' + t).hidden = t !== k; });
    if (k === 'pay') loadPay(); if (k === 'adv') loadAdv(); if (k === 'ded') loadDed();
  }
  $('#tabs').addEventListener('click', function (e) { var b = e.target.closest('button[data-tab]'); if (b) showTab(b.dataset.tab); });

  /* ---------- الموظفون ---------- */
  async function loadEmps() {
    try {
      emps = await GL.q(GL.sb.from('employees').select('id,full_name,status,employee_private(phone,base_salary,hired_at,notes)').order('full_name'));
      $('#empList').innerHTML = emps.length ? '<div class="card tablewrap"><table><thead><tr><th>الاسم</th><th>الجوال</th><th class="num">الراتب الأساسي</th><th>الحالة</th><th></th></tr></thead><tbody>' +
        emps.map(function (e) {
          var p = priv(e);
          return '<tr><td><strong>' + esc(e.full_name) + '</strong></td><td dir="ltr">' + esc(p.phone || '—') + '</td><td class="num">' + GL.money(p.base_salary || 0) + '</td><td>' +
            (e.status === 'active' ? '<span class="badge green">نشط</span>' : '<span class="badge">غير نشط</span>') + '</td><td><button class="btn btn-ghost btn-sm" data-edit="' + esc(e.id) + '">تعديل</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="empty">لا يوجد موظفون. اضغط «+ موظف» لإضافة أول موظف.</p>';
    } catch (e) { $('#empList').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  function empForm(e) {
    e = e || {}; var p = e.id ? priv(e) : {};
    return GL.formSheet({
      title: e.id ? 'تعديل موظف' : 'موظف جديد',
      fields: [
        { name: 'full_name', label: 'الاسم', required: true, minLen: 2, maxLength: 100, value: e.full_name },
        { name: 'phone', label: 'الجوال', type: 'tel', dir: 'ltr', maxLength: 20, value: p.phone },
        { name: 'base_salary', label: 'الراتب الأساسي الشهري', type: 'number', required: true, min: 0, value: p.base_salary == null ? 0 : p.base_salary },
        { name: 'hired_at', label: 'تاريخ المباشرة', type: 'date', value: p.hired_at },
        { name: 'notes', label: 'ملاحظات', type: 'textarea', value: p.notes },
        { name: 'active', label: 'نشط (يظهر في شاشة الكاشير)', type: 'checkbox', value: e.id ? e.status === 'active' : true }
      ],
      onSubmit: async function (v) {
        var id = e.id, status = v.active ? 'active' : 'inactive';
        if (id) await GL.q(GL.sb.from('employees').update({ full_name: v.full_name, status: status }).eq('id', id));
        else { var r = await GL.q(GL.sb.from('employees').insert({ full_name: v.full_name, status: status }).select('id').single()); id = r.id; }
        await GL.q(GL.sb.from('employee_private').upsert({ employee_id: id, phone: v.phone, base_salary: v.base_salary, hired_at: v.hired_at, notes: v.notes }, { onConflict: 'employee_id' }));
      }
    }).then(function (ok) { if (ok) { GL.toast('تم الحفظ', 'ok'); loadEmps(); } });
  }
  $('#addEmp').addEventListener('click', function () { empForm(); });
  $('#empList').addEventListener('click', function (ev) { var b = ev.target.closest('[data-edit]'); if (b) empForm(emps.find(function (x) { return x.id === b.dataset.edit; })); });

  /* ---------- الرواتب ---------- */
  $('#payMonth').value = GL.todayStr().slice(0, 7);
  $('#payMonth').addEventListener('change', loadPay);
  async function loadPay() {
    var m = $('#payMonth').value, out = $('#payOut'); if (!m) return;
    out.innerHTML = '<p class="loading">جارٍ الحساب…</p>';
    var mode = (await GL.q(GL.sb.from('app_settings').select('key,value').in('key', ['commission_mode', 'commission_value']))).reduce(function (a, r) { a[r.key] = r.value; return a; }, {});
    $('#payNote').textContent = 'الصافي = الأساسي + العمولات − السلف (المقرر خصمها في هذا الشهر) − الخصومات. العمولة: ' +
      ({ none: 'غير مفعّلة', percent: mode.commission_value + '% من إجمالي الفاتورة', fixed: mode.commission_value + ' لكل غسلة' }[mode.commission_mode] || '—') + ' (تغيّر من الإعدادات).';
    try {
      payRows = await GL.rpc('payroll_for_month', { p_month: m + '-01' });
      if (!payRows.length) { out.innerHTML = '<p class="empty">لا توجد بيانات رواتب. أضف موظفين أولاً.</p>'; return; }
      var sum = function (k) { return payRows.reduce(function (a, r) { return a + Number(r[k]); }, 0); };
      out.innerHTML = '<div class="card tablewrap"><table><thead><tr><th>الموظف</th><th class="num">الأساسي</th><th class="num">العمولات</th><th class="num">السلف</th><th class="num">الخصومات</th><th class="num">الصافي</th></tr></thead><tbody>' +
        payRows.map(function (r) { return '<tr><td>' + esc(r.full_name) + (r.status !== 'active' ? ' <span class="badge">غير نشط</span>' : '') + '</td><td class="num">' + GL.money(r.base_salary) + '</td><td class="num">' + GL.money(r.commissions) + '</td><td class="num">' + GL.money(r.advances) + '</td><td class="num">' + GL.money(r.deductions) + '</td><td class="num"><strong>' + GL.money(r.net_salary) + '</strong></td></tr>'; }).join('') +
        '</tbody><tfoot><tr><td>المجموع</td><td class="num">' + GL.money(sum('base_salary')) + '</td><td class="num">' + GL.money(sum('commissions')) + '</td><td class="num">' + GL.money(sum('advances')) + '</td><td class="num">' + GL.money(sum('deductions')) + '</td><td class="num">' + GL.money(sum('net_salary')) + '</td></tr></tfoot></table></div>';
    } catch (e) { out.innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#payCsv').addEventListener('click', function () {
    if (!payRows.length) { GL.toast('لا توجد بيانات للتصدير', 'err'); return; }
    var rows = [['الموظف', 'الأساسي', 'العمولات', 'السلف', 'الخصومات', 'الصافي']];
    payRows.forEach(function (r) { rows.push([r.full_name, Number(r.base_salary), Number(r.commissions), Number(r.advances), Number(r.deductions), Number(r.net_salary)]); });
    GL.csv('green-line-payroll-' + $('#payMonth').value + '.csv', rows);
  });

  /* ---------- السلف ---------- */
  async function loadAdv() {
    var box = $('#advList'); box.innerHTML = '<p class="loading">جارٍ التحميل…</p>';
    try {
      var rows = await GL.q(GL.sb.from('employee_advances').select('id,amount,advance_date,deduct_month,note,employees(full_name)').order('advance_date', { ascending: false }).limit(100));
      box.innerHTML = rows.length ? '<div class="card"><ul class="hist">' + rows.map(function (r) {
        return '<li><div class="row between"><strong>' + esc(r.employees ? r.employees.full_name : '—') + '</strong><b>' + GL.money(r.amount) + '</b></div><div class="hint">' + esc(GL.fmtDay(r.advance_date)) + ' · تُخصم من راتب ' + esc(r.deduct_month.slice(0, 7)) + (r.note ? ' · ' + esc(r.note) : '') + '</div><button class="btn btn-ghost btn-sm" data-deladv="' + esc(r.id) + '">حذف</button></li>';
      }).join('') + '</ul></div>' : '<p class="empty">لا توجد سلف مسجلة.</p>';
    } catch (e) { box.innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#addAdv').addEventListener('click', function () {
    if (!emps.length) { GL.toast('أضف موظفاً أولاً', 'err'); return; }
    GL.formSheet({
      title: 'سلفة جديدة',
      fields: [
        { name: 'employee_id', label: 'الموظف', type: 'select', required: true, options: empOptions(true) },
        { name: 'amount', label: 'المبلغ', type: 'number', required: true, min: 0.01 },
        { name: 'advance_date', label: 'تاريخ السلفة', type: 'date', required: true, value: GL.todayStr() },
        { name: 'deduct_month', label: 'تُخصم من راتب شهر', type: 'month', required: true, value: GL.todayStr().slice(0, 7) },
        { name: 'note', label: 'ملاحظة', maxLength: 200 }
      ],
      onSubmit: async function (v) { await GL.q(GL.sb.from('employee_advances').insert({ employee_id: v.employee_id, amount: v.amount, advance_date: v.advance_date, deduct_month: v.deduct_month + '-01', note: v.note })); }
    }).then(function (ok) { if (ok) { GL.toast('تمت إضافة السلفة', 'ok'); loadAdv(); } });
  });

  /* ---------- الخصومات ---------- */
  async function loadDed() {
    var box = $('#dedList'); box.innerHTML = '<p class="loading">جارٍ التحميل…</p>';
    try {
      var rows = await GL.q(GL.sb.from('employee_deductions').select('id,amount,deduction_date,reason,employees(full_name)').order('deduction_date', { ascending: false }).limit(100));
      box.innerHTML = rows.length ? '<div class="card"><ul class="hist">' + rows.map(function (r) {
        return '<li><div class="row between"><strong>' + esc(r.employees ? r.employees.full_name : '—') + '</strong><b>' + GL.money(r.amount) + '</b></div><div class="hint">' + esc(GL.fmtDay(r.deduction_date)) + ' · ' + esc(r.reason) + '</div><button class="btn btn-ghost btn-sm" data-deldec="' + esc(r.id) + '">حذف</button></li>';
      }).join('') + '</ul></div>' : '<p class="empty">لا توجد خصومات مسجلة.</p>';
    } catch (e) { box.innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#addDed').addEventListener('click', function () {
    if (!emps.length) { GL.toast('أضف موظفاً أولاً', 'err'); return; }
    GL.formSheet({
      title: 'خصم جديد',
      fields: [
        { name: 'employee_id', label: 'الموظف', type: 'select', required: true, options: empOptions(true) },
        { name: 'amount', label: 'المبلغ', type: 'number', required: true, min: 0.01 },
        { name: 'deduction_date', label: 'التاريخ', type: 'date', required: true, value: GL.todayStr() },
        { name: 'reason', label: 'السبب', required: true, minLen: 3, maxLength: 200 }
      ],
      onSubmit: async function (v) { await GL.q(GL.sb.from('employee_deductions').insert({ employee_id: v.employee_id, amount: v.amount, deduction_date: v.deduction_date, reason: v.reason })); }
    }).then(function (ok) { if (ok) { GL.toast('تمت إضافة الخصم', 'ok'); loadDed(); } });
  });
  async function del(table, id, reload) {
    if (!await GL.confirm('حذف هذا السجل؟ سيبقى أثر الحذف في سجل التدقيق.', { danger: true, okText: 'حذف' })) return;
    try { await GL.q(GL.sb.from(table).delete().eq('id', id)); GL.toast('تم الحذف', 'ok'); reload(); } catch (e) { GL.toast(GL.errText(e), 'err'); }
  }
  $('#advList').addEventListener('click', function (e) { var b = e.target.closest('[data-deladv]'); if (b) del('employee_advances', b.dataset.deladv, loadAdv); });
  $('#dedList').addEventListener('click', function (e) { var b = e.target.closest('[data-deldec]'); if (b) del('employee_deductions', b.dataset.deldec, loadDed); });

  loadEmps();
})();
