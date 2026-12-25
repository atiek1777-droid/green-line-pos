import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = (selector) => document.querySelector(selector);
const state = {
  supabase: null,
  user: null,
  profile: null,
  templates: [],
  campaigns: [],
  selectedTemplate: null,
  customVehicles: [],
  selectedVehicleIds: new Set(),
  currentCampaignId: null,
  previewTimer: null,
};

const FALLBACK_NAME = "عميلنا العزيز";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function showAlert(message, type = "info") {
  const box = $("#page-alert");
  box.textContent = message;
  box.className = `alert alert-${type}`;
  box.hidden = false;
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function clearAlert() {
  $("#page-alert").hidden = true;
}

function setBusy(button, busy, busyText = "جارٍ التنفيذ...") {
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent.trim();
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.originalText;
}

function getSupabaseConfig() {
  const config = window.GREEN_LINE_SUPABASE_CONFIG || window.GREEN_LINE_CONFIG || {};
  return {
    url: config.url || config.supabaseUrl || window.SUPABASE_URL || window.supabaseUrl || "",
    anonKey: config.anonKey || config.supabaseAnonKey || window.SUPABASE_ANON_KEY || window.supabaseAnonKey || "",
  };
}

function templateKey(row) {
  return String(row.template_key ?? row.key ?? row.slug ?? row.code ?? row.id ?? "");
}

function templateTitle(row) {
  return String(row.title ?? row.name_ar ?? row.name ?? row.label ?? templateKey(row) ?? "قالب رسالة");
}

function templateBody(row) {
  return String(row.body ?? row.message ?? row.content ?? row.template_text ?? row.text ?? "").trim();
}

function renderPreview() {
  const message = $("#campaign-message").value.trim();
  const rendered = message.replaceAll("{name}", FALLBACK_NAME);
  $("#message-preview").textContent = rendered || "ستظهر معاينة رسالتك هنا...";
  $("#message-length").textContent = `${$("#campaign-message").value.length} / 1200`;
}

async function fetchPaged(builderFactory, pageSize = 1000, hardLimit = 20000) {
  const rows = [];
  for (let from = 0; from < hardLimit; from += pageSize) {
    const { data, error } = await builderFactory(from, from + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error("تجاوز عدد السجلات حد المعاينة الآمن. قلّص الجمهور أو تواصل مع الإدارة.");
}

async function fetchOptInVehicles() {
  return await fetchPaged((from, to) => state.supabase.from("vehicles")
    .select("id, plate_display, phone_normalized, paid_counter")
    .eq("opt_in", true)
    .not("phone_normalized", "is", null)
    .order("plate_display", { ascending: true })
    .range(from, to));
}

async function calculateAudienceCount() {
  const { data, error } = await state.supabase.functions.invoke("send-campaign", {
    body: { preview: true, audience_filter: audienceFilterPayload() },
  });
  if (error) {
    let message = error.message || "تعذر حساب الجمهور المتوقع.";
    if (error.context && typeof error.context.json === "function") {
      try { const payload = await error.context.json(); message = payload.message || message; } catch { /* ignore */ }
    }
    throw new Error(message);
  }
  if (!data?.ok) throw new Error(data?.message || "تعذر حساب الجمهور المتوقع.");
  return Number(data.expected_recipients || 0);
}

async function updateAudiencePreview() {
  const output = $("#audience-count");
  output.textContent = "جارٍ الحساب...";
  try {
    const count = await calculateAudienceCount();
    output.textContent = `${count.toLocaleString("ar-SA")} عميل`;
  } catch (error) {
    output.textContent = "تعذر الحساب";
    showAlert(error.message || "تعذر حساب الجمهور المتوقع.", "warning");
  }
}

function scheduleAudiencePreview() {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(updateAudiencePreview, 250);
}

function audienceFilterPayload() {
  const type = $("#audience-type").value;
  if (type === "not_washed_days") return { type, days: Number($("#not-washed-days").value) };
  if (type === "custom") return { type, vehicle_ids: [...state.selectedVehicleIds] };
  return { type };
}

function renderCustomCustomers(search = "") {
  const list = $("#custom-customer-list");
  const query = search.trim().toLowerCase();
  const filtered = state.customVehicles.filter((vehicle) => {
    const haystack = `${vehicle.plate_display || ""} ${vehicle.phone_normalized || ""}`.toLowerCase();
    return haystack.includes(query);
  });

  if (!filtered.length) {
    list.innerHTML = '<p class="muted empty-picker">لا يوجد عملاء مطابقون ضمن قائمة الموافقة.</p>';
  } else {
    list.innerHTML = filtered.map((vehicle) => {
      const checked = state.selectedVehicleIds.has(vehicle.id) ? "checked" : "";
      return `<label class="customer-option"><input type="checkbox" data-vehicle-id="${escapeHtml(vehicle.id)}" ${checked}><span><strong>${escapeHtml(vehicle.plate_display || "مركبة بدون لوحة")}</strong><small>${escapeHtml(vehicle.phone_normalized || "")}</small></span></label>`;
    }).join("");
  }
  $("#custom-selected-count").textContent = `${state.selectedVehicleIds.size} محدد`;
}

async function loadCustomCustomers() {
  $("#custom-customer-list").innerHTML = '<p class="muted">جارٍ تحميل العملاء الموافقين...</p>';
  try {
    state.customVehicles = await fetchOptInVehicles();
    renderCustomCustomers($("#customer-search").value);
  } catch (error) {
    $("#custom-customer-list").innerHTML = `<p class="error-text">${escapeHtml(error.message || "تعذر تحميل العملاء")}</p>`;
  }
}

function renderTemplateDialog() {
  const list = $("#template-list");
  if (!state.templates.length) {
    list.innerHTML = '<p class="muted">لا توجد قوالب نشطة في جدول message_templates.</p>';
    return;
  }
  list.innerHTML = state.templates.map((row, index) => {
    const body = templateBody(row);
    return `<button type="button" class="template-option" data-template-index="${index}">
      <span class="template-option-head"><strong>${escapeHtml(templateTitle(row))}</strong><small>${escapeHtml(templateKey(row))}</small></span>
      <span class="template-option-body">${escapeHtml(body || "لا يحتوي هذا القالب على نص معروف. راجع عمود نص القالب في قاعدة البيانات.")}</span>
    </button>`;
  }).join("");
}

async function loadTemplates() {
  const { data, error } = await state.supabase.from("message_templates").select("*").order("created_at", { ascending: true });
  if (error) throw error;
  state.templates = (data || []).filter((row) => row.is_active !== false && row.active !== false);
}

function statusLabel(status) {
  const labels = {
    draft: "مسودة", sending: "قيد الإرسال", sent: "مكتملة", partial: "مكتملة جزئيًا",
    failed: "فشلت", cancelled: "ملغاة", pending: "قيد الانتظار",
  };
  return labels[String(status || "").toLowerCase()] || String(status || "—");
}

function channelLabel(channel) {
  return ["whatsapp", "whatsapp_cloud"].includes(String(channel).toLowerCase()) ? "واتساب" : "SMS";
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function refreshStats() {
  const [campaignResult, vehicleResult, logResult] = await Promise.all([
    state.supabase.from("campaigns").select("id", { count: "exact", head: true }),
    state.supabase.from("vehicles").select("id", { count: "exact", head: true }).eq("opt_in", true),
    state.supabase.from("campaign_logs").select("id", { count: "exact", head: true }).eq("status", "sent"),
  ]);
  $("#stat-campaigns").textContent = campaignResult.error ? "—" : Number(campaignResult.count || 0).toLocaleString("ar-SA");
  $("#stat-optin").textContent = vehicleResult.error ? "—" : Number(vehicleResult.count || 0).toLocaleString("ar-SA");
  $("#stat-sent").textContent = logResult.error ? "—" : Number(logResult.count || 0).toLocaleString("ar-SA");
}

async function refreshCampaigns() {
  const table = $("#campaigns-table");
  table.innerHTML = '<tr><td colspan="8" class="empty-cell">جارٍ تحميل الحملات...</td></tr>';
  const { data, error } = await state.supabase.from("campaigns").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) {
    table.innerHTML = `<tr><td colspan="8" class="empty-cell error-text">${escapeHtml(error.message)}</td></tr>`;
    return;
  }
  state.campaigns = data || [];
  if (!state.campaigns.length) {
    table.innerHTML = '<tr><td colspan="8" class="empty-cell">لا توجد حملات مسجلة حتى الآن.</td></tr>';
  } else {
    table.innerHTML = state.campaigns.map((campaign) => `
      <tr>
        <td><strong>${escapeHtml(campaign.title ?? campaign.name ?? "حملة بدون عنوان")}</strong><small class="table-subline">${escapeHtml(campaign.template_key || "نص مخصص")}</small></td>
        <td>${channelLabel(campaign.channel)}</td>
        <td><span class="status-pill status-${escapeHtml(campaign.status || "draft")}">${escapeHtml(statusLabel(campaign.status))}</span></td>
        <td>${Number(campaign.total_recipients || 0).toLocaleString("ar-SA")}</td>
        <td class="success-number">${Number(campaign.sent_count || 0).toLocaleString("ar-SA")}</td>
        <td class="failed-number">${Number(campaign.failed_count || 0).toLocaleString("ar-SA")}</td>
        <td>${formatDate(campaign.created_at)}</td>
        <td><button class="table-action" type="button" data-campaign-logs="${escapeHtml(campaign.id)}">عرض السجل</button></td>
      </tr>`).join("");
  }
  await refreshStats();
}

async function showCampaignLogs(campaignId) {
  const panel = $("#logs-panel");
  const campaign = state.campaigns.find((row) => row.id === campaignId);
  $("#logs-title").textContent = `سجل الإرسال — ${campaign?.title ?? campaign?.name ?? "الحملة"}`;
  $("#logs-table").innerHTML = '<tr><td colspan="5" class="empty-cell">جارٍ تحميل السجل...</td></tr>';
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });

  const { data, error } = await state.supabase.from("campaign_logs").select("*").eq("campaign_id", campaignId).order("created_at", { ascending: false }).limit(1000);
  if (error) {
    $("#logs-table").innerHTML = `<tr><td colspan="5" class="empty-cell error-text">${escapeHtml(error.message)}</td></tr>`;
    return;
  }
  if (!data?.length) {
    $("#logs-table").innerHTML = '<tr><td colspan="5" class="empty-cell">لا توجد سجلات لهذه الحملة.</td></tr>';
    return;
  }
  $("#logs-table").innerHTML = data.map((log) => `
    <tr>
      <td dir="ltr">${escapeHtml(log.phone || "—")}</td>
      <td><span class="status-pill status-${log.status === "sent" ? "sent" : "failed"}">${log.status === "sent" ? "تم الإرسال" : "فشل"}</span></td>
      <td class="mono-cell">${escapeHtml(log.provider_message_id || "—")}</td>
      <td class="log-error">${escapeHtml(log.error_message || "—")}</td>
      <td>${formatDate(log.created_at)}</td>
    </tr>`).join("");
}

async function ensureDraftCampaign() {
  if (state.currentCampaignId) return state.currentCampaignId;
  const channel = $("#campaign-channel").value;
  const message = $("#campaign-message").value.trim();
  if (!message) throw new Error("اكتب نص الحملة أولًا.");
  const filter = audienceFilterPayload();
  if (filter.type === "custom" && (!filter.vehicle_ids || filter.vehicle_ids.length === 0)) {
    throw new Error("اختر عميلًا واحدًا على الأقل للجمهور المخصص.");
  }

  const title = `حملة ${new Intl.DateTimeFormat("ar-SA", { dateStyle: "short", timeStyle: "short" }).format(new Date())}`;
  const draft = {
    title,
    channel,
    audience_filter: filter,
    message,
    template_key: state.selectedTemplate ? templateKey(state.selectedTemplate) : null,
    status: "draft",
    created_by: state.user.id,
  };
  const { data, error } = await state.supabase.from("campaigns").insert(draft).select("id").single();
  if (error) throw error;
  state.currentCampaignId = data.id;
  await refreshCampaigns();
  return data.id;
}

async function invokeCampaign(testMode) {
  const button = testMode ? $("#test-campaign") : $("#send-campaign");
  setBusy(button, true, testMode ? "جارٍ إرسال الاختبار..." : "جارٍ الإرسال...");
  clearAlert();
  try {
    const campaignId = await ensureDraftCampaign();
    if (!testMode && !window.confirm("تأكيد إرسال الحملة إلى جميع العملاء الموافقين ضمن الجمهور المحدد؟ لا يمكن التراجع عن الرسائل بعد إرسالها.")) return;

    const { data, error } = await state.supabase.functions.invoke("send-campaign", {
      body: { campaign_id: campaignId, test_mode: testMode },
    });
    if (error) {
      let detail = error.message || "تعذر الاتصال بخدمة إرسال الحملات.";
      if (error.context && typeof error.context.json === "function") {
        try { const payload = await error.context.json(); detail = payload.message || detail; } catch { /* ignore */ }
      }
      throw new Error(detail);
    }
    if (!data?.ok) throw new Error(data?.message || "تعذر تنفيذ الحملة.");
    showAlert(data.message || (testMode ? "تم إرسال الاختبار." : "تم تنفيذ الحملة."), "success");
    if (!testMode) state.currentCampaignId = null;
    await refreshCampaigns();
  } catch (error) {
    showAlert(error.message || "حدث خطأ أثناء تنفيذ الحملة.", "error");
  } finally {
    setBusy(button, false);
  }
}

async function loadApplication() {
  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    showAlert("إعداد Supabase غير موجود. أضف SUPABASE_URL وSUPABASE_ANON_KEY العامين المستخدمين في التطبيق، ولا تضع service_role في المتصفح.", "error");
    throw new Error("Missing Supabase browser config");
  }
  const existingClient = window.supabaseClient || window.greenLineSupabaseClient || (window.supabase && typeof window.supabase.from === "function" ? window.supabase : null);
  state.supabase = existingClient || createClient(config.url, config.anonKey);
  const { data: sessionData, error: sessionError } = await state.supabase.auth.getSession();
  if (sessionError || !sessionData.session) {
    const loginPath = window.GREEN_LINE_LOGIN_URL || "/login.html";
    window.location.replace(`${loginPath}?next=${encodeURIComponent("/campaigns.html")}`);
    return;
  }
  state.user = sessionData.session.user;
  const { data: profile, error: profileError } = await state.supabase.from("profiles")
    .select("id, full_name, role, is_active")
    .eq("id", state.user.id)
    .maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.is_active !== true) {
    document.body.innerHTML = '<main class="access-denied"><h1>غير مصرح بالدخول</h1><p>هذه الصفحة متاحة للمدير النشط فقط.</p><a href="/">العودة للرئيسية</a></main>';
    return;
  }
  state.profile = profile;
  $("#admin-name").textContent = profile.full_name || "المدير";
  await Promise.all([loadTemplates(), refreshCampaigns()]);
  $("#stat-campaigns").textContent = $("#stat-campaigns").textContent || "0";
  renderTemplateDialog();
  renderPreview();
  await updateAudiencePreview();
}

