(async function () {
  var GL = window.GL, ctx = await GL.boot({ nav: 'contact' });
  if (!ctx) return;
  var phone = GL.settings.business_phone || '0558544362';
  GL.$('#cName').textContent = GL.settings.business_name || 'GREEN LINE';
  var a = GL.$('#cCall'); a.textContent = phone; a.href = 'tel:' + phone.replace(/[^0-9+]/g, '');
})();
