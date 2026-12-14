(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'expenses', admin: true });
  if (!ctx) return;
  var CATS = ['إيجار', 'كهرباء', 'ماء', 'مواد تنظيف', 'صيانة', 'مواصلات', 'نثريات'];
  $('#expMonth').value = GL.todayStr().slice(0, 7);
  var rows = [];
  async function load() {
    var m = $('#expMonth').value; if (!m) return;
    var from = m + '-01', to = GL.addDays(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
    try {
      rows = await GL.q(GL.sb.from('expenses').select('id,category,description,amount,expense_date').gte('expense_date', from).lte('expense_date', to).order('expense_date', { ascending: false }));
      var total = rows.reduce(function (a, r) { return a + Number(r.amount); }, 0), by = {};
      rows.forEach(function (r) { by[r.category] = (by[r.category] || 0) + Number(r.amount); });
      $('#expSummary').innerHTML = '<div class="stats"><div class="stat"><b>' + GL.money(total) + '</b><span>إجمالي المصروفات</span></div><div class="stat"><b>' + rows.length + '</b><span>عدد العمليات</span></div></div>' +
        (rows.length ? '<div class="card"><h2>حسب البند</h2>' + Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).map(function (k) { return '<div class="row between"><span>' + esc(k) + '</span><b>' + GL.money(by[k]) + '</b></div>'; }).join('') + '</div>' : '');
      $('#expList').innerHTML = rows.length ? '<div class="card"><ul class="hist">' + rows.map(function (r) {
        return '<li><div class="row between"><strong>' + esc(r.category) + '</strong><b>' + GL.money(r.amount) + '</b></div><div class="hint">' + esc(GL.fmtDay(r.expense_date)) + (r.description ? ' · ' + esc(r.description) : '') + '</div>' +
          '<button class="btn btn-ghost btn-sm" data-del="' + esc(r.id) + '">حذف</button></li>';
      }).join('') + '</ul></div>' : '<p class="empty">لا توجد مصروفات في هذا الشهر.</p>';
    } catch (e) { $('#expList').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#expMonth').addEventListener('change', load);
  $('#addExp').addEventListener('click', function () {
    GL.formSheet({
      title: 'مصروف جديد',
      fields: [
        { name: 'category', label: 'البند', required: true, minLen: 2, maxLength: 50, list: CATS },
        { name: 'amount', label: 'المبلغ', type: 'number', required: true, min: 0.01 },
        { name: 'expense_date', label: 'التاريخ', type: 'date', required: true, value: GL.todayStr() },
        { name: 'description', label: 'ملاحظة', maxLength: 200 }
      ],
      onSubmit: async function (v) { await GL.q(GL.sb.from('expenses').insert({ category: v.category, amount: v.amount, expense_date: v.expense_date, description: v.description })); }
    }).then(function (ok) { if (ok) { GL.toast('تمت الإضافة', 'ok'); load(); } });
  });
  $('#expList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-del]'); if (!b) return;
    if (!await GL.confirm('حذف هذا المصروف؟ سيبقى أثر الحذف في سجل التدقيق.', { danger: true, okText: 'حذف' })) return;
    try { await GL.q(GL.sb.from('expenses').delete().eq('id', b.dataset.del)); GL.toast('تم الحذف', 'ok'); load(); }
    catch (err) { GL.toast(GL.errText(err), 'err'); }
  });
  load();
})();