function setupTheme() {
  const saved = localStorage.getItem("gl-campaigns-theme");
  const theme = saved === "light" || saved === "dark" ? saved : (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  document.documentElement.dataset.theme = theme;
  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("gl-campaigns-theme", next);
  });
}

function bindEvents() {
  $("#campaign-message").addEventListener("input", () => { state.currentCampaignId = null; renderPreview(); });
  $("#campaign-channel").addEventListener("change", () => { state.currentCampaignId = null; });
  $("#audience-type").addEventListener("change", async () => {
    state.currentCampaignId = null;
    const type = $("#audience-type").value;
    $("#days-field").hidden = type !== "not_washed_days";
    $("#custom-field").hidden = type !== "custom";
    if (type === "custom" && state.customVehicles.length === 0) await loadCustomCustomers();
    scheduleAudiencePreview();
  });
  $("#not-washed-days").addEventListener("input", scheduleAudiencePreview);
  $("#customer-search").addEventListener("input", (event) => renderCustomCustomers(event.target.value));
  $("#custom-customer-list").addEventListener("change", (event) => {
    const input = event.target.closest("input[data-vehicle-id]");
    if (!input) return;
    if (input.checked && state.selectedVehicleIds.size >= 500) {
      input.checked = false;
      showAlert("الحد الأقصى للجمهور المخصص هو 500 عميل.", "warning");
      return;
    }
    if (input.checked) state.selectedVehicleIds.add(input.dataset.vehicleId);
    else state.selectedVehicleIds.delete(input.dataset.vehicleId);
    $("#custom-selected-count").textContent = `${state.selectedVehicleIds.size} محدد`;
    state.currentCampaignId = null;
    scheduleAudiencePreview();
  });
  $("#choose-template").addEventListener("click", () => $("#template-dialog").showModal());
  $("#close-template-dialog").addEventListener("click", () => $("#template-dialog").close());
  $("#template-dialog").addEventListener("click", (event) => {
    const button = event.target.closest("[data-template-index]");
    if (!button) return;
    const row = state.templates[Number(button.dataset.templateIndex)];
    const body = templateBody(row);
    if (!body) {
      showAlert("القالب المختار لا يحتوي على نص قابل للعرض. راجع حقول message_templates.", "warning");
      return;
    }
    $("#campaign-message").value = body;
    state.selectedTemplate = row;
    state.currentCampaignId = null;
    renderPreview();
    $("#template-dialog").close();
  });
  $("#test-campaign").addEventListener("click", () => invokeCampaign(true));
  $("#send-campaign").addEventListener("click", () => invokeCampaign(false));
  $("#refresh-campaigns").addEventListener("click", refreshCampaigns);
  $("#campaigns-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-campaign-logs]");
    if (button) showCampaignLogs(button.dataset.campaignLogs);
  });
  $("#close-logs").addEventListener("click", () => { $("#logs-panel").hidden = true; });
  $("#signout-button").addEventListener("click", async () => {
    await state.supabase.auth.signOut();
    window.location.replace(window.GREEN_LINE_LOGIN_URL || "/login.html");
  });
}

setupTheme();
bindEvents();
loadApplication().catch((error) => {
  console.error("GREEN LINE campaigns initialization error", error);
  if (!$("#page-alert").hidden) return;
  showAlert(error.message || "تعذر تحميل لوحة الحملات.", "error");
});
