/* GREEN LINE - أدوات الواجهة المشتركة (بدون أي اعتماد خارجي) */
(function () {
  'use strict';
  var GL = (window.GL = window.GL || {});
  GL.settings = GL.settings || {};

  GL.$ = function (s, r) { return (r || document).querySelector(s); };
  GL.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  GL.esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var esc = GL.esc;

  /* ---------- أرقام ونصوص ---------- */
  var AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';
  function latinDigits(s) {
    return String(s == null ? '' : s)
      .replace(/[٠-٩]/g, function (d) { return AR.indexOf(d); })
      .replace(/[۰-۹]/g, function (d) { return FA.indexOf(d); });
  }
  GL.latinDigits = latinDigits;
  GL.num = function (s) {
    if (s == null) return NaN;
    var t = latinDigits(s).trim().replace(/[٫،,]/g, '.').replace(/\s/g, '');
    if (t === '') return NaN;
    return /^-?\d*\.?\d+$/.test(t) ? Number(t) : NaN;
  };
  GL.round2 = function (n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; };
  GL.normPlate = function (s) {
    var t = latinDigits(s).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').toUpperCase();
    return t.replace(/[^0-9A-Z\u0621-\u063A\u0641-\u064A]/g, '');
  };
  GL.normPhone = function (s) {
    var d = latinDigits(s).replace(/[^0-9]/g, '');
    if (!d) return null;
    if (d.indexOf('00966') === 0) d = '0' + d.slice(5);
    else if (d.indexOf('966') === 0 && d.length === 12) d = '0' + d.slice(3);
    else if (d.charAt(0) === '5' && d.length === 9) d = '0' + d;
    return d;
  };
  GL.money = function (n) {
    var v = Number(n); if (!isFinite(v)) v = 0;
    var sym = GL.settings.currency_symbol || GL.settings.currency_code || '';
    return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (sym ? ' ' + sym : '');
  };
  GL.uuid = function () {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  };
  GL.invoiceLabel = function (no) { return (GL.settings.invoice_prefix || '') + String(no).padStart(6, '0'); };
  GL.barcodeValue = function (no) { return String(no).padStart(8, '0'); };

  /* ---------- التاريخ والمنطقة الزمنية ---------- */
  GL.tz = function () { return GL.settings.timezone || 'Asia/Riyadh'; };
  function fmt(opts) {
    try { return new Intl.DateTimeFormat('ar-u-nu-latn-ca-gregory', Object.assign({ timeZone: GL.tz() }, opts)); }
    catch (e) { return new Intl.DateTimeFormat('ar-u-nu-latn-ca-gregory', opts); }
  }
  GL.fmtDateTime = function (iso) { return iso ? fmt({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—'; };
  GL.fmtDate = function (iso) { return iso ? fmt({ dateStyle: 'medium' }).format(new Date(iso)) : '—'; };
  GL.fmtDay = function (ymd) { return ymd ? fmt({ dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(ymd + 'T00:00:00Z')) : '—'; };
  GL.todayStr = function () {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: GL.tz(), year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  };
  GL.addDays = function (ymd, n) {
    var d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  function tzOffsetMs(date, tz) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    var asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return Math.round((asUTC - date.getTime()) / 60000) * 60000;
  }
  /* بداية اليوم (بتوقيت المغسلة) كـ Date */
  GL.zonedStart = function (ymd) {
    var a = ymd.split('-').map(Number), guess = Date.UTC(a[0], a[1] - 1, a[2]);
    return new Date(guess - tzOffsetMs(new Date(guess), GL.tz()));
  };

  /* ---------- رسائل ---------- */
  var toastTimer;
  GL.toast = function (msg, type) {
    var t = GL.$('.toast'); if (t) t.remove();
    t = document.createElement('div'); t.className = 'toast ' + (type || ''); t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, type === 'err' ? 6000 : 3000);
  };
  GL.busy = function (btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.disabled = true; btn.textContent = label || 'جارٍ التنفيذ…'; }
    else { btn.disabled = false; if (btn.dataset.label) btn.textContent = btn.dataset.label; }
  };
  GL.showMsg = function (el, text, ok) {
    if (!el) return; el.textContent = text || ''; el.hidden = !text; el.className = 'msg' + (ok ? ' ok' : '');
  };

  /* ---------- نافذة سفلية ---------- */
  GL.openSheet = function (title, content, onClose) {
    var back = document.createElement('div'); back.className = 'sheet-backdrop';
    var sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', title);
    sheet.innerHTML = '<div class="sheet-head"><h2>' + esc(title) + '</h2><button type="button" class="icon-btn" aria-label="إغلاق">×</button></div>';
    var body = document.createElement('div');
    if (typeof content === 'string') body.innerHTML = content; else body.appendChild(content);
    sheet.appendChild(body); back.appendChild(sheet); document.body.appendChild(back);
    var closed = false;
    function close() { if (closed) return; closed = true; document.removeEventListener('keydown', key); back.remove(); if (onClose) onClose(); }
    function key(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', key);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    GL.$('.icon-btn', sheet).addEventListener('click', close);
    var first = GL.$('input,select,textarea,button.btn', body); if (first && !/Mobi|iPhone|iPad/i.test(navigator.userAgent)) first.focus();
    return { el: sheet, body: body, close: close };
  };
  GL.confirm = function (message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      var box = document.createElement('div');
      box.innerHTML = '<p>' + esc(message) + '</p><div class="sheet-actions"><button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok>' + esc(opts.okText || 'تأكيد') + '</button><button type="button" class="btn btn-ghost" data-no>إلغاء</button></div>';
      var s = GL.openSheet(opts.title || 'تأكيد', box, function () { if (!done) resolve(false); });
      GL.$('[data-ok]', box).addEventListener('click', function () { done = true; s.close(); resolve(true); });
      GL.$('[data-no]', box).addEventListener('click', function () { s.close(); });
    });
  };

  /* نموذج جاهز داخل نافذة: fields = [{name,label,type,required,value,options,hint,min,minLen,maxLength,list,dir}] */
  GL.formSheet = function (cfg) {
    return new Promise(function (resolve) {
      var form = document.createElement('form'); form.noValidate = true; var ok = false;
      function fieldHtml(f) {
        var id = 'f_' + f.name, v = f.value == null ? '' : f.value, req = f.required ? ' required' : '', h = '';
        var lab = '<label for="' + id + '">' + esc(f.label) + (f.required ? '' : ' <small>(اختياري)</small>') + '</label>';
        if (f.type === 'checkbox') {
          return '<div class="field"><label style="display:flex;gap:.6rem;align-items:center"><input type="checkbox" id="' + id + '" style="width:24px;min-height:24px"' + (v ? ' checked' : '') + '> ' + esc(f.label) + '</label></div>';
        }
        if (f.type === 'select') {
          h = '<select id="' + id + '"' + req + '>' + (f.options || []).map(function (o) {
            return '<option value="' + esc(o.value) + '"' + (String(o.value) === String(v) ? ' selected' : '') + '>' + esc(o.label) + '</option>';
          }).join('') + '</select>';
        } else if (f.type === 'textarea') {
          h = '<textarea id="' + id + '" maxlength="' + (f.maxLength || 500) + '">' + esc(v) + '</textarea>';
        } else {
          var t = f.type === 'number' ? 'text' : (f.type || 'text');
          h = '<input id="' + id + '" type="' + t + '"' + (f.type === 'number' ? ' inputmode="decimal" dir="ltr"' : '') + (f.dir ? ' dir="' + f.dir + '"' : '') +
            (f.maxLength ? ' maxlength="' + f.maxLength + '"' : '') + (f.list ? ' list="' + id + '_l"' : '') + ' autocomplete="off" value="' + esc(v) + '">' +
            (f.list ? '<datalist id="' + id + '_l">' + f.list.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' : '');
        }
        return '<div class="field">' + lab + h + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</div>';
      }
      form.innerHTML = (cfg.note ? '<p class="hint">' + esc(cfg.note) + '</p>' : '') + cfg.fields.map(fieldHtml).join('') +
        '<p class="msg" role="alert" hidden></p><div class="sheet-actions"><button class="btn btn-primary" type="submit">' + esc(cfg.submitText || 'حفظ') +
        '</button><button type="button" class="btn btn-ghost" data-cancel>إلغاء</button></div>';
      var sheet = GL.openSheet(cfg.title, form, function () { resolve(ok); });
      var msg = GL.$('.msg', form), btn = GL.$('button[type=submit]', form);
      GL.$('[data-cancel]', form).addEventListener('click', function () { sheet.close(); });
      form.addEventListener('submit', async function (e) {
        e.preventDefault(); var vals = {}, bad = null;
        cfg.fields.forEach(function (f) {
          var el = GL.$('#f_' + f.name, form), raw;
          if (f.type === 'checkbox') { vals[f.name] = el.checked; return; }
          raw = f.type === 'password' ? (el.value || '') : (el.value || '').trim();
          if (f.type === 'number') {
            if (raw === '') vals[f.name] = null;
            else { vals[f.name] = GL.num(raw); if (isNaN(vals[f.name])) bad = bad || ('«' + f.label + '» رقم غير صحيح'); }
            if (vals[f.name] != null && f.min != null && vals[f.name] < f.min) bad = bad || ('«' + f.label + '» يجب ألا يقل عن ' + f.min);
          } else vals[f.name] = raw === '' ? null : raw;
          if (f.required && (vals[f.name] == null || vals[f.name] === '')) bad = bad || ('«' + f.label + '» مطلوب');
          if (f.minLen && vals[f.name] && String(vals[f.name]).length < f.minLen) bad = bad || ('«' + f.label + '» قصير جداً');
        });
        if (bad) { GL.showMsg(msg, bad); return; }
        GL.showMsg(msg, ''); GL.busy(btn, true, 'جارٍ الحفظ…');
        try { await cfg.onSubmit(vals); ok = true; sheet.close(); }
        catch (err) { GL.showMsg(msg, GL.errText(err)); GL.busy(btn, false); }
      });
    });
  };

  /* ---------- CSV (UTF-8 مع BOM لتظهر العربية صحيحة في Excel) ---------- */
  GL.csv = function (filename, rows) {
    function cell(v) {
      var s = v == null ? '' : String(v);
      if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var text = '\uFEFF' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1000);
  };

  /* ---------- صور الخدمات (مفاتيح محفوظة في قاعدة البيانات) ---------- */
  GL.SERVICE_IMAGES = [
    { key: 'normal', label: 'غسيل عادي', src: 'assets/services/normal.jpg' },
    { key: 'wax', label: 'واكس', src: 'assets/services/wax.jpg' },
    { key: 'nano', label: 'نانو', src: 'assets/services/nano.jpg' },
    { key: 'shampoo', label: 'شامبو تحضيري', src: 'assets/services/shampoo.jpg' },
    { key: 'interior', label: 'تلميع داخلي', src: 'assets/services/interior.jpg' },
    { key: 'underbody', label: 'بستم (أسفل السيارة)', src: 'assets/services/underbody.jpg' },
    { key: 'spray', label: 'رش ماء', src: 'assets/services/spray.jpg' }
  ];
  GL.serviceImage = function (key) {
    var m = GL.SERVICE_IMAGES.filter(function (x) { return x.key === key; })[0];
    return m ? m.src : null;
  };
  /* رقم بلا أصفار زائدة (20 أو 12.50) */
  GL.plain = function (n) { var v = Number(n); return Number.isInteger(v) ? String(v) : v.toFixed(2); };
  /* رقم الدخول: 1، 01، ١ -> "1" */
  GL.cleanUsername = function (v) {
    var t = latinDigits(v || '').trim();
    return /^\d{1,9}$/.test(t) ? t.replace(/^0+(?=\d)/, '') : null;
  };

  /* ---------- تغيير كلمة مرور المستخدم الحالي (يتحقق من الحالية أولاً) ---------- */
  GL.changeOwnPassword = function () {
    return GL.formSheet({
      title: 'تغيير كلمة المرور', submitText: 'تغيير',
      fields: [
        { name: 'cur', label: 'كلمة المرور الحالية', type: 'password', required: true, dir: 'ltr', maxLength: 72 },
        { name: 'n1', label: 'كلمة المرور الجديدة (8 أحرف فأكثر)', type: 'password', required: true, dir: 'ltr', minLen: 8, maxLength: 72 },
        { name: 'n2', label: 'تأكيد كلمة المرور الجديدة', type: 'password', required: true, dir: 'ltr', maxLength: 72 }
      ],
      onSubmit: async function (v) {
        if (v.n1 !== v.n2) throw new Error('password_mismatch');
        if (v.n1 === v.cur) throw new Error('password_same');
        var email = GL.ctx && GL.ctx.user && GL.ctx.user.email;
        var r = await GL.sb.auth.signInWithPassword({ email: email, password: v.cur });
        if (r.error) throw new Error('wrong_current_password');
        var u = await GL.sb.auth.updateUser({ password: v.n1 });
        if (u.error) throw u.error;
      }
    }).then(function (ok) { if (ok) GL.toast('تم تغيير كلمة المرور', 'ok'); return ok; });
  };

  /* ---------- الغلاف: الشريط العلوي والقائمة الجانبية ---------- */
  var ICON = {
    plus: '<path d="M4 16l1.6-5a2 2 0 0 1 1.9-1.4h6"/><rect x="3" y="16" width="14" height="4" rx="1.5"/><path d="M19 4v8M15 8h8"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
    list: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-8"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
  };
  GL.icon = function (k) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[k] + '</svg>'; };
  var GROUP = { services: 'settings', employees: 'settings', expenses: 'settings', users: 'settings', contact: 'more' };
  GL.shell = function (active, ctx) {
    var top = GL.$('#shell-top'), nav = GL.$('#shell-nav');
    var name = GL.settings.business_name || 'GREEN LINE';
    active = GROUP[active] || active;
    if (top) top.innerHTML = '<header class="topbar"><img src="assets/logo-mark.png" alt="" width="57" height="38"><span class="t-name">' + esc(name) +
      '</span><span class="t-user">' + esc(ctx.profile.full_name || '') + ' · ' + (ctx.isAdmin ? 'مدير' : 'كاشير') +
      '</span><button type="button" class="btn btn-ghost btn-sm" id="logoutBtn">خروج</button></header>';
    var items = [['pos', 'pos.html', 'سيارة جديدة', 'plus'], ['vehicles', 'vehicles.html', 'بحث', 'search'], ['invoices', 'invoices.html', 'سجل العمليات', 'list']];
    if (ctx.isAdmin) items.push(['reports', 'reports.html', 'التقارير', 'chart'], ['settings', 'settings.html', 'الإعدادات', 'gear']);
    var html = items.map(function (i) {
      return '<a href="' + i[1] + '"' + (active === i[0] ? ' class="on" aria-current="page"' : '') + '>' + GL.icon(i[3]) + '<span>' + i[2] + '</span></a>';
    }).join('');
    html += '<button type="button" id="moreBtn"' + (active === 'more' ? ' class="on"' : '') + '>' + GL.icon('more') + '<span>المزيد</span></button>';
    if (nav) { nav.innerHTML = html; nav.classList.add('nav'); nav.setAttribute('aria-label', 'التنقل'); }
    GL.$('#moreBtn').addEventListener('click', function () {
      var links = [];
      if (ctx.isAdmin) links.push(['users.html', 'إدارة المستخدمين'], ['services.html', 'الخدمات والأسعار'], ['employees.html', 'الموظفون والرواتب والسلف'], ['expenses.html', 'المصروفات']);
      links.push(['contact.html', 'تواصل معنا']);
      var sh = GL.openSheet('المزيد', '<div class="morelist">' + links.map(function (m) { return '<a href="' + m[0] + '">' + m[1] + '</a>'; }).join('') +
        '<a href="#" id="chgPass">تغيير كلمة المرور</a></div>');
      GL.$('#chgPass', sh.el).addEventListener('click', function (e) { e.preventDefault(); sh.close(); GL.changeOwnPassword(); });
    });
    GL.$('#logoutBtn').addEventListener('click', function () { GL.logout(); });
  };
})();
