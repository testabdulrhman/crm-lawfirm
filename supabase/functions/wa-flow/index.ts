// نقطة نهاية «استبيان المقابلة» في الواتساب (WhatsApp Flow) — طلب المدير 2026-11-29:
// المتقدم للوظيفة يجيب أسئلة قصيرة (السكن · الفرع) ويختار موعد مقابلته من تقويم بالأيام والأوقات الشاغرة فعلاً،
// فيُحجز موعد «مقابلة» (service_type='interview'، ٢٠ دقيقة) في تقويم المكتب نفسه — قيد appointments_no_overlap
// يمنع تعارضه مع مواعيد العملاء — ويُسجَّل حدث في طلب توظيفه.
//
// من المتقدم؟ flow_token = معرّف طلب التوظيف حين يُرسل النموذج من النظام؛ وإلا يُسأل عن جواله المسجّل في الطلب
// (مطابقة آخر ٩ أرقام). ولا يُحجز لرقم ليس له طلب توظيف — النقطة مفتوحة (بلا JWT) ومفتاحها العام علني.
//
// بروتوكول ميتا: مفتاح AES مشفّر بمفتاحنا العام (RSA-OAEP/SHA-256)، والجسم AES-128-GCM؛ الرد بالمفتاح نفسه
// ومتجه البدء مقلوب البتات نصاً base64. فشل فك التشفير ⇒ 421. المفتاح الخاص في سرّ WA_FLOW_PRIVATE_KEY.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const PRIVATE_PEM = Deno.env.get("WA_FLOW_PRIVATE_KEY") ?? "";

const DURATION = 20; // دقائق المقابلة الواحدة
const SCREEN = "INTERVIEW";

/* ===================== التشفير ===================== */

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

let privKey: CryptoKey | null = null;
async function privateKey(): Promise<CryptoKey> {
  if (privKey) return privKey;
  const der = b64ToBytes(PRIVATE_PEM.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
  privKey = await crypto.subtle.importKey("pkcs8", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
  return privKey;
}

async function decryptRequest(body: { encrypted_aes_key: string; encrypted_flow_data: string; initial_vector: string }) {
  const rawAes = new Uint8Array(await crypto.subtle.decrypt({ name: "RSA-OAEP" }, await privateKey(), b64ToBytes(body.encrypted_aes_key)));
  const aes = await crypto.subtle.importKey("raw", rawAes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  const iv = b64ToBytes(body.initial_vector);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, aes, b64ToBytes(body.encrypted_flow_data));
  return { payload: JSON.parse(new TextDecoder().decode(plain)), aes, iv };
}

async function encryptResponse(obj: unknown, aes: CryptoKey, iv: Uint8Array): Promise<string> {
  const flipped = iv.map((b) => ~b & 0xff);
  const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv: flipped, tagLength: 128 }, aes, new TextEncoder().encode(JSON.stringify(obj)));
  return bytesToB64(new Uint8Array(enc));
}

/* ===================== الدوام والأوقات الشاغرة ===================== */

