(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'reports', admin: true });
  if (!ctx) return;
  var last = null, mode = 'summary';
  var today = GL.todayStr();
  $('#repFrom').value = today; $('#repTo').value = today;

  function setRange(k) {
    var t = GL.todayStr(), f = t, to = t;
    if (k === 'yesterday') { f = GL.addDays(t, -1); to = f; }
    else if (k === 'week') f = GL.addDays(t, -6);
    else if (k === 'month') f = t.slice(0, 8) + '01';
    else if (k === 'lastmonth') {
      var first = t.slice(0, 8) + '01'; to = GL.addDays(first, -1); f = to.slice(0, 8) + '01';
    }
    $('#repFrom').value = f; $('#repTo').value = to; run();
  }
  GL.$$('[data-range]').forEach(function (b) { b.addEventListener('click', function () { setRange(b.dataset.range); }); });
  $('#repRun').addEventListener('click', run);

  function setMode(m) {
    mode = m;
    GL.$$('#repModeSeg button').forEach(function (x) { x.setAttribute('aria-checked', String(x.dataset.mode === m)); });
    $('#detailFilters').hidden = m !== 'detailed';
    $('#repOut').hidden = m === 'detailed';
    $('#repDetailed').hidden = m !== 'detailed';
  }
  $('#repModeSeg').addEventListener('click', function (e) { var b = e.target.closest('button[data-mode]'); if (b) setMode(b.dataset.mode); });
  setMode('summary');
  ['filterInvNo', 'filterAmountMin', 'filterAmountMax'].forEach(function (id) { $('#' + id).addEventListener('input', renderDetailed); });

  async function run() {
    var f = $('#repFrom').value, t = $('#repTo').value, msg = $('#repMsg'), out = $('#repOut'), btn = $('#repRun');
    GL.showMsg(msg, '');
    if (!f || !t || t < f) { GL.showMsg(msg, 'اختر فترة صحيحة'); return; }
    GL.busy(btn, true, 'جارٍ الحساب…'); out.innerHTML = '<p class="loading">جارٍ إعداد التقرير…</p>'; $('#repDetailed').innerHTML = '';
    try {
      var r = await Promise.all([
        GL.rpc('report_summary', { p_from: f, p_to: t }),
        GL.rpc('report_daily', { p_from: f, p_to: t }),
        GL.q(GL.sb.from('invoices').select('invoice_no,total,created_at,plate_snapshot,payment_method,payment_status,status')
          .gte('created_at', GL.zonedStart(f).toISOString())
          .lt('created_at', GL.zonedStart(GL.addDays(t, 1)).toISOString())
          .order('created_at', { ascending: false }).limit(5000))
      ]);
      last = { s: r[0], d: r[1], detail: r[2] }; render(); renderDetailed(); $('#repCsv').hidden = false;
    } catch (e) { out.innerHTML = ''; GL.showMsg(msg, GL.errText(e)); $('#repCsv').hidden = true; }
    finally { GL.busy(btn, false); }
  }

  function matchesFilters(row) {
    var qNo = GL.latinDigits($('#filterInvNo').value).trim();
    if (qNo && String(row.invoice_no).indexOf(qNo) === -1) return false;
    var min = GL.num($('#filterAmountMin').value), max = GL.num($('#filterAmountMax').value);
    if (!isNaN(min) && Number(row.total) < min) return false;
    if (!isNaN(max) && Number(row.total) > max) return false;
    return true;
  }
  function renderDetailed() {
    if (!last || !last.detail) return;
    var rows = last.detail.filter(matchesFilters);
    var sum = rows.reduce(function (a, r) { return a + Number(r.total); }, 0);
    function badge(r) {
      if (r.status === 'cancelled') return '<span class="badge red">ملغاة</span>';
      if (r.payment_status === 'unpaid') return '<span class="badge orange">غير مدفوعة</span>';
      return '<span class="badge green">مدفوعة</span>';
    }
    var h = '<div class="card"><div class="row between"><h2 style="margin:0">الفواتير</h2><span>' + rows.length + ' فاتورة — ' + GL.money(sum) + '</span></div>';
    h += rows.length ? '<div class="tablewrap"><table><thead><tr><th>رقم الفاتورة</th><th>التاريخ والوقت</th><th>اللوحة</th><th class="num">المبلغ</th><th>الحالة</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + esc(GL.invoiceLabel(r.invoice_no)) + '</td><td>' + esc(GL.fmtDateTime(r.created_at)) + '</td><td>' + esc(r.plate_snapshot) + '</td><td class="num">' + GL.money(r.total) + '</td><td>' + badge(r) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' : '<p class="empty">لا توجد فواتير مطابقة للفلاتر.</p>';
    h += '</div>';
    $('#repDetailed').innerHTML = h;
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
    rows.push([], ['رقم الفاتورة', 'التاريخ والوقت', 'اللوحة', 'المبلغ', 'الحالة']);
    (last.detail || []).forEach(function (r) {
      var st = r.status === 'cancelled' ? 'ملغاة' : (r.payment_status === 'unpaid' ? 'غير مدفوعة' : 'مدفوعة');
      rows.push([r.invoice_no, r.created_at, r.plate_snapshot, Number(r.total), st]);
    });
    GL.csv('green-line-report-' + s.from + '_' + s.to + '.csv', rows);
  });
  run();
})();
