import { AppError, adminDb, dbPhoneVariants, handleOptions, hashOptOutToken, hashOtp, json, normalizeSaudiPhone, safeErrorMessage } from "../_shared/helpers.ts";

function rpcSucceeded(data: unknown): boolean {
  if (data === false || data === null || data === 0) return false;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const result = data as Record<string, unknown>;
    if (result.success === false || result.valid === false || result.consumed === false || result.ok === false) return false;
  }
  return true;
}

async function unsubscribe(token: string): Promise<Response> {
  const db = adminDb();
  const tokenHash = await hashOptOutToken(token);
  const { data: vehicles, error: lookupError } = await db.from("vehicles")
    .select("id")
    .eq("opt_out_token_hash", tokenHash)
    .eq("opt_in", true);
  if (lookupError || !vehicles || vehicles.length === 0) {
    return json({ ok: false, message: "رابط إلغاء الاشتراك غير صالح أو سبق استخدامه." }, 400);
  }

  const vehicleIds = vehicles.map((vehicle: { id: string }) => String(vehicle.id));
  const { error: updateError } = await db.from("vehicles").update({
    opt_in: false,
    opt_out_at: new Date().toISOString(),
    opt_out_token_hash: null,
  }).in("id", vehicleIds).eq("opt_in", true);

  if (updateError) throw new AppError(`Unsubscribe update failed: ${updateError.message}`, 500, "تعذر إلغاء الاشتراك حاليًا. حاول لاحقًا.");
  return json({ ok: true, message: "تم إلغاء اشتراكك في الإشعارات بنجاح." });
}

async function verifyOtp(phoneInput: string, code: string): Promise<Response> {
  const phone = normalizeSaudiPhone(phoneInput);
  const codeHash = await hashOtp(phone, code);
  const db = adminDb();
  const variants = dbPhoneVariants(phone);

  const { data: vehicles, error: vehicleError } = await db.from("vehicles")
    .select("id")
    .in("phone_normalized", variants)
    .eq("opt_in", false)
    .limit(20);
  if (vehicleError || !vehicles || vehicles.length === 0) {
    throw new AppError("No eligible vehicle for opt-in", 400, "تعذر تفعيل الإشعارات لهذا الرقم. اطلب رمزًا جديدًا وتحقق من الرقم.");
  }

  const { data: consumed, error: consumeError } = await db.rpc("consume_optin_otp", {
    p_phone: phone,
    p_code_hash: codeHash,
  });
  if (consumeError || !rpcSucceeded(consumed)) {
    throw new AppError(`OTP consume failed: ${consumeError?.message ?? "invalid/expired OTP"}`, 400, "رمز التحقق غير صحيح أو منتهي الصلاحية. اطلب رمزًا جديدًا.");
  }

  const { data: updated, error: updateError } = await db.from("vehicles").update({
    opt_in: true,
    opt_in_at: new Date().toISOString(),
    opt_out_at: null,
    opt_out_token_hash: null,
  }).in("phone_normalized", variants).eq("opt_in", false).select("id");

  if (updateError || !updated || updated.length === 0) {
    throw new AppError(`Vehicle opt-in update failed: ${updateError?.message ?? "no rows updated"}`, 500, "تم التحقق من الرمز لكن تعذر تفعيل الاشتراك. تواصل مع الإدارة.");
  }
  return json({ ok: true, message: "تم تأكيد رقمك وتفعيل استقبال إشعارات GREEN LINE بنجاح." });
}

Deno.serve(async (req: Request) => {
  const options = handleOptions(req);
  if (options) return options;
  if (req.method !== "POST") return json({ ok: false, message: "الطريقة غير مدعومة." }, 405);

  try {
    const body = await req.json() as Record<string, unknown>;
    if (String(body.action ?? "") === "unsubscribe") {
      return await unsubscribe(String(body.token ?? ""));
    }
    return await verifyOtp(String(body.phone ?? ""), String(body.code ?? ""));
  } catch (error) {
    console.error("verify-optin-otp error", error instanceof Error ? error.message : error);
    const status = error instanceof AppError ? error.status : 500;
    return json({ ok: false, message: safeErrorMessage(error) }, status);
  }
});
