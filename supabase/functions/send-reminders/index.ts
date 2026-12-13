// Envoi des notifications de l'app Cap. Tourne chez Supabase (Edge Function).
//
// Trois façons de l'appeler :
//  - chaque minute par le planificateur de la base, avec l'en-tête secret x-cron-secret :
//    envoie les rappels arrivés à l'heure et les récaps du matin ;
//  - depuis l'app avec { key: true } : renvoie la clé publique des notifications ;
//  - depuis l'app par un utilisateur connecté : envoie une notification de test à ses appareils.
//
// Aucun secret à saisir : ils vivent dans la table privée app_secrets, que seul le serveur peut lire.
// Le secret du planificateur y est créé par le SQL ; la paire de clés des notifications par cette fonction.

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function secret(name: string): Promise<string | null> {
  const { data, error } = await admin.from("app_secrets").select("value").eq("name", name).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

// Paire de clés des notifications : créée au premier appel, puis relue.
let publicKey: string | null = null;
async function vapid(): Promise<string> {
  if (publicKey) return publicKey;
  let stored = await secret("vapid");
  if (!stored) {
    const fresh = JSON.stringify(webpush.generateVAPIDKeys());
    // Si deux appels arrivent en même temps, le premier enregistré gagne et on relit.
    await admin.from("app_secrets").upsert({ name: "vapid", value: fresh }, { onConflict: "name", ignoreDuplicates: true });
    stored = await secret("vapid");
  }
  const keys = JSON.parse(stored!);
  webpush.setVapidDetails("https://bat-tal.github.io/cap/", keys.publicKey, keys.privateKey);
  publicKey = keys.publicKey;
  return publicKey!;
}

const DOMAINS: Record<string, string> = {
  chomage: "Chômage",
  micro: "Micro-entreprise",
  candidatures: "Candidatures",
  perso: "Perso",
};

type Message = { title: string; body: string; tag?: string };

// Envoie un message à tous les appareils d'un utilisateur. Renvoie le nombre d'envois réussis.
async function notify(userId: string, message: Message): Promise<number> {
  await vapid();
  const { data: subs, error } = await admin.from("push_subscriptions").select("*").eq("user_id", userId);
  if (error) throw error;
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(message),
        { TTL: 3600 },
      );
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      // 404 ou 410 : l'appareil s'est désabonné, on oublie son adresse.
      if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
      else console.error("envoi impossible", status, (err as Error).message);
    }
  }
  return sent;
}

// Date et heure à Paris, quel que soit le fuseau du serveur.
function paris(now: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

async function sendReminders(now: Date) {
  // Rappels arrivés à l'heure, pas encore envoyés. On ignore ceux de plus de 24 h.
  const { data: tasks, error } = await admin
    .from("tasks")
    .select("id, user_id, title, notes, domain")
    .eq("done", false)
    .is("reminded_at", null)
    .lte("remind_at", now.toISOString())
    .gte("remind_at", new Date(now.getTime() - 24 * 3600 * 1000).toISOString())
    .limit(100);
  if (error) throw error;
  let sent = 0;
  for (const t of tasks ?? []) {
    sent += await notify(t.user_id, {
      title: `⏰ ${t.title}`,
      body: t.notes || DOMAINS[t.domain] || "",
      tag: `task-${t.id}`,
    });
    // Marqué comme traité même sans appareil abonné, pour ne pas réessayer chaque minute.
    await admin.from("tasks").update({ reminded_at: now.toISOString() }).eq("id", t.id);
  }
  return { reminders: tasks?.length ?? 0, sent };
}

async function sendDigests(now: Date) {
  const { date, hour } = paris(now);
  const { data: rows, error } = await admin
    .from("user_settings")
    .select("user_id, last_digest")
    .eq("digest_hour", hour);
  if (error) throw error;
  let digests = 0;
  for (const r of rows ?? []) {
    if (r.last_digest === date) continue; // déjà envoyé aujourd'hui
    await admin.from("user_settings").update({ last_digest: date }).eq("user_id", r.user_id);
    const { data: tasks } = await admin
      .from("tasks")
      .select("title, due")
      .eq("user_id", r.user_id)
      .eq("done", false)
      .lte("due", date)
      .order("due");
    const total = tasks?.length ?? 0;
    if (!total) continue; // rien à faire : pas de notification
    const late = tasks!.filter((t) => t.due < date).length;
    const title = `☀️ ${total} tâche${total > 1 ? "s" : ""} aujourd'hui` + (late ? `, dont ${late} en retard` : "");
    const body = tasks!.slice(0, 3).map((t) => `• ${t.title}`).join("\n") + (total > 3 ? `\n… et ${total - 3} de plus` : "");
    await notify(r.user_id, { title, body, tag: `digest-${date}` });
    digests++;
  }
  return { digests };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // Appel du planificateur
    const given = req.headers.get("x-cron-secret");
    if (given) {
      const expected = await secret("cron_secret");
      if (!expected || given !== expected) return json({ error: "non autorisé" }, 401);
      const now = new Date();
      return json({ ...(await sendReminders(now)), ...(await sendDigests(now)) });
    }

    const body = await req.json().catch(() => ({}));

    // Clé publique : elle est faite pour être donnée à l'app.
    if (body?.key) return json({ key: await vapid() });

    // Appel depuis l'app : il faut être connecté
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return json({ error: "non autorisé" }, 401);
    const sent = await notify(data.user.id, {
      title: "🔔 Les notifications fonctionnent",
      body: "Tes rappels arriveront ici, même quand l'app est fermée.",
      tag: "test",
    });
    return json({ sent });
  } catch (err) {
    console.error(err);
    return json({ error: (err as Error).message }, 500);
  }
});
