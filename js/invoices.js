(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'invoices' });
  if (!ctx) return;
  var today = GL.todayStr();
  $('#dateFrom').value = today; $('#dateTo').value = today;
  $('#scopeHint').textContent = ctx.isAdmin ? 'تظهر كل الفواتير في الفترة المحددة (حتى 200 فاتورة).' : 'تظهر فواتيرك التي أصدرتها خلال آخر 24 ساعة فقط.';
  if (!ctx.isAdmin) { $('#dateFrom').closest('.grid3').hidden = false; }

  async function load() {
    var list = $('#invList'), sum = $('#invSummary');
    list.innerHTML = '<p class="loading">جارٍ التحميل…</p>'; sum.innerHTML = '';
    try {
      var q = GL.sb.from('invoices').select('id,invoice_no,created_at,plate_snapshot,total,status,payment_status,is_free_wash').order('created_at', { ascending: false }).limit(200);
      var no = GL.latinDigits($('#invNo').value).replace(/\D/g, '');
      if (no) q = q.eq('invoice_no', Number(no));
      else {
        var f = $('#dateFrom').value, t = $('#dateTo').value;
        if (!f || !t || t < f) { list.innerHTML = '<p class="msg">اختر فترة صحيحة</p>'; return; }
        q = q.gte('created_at', GL.zonedStart(f).toISOString()).lt('created_at', GL.zonedStart(GL.addDays(t, 1)).toISOString());
      }
      var st = $('#statusFilter').value;
      if (st === 'cancelled') q = q.eq('status', 'cancelled');
      else if (st === 'paid') q = q.eq('status', 'issued').eq('payment_status', 'paid');
      else if (st === 'unpaid') q = q.eq('status', 'issued').eq('payment_status', 'unpaid');
      var rows = await GL.q(q);
      if (!rows.length) { list.innerHTML = '<p class="empty">لا توجد فواتير في هذه الفترة.</p>'; return; }
      var paid = rows.filter(function (r) { return r.status === 'issued' && r.payment_status === 'paid'; });
      var total = paid.reduce(function (a, r) { return a + Number(r.total); }, 0);
      sum.innerHTML = '<div class="stats"><div class="stat"><b>' + rows.length + '</b><span>عدد الفواتير</span></div><div class="stat"><b>' + GL.money(total) + '</b><span>مدفوعة (في القائمة)</span></div></div>' +
        (rows.length >= 200 ? '<p class="msg">تم عرض أول 200 فاتورة فقط. ضيّق الفترة.</p>' : '');
      list.innerHTML = '<div class="card"><ul class="hist">' + rows.map(function (r) {
        var b = r.status === 'cancelled' ? '<span class="badge red">ملغاة</span>' : r.payment_status === 'unpaid' ? '<span class="badge orange">غير مدفوعة</span>' : '<span class="badge green">مدفوعة</span>';
        if (r.is_free_wash) b += ' <span class="badge green">مجانية</span>';
        return '<li><a href="invoice.html?id=' + encodeURIComponent(r.id) + '"><div class="row between"><strong>' + esc(GL.invoiceLabel(r.invoice_no)) + ' · ' + esc(r.plate_snapshot) + '</strong><span>' + GL.money(r.total) + '</span></div><div class="hint">' + esc(GL.fmtDateTime(r.created_at)) + ' ' + b + '</div></a></li>';
      }).join('') + '</ul></div>';
    } catch (e) { list.innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#fForm').addEventListener('submit', function (e) { e.preventDefault(); load(); });
  load();
})();
