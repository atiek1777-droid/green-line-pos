import { AppError, adminDb, brandSignatureText, dbPhoneVariants, handleOptions, hashOtp, json, normalizeSaudiPhone, safeErrorMessage, sendSms, type SmsProvider } from "../_shared/helpers.ts";

const GENERIC_RESPONSE = {
  ok: true,
  message: "إذا كان الرقم مسجلًا لدينا وغير مشترك في الإشعارات، فسيصلك رمز التحقق خلال لحظات.",
};

function makeOtp(): string {
  const random = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
  return String(random % 1_000_000).padStart(6, "0");
}

function chooseSmsProvider(setting: string | null): SmsProvider {
  if (setting === "twilio") return "twilio";
  if (setting === "msegat") return "msegat";
  if (Deno.env.get("MSEGAT_USERNAME") && Deno.env.get("MSEGAT_API_KEY") && Deno.env.get("MSEGAT_SENDER")) return "msegat";
  return "twilio";
}

async function run(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try { body = await req.json() as Record<string, unknown>; }
  catch { throw new AppError("Invalid JSON", 400, "بيانات الطلب غير صحيحة."); }

  const phone = normalizeSaudiPhone(String(body.phone ?? ""));
  const otpSecret = Deno.env.get("OTP_HMAC_SECRET");
  if (!otpSecret || otpSecret.length < 32) throw new AppError("OTP secret missing", 500, "خدمة التحقق غير مهيأة حاليًا.");
  const db = adminDb();
  const variants = dbPhoneVariants(phone);

  // Deliberately keep the response identical whether the phone exists, is opted in, or is rate-limited.
  const { data: vehicles, error: vehicleError } = await db.from("vehicles")
    .select("id, opt_in")
    .in("phone_normalized", variants)
    .limit(20);
  if (vehicleError) throw new AppError(`Vehicle lookup failed: ${vehicleError.message}`, 500, "تعذر معالجة الطلب حاليًا. حاول لاحقًا.");
  if (!vehicles || vehicles.length === 0 || vehicles.every((vehicle: { opt_in: boolean }) => vehicle.opt_in === true)) return json(GENERIC_RESPONSE);

  const { data: slot, error: slotError } = await db.rpc("claim_optin_otp_slot", { p_phone: phone });
  if (slotError || slot === false || slot === 0) return json(GENERIC_RESPONSE);
  if (slot && typeof slot === "object" && !Array.isArray(slot)) {
    const result = slot as Record<string, unknown>;
    if (result.allowed === false || result.success === false || result.claimed === false) return json(GENERIC_RESPONSE);
  }

  const code = makeOtp();
  const codeHash = await hashOtp(phone, code);
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

  const { error: saveError } = await db.from("optin_otps").upsert({
    phone,
    code_hash: codeHash,
    attempts: 0,
    expires_at: expiresAt,
  }, { onConflict: "phone" });
  if (saveError) {
    console.error("OTP storage error", saveError.message);
    return json(GENERIC_RESPONSE);
  }

  const { data: providerRow, error: providerError } = await db.from("provider_settings").select("provider").limit(1).maybeSingle();
  if (providerError) {
    console.error("OTP provider settings error", providerError.message);
    return json(GENERIC_RESPONSE);
  }
  const provider = chooseSmsProvider(providerRow?.provider ? String(providerRow.provider).toLowerCase() : null);
  const smsText = `رمز تفعيل إشعارات GREEN LINE هو: ${code}. صالح لمدة 5 دقائق.\n${brandSignatureText()}`;
  try {
    await sendSms(phone, smsText, provider);
  } catch (sendError) {
    console.error("OTP SMS delivery failed", sendError instanceof Error ? sendError.message : sendError);
    // Keep the public response indistinguishable from an unknown/unsubscribed number.
  }
  return json(GENERIC_RESPONSE);
}

Deno.serve(async (req: Request) => {
  const options = handleOptions(req);
  if (options) return options;
  if (req.method !== "POST") return json({ ok: false, message: "الطريقة غير مدعومة." }, 405);
  try {
    return await run(req);
  } catch (error) {
    console.error("send-optin-otp error", error instanceof Error ? error.message : error);
    const status = error instanceof AppError ? error.status : 500;
    return json({ ok: false, message: safeErrorMessage(error) }, status);
  }
});
