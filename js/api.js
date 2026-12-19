/* GREEN LINE - الاتصال بـ Supabase والمصادقة وتحميل الإعدادات */
(function () {
  'use strict';
  var GL = (window.GL = window.GL || {});
  var cfg = window.GL_CONFIG || {};
  GL.configured = !!cfg.SUPABASE_URL && !!cfg.SUPABASE_ANON_KEY && !/YOUR-/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY);
  GL.sb = null;
  if (GL.configured && window.supabase && window.supabase.createClient) {
    GL.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
  }

  var ERRORS = {
    not_authorized: 'ليست لديك صلاحية لهذه العملية',
    invalid_plate: 'رقم اللوحة غير صحيح',
    invalid_phone: 'رقم الجوال غير صحيح',
    invalid_car_type: 'نوع السيارة طويل جداً',
    invalid_car_class: 'اختر فئة السيارة',
    invalid_payment_method: 'اختر طريقة الدفع',
    invalid_payment_status: 'حالة الدفع غير صحيحة',
    invalid_employee: 'اختر موظفاً نشطاً',
    invalid_items: 'أضف خدمة واحدة على الأقل (حتى 20 خدمة)',
    invalid_service: 'إحدى الخدمات غير متاحة. حدّث الصفحة وحاول مجدداً',
    price_below_base: 'لا يمكن تخفيض السعر عن السعر المعتمد. استخدم الخصم بكود المدير',
    price_too_high: 'السعر أعلى من الحد المسموح',
    adjustment_reason_required: 'اكتب سبب زيادة السعر',
    invalid_custom_name: 'اسم الخدمة المخصصة من 2 إلى 80 حرفاً',
    invalid_custom_price: 'سعر الخدمة المخصصة غير صحيح',
    invalid_discount: 'قيمة الخصم غير صحيحة',
    discount_not_allowed_with_free_wash: 'لا يمكن الجمع بين الخصم والغسلة المجانية',
    discount_code_required: 'أدخل كود الخصم',
    discount_reason_required: 'اكتب سبب الخصم',
    discount_exceeds_total: 'الخصم أكبر من إجمالي الفاتورة',
    discount_exceeds_code_limit: 'الخصم أكبر من الحد المسموح لهذا الكود',
    invalid_discount_code: 'كود الخصم غير صحيح',
    too_many_discount_attempts: 'محاولات خاطئة كثيرة. انتظر 15 دقيقة ثم حاول',
    not_eligible_for_free_wash: 'السيارة غير مؤهلة للغسلة المجانية بعد',
    request_id_conflict: 'تعارض في معرّف الطلب. حدّث الصفحة وحاول مجدداً',
    invoice_not_found: 'الفاتورة غير موجودة',
    invoice_cancelled: 'الفاتورة ملغاة',
    cancel_reason_required: 'اكتب سبب الإلغاء',
    query_length_invalid: 'اكتب من 2 إلى 20 حرفاً للبحث',
    code_too_short: 'كود الخصم قصير: 6 أحرف على الأقل',
    invalid_range: 'الفترة غير صحيحة (الحد الأقصى 366 يوماً)',
    cannot_remove_last_admin: 'لا يمكن إزالة آخر مدير نشط',
    immutable_record: 'هذا السجل لا يمكن تعديله أو حذفه',
    immutable_fields: 'هذا السجل لا يمكن تعديله أو حذفه',
    invalid_setting: 'قيمة الإعداد غير صحيحة',
    invalid_username: 'رقم الدخول يجب أن يكون أرقاماً فقط (حتى 9 أرقام)',
    invalid_name: 'الاسم من 2 إلى 100 حرف',
    invalid_password: 'كلمة المرور من 8 إلى 72 حرفاً',
    username_exists: 'رقم الدخول مستخدم مسبقاً',
    user_not_found: 'المستخدم غير موجود',
    forbidden: 'هذه العملية للمدير فقط',
    unauthorized: 'انتهت الجلسة. سجّل الدخول مجدداً',
    profile_update_failed: 'تعذر تفعيل المستخدم، لم يتم إنشاؤه',
    create_failed: 'تعذر إنشاء المستخدم',
    update_failed: 'تعذر تحديث كلمة المرور',
    server_not_configured: 'إعداد الدالة ناقص في Supabase',
    server_error: 'خطأ في الخادم. حاول لاحقاً',
    function_not_deployed: 'دالة admin-users غير منشورة في Supabase بعد. راجع README (خطوة نشر الدالة)',
    password_mismatch: 'كلمتا المرور الجديدتان غير متطابقتين',
    password_same: 'كلمة المرور الجديدة مطابقة للحالية',
    wrong_current_password: 'كلمة المرور الحالية غير صحيحة',
    'Password should be at least': 'كلمة المرور قصيرة جداً',
    'duplicate key': 'هذا السجل موجود مسبقاً',
    'violates foreign key': 'لا يمكن الحذف لوجود سجلات مرتبطة. عطّله بدلاً من حذفه',
    'Invalid login credentials': 'البريد أو كلمة المرور غير صحيحة'
  };
  GL.isNetworkError = function (e) {
    var m = (e && (e.message || '')) + '';
    return /Failed to fetch|NetworkError|Load failed|network|timeout/i.test(m);
  };
  GL.errText = function (e) {
    if (typeof e === 'string') return ERRORS[e] || e;
    var m = (e && (e.message || e.error_description || e.msg)) || '';
    for (var k in ERRORS) { if (m.indexOf(k) >= 0) return ERRORS[k]; }
    if (GL.isNetworkError(e)) return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى';
    if (/permission denied|row-level security|42501/i.test(m)) return 'ليست لديك صلاحية لهذه العملية';
    return 'حدث خطأ غير متوقع' + (m ? ': ' + m : '');
  };
  /* استدعاء دالة الإدارة (Edge Function). تعمل بمفتاح الخادم، ولا يصل أي سر للمتصفح */
  GL.adminFn = async function (action, payload) {
    var r = await GL.sb.functions.invoke('admin-users', { body: Object.assign({ action: action }, payload || {}) });
    if (r.error) {
      var code = '', status = r.error.context && r.error.context.status;
      try { if (r.error.context && r.error.context.json) { var j = await r.error.context.json(); code = (j && j.error) || ''; } } catch (e) { /* ignore */ }
      if (!code && status === 404) code = 'function_not_deployed';
      if (!code && r.error.name === 'FunctionsFetchError') code = 'Failed to fetch';
      throw new Error(code || r.error.message || 'server_error');
    }
    if (r.data && r.data.ok === false) throw new Error(r.data.error || 'server_error');
    return r.data;
  };
  GL.q = async function (promise) { var r = await promise; if (r.error) throw r.error; return r.data; };
  GL.rpc = function (fn, args) { return GL.q(GL.sb.rpc(fn, args || {})); };

  GL.loadSettings = async function () {
    var rows = await GL.q(GL.sb.from('app_settings').select('key,value'));
    var s = {}; rows.forEach(function (r) { s[r.key] = r.value; });
    GL.settings = s; return s;
  };
  GL.logout = async function () {
    try { await GL.sb.auth.signOut(); } catch (e) { /* ignore */ }
    location.replace('index.html');
  };

  function fatal(title, text, withLogout) {
    document.body.innerHTML = '<main class="login"><div class="login-card"><h1>' + GL.esc(title) + '</h1><p>' + GL.esc(text) + '</p>' +
      (withLogout ? '<button class="btn btn-primary btn-block" id="fatalOut">تسجيل الخروج</button>' : '') + '</div></main>';
    document.body.className = 'login-body';
    var b = GL.$('#fatalOut'); if (b) b.addEventListener('click', GL.logout);
  }
  GL.fatal = fatal;

  /* تهيئة أي صفحة محمية. التوجيه هنا لتحسين التجربة فقط، والحماية الفعلية في قاعدة البيانات (RLS) */
  GL.boot = async function (opts) {
    opts = opts || {};
    if (!GL.configured) { fatal('الإعداد غير مكتمل', 'افتح الملف js/supabase-config.js وضع رابط مشروع Supabase والمفتاح العام (anon).'); return null; }
    if (!GL.sb) { fatal('تعذر تحميل مكتبة Supabase', 'تأكد من الاتصال بالإنترنت ثم أعد فتح الصفحة.'); return null; }
    try {
      var s = await GL.sb.auth.getSession();
      var session = s.data && s.data.session;
      if (!session) { location.replace('index.html'); return null; }
      var profile = await GL.q(GL.sb.from('profiles').select('id,username,full_name,role,is_active').eq('id', session.user.id).maybeSingle());
      if (!profile || !profile.is_active) { fatal('الحساب غير مفعّل', 'اطلب من المدير تفعيل حسابك ثم سجّل الدخول مجدداً.', true); return null; }
      var ctx = { user: session.user, profile: profile, isAdmin: profile.role === 'admin' };
      if (opts.admin && !ctx.isAdmin) { location.replace('pos.html'); return null; }
      await GL.loadSettings();
      GL.ctx = ctx;
      GL.shell(opts.nav, ctx);
      GL.sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') location.replace('index.html'); });
      return ctx;
    } catch (e) {
      if (GL.isNetworkError(e)) fatal('لا يوجد اتصال', 'تعذر الوصول إلى الخادم. تحقق من الإنترنت ثم أعد تحميل الصفحة.');
      else fatal('حدث خطأ', GL.errText(e));
      return null;
    }
  };

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('service-worker.js').catch(function () {}); });
  }
})();
