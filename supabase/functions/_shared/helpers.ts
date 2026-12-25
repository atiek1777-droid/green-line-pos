import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2";

export type SmsProvider = "msegat" | "twilio";
export type JsonRecord = Record<string, unknown>;

const APP_ORIGIN = Deno.env.get("APP_ORIGIN")?.trim();
const ALLOWED_ORIGIN = APP_ORIGIN || "*";

export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

export class AppError extends Error {
  readonly status: number;
  readonly publicMessage: string;

  constructor(message: string, status = 400, publicMessage = "تعذر إكمال الطلب. حاول مرة أخرى.") {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.publicMessage = publicMessage;
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: corsHeaders });
  return null;
}

export function adminDb(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) {
    throw new AppError("Supabase service environment is missing", 500, "الخدمة غير مهيأة بشكل صحيح. يرجى التواصل مع الإدارة.");
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export function normalizeSaudiPhone(input: string): string {
  if (typeof input !== "string") throw new AppError("Phone must be a string", 400, "يرجى إدخال رقم جوال سعودي صحيح.");
  let digits = input.replace(/[\s\-()]/g, "").replace(/^\+/, "");
  if (digits.startsWith("00966")) digits = digits.slice(2);
  if (digits.startsWith("966")) digits = digits.slice(3);
  if (digits.startsWith("05")) digits = digits.slice(1);
  if (digits.length === 9 && digits.startsWith("5")) return `+966${digits}`;
  throw new AppError("Invalid Saudi mobile number", 400, "رقم الجوال غير صحيح. استخدم رقمًا سعوديًا يبدأ بـ 05.");
}

export function dbPhoneVariants(phone: string): string[] {
  const normalized = normalizeSaudiPhone(phone);
  const national = normalized.slice(4);
  return [...new Set([normalized, `0${national}`, `966${national}`, `00966${national}`])];
}

const BRAND_SIGNATURE = "GREEN LINE — مغسلة الخط الأخضر 📞 +966555731163";

export function buildSignature(opt_out_url: string): string {
  const url = String(opt_out_url || "").trim();
  return `${BRAND_SIGNATURE}\nلإلغاء الإشعارات: ${url}`;
}

export function brandSignatureText(): string {
  return BRAND_SIGNATURE;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secretName: string, payload: string): Promise<string> {
  const secret = Deno.env.get(secretName);
  if (!secret || secret.length < 32) {
    throw new AppError(`${secretName} must contain at least 32 characters`, 500, "خدمة التحقق غير مهيأة. يرجى التواصل مع الإدارة.");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(signature));
}

/** Creates a stable opaque HMAC token per phone so old campaign unsubscribe links keep working. The phone is never placed in the URL. */
export async function makeOptOutToken(phone: string): Promise<{ token: string; hash: string }> {
  const normalized = normalizeSaudiPhone(phone);
  const token = await hmacHex("OPT_OUT_HMAC_SECRET", `url-token:${normalized}`);
  const hash = await hmacHex("OPT_OUT_HMAC_SECRET", `optout:${token}`);
  return { token, hash };
}

export async function hashOptOutToken(token: string): Promise<string> {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new AppError("Invalid unsubscribe token", 400, "رابط إلغاء الاشتراك غير صالح أو منتهي.");
  return await hmacHex("OPT_OUT_HMAC_SECRET", `optout:${token.toLowerCase()}`);
}

export async function hashOtp(phone: string, code: string): Promise<string> {
  const normalized = normalizeSaudiPhone(phone);
  if (!/^\d{6}$/.test(code)) throw new AppError("Invalid OTP format", 400, "رمز التحقق يجب أن يتكون من 6 أرقام.");
  return await hmacHex("OTP_HMAC_SECRET", `otp:${normalized}:${code}`);
}

export async function requireActiveAdmin(req: Request, db: SupabaseClient): Promise<User> {
  const authorization = req.headers.get("Authorization") || req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AppError("Missing bearer token", 401, "يرجى تسجيل الدخول أولًا.");

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) throw new AppError("Supabase auth environment is missing", 500, "تعذر التحقق من الحساب حاليًا.");

  const authClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${match[1]}` } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser(match[1]);
  if (userError || !userData.user) throw new AppError("Invalid session", 401, "انتهت جلسة الدخول. يرجى تسجيل الدخول مجددًا.");

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("id, role, is_active")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profileError || !profile || profile.role !== "admin" || profile.is_active !== true) {
    throw new AppError("User is not an active admin", 403, "هذه الميزة متاحة للمدير النشط فقط.");
  }
  return userData.user;
}

export async function sendSms(to: string, text: string, provider: SmsProvider): Promise<string> {
  const phone = normalizeSaudiPhone(to);
  if (!text.trim()) throw new AppError("SMS body is empty", 400, "نص الرسالة فارغ.");

  if (provider === "msegat") {
    const userName = Deno.env.get("MSEGAT_USERNAME");
    const apiKey = Deno.env.get("MSEGAT_API_KEY");
    const userSender = Deno.env.get("MSEGAT_SENDER");
    if (!userName || !apiKey || !userSender) {
      throw new AppError("Msegat credentials are incomplete", 500, "مزود الرسائل النصية غير مهيأ.");
    }

    const response = await fetch("https://www.msegat.com/gw/sendsms.php", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ userName, apiKey, numbers: phone.replace(/^\+/, ""), userSender, msg: text }),
    });
    const raw = await response.text();
    let payload: JsonRecord = {};
    try { payload = JSON.parse(raw) as JsonRecord; } catch { /* provider may return plain text */ }

    const providerCode = String(payload.code ?? payload.Code ?? "");
    const providerError = payload.message ?? payload.Message ?? payload.error ?? raw;
    const plainSuccess = raw.trim() === "1" || raw.trim().toLowerCase() === "success";
    const accepted = response.ok && (providerCode === "1" || payload.success === true || payload.status === "success" || plainSuccess);
    if (!accepted) throw new AppError(`Msegat send failed: ${String(providerError).slice(0, 500)}`, 502, "تعذر إرسال الرسالة عبر مزود الرسائل.");
    return String(payload.id ?? payload.messageId ?? payload.message_id ?? `msegat-${Date.now()}`);
  }

  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  const messagingServiceSid = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID");
  const fromNumber = Deno.env.get("TWILIO_FROM");
  if (!accountSid || !authToken || (!messagingServiceSid && !fromNumber)) {
    throw new AppError("Twilio credentials are incomplete", 500, "مزود الرسائل البديل غير مهيأ.");
  }

  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const form = new URLSearchParams({ To: phone, Body: text });
  if (messagingServiceSid) form.set("MessagingServiceSid", messagingServiceSid);
  else if (fromNumber) form.set("From", fromNumber);
  const basic = btoa(`${accountSid}:${authToken}`);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const payload = await response.json().catch(() => ({})) as JsonRecord;
  if (!response.ok || !payload.sid) {
    throw new AppError(`Twilio send failed: ${String(payload.message ?? response.statusText).slice(0, 500)}`, 502, "تعذر إرسال الرسالة عبر مزود الرسائل.");
  }
  return String(payload.sid);
}

export async function sendWhatsAppTemplate(
  to: string,
  name: string,
  message: string,
  signature: string,
  optOutUrl: string,
): Promise<string> {
  const phone = normalizeSaudiPhone(to).replace(/^\+/, "");
  const graphVersion = Deno.env.get("WHATSAPP_GRAPH_VERSION");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const templateName = Deno.env.get("WHATSAPP_TEMPLATE_NAME");
  const language = Deno.env.get("WHATSAPP_TEMPLATE_LANGUAGE") || "ar";

  if (!graphVersion || !phoneNumberId || !accessToken || !templateName) {
    throw new AppError("WhatsApp credentials are incomplete", 500, "خدمة واتساب غير مهيأة.");
  }
  const version = graphVersion.startsWith("v") ? graphVersion : `v${graphVersion}`;
  const endpoint = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(phoneNumberId)}/messages`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "template",
      template: {
        name: templateName,
        language: { code: language },
        components: [{
          type: "body",
          parameters: [name, message, signature, optOutUrl].map((value) => ({ type: "text", text: String(value).slice(0, 1024) })),
        }],
      },
    }),
  });
  const payload = await response.json().catch(() => ({})) as JsonRecord;
  const messages = Array.isArray(payload.messages) ? payload.messages as JsonRecord[] : [];
  const messageId = messages[0]?.id;
  if (!response.ok || !messageId) {
    const error = payload.error as JsonRecord | undefined;
    throw new AppError(`WhatsApp send failed: ${String(error?.message ?? response.statusText).slice(0, 500)}`, 502, "تعذر إرسال الرسالة عبر واتساب.");
  }
  return String(messageId);
}

export function getOptOutUrl(token: string): string {
  const base = Deno.env.get("OPT_OUT_BASE_URL");
  if (!base) throw new AppError("OPT_OUT_BASE_URL is missing", 500, "رابط إلغاء الاشتراك غير مهيأ.");
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}out=${encodeURIComponent(token)}`;
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.publicMessage;
  return "حدث خطأ غير متوقع. يرجى المحاولة لاحقًا.";
}
