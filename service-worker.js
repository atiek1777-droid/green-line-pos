/* GREEN LINE - Service Worker
   يخزّن الملفات الثابتة فقط. لا يلمس أي طلب إلى Supabase، فلا تُخزَّن فواتير ولا بيانات مستخدمين. */
const VERSION = 'gl-v3';
const CDN_CACHE = 'gl-cdn-v1';
const SHELL = [
  'index.html', 'pos.html', 'invoice.html', 'invoices.html', 'vehicles.html', 'services.html', 'employees.html',
  'expenses.html', 'reports.html', 'settings.html', 'users.html', 'backup.html', 'contact.html', 'offline.html',
  'css/app.css', 'manifest.json',
  'js/supabase-config.js', 'js/ui.js', 'js/api.js', 'js/auth.js', 'js/pos.js', 'js/invoice.js', 'js/invoices.js',
  'js/vehicles.js', 'js/services.js', 'js/employees.js', 'js/expenses.js', 'js/reports.js', 'js/settings.js', 'js/users.js', 'js/backup.js', 'js/contact.js',
  'assets/logo.png', 'assets/logo-mark.png',
  'assets/services/normal.jpg', 'assets/services/wax.jpg', 'assets/services/nano.jpg', 'assets/services/shampoo.jpg',
  'assets/services/interior.jpg', 'assets/services/underbody.jpg', 'assets/services/spray.jpg',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/icon-maskable-512.png', 'assets/icons/apple-touch-icon-180.png'
];
const CDN_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== CDN_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (CDN_HOSTS.includes(url.hostname)) {            // مكتبات وخطوط: من الكاش أولاً ثم تحديث بالخلفية
    e.respondWith(caches.open(CDN_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      const net = fetch(req).then((r) => { if (r && (r.ok || r.type === 'opaque')) cache.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;   // أي نطاق آخر (ومنه Supabase) لا نتدخل فيه إطلاقاً

  e.respondWith((async () => {                       // ملفاتنا: الشبكة أولاً ثم الكاش
    const key = url.origin + url.pathname;           // بدون ?id= حتى لا تُخزَّن صفحات بمعرّفات
    try {
      const r = await fetch(req);
      if (r && r.ok) (await caches.open(VERSION)).put(key, r.clone());
      return r;
    } catch (err) {
      const cached = await caches.match(key);
      if (cached) return cached;
      if (req.mode === 'navigate') return (await caches.match(url.origin + url.pathname.replace(/[^/]*$/, '') + 'offline.html')) || Response.error();
      return Response.error();
    }
  })());
});
