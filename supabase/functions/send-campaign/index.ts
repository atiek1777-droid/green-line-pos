import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  AppError,
  adminDb,
  dbPhoneVariants,
  buildSignature,
  getOptOutUrl,
  handleOptions,
  json,
  makeOptOutToken,
  normalizeSaudiPhone,
  requireActiveAdmin,
  safeErrorMessage,
  sendSms,
  sendWhatsAppTemplate,
  type JsonRecord,
  type SmsProvider,
} from "../_shared/helpers.ts";

type CampaignRow = JsonRecord & { id: string };
type Recipient = { id: string; phone_normalized: string; plate_display?: string | null; paid_counter?: number | null };
type AudienceFilter = { type?: string; days?: number; vehicle_ids?: string[]; remaining?: number };
type DeliveryLog = {
  campaign_id: string;
  vehicle_id: string | null;
  phone: string;
  status: "sent" | "failed";
  provider_message_id: string | null;
  error_message: string | null;
};

const CAMPAIGN_BATCH_SIZE = 50;
const PARALLEL_SENDS = 10;
const FALLBACK_NAME = "عميلنا العزيز";
const PHONE_SIGNATURE = "GREEN LINE — مغسلة الخط الأخضر 📞 +966555731163";

function asObject(value: unknown): JsonRecord {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonRecord;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as JsonRecord;
    } catch { /* ignore malformed filter */ }
  }
  return {};
}

function parseAudience(value: unknown): AudienceFilter {
  const raw = asObject(value);
  const type = String(raw.type ?? raw.kind ?? raw.audience ?? "all");
  return {
    type,
    days: Number(raw.days ?? raw.not_washed_days ?? 30),
    vehicle_ids: Array.isArray(raw.vehicle_ids) ? raw.vehicle_ids.map(String) : [],
    remaining: Number(raw.remaining ?? 1),
  };
}

async function fetchAllPages<T>(
  queryFactory: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const result: T[] = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 100_000; offset += pageSize) {
    const page = await queryFactory(offset, offset + pageSize - 1);
    if (page.error) throw new AppError(`Database read failed: ${page.error.message}`, 500, "تعذر جلب قائمة العملاء.");
    const rows = page.data ?? [];
    result.push(...rows);
    if (rows.length < pageSize) return result;
  }
  throw new AppError("Audience exceeds safe paging limit", 413, "عدد العملاء أكبر من الحد المسموح لمعالجة هذه الحملة.");
}

async function fetchOptedInVehicles(db: SupabaseClient): Promise<Recipient[]> {
  return await fetchAllPages<Recipient>((from, to) => db
    .from("vehicles")
    .select("id, phone_normalized, plate_display, paid_counter")
    .eq("opt_in", true)
    .not("phone_normalized", "is", null)
    .order("created_at", { ascending: true })
    .range(from, to));
}

