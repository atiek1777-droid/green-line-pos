(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'reports', admin: true });
  if (!ctx) return;
  var last = null;
  var today = GL.todayStr();
  $('#repFrom').value = today; $('#repTo').value = today;

  function setRange(k) {
    var t = GL.todayStr(), f = t, to = t;
    if (k === 'week') f = GL.addDays(t, -6);
    else if (k === 'month') f = t.slice(0, 8) + '01';
    else if (k === 'lastmonth') {
      var first = t.slice(0, 8) + '01'; to = GL.addDays(first, -1); f = to.slice(0, 8) + '01';
    }
    $('#repFrom').value = f; $('#repTo').value = to; run();
  }
  GL.$$('[data-range]').forEach(function (b) { b.addEventListener('click', function () { setRange(b.dataset.range); }); });
  $('#repRun').addEventListener('click', run);

  async function run() {
    var f = $('#repFrom').value, t = $('#repTo').value, msg = $('#repMsg'), out = $('#repOut'), btn = $('#repRun');
    GL.showMsg(msg, '');
    if (!f || !t || t < f) { GL.showMsg(msg, 'اختر فترة صحيحة'); return; }
    GL.busy(btn, true, 'جارٍ الحساب…'); out.innerHTML = '<p class="loading">جارٍ إعداد التقرير…</p>';
    try {
      var r = await Promise.all([GL.rpc('report_summary', { p_from: f, p_to: t }), GL.rpc('report_daily', { p_from: f, p_to: t })]);
      last = { s: r[0], d: r[1] }; render(); $('#repCsv').hidden = false;
    } catch (e) { out.innerHTML = ''; GL.showMsg(msg, GL.errText(e)); $('#repCsv').hidden = true; }
    finally { GL.busy(btn, false); }
  }
  function render() {
    var s = last.s, d = last.d, max = Math.max.apply(null, d.map(function (x) { return Number(x.sales); }).concat([1]));
    var profit = Number(s.net_profit);
    var h = '<div class="stats">' +
      '<div class="stat"><b>' + GL.money(s.sales_total) + '</b><span>إجمالي المبيعات (المدفوعة)</span></div>' +
      '<div class="stat"><b>' + s.cars_count + '</b><span>عدد السيارات</span></div>' +
      '<div class="stat"><b>' + s.invoices_count + '</b><span>عدد الفواتير (منها ' + s.free_washes + ' مجانية)</span></div>' +
      '<div class="stat"><b>' + GL.money(s.unpaid_total) + '</b><span>غير مدفوعة (ذمم)</span></div>' +
      '<div class="stat"><b>' + GL.money(s.expenses_total) + '</b><span>المصروفات</span></div>' +
      '<div class="stat"><b>' + GL.money(s.payroll_cost) + '</b><span>تكلفة الرواتب</span></div>' +
      '<div class="stat ' + (profit >= 0 ? 'profit' : 'loss') + '"><b>' + GL.money(profit) + '</b><span>صافي الربح</span></div>' +
      '<div class="stat"><b>' + s.cancelled_count + '</b><span>فواتير ملغاة</span></div></div>';
    h += '<div class="card"><h2>طريقة الحساب</h2><p>صافي الربح = المبيعات المدفوعة − المصروفات − تكلفة الرواتب</p>' +
      '<p class="hint">تكلفة الرواتب = الأساسي (' + GL.money(s.payroll_base_cost) + ') + العمولات (' + GL.money(s.payroll_commissions) + ') − الخصومات (' + GL.money(s.payroll_deductions) + ').<br>' +
      'الأساسي يُوزَّع يومياً على أيام الشهر ويعتمد على الموظفين النشطين حالياً. السلف لا تُحتسب تكلفة إضافية لأنها دفعة مقدمة من الراتب. المبيعات تُحتسب بتاريخ إنشاء الفاتورة.</p></div>';
    if (d.length) h += '<div class="card"><h2>المبيعات اليومية</h2><div class="bars" role="img" aria-label="رسم المبيعات اليومية">' + d.map(function (x) {
      return '<i title="' + esc(x.day) + ': ' + esc(GL.money(x.sales)) + '" style="height:' + Math.max(2, Math.round(Number(x.sales) / max * 100)) + '%"></i>'; }).join('') + '</div></div>';
    h += '<div class="card"><h2>إيراد كل خدمة</h2>' + (s.revenue_by_service.length ? '<div class="tablewrap"><table><thead><tr><th>الخدمة</th><th class="num">العدد</th><th class="num">الإيراد</th></tr></thead><tbody>' +
      s.revenue_by_service.map(function (x) { return '<tr><td>' + esc(x.service) + (x.is_custom ? ' <span class="badge orange">مخصصة</span>' : '') + '</td><td class="num">' + x.count + '</td><td class="num">' + GL.money(x.revenue) + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="hint">مجموع بنود الفواتير قبل الخصومات على مستوى الفاتورة.</p>' : '<p class="empty">لا توجد مبيعات.</p>') + '</div>';
    h += '<div class="card"><h2>التفصيل اليومي</h2><div class="tablewrap"><table><thead><tr><th>اليوم</th><th class="num">الفواتير</th><th class="num">السيارات</th><th class="num">المبيعات</th></tr></thead><tbody>' +
      d.map(function (x) { return '<tr><td>' + esc(GL.fmtDay(x.day)) + '</td><td class="num">' + x.invoices_count + '</td><td class="num">' + x.cars_count + '</td><td class="num">' + GL.money(x.sales) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    $('#repOut').innerHTML = h;
  }
  $('#repCsv').addEventListener('click', function () {
    if (!last) return; var s = last.s, rows = [];
    rows.push(['تقرير GREEN LINE', s.from, s.to], [], ['البند', 'القيمة'],
      ['إجمالي المبيعات المدفوعة', Number(s.sales_total)], ['عدد السيارات', s.cars_count], ['عدد الفواتير', s.invoices_count], ['غسلات مجانية', s.free_washes],
      ['غير مدفوعة', Number(s.unpaid_total)], ['فواتير ملغاة', s.cancelled_count], ['المصروفات', Number(s.expenses_total)],
      ['الرواتب الأساسية', Number(s.payroll_base_cost)], ['العمولات', Number(s.payroll_commissions)], ['الخصومات', Number(s.payroll_deductions)],
      ['تكلفة الرواتب', Number(s.payroll_cost)], ['صافي الربح', Number(s.net_profit)], [], ['الخدمة', 'العدد', 'الإيراد']);
    s.revenue_by_service.forEach(function (x) { rows.push([x.service, x.count, Number(x.revenue)]); });
    rows.push([], ['اليوم', 'الفواتير', 'السيارات', 'المبيعات']);
    last.d.forEach(function (x) { rows.push([x.day, x.invoices_count, x.cars_count, Number(x.sales)]); });
    GL.csv('green-line-report-' + s.from + '_' + s.to + '.csv', rows);
  });
  run();
})();
