// TundraVolt SaaS — "send-push" Supabase Edge Function
// Called by a Database Webhook when a row is INSERTED into public.notifications.
// Sends that notification to every phone of the user, with the unread count as the icon badge.
//
// Secrets (Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, WEBHOOK_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

Deno.serve(async (req) => {
  // Only our own webhook may call this
  if (req.headers.get("x-webhook-secret") !== Deno.env.get("WEBHOOK_SECRET")) {
    return new Response("forbidden", { status: 403 });
  }

  const payload = await req.json().catch(() => null);
  const n = payload?.record;
  if (payload?.type !== "INSERT" || payload?.table !== "notifications" || !n?.user_id) {
    return new Response("ignored", { status: 200 });
  }

  const [{ data: subs }, { count: unread }] = await Promise.all([
    sb.from("push_subscriptions").select("*").eq("user_id", n.user_id),
    sb.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", n.user_id).eq("is_read", false),
  ]);
  if (!subs?.length) return new Response("no phones", { status: 200 });

  const message = JSON.stringify({
    title: n.title,
    body: n.body ?? "",
    badge: unread ?? 1,
    tag: `tv-${n.id}`,
    url: n.url ?? "./",
  });

  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message);
      sent++;
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {            // phone unsubscribed / app removed
        await sb.from("push_subscriptions").delete().eq("id", s.id);
      } else {
        console.error("push failed", code, (err as Error).message);
      }
    }
  }
  return new Response(JSON.stringify({ sent }), { headers: { "Content-Type": "application/json" } });
});