type Cfg = { days: number[]; start: string; end: string; max_days_ahead: number; min_hours_notice: number };
let cfgCache: { at: number; cfg: Cfg } | null = null;
async function config(): Promise<Cfg> {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache.cfg;
  const { data } = await admin.from("lookup_values").select("value").eq("type", "booking_config").limit(1).maybeSingle();
  let v: any = {};
  try { v = JSON.parse(String(data?.value ?? "{}")); } catch { /* الافتراضي */ }
  const cfg: Cfg = {
    days: Array.isArray(v.days) ? v.days : [0, 1, 2, 3, 4],
    start: v.start ?? "09:00",
    end: v.end ?? "16:00",
    max_days_ahead: v.max_days_ahead ?? 21,
    min_hours_notice: v.min_hours_notice ?? 3,
  };
  cfgCache = { at: Date.now(), cfg };
  return cfg;
}

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const riyadh = () => {
  const d = new Date(Date.now() + 3 * 3600_000);
  return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const datePlus = (days: number) => new Date(Date.now() + 3 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** الأوقات الشاغرة لكل يوم في المدى: الدوام ناقص المحجوب والمشغول (كل مواعيد المكتب لا المقابلات وحدها) */
async function freeSlots(from: string, to: string): Promise<Map<string, string[]>> {
  const cfg = await config();
  const [{ data: appts }, { data: blocked }] = await Promise.all([
    admin.from("appointments").select("appointment_date, appointment_time, duration_minutes")
      .gte("appointment_date", from).lte("appointment_date", to).neq("status", "cancelled"),
    admin.from("booking_blocked_dates").select("blocked_date").gte("blocked_date", from).lte("blocked_date", to),
  ]);
  const busy = new Map<string, { s: number; e: number }[]>();
  for (const a of (appts ?? []) as any[]) {
    const s = toMin(String(a.appointment_time ?? "00:00").slice(0, 5));
    const list = busy.get(String(a.appointment_date)) ?? [];
    list.push({ s, e: s + (a.duration_minutes ?? 60) });
    busy.set(String(a.appointment_date), list);
  }
  const off = new Set(((blocked ?? []) as any[]).map((b) => String(b.blocked_date)));
  const now = riyadh();
  const out = new Map<string, string[]>();
  for (let d = from; d <= to; d = new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10)) {
    if (!cfg.days.includes(weekday(d)) || off.has(d)) { out.set(d, []); continue; }
    const taken = busy.get(d) ?? [];
    const slots: string[] = [];
    for (let m = toMin(cfg.start); m + DURATION <= toMin(cfg.end); m += DURATION) {
      if (d === now.date && m < now.mins + cfg.min_hours_notice * 60) continue;
      if (taken.some((t) => m < t.e && m + DURATION > t.s)) continue;
      slots.push(toHHMM(m));
    }
    out.set(d, slots);
  }
  return out;
}

const timeTitle = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "صباحاً" : "مساءً"}`;
};

/* ===================== المتقدم ===================== */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tail9 = (p: string) => String(p ?? "").replace(/\D/g, "").slice(-9);

async function applicantByToken(token: unknown) {
  if (typeof token !== "string" || !UUID.test(token)) return null;
  const { data } = await admin.from("staff_applications").select("id, full_name, phone")
    .eq("id", token).is("deleted_at", null).maybeSingle();
  return data;
}

async function applicantByPhone(phone: string) {
  const t = tail9(phone);
  if (t.length !== 9) return null;
  const { data } = await admin.from("staff_applications").select("id, full_name, phone")
    .ilike("phone", `%${t}`).is("deleted_at", null).order("created_at", { ascending: false }).limit(1);
  return data?.[0] ?? null;
}

/* ===================== الشاشة ===================== */

async function screen(token: unknown, date?: string, error?: string) {
  const cfg = await config();
  const from = riyadh().date;
  const to = datePlus(cfg.max_days_ahead);
  const slots = await freeSlots(from, to);
  const unavailable = [...slots.entries()].filter(([, s]) => !s.length).map(([d]) => d);
  const times = date ? slots.get(date) ?? [] : [];
  const data: Record<string, unknown> = {
    min_date: from,
    max_date: to,
    unavailable_dates: unavailable,
    time: times.length ? times.map((t) => ({ id: t, title: timeTitle(t) })) : [{ id: "_", title: date ? "لا أوقات في هذا اليوم" : "اختر اليوم أولاً" }],
    is_time_enabled: times.length > 0,
    need_phone: !(await applicantByToken(token)),
  };
  if (error) data.error_message = error;
  return { screen: SCREEN, data };
}

const RESIDENCE: Record<string, string> = { qassim: "داخل منطقة القصيم", outside: "خارج منطقة القصيم" };
const BRANCH: Record<string, string> = { qassim: "فرع منطقة القصيم", riyadh: "فرع منطقة الرياض", remote: "العمل عن بُعد" };

async function submit(p: any) {
  const d = p.data ?? {};
  const date = String(d.date ?? "").slice(0, 10);
  const time = String(d.time ?? "").slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return screen(p.flow_token, date || undefined, "اختر اليوم والوقت");

  const app = (await applicantByToken(p.flow_token)) ?? (await applicantByPhone(String(d.phone ?? "")));
  if (!app) return screen(p.flow_token, date, "لم نجد طلب توظيف بهذا الجوال — اكتب الجوال الذي قدّمت به");

  const free = (await freeSlots(date, date)).get(date) ?? [];
  if (!free.includes(time)) return screen(p.flow_token, date, "حُجز هذا الوقت للتو — اختر وقتاً آخر");

  const answers = [
    d.residence ? `السكن: ${RESIDENCE[d.residence] ?? d.residence}${d.residence === "outside" && d.city ? ` (${String(d.city).trim()})` : ""}` : "",
    d.branch ? `الفرع المفضّل: ${BRANCH[d.branch] ?? d.branch}` : "",
    String(d.notes ?? "").trim() ? `ملاحظته: ${String(d.notes).trim()}` : "",
  ].filter(Boolean).join("\n");

  const { data: ref } = await admin.rpc("next_booking_reference");
  const { error } = await admin.from("appointments").insert({
    client_name: app.full_name,
    client_phone: app.phone,
    appointment_date: date,
    appointment_time: time,
    duration_minutes: DURATION,
    service_type: "interview",
    meeting_method: d.branch === "remote" ? "remote" : "onsite",
    notes: `مقابلة توظيف — من استبيان المقابلة في الواتساب\n${answers}`.trim(),
    status: "confirmed",
    source: "whatsapp_flow",
    reference_no: ref ?? null,
    idempotency_key: `interview:${app.id}:${date}:${time}`,
    created_by: "استبيان المقابلة",
  });
  if (error) {
    if (error.code === "23P01" || error.code === "23505") return screen(p.flow_token, date, "حُجز هذا الوقت للتو — اختر وقتاً آخر");
    console.error("wa-flow insert failed", error.message);
    return screen(p.flow_token, date, "تعذّر حجز الموعد الآن — حاول بعد قليل");
  }

  await admin.from("staff_application_events").insert({
    application_id: app.id, kind: "interview_booked", channel: "whatsapp", ok: true,
    detail: `${date} ${time}\n${answers}`.trim(), actor: "استبيان المقابلة",
  }).then(() => {}, () => {});

  return {
    screen: "SUCCESS",
    data: { extension_message_response: { params: { flow_token: String(p.flow_token ?? ""), date, time } } },
  };
}

async function handle(p: any) {
  if (p.action === "ping") return { data: { status: "active" } };
  if (p.data?.error) return { data: { acknowledged: true } }; // إشعار خطأ من تطبيق العميل
  if (p.action === "INIT" || p.action === "BACK") return screen(p.flow_token);
  if (p.action === "data_exchange") {
    if (p.data?.trigger === "date_selected") return screen(p.flow_token, String(p.data.date ?? "").slice(0, 10));
    if (p.data?.trigger === "submit") return submit(p);
  }
  return screen(p.flow_token, undefined, "حدث خطأ — ابدأ من جديد");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  if (!PRIVATE_PEM) return new Response("missing key", { status: 500 });
  let body: any;
  try { body = await req.json(); } catch { return new Response("bad json", { status: 400 }); }

  let dec: Awaited<ReturnType<typeof decryptRequest>>;
  try {
    dec = await decryptRequest(body);
  } catch (e) {
    console.error("wa-flow decrypt failed", String(e));
    return new Response("decrypt failed", { status: 421 });
  }

  let out: unknown;
  try {
    out = await handle(dec.payload);
  } catch (e) {
    console.error("wa-flow failed", String(e));
    out = { screen: SCREEN, data: { error_message: "تعذّر إكمال الطلب الآن — حاول بعد قليل" } };
  }
  return new Response(await encryptResponse(out, dec.aes, dec.iv), { headers: { "Content-Type": "text/plain" } });
});
