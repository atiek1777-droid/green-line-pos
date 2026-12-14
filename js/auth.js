/* GREEN LINE - تسجيل الدخول: يحوّل الرقم إلى إيميل ثم يدخل عبر Supabase */
(function () {
  'use strict';
  var GL = window.GL, $ = GL.$;
  var EMAIL_DOMAIN = 'greenline.com';
  var form = $('#loginForm'), msg = $('#loginMsg'), btn = $('#loginBtn');

  /* 1 -> 1@greenline.com   |   2 -> 2@greenline.com
     يقبل الأرقام العربية (١ ٢) ويحوّلها لأرقام لاتينية. وإن كُتب إيميل كامل يُستخدم كما هو. */
  GL.usernameToEmail = function (input) {
    var v = GL.latinDigits(input || '').trim().toLowerCase();
    if (!v) return null;
    if (v.indexOf('@') >= 0) return /^\S+@\S+\.\S+$/.test(v) ? v : null;
    if (/^\d{1,9}$/.test(v)) return v.replace(/^0+(?=\d)/, '') + '@' + EMAIL_DOMAIN;
    return null;
  };

  if (!GL.configured) {
    GL.showMsg(msg, 'الإعداد غير مكتمل: ضع رابط Supabase والمفتاح العام داخل js/supabase-config.js');
    btn.disabled = true;
    return;
  }
  if (!GL.sb) {
    GL.showMsg(msg, 'تعذر تحميل مكتبة Supabase. تأكد من الإنترنت ثم أعد فتح الصفحة.');
    btn.disabled = true;
    return;
  }

  GL.sb.auth.getSession().then(function (r) {
    if (r && r.data && r.data.session) location.replace('pos.html');
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = GL.usernameToEmail($('#username').value);
    var password = $('#password').value;

    if (!email) { GL.showMsg(msg, 'اكتب رقم المستخدم (مثال: 1)'); return; }
    if (!password) { GL.showMsg(msg, 'اكتب كلمة المرور'); return; }

    GL.showMsg(msg, '');
    GL.busy(btn, true, 'جارٍ الدخول…');
    try {
      var r = await GL.sb.auth.signInWithPassword({ email: email, password: password });
      if (r.error) throw r.error;

      var profile = await GL.q(
        GL.sb.from('profiles').select('is_active').eq('id', r.data.user.id).maybeSingle()
      );
      if (!profile || !profile.is_active) {
        await GL.sb.auth.signOut();
        GL.showMsg(msg, 'الحساب غير مفعّل. اطلب من المدير تفعيله.');
        GL.busy(btn, false);
        return;
      }
      location.replace('pos.html');
    } catch (err) {
      var m = (err && err.message) || '';
      if (m.indexOf('Email not confirmed') >= 0) {
        GL.showMsg(msg, 'الحساب غير مؤكد في Supabase. فعّل Auto Confirm User أو أكّد المستخدم من لوحة Supabase.');
      } else if (m.indexOf('Invalid login credentials') >= 0) {
        GL.showMsg(msg, 'رقم المستخدم أو كلمة المرور غير صحيحة');
      } else {
        GL.showMsg(msg, GL.errText(err));
      }
      GL.busy(btn, false);
    }
  });
})();