function findThresholdInValue(value: unknown, depth = 0): number | null {
  if (depth > 5 || value === null || typeof value !== "object") return null;
  const candidateKeys = new Set([
    "free_wash_threshold", "loyalty_threshold", "washes_for_free", "paid_washes_for_free",
    "required_washes", "free_after_paid_washes", "loyalty_washes_required", "wash_reward_threshold",
  ]);
  const object = value as Record<string, unknown>;
  for (const [key, nested] of Object.entries(object)) {
    if (candidateKeys.has(key.toLowerCase())) {
      const number = Number(nested);
      if (Number.isInteger(number) && number >= 2 && number <= 1000) return number;
    }
  }
  for (const nested of Object.values(object)) {
    const found = findThresholdInValue(nested, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

async function getLoyaltyThreshold(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.from("app_settings").select("key, value");
  if (error) throw new AppError(`Unable to read loyalty settings: ${error.message}`, 500, "تعذر قراءة إعدادات برنامج الولاء.");
  for (const row of data ?? []) {
    const found = findThresholdInValue(row.value);
    if (found !== null) return found;
    if (["loyalty_threshold", "free_wash_threshold", "washes_for_free"].includes(String(row.key).toLowerCase())) {
      const number = Number(row.value);
      if (Number.isInteger(number) && number >= 2 && number <= 1000) return number;
    }
  }
  throw new AppError(
    "Loyalty threshold was not found in app_settings",
    422,
    "لم يتم العثور على عدد الغسلات المطلوبة لمكافأة الولاء في إعدادات النظام. راجع إعدادات الولاء أولًا.",
  );
}

function uniqueRecipientsByPhone(rows: Recipient[]): Recipient[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    let key: string;
    try { key = normalizeSaudiPhone(String(row.phone_normalized ?? "")); }
    catch { key = `invalid:${row.id}`; }
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function selectAudience(db: SupabaseClient, filter: AudienceFilter): Promise<Recipient[]> {
  const allCustomers = await fetchOptedInVehicles(db);
  const filterType = String(filter.type ?? "all");

  if (filterType === "all") return uniqueRecipientsByPhone(allCustomers);

  if (filterType === "not_washed_days") {
    const days = Number(filter.days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new AppError("Invalid not-washed days", 400, "عدد الأيام يجب أن يكون بين 1 و3650.");
    }
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const recentInvoiceRows = await fetchAllPages<{ vehicle_id: string | null }>((from, to) => db
      .from("invoices")
      .select("vehicle_id")
      .eq("payment_status", "paid")
      .eq("status", "issued")
      .gte("created_at", since)
      .not("vehicle_id", "is", null)
      .range(from, to));
    const washedIds = new Set(recentInvoiceRows.map((row) => row.vehicle_id).filter((id): id is string => Boolean(id)));
    return uniqueRecipientsByPhone(allCustomers.filter((vehicle) => !washedIds.has(vehicle.id)));
  }

  if (filterType === "loyalty_near") {
    const threshold = await getLoyaltyThreshold(db);
    const targetCounter = threshold - 1;
    return uniqueRecipientsByPhone(allCustomers.filter((vehicle) => Number(vehicle.paid_counter ?? 0) === targetCounter));
  }

  if (filterType === "custom") {
    const ids = [...new Set((filter.vehicle_ids ?? []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
    if (ids.length === 0) throw new AppError("Custom audience is empty", 400, "اختر عميلًا واحدًا على الأقل في الجمهور المخصص.");
    if (ids.length > 500) throw new AppError("Custom audience too large", 413, "الحد الأقصى للجمهور المخصص هو 500 عميل.");
    const wanted = new Set(ids);
    return uniqueRecipientsByPhone(allCustomers.filter((vehicle) => wanted.has(vehicle.id)));
  }

  throw new AppError("Unsupported audience filter", 400, "نوع الجمهور المحدد غير مدعوم.");
}

async function reserveQuota(db: SupabaseClient, requested: number): Promise<void> {
  if (requested < 1) throw new AppError("No eligible recipients", 400, "لا يوجد عملاء مؤهلون لاستلام هذه الحملة.");
  const { data, error } = await db.rpc("reserve_campaign_quota", { p_requested: requested });
  if (error) throw new AppError(`Campaign quota RPC failed: ${error.message}`, 429, "تم بلوغ حد الإرسال اليومي أو تعذر حجز الحصة. حاول غدًا.");
  if (data === false || data === 0) throw new AppError("Campaign quota exceeded", 429, "تم بلوغ حد الإرسال اليومي البالغ 500 رسالة.");
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const record = data as JsonRecord;
    if (record.allowed === false || record.success === false || record.reserved === false) {
      throw new AppError("Campaign quota denied", 429, "تم بلوغ حد الإرسال اليومي البالغ 500 رسالة.");
    }
  }
}

async function getProvider(db: SupabaseClient): Promise<string> {
  const { data, error } = await db.from("provider_settings").select("*").limit(1).maybeSingle();
  if (error) throw new AppError(`Provider settings read failed: ${error.message}`, 500, "تعذر قراءة إعدادات مزود الرسائل.");
  return String(data?.provider ?? "msegat").toLowerCase();
}

function resolveSmsProvider(configuredProvider: string): SmsProvider {
  if (configuredProvider === "twilio") return "twilio";
  if (configuredProvider === "msegat") return "msegat";
  if (Deno.env.get("MSEGAT_USERNAME") && Deno.env.get("MSEGAT_API_KEY") && Deno.env.get("MSEGAT_SENDER")) return "msegat";
  return "twilio";
}

function renderMessage(raw: string, name: string): string {
  return raw.replaceAll("{name}", name || FALLBACK_NAME);
}

async function deliver(
  db: SupabaseClient,
  channel: string,
  provider: string,
  to: string,
  message: string,
  vehicleId: string | null,
  isTest: boolean,
): Promise<{ messageId: string; optOutHash: string | null }> {
  const normalizedPhone = normalizeSaudiPhone(to);
  const tokenData = await makeOptOutToken(normalizedPhone);
  const optOutUrl = getOptOutUrl(tokenData.token);

  if (!isTest && vehicleId) {
    const { data: eligibleVehicle, error: eligibilityError } = await db.from("vehicles")
      .select("id")
      .eq("id", vehicleId)
      .eq("opt_in", true)
      .maybeSingle();
    if (eligibilityError || !eligibleVehicle) {
      throw new AppError(`Customer is no longer opted in: ${eligibilityError?.message ?? "not opted in"}`, 409, "هذا العميل لم يعد مشتركًا في الإشعارات.");
    }
    // Same phone can belong to several vehicle records; save the stable phone token on all opted-in records.
    const { data: tokenRows, error: tokenError } = await db.from("vehicles")
      .update({ opt_out_token_hash: tokenData.hash })
      .in("phone_normalized", dbPhoneVariants(normalizedPhone))
      .eq("opt_in", true)
      .select("id");
    if (tokenError || !tokenRows || tokenRows.length === 0) {
      throw new AppError(`Unable to store opt-out token: ${tokenError?.message ?? "no opted-in records"}`, 500, "تعذر تجهيز رابط إلغاء الاشتراك لهذا العميل.");
    }
  }

  if (channel === "whatsapp" || channel === "whatsapp_cloud") {
    if (provider !== "whatsapp_cloud" && provider !== "whatsapp") {
      throw new AppError("WhatsApp channel requires WhatsApp Cloud provider", 422, "اختر WhatsApp Cloud من إعدادات مزود الرسائل قبل إرسال حملة واتساب.");
    }
    const messageId = await sendWhatsAppTemplate(
      normalizedPhone,
      FALLBACK_NAME,
      message,
      PHONE_SIGNATURE,
      optOutUrl,
    );
    return { messageId, optOutHash: isTest ? null : tokenData.hash };
  }

  if (channel !== "sms") throw new AppError("Unsupported campaign channel", 400, "قناة الإرسال غير مدعومة.");
  const smsProvider = resolveSmsProvider(provider);
  const smsBody = `${message}\n\n${buildSignature(optOutUrl)}`;
  const messageId = await sendSms(normalizedPhone, smsBody, smsProvider);
  return { messageId, optOutHash: isTest ? null : tokenData.hash };
}

async function writeLog(db: SupabaseClient, entry: DeliveryLog): Promise<void> {
  const { error } = await db.from("campaign_logs").insert(entry);
  if (error) throw new AppError(`Campaign log write failed: ${error.message}`, 500, "تعذر حفظ سجل الإرسال.");
}

async function sendTest(
  db: SupabaseClient,
  campaign: CampaignRow,
  campaignId: string,
  channel: string,
  provider: string,
  rawMessage: string,
): Promise<Response> {
  const testPhone = Deno.env.get("ADMIN_TEST_PHONE");
  if (!testPhone) throw new AppError("ADMIN_TEST_PHONE is missing", 500, "رقم اختبار المدير غير مهيأ.");
  const phone = normalizeSaudiPhone(testPhone);
  try {
    const messageId = (await deliver(db, channel, provider, phone, renderMessage(rawMessage, FALLBACK_NAME), null, true)).messageId;
    await writeLog(db, {
      campaign_id: campaignId,
      vehicle_id: null,
      phone,
      status: "sent",
      provider_message_id: messageId,
      error_message: "TEST_MODE",
    });
    return json({ ok: true, test_mode: true, sent: 1, failed: 0, message: "تم إرسال رسالة الاختبار إلى رقم المدير." });
  } catch (error) {
    await writeLog(db, {
      campaign_id: campaignId,
      vehicle_id: null,
      phone,
      status: "failed",
      provider_message_id: null,
      error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown delivery error",
    }).catch(() => undefined);
    throw error;
  }
}

async function sendCampaign(req: Request): Promise<Response> {
  const db = adminDb();
  await requireActiveAdmin(req, db);

  let body: JsonRecord;
  try { body = await req.json() as JsonRecord; }
  catch { throw new AppError("Invalid JSON body", 400, "بيانات الطلب غير صحيحة."); }

  if (body.preview === true) {
    const previewFilter = parseAudience(body.audience_filter ?? { type: "all" });
    const previewRecipients = await selectAudience(db, previewFilter);
    return json({ ok: true, preview: true, expected_recipients: previewRecipients.length });
  }

  const campaignId = String(body.campaign_id ?? "").trim();
  const testMode = body.test_mode === true;
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) throw new AppError("Invalid campaign id", 400, "معرّف الحملة غير صحيح.");

  const { data: campaignData, error: campaignError } = await db.from("campaigns").select("*").eq("id", campaignId).single();
  if (campaignError || !campaignData) throw new AppError(`Campaign not found: ${campaignError?.message ?? "missing"}`, 404, "لم يتم العثور على الحملة.");
  const campaign = campaignData as CampaignRow;
  const channel = String(campaign.channel ?? "sms").toLowerCase();
  const rawMessage = String(campaign.message ?? campaign.body ?? "").trim();
  if (!rawMessage) throw new AppError("Campaign message is empty", 400, "اكتب نص الحملة قبل الإرسال.");
  if (!testMode && String(campaign.status ?? "draft") !== "draft") {
    throw new AppError("Campaign is not a draft", 409, "هذه الحملة ليست مسودة قابلة للإرسال. حدّث الصفحة لمراجعة حالتها.");
  }

  const provider = await getProvider(db);
  if (testMode) return await sendTest(db, campaign, campaignId, channel, provider, rawMessage);

  const filter = parseAudience(campaign.audience_filter ?? { type: "all" });
  const recipients = await selectAudience(db, filter);
  if (recipients.length === 0) throw new AppError("Audience resolved to zero recipients", 400, "لا يوجد عملاء مستوفون لشروط الجمهور المحدد.");
  const { data: startedCampaign, error: startError } = await db.from("campaigns").update({
    status: "sending",
    total_recipients: recipients.length,
    sent_count: 0,
    failed_count: 0,
    started_at: new Date().toISOString(),
    completed_at: null,
  }).eq("id", campaignId).eq("status", "draft").select("id").maybeSingle();
  if (startError || !startedCampaign) {
    throw new AppError(`Unable to start campaign: ${startError?.message ?? "already started"}`, 409, "تعذر بدء الحملة. ربما بدأ إرسالها من جلسة أخرى.");
  }
  try {
    await reserveQuota(db, recipients.length);
  } catch (quotaError) {
    await db.from("campaigns").update({
      status: "draft", total_recipients: 0, sent_count: 0, failed_count: 0, started_at: null,
    }).eq("id", campaignId).eq("status", "sending");
    throw quotaError;
  }

  let sent = 0;
  let failed = 0;
  let logWriteFailures = 0;

  for (let batchStart = 0; batchStart < recipients.length; batchStart += CAMPAIGN_BATCH_SIZE) {
    const batch = recipients.slice(batchStart, batchStart + CAMPAIGN_BATCH_SIZE);
    for (let offset = 0; offset < batch.length; offset += PARALLEL_SENDS) {
      const group = batch.slice(offset, offset + PARALLEL_SENDS);
      const results = await Promise.all(group.map(async (recipient): Promise<DeliveryLog> => {
        const phone = String(recipient.phone_normalized ?? "");
        try {
          const rendered = renderMessage(rawMessage, FALLBACK_NAME);
          const result = await deliver(db, channel, provider, phone, rendered, recipient.id, false);
          return {
            campaign_id: campaignId,
            vehicle_id: recipient.id,
            phone,
            status: "sent",
            provider_message_id: result.messageId,
            error_message: null,
          };
        } catch (error) {
          return {
            campaign_id: campaignId,
            vehicle_id: recipient.id,
            phone,
            status: "failed",
            provider_message_id: null,
            error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown delivery error",
          };
        }
      }));

      const okCount = results.filter((item) => item.status === "sent").length;
      const failCount = results.length - okCount;
      sent += okCount;
      failed += failCount;

      const { error: logError } = await db.from("campaign_logs").insert(results);
      if (logError) logWriteFailures += results.length;

      const { error: counterError } = await db.from("campaigns").update({
        sent_count: sent,
        failed_count: failed,
      }).eq("id", campaignId);
      if (counterError) console.error("Unable to update campaign counters", counterError.message);
    }
  }

  const finalStatus = failed === 0 && logWriteFailures === 0 ? "sent" : (sent > 0 ? "partial" : "failed");
  const { error: finishError } = await db.from("campaigns").update({
    status: finalStatus,
    sent_count: sent,
    failed_count: failed,
    completed_at: new Date().toISOString(),
  }).eq("id", campaignId);
  if (finishError) console.error("Unable to finalize campaign", finishError.message);

  return json({
    ok: true,
    campaign_id: campaignId,
    status: finalStatus,
    total_recipients: recipients.length,
    sent,
    failed,
    logs_saved: logWriteFailures === 0,
    message: logWriteFailures === 0 ? "اكتمل تنفيذ الحملة." : "انتهى الإرسال، لكن تعذر حفظ بعض سجلات الإرسال. راجع سجلات النظام.",
  });
}

Deno.serve(async (req: Request) => {
  const options = handleOptions(req);
  if (options) return options;
  if (req.method !== "POST") return json({ ok: false, message: "الطريقة غير مدعومة." }, 405);

  try {
    return await sendCampaign(req);
  } catch (error) {
    console.error("send-campaign error", error instanceof Error ? error.message : error);
    const status = error instanceof AppError ? error.status : 500;
    return json({ ok: false, message: safeErrorMessage(error) }, status);
  }
});
