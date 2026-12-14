(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'invoices' });
  if (!ctx) return;
  var p = new URLSearchParams(location.search), id = p.get('id');
  var CLS = { small: 'صغيرة', medium: 'وسط', large: 'كبيرة' }, METH = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل' };
  var msg = $('#invMsg'), box = $('#receipt');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) { box.innerHTML = ''; GL.showMsg(msg, 'رابط الفاتورة غير صحيح'); return; }

  var inv, items, emp = null, printed = false;
  async function load() {
    try {
      inv = await GL.q(GL.sb.from('invoices').select('*').eq('id', id).maybeSingle());
      if (!inv) { box.innerHTML = ''; GL.showMsg(msg, 'الفاتورة غير موجودة أو ليست لديك صلاحية لعرضها. الكاشير يرى فواتيره خلال 24 ساعة فقط.'); return; }
      items = await GL.q(GL.sb.from('invoice_items').select('name_snapshot,final_price,is_custom,base_price,adjustment_reason').eq('invoice_id', id).order('name_snapshot'));
      var e = await GL.sb.from('employees').select('full_name').eq('id', inv.employee_id).maybeSingle();
      emp = e.data ? e.data.full_name : null;
      render();
    } catch (e) { box.innerHTML = ''; GL.showMsg(msg, GL.errText(e)); }
  }
  function render() {
    var s = GL.settings, label = GL.invoiceLabel(inv.invoice_no);
    var status = inv.status === 'cancelled' ? '<span class="stamp">ملغاة</span>'
      : inv.payment_status === 'unpaid' ? '<span class="badge orange">غير مدفوعة</span>' : '<span class="badge green">مدفوعة' + (inv.payment_method ? ' · ' + METH[inv.payment_method] : '') + '</span>';
    box.innerHTML = '<article class="receipt"><div class="r-head"><img src="assets/logo.png" alt="" width="110" height="110"><h1>' + esc(s.business_name || 'GREEN LINE') + '</h1>' +
      '<div dir="ltr">' + esc(s.business_phone || '') + '</div></div>' +
      '<dl><dt>رقم الفاتورة</dt><dd>' + esc(label) + '</dd><dt>التاريخ</dt><dd>' + esc(GL.fmtDateTime(inv.created_at)) + '</dd>' +
      '<dt>اللوحة</dt><dd>' + esc(inv.plate_snapshot) + '</dd>' + (inv.car_type_snapshot ? '<dt>السيارة</dt><dd>' + esc(inv.car_type_snapshot) + '</dd>' : '') +
      '<dt>الفئة</dt><dd>' + CLS[inv.car_class] + '</dd><dt>الموظف</dt><dd>' + esc(emp || '—') + '</dd><dt>الحالة</dt><dd>' + status + '</dd></dl>' +
      '<table class="r-items"><tbody>' + items.map(function (i) {
        var extra = Number(i.final_price) > Number(i.base_price) ? '<br><small>زيادة: ' + esc(i.adjustment_reason || '') + '</small>' : '';
        return '<tr><td>' + esc(i.name_snapshot) + extra + '</td><td class="num">' + GL.money(i.final_price) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (Number(inv.discount_amount) > 0 ? '<div class="row between"><span>خصم</span><b>- ' + GL.money(inv.discount_amount) + '</b></div>' : '') +
      (Number(inv.loyalty_discount) > 0 ? '<div class="row between"><span>غسلة مجانية (ولاء)</span><b>- ' + GL.money(inv.loyalty_discount) + '</b></div>' : '') +
      '<div class="r-total"><span>الإجمالي</span><span>' + GL.money(inv.total) + '</span></div>' +
      (inv.status === 'cancelled' ? '<p class="hint">سبب الإلغاء: ' + esc(inv.cancel_reason || '') + '</p>' : '') +
      '<div class="r-bar"><svg id="barcode"></svg></div><p class="r-foot">شكراً لزيارتكم · ' + esc(s.business_name || '') + '</p></article>';
    if (window.JsBarcode) {
      try { JsBarcode('#barcode', GL.barcodeValue(inv.invoice_no), { format: 'CODE128', width: 2, height: 54, margin: 0, fontSize: 14, displayValue: true }); }
      catch (e) { $('#barcode').outerHTML = '<div>' + esc(GL.barcodeValue(inv.invoice_no)) + '</div>'; }
    } else { $('#barcode').outerHTML = '<div dir="ltr">' + esc(GL.barcodeValue(inv.invoice_no)) + '</div>'; }
    $('#invActions').hidden = false;
    $('#payBtn').hidden = !(inv.status === 'issued' && inv.payment_status === 'unpaid');
    $('#cancelBtn').hidden = !(ctx.isAdmin && inv.status === 'issued');
    if (p.get('new') === '1') GL.showMsg(msg, 'تم إصدار الفاتورة بنجاح', true);
    if (p.get('print') === '1' && inv.status === 'issued' && !printed) {
      printed = true;
      setTimeout(function () { try { window.print(); } catch (e) { /* يمكن الطباعة بزر «طباعة» */ } }, 600);
    }
  }
  $('#printBtn').addEventListener('click', function () { window.print(); });
  $('#payBtn').addEventListener('click', function () {
    GL.formSheet({
      title: 'تسديد الفاتورة', submitText: 'تأكيد الدفع',
      fields: [{ name: 'method', label: 'طريقة الدفع', type: 'select', required: true, value: 'cash', options: [{ value: 'cash', label: 'نقدي' }, { value: 'card', label: 'بطاقة' }, { value: 'transfer', label: 'تحويل' }] }],
      onSubmit: async function (v) { await GL.rpc('mark_invoice_paid', { p_invoice_id: id, p_payment_method: v.method }); }
    }).then(function (ok) { if (ok) { GL.toast('تم تسجيل الدفع', 'ok'); load(); } });
  });
  $('#cancelBtn').addEventListener('click', function () {
    GL.formSheet({
      title: 'إلغاء الفاتورة', submitText: 'إلغاء الفاتورة', note: 'الإلغاء نهائي ويُسجَّل في سجل التدقيق، ويُعكس أثره على الولاء.',
      fields: [{ name: 'reason', label: 'سبب الإلغاء', type: 'text', required: true, minLen: 3, maxLength: 200 }],
      onSubmit: async function (v) { await GL.rpc('cancel_invoice', { p_invoice_id: id, p_reason: v.reason }); }
    }).then(function (ok) { if (ok) { GL.toast('تم إلغاء الفاتورة', 'ok'); load(); } });
  });
  load();
})();
