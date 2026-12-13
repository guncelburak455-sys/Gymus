// gymus-push — Web Push for chat messages.
//
// Actions (POST JSON, signed-in users only; JWT verification stays ON):
//   { action: "public-key" }        → { publicKey } for pushManager.subscribe
//   { action: "notify", messageId } → push a just-sent chat message to every
//                                     other user's subscribed devices
//
// The VAPID key pair is generated here on first use and stored in
// gymus_push_config (service-role only), so no private key ever passes
// through a browser, a repo or a chat. A message can notify at most once
// (gymus_push_log primary key) and only its sender can trigger it, within
// five minutes of sending.

import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const service = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function ensureKeys() {
  const { data } = await service.from('gymus_push_config')
    .select('public_key, private_key').eq('id', 1).maybeSingle();
  if (data) return data;
  const keys = webpush.generateVAPIDKeys();
  const { data: inserted, error } = await service.from('gymus_push_config')
    .insert({ id: 1, public_key: keys.publicKey, private_key: keys.privateKey })
    .select('public_key, private_key').single();
  if (!error) return inserted;
  // Lost a race with a parallel first call: read the winner's keys.
  const { data: winner } = await service.from('gymus_push_config')
    .select('public_key, private_key').eq('id', 1).single();
  return winner;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const authHeader = req.headers.get('Authorization') || '';
  const asUser = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Sign in first.' }, 401);

  let body: { action?: string; messageId?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad JSON' }, 400); }

  if (body.action === 'public-key') {
    const keys = await ensureKeys();
    return json({ publicKey: keys.public_key });
  }

  if (body.action === 'notify') {
    const { data: message } = await service.from('gymus_chat_messages')
      .select('id, user_id, display_name, body, created_at')
      .eq('id', body.messageId || '').maybeSingle();
    if (!message || message.user_id !== user.id) {
      return json({ error: 'Message not found.' }, 404);
    }
    if (Date.now() - new Date(message.created_at).getTime() > 5 * 60 * 1000) {
      return json({ sent: 0, reason: 'too old' });
    }
    const { error: logError } = await service.from('gymus_push_log')
      .insert({ message_id: message.id });
    if (logError) return json({ sent: 0, reason: 'already notified' });

    const { data: subs } = await service.from('gymus_push_subscriptions')
      .select('endpoint, p256dh, auth').neq('user_id', user.id);
    if (!subs?.length) return json({ sent: 0 });

    const keys = await ensureKeys();
    webpush.setVapidDetails(
      'https://guncelburak455-sys.github.io/Gymus/',
      keys.public_key, keys.private_key,
    );
    const payload = JSON.stringify({
      title: message.display_name,
      body: message.body.length > 140 ? message.body.slice(0, 140) + '…' : message.body,
      url: './?view=chat',
    });

    let sent = 0;
    await Promise.all(subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: 60 * 60 * 12, urgency: 'high' },
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          await service.from('gymus_push_subscriptions')
            .delete().eq('endpoint', sub.endpoint);
        }
      }
    }));
    return json({ sent });
  }

  return json({ error: 'Unknown action.' }, 400);
});
