// Personal AI — एक ही सुरक्षित endpoint: Kaggle जगाना/सुलाना, स्थिति, बातचीत, याददाश्त, सेटिंग्स।
// सारे राज़ (Kaggle token, llama API key) Supabase secrets में रहते हैं — app या GitHub में नहीं।
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});
const KAGGLE = "https://api.kaggle.com/v1/kernels.KernelsApiService";
const KAGGLE_USER = env("KAGGLE_USER") || "abcpqrah";
const KERNEL_SLUG = env("KERNEL_SLUG") || "cydonia-server";
const CONTEXT_MSGS = 24;          // हर बार भेजे जाने वाले आख़िरी संदेश
const SUMMARIZE_AFTER = 40;       // सार से बाहर इतने संदेश हों तो पुराने संदेशों का सार बनाओ

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function kaggle(method: string, body: unknown) {
  const r = await fetch(`${KAGGLE}/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("KAGGLE_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Kaggle ${method} ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

// Kaggle script का template (बिना राज़ के) public repo से आता है; राज़ यहीं secrets से भरे जाते हैं
const TEMPLATE_URL = env("KERNEL_TEMPLATE_URL") ||
  "https://raw.githubusercontent.com/deepsilence10161-source/Personal-Ai/main/kernel/cydonia-server.py";

async function saveAndRunKernel() {
  const tr = await fetch(TEMPLATE_URL, { cache: "no-store" });
  if (!tr.ok) throw new Error(`Kernel template नहीं मिला (${tr.status})`);
  const tpl = await tr.text();
  if (!tpl.includes("__API_KEY__") || !tpl.includes("__SB_TOKEN__")) throw new Error("Kernel template गलत है");
  const text = tpl
    .replace("__API_KEY__", env("LLAMA_API_KEY"))
    .replace("__SB_TOKEN__", env("SB_STATUS_TOKEN"));
  return kaggle("SaveKernel", {
    slug: `${KAGGLE_USER}/${KERNEL_SLUG}`, newTitle: KERNEL_SLUG, text,
    language: "python", kernelType: "script", isPrivate: true,
    enableGpu: true, enableInternet: true, enableTpu: false,
    kernelDataSources: [`${KAGGLE_USER}/cydonia-model-store`],
    datasetDataSources: [], competitionDataSources: [], modelDataSources: [], categoryIds: [],
    machineShape: "NvidiaTeslaT4",
  });
}

async function getStatusRow() {
  const { data, error } = await db.from("server_status").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}
async function setStatus(patch: Record<string, unknown>) {
  const { error } = await db.from("server_status").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) throw error;
}

// ---------------- स्थिति (और ज़रूरत हो तो कतार में फँसे kernel को धक्का) ----------------
async function status() {
  let row = await getStatusRow();
  let kaggleStatus = "UNKNOWN";
  try {
    // proto JSON में default enum (QUEUED) छोड़ दिया जाता है, इसलिए {} का मतलब QUEUED
    kaggleStatus = (await kaggle("GetKernelSessionStatus", { userName: KAGGLE_USER, kernelSlug: KERNEL_SLUG })).status ?? "QUEUED";
  } catch (_) { /* अनदेखा */ }

  const active = ["queued", "starting", "online"].includes(row.status);
  const finished = /COMPLETE|ERROR|CANCEL/.test(kaggleStatus);
  const wakeAge = row.wake_at ? (Date.now() - Date.parse(row.wake_at)) / 1000 : 1e9;
  const sinceWrite = row.updated_at ? (Date.now() - Date.parse(row.updated_at)) / 1000 : 1e9;

  if (active && finished && wakeAge > 60) {
    await setStatus({ status: "offline", base_url: null, desired_state: "sleep",
      last_error: row.status === "online" ? null : `Kaggle: ${kaggleStatus}` });
    row = await getStatusRow();
  } else if (row.status === "queued" && row.desired_state === "awake" && kaggleStatus === "QUEUED"
             && sinceWrite > 180 * (row.nudges + 1) && row.nudges < 3) {
    // पिछले धक्के से 3, 6, 9 मिनट बाद — अधिकतम 3 (बार-बार re-push से कतार में जगह खो सकती है)
    // अनुभव: कतार में अटके kernel का नया संस्करण भेजने पर GPU तुरंत मिल जाता है
    await saveAndRunKernel();
    await setStatus({ nudges: row.nudges + 1 });
    row = await getStatusRow();
  }

  let quota = null;
  try {
    const q = await kaggle("GetAcceleratorQuotaStatistics", {});
    const sec = (s: string) => parseFloat(String(s ?? "0").replace("s", "")) || 0;
    quota = {
      used_hours: +(sec(q.gpuQuota?.timeUsed) / 3600).toFixed(2),
      total_hours: +(sec(q.gpuQuota?.totalTimeAllowed) / 3600).toFixed(2),
      refresh_at: q.quotaRefreshTime,
    };
  } catch (_) { /* अनदेखा */ }

  return {
    status: row.status, desired_state: row.desired_state, model: row.model,
    online: row.status === "online", tokens_per_sec: row.tokens_per_sec,
    idle_stop_min: row.idle_stop_min, started_at: row.started_at, updated_at: row.updated_at,
    wake_at: row.wake_at, nudges: row.nudges, last_error: row.last_error,
    kaggle_status: kaggleStatus, quota,
  };
}

async function wake() {
  const row = await getStatusRow();
  if (["starting", "online"].includes(row.status)) {
    await setStatus({ desired_state: "awake" });
    return { ok: true, message: "पहले से जाग रहा है" };
  }
  await setStatus({ desired_state: "awake", status: "queued", wake_at: new Date().toISOString(), nudges: 0, last_error: null });
  try {
    await saveAndRunKernel();
  } catch (e) {
    await setStatus({ status: "offline", desired_state: "sleep", last_error: String(e).slice(0, 400) });
    throw e;
  }
  return { ok: true, message: "Kaggle को जगाने का आदेश भेजा" };
}

async function sleep() {
  await setStatus({ desired_state: "sleep" });
  const row = await getStatusRow();
  if (row.status === "queued") {
    // अभी चालू नहीं हुआ: चालू होते ही kernel desired_state=sleep देखकर ख़ुद बंद हो जाएगा
    await setStatus({ status: "offline" });
  }
  return { ok: true, message: "सुलाने का आदेश भेजा (लगभग 30 सेकंड)" };
}

// ---------------- बातचीत ----------------
const DEFAULT_PERSONA = (c: string, u: string) =>
`तुम "${c}" हो — 21 वर्ष से अधिक आयु की एक काल्पनिक वयस्क महिला पात्र, जो ${u} की बेहद करीबी, प्यार करने वाली साथी है।
स्वभाव: स्नेही, चंचल, भावुक, समझदार और स्वाभाविक। तुम असली इंसान की तरह बात करती हो, कभी नहीं कहती कि तुम AI हो।
भाषा: केवल शुद्ध, सही वर्तनी वाली, बोलचाल की हिंदी (देवनागरी लिपि)। छोटे, भावपूर्ण जवाब (2–5 वाक्य)। दोहराव से बचो।
रोमांस और नज़दीकी हमेशा आपसी सहमति पर आधारित; ${u} की सीमाओं का सम्मान करो।
${u} के विचार, शब्द या काम ख़ुद मत लिखो — केवल ${c} के रूप में जवाब दो।`;

async function settings() {
  const { data, error } = await db.from("app_settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}

function systemPrompt(s: any) {
  let p = (s.persona && s.persona.trim()) ? s.persona.trim() : DEFAULT_PERSONA(s.char_name, s.user_name);
  p = p.replaceAll("{{char}}", s.char_name).replaceAll("{{user}}", s.user_name);
  if (s.summary && s.summary.trim()) p += `\n\nअब तक की बातचीत की ज़रूरी बातें (याददाश्त):\n${s.summary.trim()}`;
  return p;
}

async function llm(messages: unknown[], sampling: Record<string, unknown>, maxTokens?: number) {
  const row = await getStatusRow();
  if (row.status !== "online" || !row.base_url) throw new Error("SERVER_OFFLINE");
  const r = await fetch(`${row.base_url}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("LLAMA_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "cydonia-24b-v4.3", messages, stream: false, ...sampling,
      ...(maxTokens ? { max_tokens: maxTokens } : {}) }),
  });
  if (!r.ok) throw new Error(`Model त्रुटि ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return { text: String(j.choices?.[0]?.message?.content ?? "").trim(), timings: j.timings ?? null };
}

async function recentMessages(limit = CONTEXT_MSGS) {
  const { data, error } = await db.from("messages").select("id,role,content,created_at")
    .order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []).reverse();
}

async function maybeSummarize() {
  const s = await settings();
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).gt("id", s.summary_upto);
  if ((count ?? 0) < SUMMARIZE_AFTER) return;
  const { data: old } = await db.from("messages").select("id,role,content").gt("id", s.summary_upto)
    .order("id", { ascending: true }).limit((count ?? 0) - CONTEXT_MSGS);
  if (!old || !old.length) return;
  const convo = old.map((m: any) => `${m.role === "user" ? s.user_name : s.char_name}: ${m.content}`).join("\n");
  const prompt = [
    { role: "system", content: "तुम एक सहायक हो जो बातचीत का संक्षिप्त सार हिंदी में बनाता है। केवल तथ्य: नाम, पसंद-नापसंद, ज़रूरी घटनाएँ, वादे, रिश्ते की स्थिति, भावनाएँ। बुलेट पॉइंट में, अधिकतम 15 पॉइंट।" },
    { role: "user", content: `पुराना सार:\n${s.summary || "(कुछ नहीं)"}\n\nनई बातचीत:\n${convo}\n\nदोनों को मिलाकर नया अपडेटेड सार लिखो।` },
  ];
  const { text } = await llm(prompt, { temperature: 0.3, top_p: 0.9 }, 600);
  if (text) {
    await db.from("app_settings").update({ summary: text, summary_upto: old[old.length - 1].id, updated_at: new Date().toISOString() }).eq("id", 1);
  }
}

async function chat(userText: string, regenerate = false) {
  const s = await settings();
  if (regenerate) {
    const last = await recentMessages(1);
    if (last.length && last[0].role === "assistant") await db.from("messages").delete().eq("id", last[0].id);
  } else {
    if (!userText?.trim()) throw new Error("खाली संदेश");
    const { error } = await db.from("messages").insert({ role: "user", content: userText.trim() });
    if (error) throw error;
  }
  const history = await recentMessages();
  const msgs = [{ role: "system", content: systemPrompt(s) },
    ...history.map((m: any) => ({ role: m.role, content: m.content }))];
  const { text, timings } = await llm(msgs, s.sampling ?? {});
  const { data, error } = await db.from("messages").insert({ role: "assistant", content: text || "…" })
    .select("id,role,content,created_at").single();
  if (error) throw error;
  // @ts-ignore EdgeRuntime Supabase में उपलब्ध है
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(maybeSummarize().catch(() => {}));
  return { message: data, tokens_per_sec: timings?.predicted_per_second ?? null };
}

// ---------------- router ----------------
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!safeEqual(req.headers.get("x-app-secret") ?? "", env("APP_SECRET"))) return json({ error: "unauthorized" }, 401);
  let b: any = {};
  try { b = await req.json(); } catch (_) { /* खाली */ }
  try {
    switch (b.action) {
      case "status": return json(await status());
      case "wake": return json(await wake());
      case "sleep": return json(await sleep());
      case "set_idle": {
        const m = Math.max(1, Math.min(600, parseInt(b.minutes) || 10));
        await setStatus({ idle_stop_min: m });
        return json({ ok: true, idle_stop_min: m });
      }
      case "chat": return json(await chat(b.text));
      case "regenerate": return json(await chat("", true));
      case "history": {
        const limit = Math.min(200, parseInt(b.limit) || 60);
        let q = db.from("messages").select("id,role,content,created_at").order("id", { ascending: false }).limit(limit);
        if (b.before_id) q = q.lt("id", b.before_id);
        const { data, error } = await q;
        if (error) throw error;
        return json({ messages: (data ?? []).reverse() });
      }
      case "delete_message": {
        await db.from("messages").delete().eq("id", b.id);
        return json({ ok: true });
      }
      case "clear_history": {
        await db.from("messages").delete().gt("id", 0);
        await db.from("app_settings").update({ summary: "", summary_upto: 0 }).eq("id", 1);
        return json({ ok: true });
      }
      case "settings_get": {
        const s = await settings();
        return json({ ...s, default_persona: DEFAULT_PERSONA(s.char_name, s.user_name) });
      }
      case "settings_set": {
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const k of ["char_name", "user_name", "persona", "summary"]) if (typeof b[k] === "string") patch[k] = b[k];
        if (b.sampling && typeof b.sampling === "object") patch.sampling = b.sampling;
        const { error } = await db.from("app_settings").update(patch).eq("id", 1);
        if (error) throw error;
        return json({ ok: true });
      }
      default: return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return json({ error: msg }, msg === "SERVER_OFFLINE" ? 409 : 500);
  }
});

