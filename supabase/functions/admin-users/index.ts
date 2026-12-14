// GREEN LINE - Edge Function: admin-users
// إنشاء مستخدمين وتغيير كلمات مرورهم من واجهة المدير، بدون الدخول إلى لوحة Supabase.
// تعمل بمفتاح service_role داخل الخادم فقط (لا يصل للمتصفح إطلاقاً)، وتسمح فقط للمدير النشط.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EMAIL_DOMAIN = "greenline.com";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const AR = "٠١٢٣٤٥٦٧٨٩", FA = "۰۱۲۳۴۵۶۷۸۹";
function latin(s: string): string {
  return s.replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)));
}
function cleanUsername(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = latin(v).trim();
  if (!/^\d{1,9}$/.test(t)) return null;
  return t.replace(/^0+(?=\d)/, "");
}
function validPassword(v: unknown): v is string {
  return typeof v === "string" && v.length >= 8 && v.length <= 72;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return json({ ok: false, error: "server_not_configured" }, 500);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1) من المتصل؟
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ ok: false, error: "unauthorized" }, 401);
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return json({ ok: false, error: "unauthorized" }, 401);
    const callerId = who.user.id;

    // 2) هل هو مدير نشط؟ (الفحص من قاعدة البيانات وليس من أي بيانات يرسلها المتصفح)
    const { data: prof } = await admin.from("profiles").select("role,is_active").eq("id", callerId).maybeSingle();
    if (!prof || prof.role !== "admin" || !prof.is_active) return json({ ok: false, error: "forbidden" }, 403);

    const body = await req.json().catch(() => null);
    if (!body || typeof body.action !== "string") return json({ ok: false, error: "bad_request" }, 400);

    const audit = (action: string, recordId: string, data: Record<string, unknown>) =>
      admin.from("audit_log").insert({
        table_name: "auth_users", record_id: recordId, action, new_data: data, changed_by: callerId,
      });

    // ---------- إنشاء مستخدم (كاشير) ----------
    if (body.action === "create_user") {
      const username = cleanUsername(body.username);
      const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
      if (!username) return json({ ok: false, error: "invalid_username" }, 400);
      if (fullName.length < 2 || fullName.length > 100) return json({ ok: false, error: "invalid_name" }, 400);
      if (!validPassword(body.password)) return json({ ok: false, error: "invalid_password" }, 400);

      const email = `${username}@${EMAIL_DOMAIN}`;
      const { data: created, error: cErr } = await admin.auth.admin.createUser({
        email, password: body.password, email_confirm: true, user_metadata: { full_name: fullName },
      });
      if (cErr || !created?.user) {
        const m = (cErr?.message ?? "").toLowerCase();
        if (m.includes("already") || m.includes("registered") || m.includes("exists")) {
          return json({ ok: false, error: "username_exists" }, 409);
        }
        return json({ ok: false, error: "create_failed", detail: cErr?.message ?? "" }, 400);
      }
      const { error: pErr } = await admin.from("profiles")
        .update({ full_name: fullName, role: "cashier", is_active: true }).eq("id", created.user.id);
      if (pErr) {
        await admin.auth.admin.deleteUser(created.user.id);   // تراجع كامل إن فشل تفعيل الملف
        return json({ ok: false, error: "profile_update_failed" }, 500);
      }
      await audit("create_user", created.user.id, { username, full_name: fullName, role: "cashier" });
      return json({ ok: true, user_id: created.user.id });
    }

    // ---------- تغيير كلمة مرور مستخدم ----------
    if (body.action === "set_password") {
      if (typeof body.user_id !== "string" || !UUID.test(body.user_id)) return json({ ok: false, error: "bad_request" }, 400);
      if (!validPassword(body.password)) return json({ ok: false, error: "invalid_password" }, 400);
      const { data: target } = await admin.from("profiles").select("id").eq("id", body.user_id).maybeSingle();
      if (!target) return json({ ok: false, error: "user_not_found" }, 404);
      const { error: uErr } = await admin.auth.admin.updateUserById(body.user_id, { password: body.password });
      if (uErr) return json({ ok: false, error: "update_failed", detail: uErr.message }, 400);
      await audit("set_password", body.user_id, { by_admin: true });   // لا نسجّل كلمة المرور إطلاقاً
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (e) {
    console.error("admin-users error", e);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
