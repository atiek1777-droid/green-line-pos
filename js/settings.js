(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'settings', admin: true });
  if (!ctx) return;
  var KEYS = ['business_name', 'business_phone', 'currency_code', 'currency_symbol', 'timezone', 'invoice_prefix', 'loyalty_enabled', 'loyalty_paid_required', 'commission_mode', 'commission_value', 'commission_on_free_wash'];
  var BOOL = ['loyalty_enabled', 'commission_on_free_wash'], NUM = ['loyalty_paid_required', 'commission_value'];
  var loaded = {};

  async function loadSettings() {
    var rows = await GL.q(GL.sb.from('app_settings').select('key,value'));
    rows.forEach(function (r) { loaded[r.key] = r.value; });
    KEYS.forEach(function (k) {
      var el = $('#s_' + k); if (!el) return;
      if (BOOL.indexOf(k) >= 0) { el.checked = !!loaded[k]; return; }
      if (k === 'timezone' && loaded[k] && !Array.prototype.some.call(el.options, function (o) { return o.value === loaded[k]; })) {
        var o = document.createElement('option'); o.textContent = loaded[k]; el.appendChild(o);
      }
      el.value = loaded[k] == null ? '' : loaded[k];
    });
  }
  $('#setForm').addEventListener('submit', async function (e) {
    e.preventDefault(); var msg = $('#setMsg'), btn = $('#setSave'), changes = [];
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i], el = $('#s_' + k), v;
      if (BOOL.indexOf(k) >= 0) v = el.checked;
      else if (NUM.indexOf(k) >= 0) { v = GL.num(el.value); if (isNaN(v) || v < 0) { GL.showMsg(msg, 'قيمة غير صحيحة في: ' + k); return; } }
      else { v = el.value.trim(); if (!v) { GL.showMsg(msg, 'لا يمكن ترك الحقل فارغاً: ' + k); return; } }
      if (k === 'loyalty_paid_required' && (!Number.isInteger(v) || v < 1 || v > 999)) { GL.showMsg(msg, 'عدد الغسلات يجب أن يكون رقماً صحيحاً من 1 إلى 999'); return; }
      if (loaded[k] !== v) changes.push([k, v]);
    }
    if (!changes.length) { GL.showMsg(msg, 'لا توجد تغييرات للحفظ', true); return; }
    GL.showMsg(msg, ''); GL.busy(btn, true, 'جارٍ الحفظ…');
    try {
      for (var j = 0; j < changes.length; j++) await GL.q(GL.sb.from('app_settings').update({ value: changes[j][1] }).eq('key', changes[j][0]));
      await loadSettings(); await GL.loadSettings(); GL.showMsg(msg, 'تم حفظ الإعدادات', true);
    } catch (err) { GL.showMsg(msg, GL.errText(err)); }
    finally { GL.busy(btn, false); }
  });

  /* ---------- أكواد الخصم ---------- */
  var codes = [];
  async function loadCodes() {
    try {
      codes = await GL.q(GL.sb.from('discount_codes').select('id,label,max_percent,is_active,created_at').order('created_at', { ascending: false }));
      $('#codesList').innerHTML = codes.length ? '<ul class="hist">' + codes.map(function (c) {
        return '<li><div class="row between"><strong>' + esc(c.label) + '</strong>' + (c.is_active ? '<span class="badge green">مفعّل</span>' : '<span class="badge">معطّل</span>') + '</div><div class="hint">' +
          (c.max_percent ? 'حد أقصى ' + c.max_percent + '% من الفاتورة' : 'بدون حد نسبة') + ' · ' + esc(GL.fmtDate(c.created_at)) + '</div><button class="btn btn-ghost btn-sm" data-toggle="' + esc(c.id) + '">' + (c.is_active ? 'تعطيل' : 'تفعيل') + '</button></li>';
      }).join('') + '</ul>' : '<p class="empty">لا توجد أكواد. بدون كود لا يستطيع الكاشير تخفيض أي فاتورة.</p>';
    } catch (e) { $('#codesList').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  $('#addCode').addEventListener('click', function () {
    GL.formSheet({
      title: 'كود خصم جديد', note: 'يُحفظ الكود مشفّراً ولا يمكن عرضه لاحقاً. شاركه مع الموثوقين فقط.',
      fields: [
        { name: 'label', label: 'اسم داخلي للكود', required: true, minLen: 2, maxLength: 60 },
        { name: 'code', label: 'الكود (6 أحرف فأكثر)', type: 'password', required: true, minLen: 6, dir: 'ltr', maxLength: 64 },
        { name: 'max', label: 'أقصى نسبة خصم % من الفاتورة', type: 'number', min: 1, hint: 'اتركه فارغاً لعدم تحديد حد' }
      ],
      onSubmit: async function (v) {
        if (v.max != null && v.max > 100) throw new Error('النسبة لا تزيد عن 100');
        await GL.rpc('create_discount_code', { p_label: v.label, p_code: v.code, p_max_percent: v.max });
      }
    }).then(function (ok) { if (ok) { GL.toast('تم إنشاء الكود', 'ok'); loadCodes(); } });
  });
  $('#codesList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-toggle]'); if (!b) return;
    var c = codes.find(function (x) { return x.id === b.dataset.toggle; });
    try { await GL.q(GL.sb.from('discount_codes').update({ is_active: !c.is_active }).eq('id', c.id)); loadCodes(); } catch (err) { GL.toast(GL.errText(err), 'err'); }
  });

  try { await loadSettings(); } catch (e) { GL.showMsg($('#setMsg'), GL.errText(e)); }
  loadCodes();
})();
