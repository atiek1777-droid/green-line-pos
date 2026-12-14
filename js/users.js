/* GREEN LINE - إدارة المستخدمين (للمدير): إضافة، تفعيل/إيقاف، تغيير كلمة المرور */
(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'users', admin: true });
  if (!ctx) return;
  var users = [];

  async function load() {
    try {
      users = await GL.q(GL.sb.from('profiles').select('id,username,full_name,role,is_active,created_at').order('created_at'));
      $('#usersList').innerHTML = users.length ? users.map(function (u) {
        var me = u.id === ctx.user.id;
        return '<div class="user-row"><div class="u-num" dir="ltr" title="رقم الدخول">' + esc(u.username || '؟') + '</div>' +
          '<div><strong>' + esc(u.full_name || '(بدون اسم)') + '</strong>' + (me ? ' <small>(أنت)</small>' : '') +
          '<div class="row" style="margin-top:.2rem">' + (u.role === 'admin' ? '<span class="badge blue">مدير</span>' : '<span class="badge">كاشير</span>') +
          (u.is_active ? '<span class="badge green">مفعّل</span>' : '<span class="badge red">موقوف</span>') +
          (u.username ? '' : '<span class="badge orange">بلا رقم دخول</span>') + '</div></div>' +
          '<div class="u-actions"><button class="btn btn-ghost btn-sm" data-act="edit" data-id="' + esc(u.id) + '">تعديل</button>' +
          '<button class="btn btn-ghost btn-sm" data-act="pass" data-id="' + esc(u.id) + '">كلمة المرور</button>' +
          (me ? '' : '<button class="btn ' + (u.is_active ? 'btn-danger' : 'btn-primary') + ' btn-sm" data-act="toggle" data-id="' + esc(u.id) + '">' + (u.is_active ? 'إيقاف' : 'تفعيل') + '</button>') +
          '</div></div>';
      }).join('') : '<p class="empty">لا يوجد مستخدمون.</p>';
    } catch (e) { $('#usersList').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }

  $('#myPass').addEventListener('click', function () { GL.changeOwnPassword(); });

  $('#addUser').addEventListener('click', function () {
    GL.formSheet({
      title: 'مستخدم جديد (كاشير)', submitText: 'إنشاء المستخدم',
      note: 'سيدخل المستخدم برقمه وكلمة المرور. مثال: رقم 3 يدخل بـ 3.',
      fields: [
        { name: 'username', label: 'رقم الدخول (أرقام فقط)', required: true, dir: 'ltr', maxLength: 9, hint: 'مثال: 3' },
        { name: 'full_name', label: 'الاسم', required: true, minLen: 2, maxLength: 100 },
        { name: 'p1', label: 'كلمة المرور (8 أحرف فأكثر)', type: 'password', required: true, dir: 'ltr', minLen: 8, maxLength: 72 },
        { name: 'p2', label: 'تأكيد كلمة المرور', type: 'password', required: true, dir: 'ltr', maxLength: 72 }
      ],
      onSubmit: async function (v) {
        var un = GL.cleanUsername(v.username);
        if (!un) throw new Error('invalid_username');
        if (v.p1 !== v.p2) throw new Error('password_mismatch');
        await GL.adminFn('create_user', { username: un, full_name: v.full_name, password: v.p1 });
      }
    }).then(function (ok) { if (ok) { GL.toast('تم إنشاء المستخدم وتفعيله', 'ok'); load(); } });
  });

  $('#usersList').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var u = users.find(function (x) { return x.id === b.dataset.id; }); if (!u) return;
    var me = u.id === ctx.user.id;

    if (b.dataset.act === 'pass') {
      if (me) { GL.changeOwnPassword(); return; }
      GL.formSheet({
        title: 'كلمة مرور: ' + (u.full_name || u.username), submitText: 'تغيير كلمة المرور',
        note: 'ستُستبدل كلمة المرور فوراً. أبلغ المستخدم بالكلمة الجديدة.',
        fields: [
          { name: 'p1', label: 'كلمة المرور الجديدة (8 أحرف فأكثر)', type: 'password', required: true, dir: 'ltr', minLen: 8, maxLength: 72 },
          { name: 'p2', label: 'تأكيد كلمة المرور', type: 'password', required: true, dir: 'ltr', maxLength: 72 }
        ],
        onSubmit: async function (v) {
          if (v.p1 !== v.p2) throw new Error('password_mismatch');
          await GL.adminFn('set_password', { user_id: u.id, password: v.p1 });
        }
      }).then(function (ok) { if (ok) GL.toast('تم تغيير كلمة المرور', 'ok'); });
    }

    if (b.dataset.act === 'toggle') {
      var to = !u.is_active;
      if (!await GL.confirm((to ? 'تفعيل' : 'إيقاف') + ' حساب «' + (u.full_name || u.username) + '»؟' + (to ? '' : ' لن يستطيع الوصول لأي بيانات.'), { danger: !to, okText: to ? 'تفعيل' : 'إيقاف' })) return;
      try { await GL.q(GL.sb.from('profiles').update({ is_active: to }).eq('id', u.id)); GL.toast(to ? 'تم التفعيل' : 'تم الإيقاف', 'ok'); load(); }
      catch (err) { GL.toast(GL.errText(err), 'err'); }
    }

    if (b.dataset.act === 'edit') {
      var fields = [{ name: 'full_name', label: 'الاسم', required: true, minLen: 2, maxLength: 100, value: u.full_name }];
      if (!me) fields.push({ name: 'role', label: 'الدور', type: 'select', required: true, value: u.role, options: [{ value: 'cashier', label: 'كاشير' }, { value: 'admin', label: 'مدير' }] });
      GL.formSheet({
        title: 'تعديل مستخدم', fields: fields,
        onSubmit: async function (v) {
          var row = { full_name: v.full_name }; if (!me) row.role = v.role;
          await GL.q(GL.sb.from('profiles').update(row).eq('id', u.id));
        }
      }).then(function (ok) { if (ok) { GL.toast('تم الحفظ', 'ok'); load(); } });
    }
  });
  load();
})();
