(async function () {
  'use strict';
  var GL = window.GL, $ = GL.$, esc = GL.esc;
  var ctx = await GL.boot({ nav: 'services', admin: true });
  if (!ctx) return;
  var rows = [];
  async function load() {
    try {
      rows = await GL.q(GL.sb.from('services').select('*').order('is_active', { ascending: false }).order('sort_order').order('name'));
      var box = $('#svcList');
      if (!rows.length) { box.innerHTML = '<p class="empty">لا توجد خدمات بعد. اضغط «+ خدمة» لإضافة أول خدمة.</p>'; return; }
      box.innerHTML = '<div class="card tablewrap"><table><thead><tr><th>الخدمة</th><th class="num">صغيرة</th><th class="num">وسط</th><th class="num">كبيرة</th><th>الحالة</th><th></th></tr></thead><tbody>' +
        rows.map(function (r) {
          var img = GL.serviceImage(r.image);
          return '<tr><td><div class="row" style="flex-wrap:nowrap">' + (img ? '<img src="' + esc(img) + '" alt="" width="64" height="24" style="border-radius:6px;object-fit:cover">' : '') +
            '<div><strong>' + esc(r.name) + '</strong>' + (r.description ? '<br><small>' + esc(r.description) + '</small>' : '') + '</div></div></td><td class="num">' + GL.money(r.price_small) + '</td><td class="num">' + GL.money(r.price_medium) + '</td><td class="num">' + GL.money(r.price_large) +
            '</td><td>' + (r.is_active ? '<span class="badge green">مفعّلة</span>' : '<span class="badge">معطّلة</span>') + '</td><td><button class="btn btn-ghost btn-sm" data-edit="' + esc(r.id) + '">تعديل</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } catch (e) { $('#svcList').innerHTML = '<p class="msg">' + esc(GL.errText(e)) + '</p>'; }
  }
  function form(r) {
    r = r || {};
    var imgOpts = [{ value: '', label: 'بدون صورة' }].concat(GL.SERVICE_IMAGES.map(function (x) { return { value: x.key, label: x.label }; }));
    return GL.formSheet({
      title: r.id ? 'تعديل خدمة' : 'خدمة جديدة', submitText: 'حفظ',
      fields: [
        { name: 'name', label: 'اسم الخدمة', required: true, minLen: 2, maxLength: 80, value: r.name },
        { name: 'description', label: 'وصف قصير يظهر في البطاقة', maxLength: 200, value: r.description },
        { name: 'price_small', label: 'سعر السيارة الصغيرة', type: 'number', required: true, min: 0, value: r.price_small },
        { name: 'price_medium', label: 'سعر السيارة الوسط', type: 'number', required: true, min: 0, value: r.price_medium },
        { name: 'price_large', label: 'سعر السيارة الكبيرة', type: 'number', required: true, min: 0, value: r.price_large },
        { name: 'image', label: 'صورة البطاقة', type: 'select', value: r.image || '', options: imgOpts },
        { name: 'sort_order', label: 'الترتيب (الأصغر أولاً)', type: 'number', required: true, min: 0, value: r.sort_order == null ? 100 : r.sort_order },
        { name: 'is_active', label: 'الخدمة مفعّلة (تظهر للكاشير)', type: 'checkbox', value: r.id ? r.is_active : true }
      ],
      onSubmit: async function (v) {
        var row = { name: v.name, description: v.description, price_small: v.price_small, price_medium: v.price_medium, price_large: v.price_large, image: v.image || null, sort_order: Math.round(v.sort_order), is_active: v.is_active };
        if (r.id) await GL.q(GL.sb.from('services').update(row).eq('id', r.id)); else await GL.q(GL.sb.from('services').insert(row));
      }
    }).then(function (ok) { if (ok) { GL.toast('تم الحفظ', 'ok'); load(); } });
  }
  $('#addSvc').addEventListener('click', function () { form(); });
  $('#svcList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-edit]'); if (!b) return;
    form(rows.find(function (x) { return x.id === b.dataset.edit; }));
  });
  load();
})();
