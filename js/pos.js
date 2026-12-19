/* GREEN LINE - شاشة الكاشير (التابلت): بطاقات خدمات + قائمة الطلب + شريط سفلي ثابت */
(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'pos' });
  if (!ctx) return;
  $('#cashierName').textContent = 'كاشير ' + (ctx.profile.username || ctx.profile.full_name || '');

  var CL = { small: 'صغيرة', medium: 'وسط', large: 'كبيرة' };
  var required = Number(GL.settings.loyalty_paid_required) || 4;
  var loyaltyOn = GL.settings.loyalty_enabled !== false;
  var S = { services: [], employees: [], cls: 'medium', picked: new Map(), custom: [], vehicle: null, employeeId: null, method: 'cash', seq: 0, lastKey: '', reqId: null, sending: false };
  var customSeq = 0;

  function basePrice(s) { return Number(s['price_' + S.cls]); }
  function lines() {
    var out = [];
    S.picked.forEach(function (p, id) {
      var s = S.services.find(function (x) { return x.id === id; }); if (!s) return;
      var base = basePrice(s);
      out.push({ kind: 'svc', key: id, name: s.name, base: base, final: p.final == null ? base : p.final, reason: p.reason || '' });
    });
    S.custom.forEach(function (c) { out.push({ kind: 'custom', key: c.key, name: c.name, base: c.price, final: c.price, reason: '' }); });
    return out;
  }
  function freeSelected() { return !!(S.vehicle && S.vehicle.free_wash_available && loyaltyOn && $('#freeWash').checked); }

  /* ---------- الساعة ---------- */
  function tick() {
    var d = new Date(), tf, df;
    try {
      tf = new Intl.DateTimeFormat('ar-u-nu-latn-ca-gregory', { timeZone: GL.tz(), hour: '2-digit', minute: '2-digit', hour12: true });
      df = new Intl.DateTimeFormat('en-GB', { timeZone: GL.tz(), day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch (e) { tf = new Intl.DateTimeFormat('ar', { hour: '2-digit', minute: '2-digit' }); df = new Intl.DateTimeFormat('en-GB'); }
    $('#clockTime').textContent = tf.format(d);
    $('#clockDate').textContent = df.format(d).replace(/\//g, ' / ');
  }
  tick(); setInterval(tick, 15000);

  /* ---------- العرض ---------- */
  function cardHtml(s) {
    var on = S.picked.has(s.id), img = GL.serviceImage(s.image), sym = GL.settings.currency_symbol || '';
    var p = [Number(s.price_small), Number(s.price_medium), Number(s.price_large)];
    var zero = !p[0] && !p[1] && !p[2], same = p[0] === p[1] && p[1] === p[2];
    var prices;
    if (zero) prices = '<div class="pbone"><small>' + esc(s.description || 'السعر يحدده المدير عند البيع') + '</small></div>';
    else if (same) prices = '<div class="pbone"><b>' + GL.plain(p[0]) + '</b><small>' + esc(sym) + (s.description ? ' · ' + esc(s.description) : '') + '</small></div>';
    else prices = ['small', 'medium', 'large'].map(function (c, i) {
      return '<div class="pb" data-class="' + c + '" aria-pressed="' + (S.cls === c) + '"><small>' + CL[c] + '</small><b>' + GL.plain(p[i]) + '</b><i>' + esc(sym) + '</i></div>';
    }).join('');
    return '<div class="svc-card' + (on ? ' on' : '') + '" role="button" tabindex="0" aria-pressed="' + on + '" data-id="' + esc(s.id) + '">' +
      '<span class="tick">✓ مضافة</span>' +
      (img ? '<img class="pic" src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : '<div class="pic"></div>') +
      '<div class="ttl">' + esc(s.name) + '</div><div class="prices">' + prices + '</div></div>';
  }
  function renderServices() {
    var g = $('#serviceGrid');
    if (!S.services.length) { g.innerHTML = '<p class="empty">لا توجد خدمات مفعّلة. يضيفها المدير من «الإعدادات ← الخدمات والأسعار».</p>'; return; }
    g.innerHTML = S.services.map(cardHtml).join('');
  }
  function renderEmployees() {
    var box = $('#employees');
    if (!S.employees.length) { box.innerHTML = '<span class="empty">لا يوجد موظفون نشطون. يضيفهم المدير.</span>'; return; }
    box.innerHTML = S.employees.map(function (e) {
      return '<button type="button" role="radio" class="chip" data-id="' + esc(e.id) + '" aria-checked="' + (S.employeeId === e.id) + '">' + esc(e.full_name) + '</button>';
    }).join('');
  }
  function renderCart() {
    var box = $('#cart'), ls = lines();
    if (!ls.length) { box.innerHTML = '<p class="empty">اضغط على بطاقة خدمة لإضافتها.</p>'; updateTotals(); return; }
    box.innerHTML = ls.map(function (l) {
      var head = '<div class="line-main"><strong>' + esc(l.name) + '</strong>' + (l.kind === 'custom' ? '<span class="badge orange">مخصصة</span>' : '') +
        '<button type="button" class="icon-btn" data-remove aria-label="إزالة ' + esc(l.name) + '">×</button></div>';
      var body = l.kind === 'svc'
        ? '<div class="line-edit"><label>السعر <small>(الأساسي ' + GL.money(l.base) + ')</small></label><input class="price-in" inputmode="decimal" dir="ltr" value="' + esc(l.final) + '" aria-label="سعر ' + esc(l.name) + '"></div>' +
          '<div class="line-reason"' + (l.final > l.base ? '' : ' hidden') + '><input class="reason-in" maxlength="120" placeholder="سبب الزيادة" value="' + esc(l.reason) + '" aria-label="سبب زيادة السعر"></div>'
        : '<div class="line-price">' + GL.money(l.final) + '</div>';
      return '<div class="line" data-kind="' + l.kind + '" data-key="' + esc(l.key) + '">' + head + body + '</div>';
    }).join('');
    updateTotals();
  }
  function calc() {
    var ls = lines();
    var subtotal = GL.round2(ls.reduce(function (a, l) { return a + (isFinite(l.final) ? l.final : 0); }, 0));
    var free = freeSelected();
    var d = GL.num($('#discAmount').value);
    var disc = free || !isFinite(d) || d < 0 ? 0 : GL.round2(d);
    return { subtotal: subtotal, discount: disc, loyalty: free ? subtotal : 0, total: GL.round2(subtotal - disc - (free ? subtotal : 0)) };
  }
  function updateTotals() {
    var t = calc(), h = '<div><span>المجموع</span><b>' + GL.money(t.subtotal) + '</b></div>';
    if (t.discount) h += '<div><span>خصم</span><b>- ' + GL.money(t.discount) + '</b></div>';
    if (t.loyalty) h += '<div><span>غسلة مجانية (ولاء)</span><b>- ' + GL.money(t.loyalty) + '</b></div>';
    h += '<div class="grand"><span>الإجمالي</span><b>' + GL.money(t.total) + '</b></div>';
    $('#totals').innerHTML = h;
    $('#barTotal').textContent = GL.money(t.total);
  }
  function setVehicle(v) {
    S.vehicle = v;
    var box = $('#vehicleInfo');
    if (!v) { box.hidden = true; $('#freeBox').hidden = true; $('#freeWash').checked = false; updateTotals(); return; }
    var pc = Math.min(v.paid_counter, required), pct = Math.round(pc / required * 100);
    box.hidden = false;
    box.innerHTML = '<div class="row between"><strong>سيارة مسجلة · ' + v.total_paid_washes + ' غسلة مدفوعة</strong>' +
      (loyaltyOn && v.free_wash_available ? '<span class="badge green">الغسلة مجانية</span>' : '') + '</div>' +
      (loyaltyOn ? '<div class="progress"><i style="width:' + pct + '%"></i></div><small>' + pc + ' / ' + required + ' للغسلة المجانية</small>' : '');
    if (!$('#carType').value && v.car_type) $('#carType').value = v.car_type;
    if (!$('#phone').value && v.phone) $('#phone').value = v.phone;
    var elig = loyaltyOn && v.free_wash_available;
    $('#freeBox').hidden = !elig; if (!elig) $('#freeWash').checked = false;
    updateTotals();
  }

  /* ---------- الفئة والخدمات ---------- */
  function setClass(cls) {
    S.cls = cls;
    GL.$$('#classSeg button').forEach(function (x) { x.setAttribute('aria-checked', x.dataset.class === cls ? 'true' : 'false'); });
    S.picked.forEach(function (p, id) {
      var s = S.services.find(function (x) { return x.id === id; });
      if (s && p.final != null && p.final < basePrice(s)) { p.final = null; p.reason = ''; }
    });
    renderServices(); renderCart();
  }
  function toggleService(id) {
    if (S.picked.has(id)) S.picked.delete(id); else S.picked.set(id, { final: null, reason: '' });
    renderServices(); renderCart();
  }
  $('#classSeg').addEventListener('click', function (e) { var b = e.target.closest('button[data-class]'); if (b) setClass(b.dataset.class); });
  $('#serviceGrid').addEventListener('click', function (e) {
    var card = e.target.closest('.svc-card'); if (!card) return;
    var pb = e.target.closest('.pb[data-class]');
    if (pb) {                              /* الضغط على سعر فئة: يختار الفئة ويضيف الخدمة إن لم تكن مضافة */
      if (!S.picked.has(card.dataset.id)) S.picked.set(card.dataset.id, { final: null, reason: '' });
      setClass(pb.dataset.class); return;
    }
    toggleService(card.dataset.id);
  });
  $('#serviceGrid').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target.closest('.svc-card'); if (!card) return;
    e.preventDefault(); toggleService(card.dataset.id);
  });
  $('#employees').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-id]'); if (!b) return;
    S.employeeId = b.dataset.id; renderEmployees();
  });
  $('#methodSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-method]'); if (!b) return;
    S.method = b.dataset.method;
    GL.$$('#methodSeg button').forEach(function (x) { x.setAttribute('aria-checked', x === b ? 'true' : 'false'); });
  });
  $('#unpaid').addEventListener('change', function () { $('#methodSeg').style.opacity = this.checked ? .4 : 1; });
  $('#cart').addEventListener('input', function (e) {
    var line = e.target.closest('.line'); if (!line) return;
    var p = S.picked.get(line.dataset.key); if (!p) return;
    var s = S.services.find(function (x) { return x.id === line.dataset.key; });
    if (e.target.classList.contains('price-in')) {
      var n = GL.num(e.target.value);
      p.final = isNaN(n) ? NaN : GL.round2(n);
      e.target.setAttribute('aria-invalid', String(isNaN(n) || n < basePrice(s)));
      line.querySelector('.line-reason').hidden = !(isFinite(p.final) && p.final > basePrice(s));
    } else if (e.target.classList.contains('reason-in')) p.reason = e.target.value;
    updateTotals();
  });
  $('#cart').addEventListener('click', function (e) {
    if (!e.target.closest('[data-remove]')) return;
    var line = e.target.closest('.line');
    if (line.dataset.kind === 'svc') S.picked.delete(line.dataset.key);
    else S.custom = S.custom.filter(function (c) { return c.key !== line.dataset.key; });
    renderServices(); renderCart();
  });
  $('#customAdd').addEventListener('click', function () {
    var name = $('#customName').value.trim(), price = GL.num($('#customPrice').value), m = $('#customMsg');
    if (name.length < 2 || name.length > 80) { GL.showMsg(m, 'اسم الخدمة من 2 إلى 80 حرفاً'); return; }
    if (!isFinite(price) || price <= 0 || price > 100000) { GL.showMsg(m, 'اكتب سعراً صحيحاً أكبر من صفر'); return; }
    if (S.custom.length >= 10) { GL.showMsg(m, 'الحد الأقصى 10 خدمات مخصصة في الفاتورة'); return; }
    GL.showMsg(m, '');
    S.custom.push({ key: 'c' + (++customSeq), name: name, price: GL.round2(price) });
    $('#customName').value = ''; $('#customPrice').value = ''; renderCart();
  });
  $('#freeWash').addEventListener('change', function () { $('#discBox').style.opacity = this.checked ? .4 : 1; updateTotals(); });
  $('#discAmount').addEventListener('input', updateTotals);

  var t;
  $('#plate').addEventListener('input', function () { clearTimeout(t); t = setTimeout(lookup, 350); });
  async function lookup() {
    var raw = $('#plate').value, n = GL.normPlate(raw);
    if (n.length < 3) { setVehicle(null); return; }
    var seq = ++S.seq;
    try {
      var list = await GL.rpc('search_vehicle', { p_query: raw });
      if (seq !== S.seq) return;
      setVehicle(list.find(function (v) { return GL.normPlate(v.plate) === n; }) || null);
    } catch (e) { if (seq === S.seq) setVehicle(null); }
  }

  /* ---------- إلغاء / طلب جديد ---------- */
  function dirty() { return !!($('#plate').value.trim() || S.picked.size || S.custom.length); }
  function resetAll() {
    S.picked.clear(); S.custom = []; S.vehicle = null; S.employeeId = null; S.reqId = null; S.lastKey = '';
    ['#plate', '#carType', '#phone', '#discAmount', '#discCode', '#discReason', '#customName', '#customPrice'].forEach(function (id) { $(id).value = ''; });
    $('#unpaid').checked = false; $('#methodSeg').style.opacity = 1; $('#freeWash').checked = false; $('#discBox').style.opacity = 1;
    GL.showMsg($('#formMsg'), ''); setVehicle(null); renderServices(); renderEmployees(); renderCart();
  }
  $('#cancelBtn').addEventListener('click', async function () {
    if (!dirty()) return;
    if (await GL.confirm('إلغاء الطلب الحالي ومسح كل البيانات؟', { danger: true, okText: 'نعم، إلغاء', title: 'إلغاء الطلب' })) resetAll();
  });

  /* ---------- التحقق والإرسال ---------- */
  function validate() {
    var plate = GL.normPlate($('#plate').value);
    if (plate.length < 2 || plate.length > 15) return 'اكتب رقم لوحة صحيح';
    var ph = $('#phone').value.trim();
    if (ph) { var np = GL.normPhone(ph); if (!np || np.length < 7 || np.length > 15) return 'رقم الجوال غير صحيح'; }
    if (!S.employeeId) return 'اختر الموظف المنفّذ';
    var ls = lines();
    if (!ls.length) return 'أضف خدمة واحدة على الأقل';
    for (var i = 0; i < ls.length; i++) {
      var l = ls[i];
      if (!isFinite(l.final)) return 'سعر «' + l.name + '» غير صحيح';
      if (l.final < l.base) return 'لا يمكن تخفيض سعر «' + l.name + '» عن ' + GL.money(l.base) + '. استخدم الخصم بكود المدير';
      if (l.kind === 'svc' && l.final > l.base && l.reason.trim().length < 3) return 'اكتب سبب زيادة سعر «' + l.name + '»';
    }
    var free = freeSelected(), d = GL.num($('#discAmount').value), hasD = $('#discAmount').value.trim() !== '';
    if (hasD && (!isFinite(d) || d < 0)) return 'قيمة الخصم غير صحيحة';
    if (hasD && d > 0) {
      if (free) return 'لا يمكن الجمع بين الخصم والغسلة المجانية';
      if (d > calc().subtotal) return 'الخصم أكبر من المجموع';
      if (!$('#discCode').value) return 'أدخل كود الخصم';
      if ($('#discReason').value.trim().length < 3) return 'اكتب سبب الخصم';
    }
    return '';
  }
  function buildArgs() {
    var free = freeSelected(), d = GL.num($('#discAmount').value), useD = !free && isFinite(d) && d > 0;
    return {
      p_plate: $('#plate').value.trim(),
      p_car_type: $('#carType').value.trim() || null,
      p_car_class: S.cls,
      p_phone: $('#phone').value.trim() || null,
      p_employee_id: S.employeeId,
      p_items: lines().map(function (l) {
        return l.kind === 'svc'
          ? { service_id: l.key, final_price: l.final, adjustment_reason: l.final > l.base ? l.reason.trim() : null }
          : { custom_name: l.name, price: l.final };
      }),
      p_payment_method: $('#unpaid').checked ? null : S.method,
      p_payment_status: $('#unpaid').checked ? 'unpaid' : 'paid',
      p_use_free_wash: free,
      p_discount_code: useD ? $('#discCode').value : null,
      p_discount_amount: useD ? GL.round2(d) : 0,
      p_discount_reason: useD ? $('#discReason').value.trim() : null
    };
  }
  async function submit(print) {
    if (S.sending) return;
    var msg = $('#formMsg');
    var err = validate(); if (err) { GL.showMsg(msg, err); GL.toast(err, 'err'); msg.scrollIntoView({ block: 'center' }); return; }
    GL.showMsg(msg, '');
    var zero = lines().filter(function (l) { return l.kind === 'svc' && l.final === 0; });
    if (zero.length && !(await GL.confirm('سعر «' + zero[0].name + '» صفر. هل تريد المتابعة بدون سعر؟ (يحدد المدير السعر من شاشة الخدمات، أو اكتب السعر في الفاتورة مع سبب)', { okText: 'متابعة بسعر صفر', title: 'سعر صفر' }))) return;
    var args = buildArgs(), key = JSON.stringify(args);
    /* نفس المعرّف عند إعادة المحاولة بنفس البيانات = لا تتكرر الفاتورة. أي تعديل = معرّف جديد */
    if (!S.reqId || key !== S.lastKey) { S.reqId = GL.uuid(); S.lastKey = key; }
    args.p_client_request_id = S.reqId;
    S.sending = true;
    var b1 = $('#printBtn'), b2 = $('#saveBtn'); GL.busy(b1, true, 'جارٍ الإصدار…'); GL.busy(b2, true, 'جارٍ الإصدار…');
    try {
      var res = await GL.rpc('issue_invoice', args);
      if (!res || res.ok === false) { var m = GL.errText((res && res.error) || 'unknown'); GL.showMsg(msg, m); GL.toast(m, 'err'); return; }
      location.href = 'invoice.html?id=' + encodeURIComponent(res.invoice_id) + '&new=1' + (print ? '&print=1' : '');
    } catch (ex) {
      var t2 = GL.isNetworkError(ex) ? 'انقطع الاتصال ولا نعرف إن كانت الفاتورة صدرت. اضغط الزر مرة أخرى بنفس البيانات ولن تتكرر.' : GL.errText(ex);
      GL.showMsg(msg, t2); GL.toast(t2, 'err');
    } finally { S.sending = false; GL.busy(b1, false); GL.busy(b2, false); }
  }
  $('#printBtn').addEventListener('click', function () { submit(true); });
  $('#posForm').addEventListener('submit', function (e) { e.preventDefault(); submit(false); });

  /* ---------- تحميل البيانات ---------- */
  renderCart();
  try {
    var r = await Promise.all([
      GL.q(GL.sb.from('services').select('id,name,description,image,sort_order,price_small,price_medium,price_large').eq('is_active', true).order('sort_order').order('name')),
      GL.q(GL.sb.from('employees').select('id,full_name').eq('status', 'active').order('full_name'))
    ]);
    S.services = r[0]; S.employees = r[1]; renderServices();
  } catch (e) { GL.toast(GL.errText(e), 'err'); $('#serviceGrid').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  renderEmployees();
})();
