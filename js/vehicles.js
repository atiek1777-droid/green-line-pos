(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'vehicles' });
  if (!ctx) return;
  var required = Number(GL.settings.loyalty_paid_required) || 4;
  var loyaltyOn = GL.settings.loyalty_enabled !== false;

  function invoiceRow(i) {
    var badges = '';
    if (i.status === 'cancelled') badges += '<span class="badge red">ملغاة</span> ';
    else if (i.payment_status === 'unpaid') badges += '<span class="badge orange">غير مدفوعة</span> ';
    if (i.is_free_wash) badges += '<span class="badge green">مجانية</span> ';
    var items = (i.items || []).map(function (x) { return esc(x.name); }).join('، ');
    return '<li><a href="invoice.html?id=' + encodeURIComponent(i.id) + '"><div class="row between"><strong>' + esc(GL.invoiceLabel(i.invoice_no)) + '</strong><span>' + GL.money(i.total) + '</span></div>' +
      '<div class="hint">' + esc(GL.fmtDateTime(i.created_at)) + ' · ' + badges + '</div><div>' + (items || '—') + '</div></a></li>';
  }
  function card(v) {
    var pc = Math.min(v.paid_counter, required), pct = Math.round(pc / required * 100);
    var loy = !loyaltyOn ? '' :
      '<div class="vehicle-info"><div class="row between"><span>الولاء: ' + pc + ' / ' + required + ' غسلات مدفوعة</span>' +
      (v.free_wash_available ? '<span class="badge green">الغسلة القادمة مجانية</span>' : '') + '</div><div class="progress"><i style="width:' + pct + '%"></i></div></div>';
    return '<article class="vcard"><h2><span>' + esc(v.plate) + '</span>' + (v.car_type ? '<span class="badge blue">' + esc(v.car_type) + '</span>' : '') + '</h2>' +
      '<div class="hint">' + (v.phone ? '<span dir="ltr">' + esc(v.phone) + '</span> · ' : '') + 'مدفوعة: ' + v.total_paid_washes + ' · مجانية: ' + v.total_free_washes + '</div>' + loy +
      '<h3 style="margin-top:.8rem">آخر الفواتير</h3>' +
      (v.invoices.length ? '<ul class="hist">' + v.invoices.map(invoiceRow).join('') + '</ul>' : '<p class="empty">لا توجد فواتير بعد.</p>') + '</article>';
  }

  async function run(q) {
    var out = $('#vResults'), msg = $('#vMsg'), btn = $('#vBtn');
    GL.showMsg(msg, '');
    q = (q || '').trim();
    if (q.length < 2) { GL.showMsg(msg, 'اكتب حرفين على الأقل من اللوحة أو 9 أرقام من الجوال'); return; }
    GL.busy(btn, true, 'جارٍ البحث…'); out.innerHTML = '<p class="loading">جارٍ البحث…</p>';
    try {
      var list = await GL.rpc('search_vehicle', { p_query: q });
      out.innerHTML = list.length ? list.map(card).join('') : '<p class="empty">لا توجد نتائج. تأكد من الرقم، وللجوال اكتب 9 أرقام فأكثر.</p>';
    } catch (e) { out.innerHTML = ''; GL.showMsg(msg, GL.errText(e)); }
    finally { GL.busy(btn, false); }
  }
  $('#vForm').addEventListener('submit', function (e) { e.preventDefault(); run($('#vq').value); });
  var pre = new URLSearchParams(location.search).get('q');
  if (pre) { $('#vq').value = pre; run(pre); }
})();
