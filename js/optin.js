import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = (selector) => document.querySelector(selector);
let supabase = null;
let pendingPhone = "";

function config() {
  const value = window.GREEN_LINE_SUPABASE_CONFIG || window.GREEN_LINE_CONFIG || {};
  return {
    url: value.url || value.supabaseUrl || window.SUPABASE_URL || window.supabaseUrl || "",
    anonKey: value.anonKey || value.supabaseAnonKey || window.SUPABASE_ANON_KEY || window.supabaseAnonKey || "",
  };
}

function setStatus(message, type = "info") {
  const status = $("#optin-status");
  status.textContent = message;
  status.className = `optin-status ${type}`;
  status.hidden = false;
}

function setBusy(button, busy, text) {
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? text : button.dataset.originalText;
}

async function invokeFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = error.message || "تعذر الاتصال بالخدمة.";
    if (error.context && typeof error.context.json === "function") {
      try { const payload = await error.context.json(); message = payload.message || message; } catch { /* ignore */ }
    }
    throw new Error(message);
  }
  if (!data?.ok) throw new Error(data?.message || "تعذر تنفيذ الطلب.");
  return data;
}

async function sendOtp(event) {
  event.preventDefault();
  const button = $("#send-otp");
  const phone = $("#phone-number").value.trim();
  if (!phone) return setStatus("أدخل رقم الجوال أولًا.", "error");
  pendingPhone = phone;
  setBusy(button, true, "جارٍ إرسال الرمز...");
  try {
    const result = await invokeFunction("send-optin-otp", { phone });
    $("#otp-form").hidden = false;
    $("#phone-number").readOnly = true;
    $("#otp-code").focus();
    setStatus(result.message || "إذا كان الرقم مسجلًا لدينا فسيصلك رمز التحقق.", "success");
  } catch (error) {
    setStatus(error.message || "تعذر طلب رمز التحقق. تحقق من الرقم وحاول لاحقًا.", "error");
  } finally {
    setBusy(button, false);
  }
}

async function verifyOtp(event) {
  event.preventDefault();
  const button = $("#verify-otp");
  const code = $("#otp-code").value.trim();
  if (!/^\d{6}$/.test(code)) return setStatus("أدخل رمز التحقق المكوّن من 6 أرقام.", "error");
  setBusy(button, true, "جارٍ التحقق...");
  try {
    const result = await invokeFunction("verify-optin-otp", { phone: pendingPhone, code });
    $("#phone-form").hidden = true;
    $("#otp-form").hidden = true;
    setStatus(result.message || "تم تفعيل اشتراكك بنجاح.", "success");
    $("#optin-title").textContent = "تم تفعيل الإشعارات";
    $("#optin-intro").textContent = "شكرًا لثقتك في GREEN LINE. يمكنك إلغاء الاشتراك من رابط الإلغاء الموجود في أي رسالة مستقبلية.";
  } catch (error) {
    setStatus(error.message || "رمز التحقق غير صحيح أو منتهي. اطلب رمزًا جديدًا.", "error");
  } finally {
    setBusy(button, false);
  }
}

async function unsubscribeFromLink(token) {
  $("#phone-form").hidden = true;
  $("#otp-form").hidden = true;
  $("#optin-title").textContent = "إلغاء الاشتراك";
  $("#optin-intro").textContent = "جارٍ معالجة طلب إلغاء استقبال الإشعارات.";
  try {
    const result = await invokeFunction("verify-optin-otp", { action: "unsubscribe", token });
    setStatus(result.message || "تم إلغاء الاشتراك بنجاح.", "success");
    $("#optin-intro").textContent = "لن تصلك رسائل الحملات الترويجية من GREEN LINE بعد الآن.";
  } catch (error) {
    setStatus(error.message || "رابط إلغاء الاشتراك غير صالح أو سبق استخدامه.", "error");
  }
}

function init() {
  const settings = config();
  if (!settings.url || !settings.anonKey) {
    setStatus("صفحة الاشتراك غير مهيأة. يرجى التواصل مع مغسلة الخط الأخضر.", "error");
    $("#send-otp").disabled = true;
    return;
  }
  const existingClient = window.supabaseClient || window.greenLineSupabaseClient || (window.supabase && typeof window.supabase.from === "function" ? window.supabase : null);
  supabase = existingClient || createClient(settings.url, settings.anonKey);
  $("#phone-form").addEventListener("submit", sendOtp);
  $("#otp-form").addEventListener("submit", verifyOtp);
  $("#change-phone").addEventListener("click", () => {
    $("#phone-number").readOnly = false;
    $("#otp-form").hidden = true;
    $("#otp-code").value = "";
    pendingPhone = "";
    setStatus("يمكنك تعديل رقم الجوال ثم طلب رمز جديد.", "info");
    $("#phone-number").focus();
  });

  const token = new URLSearchParams(window.location.search).get("out");
  if (token) unsubscribeFromLink(token);
}

init();
