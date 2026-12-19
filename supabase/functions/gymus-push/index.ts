// gymus-push — Web Push for chat messages.
//
// Actions (POST JSON, signed-in users only; JWT verification stays ON):
//   { action: "public-key" }        → { publicKey } for pushManager.subscribe
//   { action: "notify", messageId } → push a just-sent chat message to every
//                                     other user's subscribed devices
//   { action: "workout", minutes }  → tell friends a workout just finished
//                                     (leaderboard members only, once a day)
//   { action: "reminders" }         → pg_cron only (x-reminder-secret):
//                                     send due training reminders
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

async function sendPush(subs: { endpoint: string; p256dh: string; auth: string }[],
                        payload: Record<string, string>) {
  if (!subs.length) return 0;
  const keys = await ensureKeys();
  webpush.setVapidDetails(
    'https://guncelburak455-sys.github.io/Gymus/',
    keys.public_key, keys.private_key,
  );
  let sent = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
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
  return sent;
}

function localParts(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit',
    year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return {
    weekday,
    hour: Number(get('hour')), minute: Number(get('minute')),
    day: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let body: { action?: string; messageId?: string; minutes?: number; phase?: string; endAt?: number; subject?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad JSON' }, 400); }

  if (body.action === 'pomodoro-due') {
    const { data: config } = await service.from('gymus_push_config')
      .select('reminder_secret').eq('id', 1).maybeSingle();
    const secret = req.headers.get('x-reminder-secret') || '';
    if (!config?.reminder_secret || secret !== config.reminder_secret) {
      return json({ error: 'Not allowed.' }, 403);
    }
    const { data: timers } = await service.from('gymus_pomodoro_timers')
      .select('user_id, phase, subject')
      .lte('end_at', new Date().toISOString());
    let sent = 0;
    for (const t of timers || []) {
      // Delete first so a timer can never notify twice.
      const { error: delError } = await service.from('gymus_pomodoro_timers')
        .delete().eq('user_id', t.user_id);
      if (delError) continue;
      const { data: subs } = await service.from('gymus_push_subscriptions')
        .select('endpoint, p256dh, auth').eq('user_id', t.user_id);
      const isWork = t.phase === 'work';
      sent += await sendPush(subs || [], {
        title: isWork ? 'Pomodoro done 🍅' : 'Break over 💪',
        body: isWork
          ? `${t.subject || 'Focus'} finished. Tap Start when you want your break.`
          : 'Tap Start for the next pomodoro.',
        url: './?view=pomodoro',
      });
    }
    return json({ sent });
  }

  if (body.action === 'reminders') {
    const { data: config } = await service.from('gymus_push_config')
      .select('reminder_secret').eq('id', 1).maybeSingle();
    const secret = req.headers.get('x-reminder-secret') || '';
    if (!config?.reminder_secret || secret !== config.reminder_secret) {
      return json({ error: 'Not allowed.' }, 403);
    }
    const { data: prefs } = await service.from('gymus_reminder_prefs')
      .select('user_id, hour, minute, days, timezone').eq('enabled', true);
    let sent = 0;
    for (const pref of prefs || []) {
      let local;
      try { local = localParts(pref.timezone || 'Europe/Berlin'); }
      catch { continue; }
      if (!pref.days?.includes(local.weekday)) continue;
      const due = pref.hour * 60 + pref.minute;
      const nowMin = local.hour * 60 + local.minute;
      if (nowMin < due || nowMin >= due + 15) continue;
      const { error: logError } = await service.from('gymus_reminder_log')
        .insert({ user_id: pref.user_id, day: local.day });
      if (logError) continue; // already reminded today
      const { data: subs } = await service.from('gymus_push_subscriptions')
        .select('endpoint, p256dh, auth').eq('user_id', pref.user_id);
      sent += await sendPush(subs || [], {
        title: 'Gymus',
        body: 'Training day 💪 Your session is waiting.',
        url: './',
      });
    }
    return json({ sent });
  }

  const authHeader = req.headers.get('Authorization') || '';
  const asUser = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Sign in first.' }, 401);

  if (body.action === 'schedule-pomodoro') {
    const phase = ['work', 'break', 'long'].includes(body.phase || '') ? body.phase : 'work';
    const endAt = Number(body.endAt);
    if (!endAt || endAt < Date.now() - 60000 || endAt > Date.now() + 2 * 60 * 60 * 1000) {
      return json({ error: 'Bad end time.' }, 400);
    }
    const { error } = await service.from('gymus_pomodoro_timers').upsert({
      user_id: user.id, phase,
      subject: String(body.subject || '').slice(0, 80),
      end_at: new Date(endAt).toISOString(),
    });
    if (error) return json({ error: 'Could not schedule.' }, 500);
    return json({ ok: true });
  }

  if (body.action === 'cancel-pomodoro') {
    await service.from('gymus_pomodoro_timers').delete().eq('user_id', user.id);
    return json({ ok: true });
  }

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

    const sent = await sendPush(subs, {
      title: message.display_name,
      body: message.body.length > 140 ? message.body.slice(0, 140) + '…' : message.body,
      url: './?view=chat',
    });
    return json({ sent });
  }

  if (body.action === 'workout') {
    // Only leaderboard members announce workouts; the row proves consent and
    // provides the display name. At most one announcement per user per day.
    const now = new Date();
    const monday = new Date(now);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const weekStart = monday.toISOString().slice(0, 10);
    const { data: row } = await service.from('gymus_leaderboard')
      .select('display_name, minutes, updated_at')
      .eq('user_id', user.id).eq('week_start', weekStart).maybeSingle();
    if (!row) return json({ sent: 0, reason: 'not on leaderboard' });
    if (Date.now() - new Date(row.updated_at).getTime() > 30 * 60 * 1000) {
      return json({ sent: 0, reason: 'stale' });
    }
    const day = now.toISOString().slice(0, 10);
    const { error: logError } = await service.from('gymus_workout_push_log')
      .insert({ user_id: user.id, day });
    if (logError) return json({ sent: 0, reason: 'already announced today' });
    const minutes = Math.max(0, Math.min(240, Math.round(body.minutes || 0)));
    const duration = minutes >= 60
      ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ' ' + (minutes % 60) + 'm' : ''}`
      : `${minutes}m`;
    const { data: subs } = await service.from('gymus_push_subscriptions')
      .select('endpoint, p256dh, auth').neq('user_id', user.id);
    const sent = await sendPush(subs || [], {
      title: 'Gymus',
      body: minutes
        ? `${row.display_name} just trained ${duration} 💪`
        : `${row.display_name} just finished a workout 💪`,
      url: './?view=leaderboard',
    });
    return json({ sent });
  }

  if (body.action === 'event') {
    const { data: event } = await service.from('gymus_events')
      .select('id, creator_id, creator_name, title, place, starts_at, created_at')
      .eq('id', body.eventId || '').maybeSingle();
    if (!event || event.creator_id !== user.id) {
      return json({ error: 'Event not found.' }, 404);
    }
    if (Date.now() - new Date(event.created_at).getTime() > 5 * 60 * 1000) {
      return json({ sent: 0, reason: 'too old' });
    }
    const { error: logError } = await service.from('gymus_event_push_log')
      .insert({ event_id: event.id });
    if (logError) return json({ sent: 0, reason: 'already notified' });
    const when = new Date(event.starts_at).toLocaleString('tr-TR', {
      timeZone: 'Europe/Berlin', day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit',
    });
    const { data: subs } = await service.from('gymus_push_subscriptions')
      .select('endpoint, p256dh, auth').neq('user_id', user.id);
    const sent = await sendPush(subs || [], {
      title: 'Yeni etkinlik',
      body: `${event.creator_name}: ${event.title} — ${when}${event.place ? ', ' + event.place : ''}`,
      url: './?view=events',
    });
    return json({ sent });
  }

  return json({ error: 'Unknown action.' }, 400);
});
