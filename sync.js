// sync.js — optional, opt-in Supabase cloud sync (snapshot based, v1).
//
// Gymus is offline-first and local-only by default. This module does nothing
// — no client, no network — unless sync-config.js is filled in AND the user
// signs in on the Backup screen. Even then the local IndexedDB stays the
// source of truth; sync exchanges one whole-database JSON snapshot (the same
// shape as the backup file) with a single row per user in `gymus_sync`.
//
// Conflict model: each device remembers the revision + snapshot hash it last
// synced. If the cloud moved on AND this device changed since then, sync
// stops and asks the user which copy to keep. It never silently overwrites.
//
// db.js is imported lazily so the pure helpers below (decision logic, hashing)
// can be unit-tested in Node, where Dexie/IndexedDB do not exist.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './sync-config.js';

const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
const SYNC_TABLE = 'gymus_sync';
const META_KEY = 'gymus-sync-meta-v1';
const DEVICE_KEY = 'gymus-sync-device-id';

// Visible, key-free prompt the user pastes to their Muse. The read key is
// deliberately NOT included; Muse asks for it through a secure card.
export function museConnectPrompt() {
  const endpoint = `${(SUPABASE_URL || '').trim().replace(/\/$/, '')}/functions/v1/gymus-summary`;
  return [
    'Merhaba Muse, Gymus antrenman takibimi sana bağlamak istiyorum.',
    '',
    '1) "Gymus antrenman takibi" adında yeni bir yan sohbet aç, kurulumu orada sürdür ve beni o sohbete yönlendir.',
    '2) O sohbette benden Gymus uygulamasında ürettiğim okuma anahtarını iste; ama anahtarı sohbete yazdırmadan, güvenli API anahtarı kartıyla al.',
    `3) Bağlantı adresi: ${endpoint} — anahtar "x-api-key" başlığında gönderilir. Bu bağlantı salt okunurdur; antrenman özetimi döndürür, hiçbir şeyi değiştirmez.`,
    '4) Bağlantıyı test et; programımı, sıradaki antrenmanımı ve son antrenmanımı kısaca özetle.',
    '5) Antrenman günlerimin ertesi günü kontrol edip ilerlememi yorumlamanı ve haftada bir özet çıkarmanı istiyorum; zamanlamayı kurmadan önce onayımı al.',
    '',
    'Anahtar bu mesajda yok; sadece güvenli karta gireceğim.'
  ].join('\n');
}

export function isSyncConfigured() {
  return Boolean(SUPABASE_URL?.trim() && SUPABASE_ANON_KEY?.trim());
}

// ── Canonical JSON + hashing ─────────────────────────────────────────────────
// Key order must not affect the hash, and Date objects (IndexedDB) must hash
// the same as their ISO strings (JSON backup / jsonb round-trip).
export function canonicalStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return '[' + value.map(v => canonicalStringify(v === undefined ? null : v)).join(',') + ']';
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter(k => value[k] !== undefined && typeof value[k] !== 'function' && typeof value[k] !== 'symbol')
      .sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export async function hashSnapshot(snapshot) {
  const bytes = new TextEncoder().encode(canonicalStringify(snapshot));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Sync decision (pure) ─────────────────────────────────────────────────────
// Outcomes:
//   first-push  cloud has no row yet → upload this device
//   first-pull  this device never synced and has no data → download cloud
//   push        only this device changed since the last sync
//   pull        only the cloud changed since the last sync
//   in-sync     both sides already match
//   conflict    both sides changed (or relation unknown) → ask the user
export function decideSync({
  localHash,
  lastSyncedHash = null,
  remoteHash = null,
  remoteRevision = null,
  lastSyncedRevision = null,
  hasRemote = false,
  hasLocalData = true,
} = {}) {
  if (!hasRemote) return 'first-push';
  if (remoteHash && localHash === remoteHash) return 'in-sync';

  // This device has never synced with this account.
  if (lastSyncedRevision == null) {
    return hasLocalData ? 'conflict' : 'first-pull';
  }

  const localChanged = localHash !== lastSyncedHash;
  const remoteMoved = remoteRevision !== lastSyncedRevision;

  if (!remoteMoved) return localChanged ? 'push' : 'in-sync';
  // Remote revision went backwards (row reset/recreated): relation unknown.
  if (remoteRevision == null || remoteRevision < lastSyncedRevision) return 'conflict';
  return localChanged ? 'conflict' : 'pull';
}

// ── Device-local sync metadata ───────────────────────────────────────────────
// Kept in localStorage, never inside the synced snapshot. Guarded by user id
// so signing in as someone else on the same device cannot reuse stale state.
function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function getDeviceId() {
  const store = storage();
  let id = store?.getItem(DEVICE_KEY);
  if (!id) {
    id = globalThis.crypto?.randomUUID?.()
      || 'device-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { store?.setItem(DEVICE_KEY, id); } catch { /* private mode etc. */ }
  }
  return id;
}

export function readSyncMeta() {
  try {
    const raw = storage()?.getItem(META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function writeSyncMeta(meta) {
  try { storage()?.setItem(META_KEY, JSON.stringify(meta)); } catch { /* ignore */ }
}

// True when a previous sign-in left a session on this device. Lets startup
// skip loading the Supabase client (and any network) for signed-out users.
export function hasStoredSyncSession() {
  const store = storage();
  if (!store) return false;
  for (let i = 0; i < store.length; i++) {
    if (/^sb-.*-auth-token$/.test(store.key(i) || '')) return true;
  }
  return false;
}

// ── Supabase client (lazy) ───────────────────────────────────────────────────
let clientPromise = null;

async function getClient() {
  if (!isSyncConfigured()) return null;
  if (!clientPromise) {
    clientPromise = import(SUPABASE_CDN).then(({ createClient }) =>
      createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Email+password only; no OAuth/magic-link redirects to detect
          // (those break inside an iOS home-screen PWA anyway).
          detectSessionInUrl: false,
        },
      })
    ).catch(err => { clientPromise = null; throw err; });
  }
  return clientPromise;
}

function readableError(err, fallback) {
  const msg = err?.message || String(err || '');
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return 'Could not reach the sync server. Check your connection and try again.';
  }
  return msg || fallback;
}

// ── Auth ─────────────────────────────────────────────────────────────────────
export async function getSyncSession() {
  if (!isSyncConfigured()) return null;
  const supabase = await getClient();
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(readableError(error, 'Could not check your sign-in.'));
  if (!data.session) return null;
  // A deleted account keeps a locally stored session until its token
  // expires; getSession() alone would still show signed-in areas. Ask the
  // server who this token belongs to and sign out if the account is gone.
  try {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user) {
      const status = userError?.status;
      if (!userError || status === 401 || status === 403 || status === 404) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        return null;
      }
    }
  } catch { /* offline: keep the local session */ }
  return data.session;
}

export function normalizeInviteCode(code) {
  return (code || '').replace(/\s/g, '').toUpperCase();
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function signUpForSync(email, password, inviteCode = '') {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  // The invite code rides in user_metadata; the Before User Created hook
  // (supabase/multiuser.sql) rejects sign-ups without a valid one.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { invite_code: normalizeInviteCode(inviteCode) } },
  });
  if (error) throw new Error(readableError(error, 'Could not create the account.'));
  // With email confirmation enabled there is no session yet; the user
  // confirms in a browser, then signs in here with the password.
  return { session: data.session, user: data.user, needsConfirmation: !data.session };
}

export async function signInForSync(email, password) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(readableError(error, 'Could not sign in.'));
  return { session: data.session, user: data.user };
}

export async function signOutOfSync() {
  const supabase = await getClient();
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(readableError(error, 'Could not sign out.'));
  // Sync metadata is kept (guarded by user id) so signing back in as the
  // same user resumes cleanly instead of looking like a new device.
}

// ── Connect Muse: per-user read keys + admin invites ────────────────────────
// A read key lets the owner's assistant fetch the training summary from the
// gymus-summary Edge Function. Only its SHA-256 hash is stored; the key
// itself is shown once at creation. Rotating or revoking kills the old key.
function randomToken(byteCount) {
  const bytes = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function requireSessionUser(supabase) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(readableError(error, 'Could not check your sign-in.'));
  if (!data.session) throw new Error('Sign in first.');
  return data.session.user;
}

export async function getReadKeyStatus() {
  const supabase = await getClient();
  if (!supabase) return { hasKey: false, isAdmin: false };
  const user = await requireSessionUser(supabase);
  const [{ data: keyRow }, { data: adminRow }] = await Promise.all([
    supabase.from('gymus_read_keys').select('created_at, updated_at').eq('user_id', user.id).maybeSingle(),
    supabase.from('gymus_admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  return { hasKey: Boolean(keyRow), updatedAt: keyRow?.updated_at ?? null, isAdmin: Boolean(adminRow) };
}

export async function createReadKey() {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const key = 'gymus_' + randomToken(32);
  const { error } = await supabase.from('gymus_read_keys').upsert({
    user_id: user.id,
    key_hash: await sha256Hex(key),
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(readableError(error, 'Could not create the key.'));
  return key;
}

export async function revokeReadKey() {
  const supabase = await getClient();
  if (!supabase) return;
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_read_keys').delete().eq('user_id', user.id);
  if (error) throw new Error(readableError(error, 'Could not revoke the key.'));
}

// Admins mint single-use invite codes (30 days). Only the hash is stored.
export async function createInviteCode() {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const pick = () => {
    const bytes = new Uint8Array(4);
    globalThis.crypto.getRandomValues(bytes);
    return [...bytes].map(b => alphabet[b % alphabet.length]).join('');
  };
  const code = `GYM-${pick()}-${pick()}`;
  const { error } = await supabase.from('gymus_invites').insert({
    code_hash: await sha256Hex(normalizeInviteCode(code)),
    created_by: user.id,
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });
  if (error) throw new Error(readableError(error, 'Could not create an invite code.'));
  return code;
}

// ── Shared music board ───────────────────────────────────────────────────────
// Song recommendations + notes from every signed-in user, visible to all of
// them (supabase/music.sql). Deliberately separate from the workout snapshot:
// posts are shared, training data never is. Display names are typed by the
// poster so email addresses stay private.

export const MUSIC_LIMITS = { displayName: 40, title: 120, artist: 120, link: 500, note: 500 };

// Pure validation/normalisation, unit-tested in Node. Returns
// { value } ready to insert, or { error } with a user-facing message.
export function validateMusicPost(input = {}) {
  const clean = (v, max) => String(v ?? '').trim().slice(0, max);
  const display_name = clean(input.displayName ?? input.display_name, MUSIC_LIMITS.displayName);
  const title = clean(input.title, MUSIC_LIMITS.title);
  const artist = clean(input.artist, MUSIC_LIMITS.artist);
  const note = clean(input.note, MUSIC_LIMITS.note);
  let link = clean(input.link, MUSIC_LIMITS.link);

  if (!display_name) return { error: 'Add your name so friends know who recommended it.' };
  if (!title) return { error: 'Add the song title.' };
  if (link) {
    // Forgive a missing scheme ("open.spotify.com/…"), reject anything that
    // is not plain http(s) so a post can never carry a javascript: link.
    if (!/^[a-z][a-z0-9+.-]*:/i.test(link)) link = 'https://' + link;
    let url;
    try { url = new URL(link); } catch { return { error: 'That link does not look valid.' }; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { error: 'Only http(s) links can be shared.' };
    }
    link = url.toString();
  }
  return { value: { display_name, title, artist, link, note } };
}

function musicError(err, fallback) {
  const msg = err?.message || '';
  // Table not created yet (supabase/music.sql not run on this deployment).
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /gymus_music_posts/.test(msg)) {
    return 'The music board is not set up on the server yet.';
  }
  return readableError(err, fallback);
}

export async function listMusicPosts() {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const [{ data: posts, error }, { data: adminRow }] = await Promise.all([
    supabase.from('gymus_music_posts')
      .select('id, user_id, display_name, title, artist, link, note, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    supabase.from('gymus_admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  if (error) throw new Error(musicError(error, 'Could not load the music board.'));
  return { posts: posts || [], userId: user.id, isAdmin: Boolean(adminRow) };
}

export async function createMusicPost(input) {
  const { value, error: invalid } = validateMusicPost(input);
  if (invalid) throw new Error(invalid);
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_music_posts')
    .insert({ user_id: user.id, ...value })
    .select('id, user_id, display_name, title, artist, link, note, created_at')
    .single();
  if (error) throw new Error(musicError(error, 'Could not share your recommendation.'));
  return data;
}

// RLS lets owners delete their own posts and admins delete any post; a
// delete that matches no row means it was not ours to remove.
export async function deleteMusicPost(id) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_music_posts')
    .delete().eq('id', id).select('id');
  if (error) throw new Error(musicError(error, 'Could not delete the recommendation.'));
  if (!data?.length) throw new Error('That recommendation could not be deleted.');
}

// ── Shared chat ──────────────────────────────────────────────────────────────
// One room for every signed-in user (supabase/chat.sql), streamed live via
// Supabase Realtime. Like the music board, posts carry a typed display name
// so email addresses stay private, and nothing here touches workout data.

export const CHAT_LIMITS = { displayName: 40, body: 500 };
const CHAT_SEEN_KEY = 'gymus-chat-last-seen';

// Pure validation/normalisation, unit-tested in Node.
export function validateChatMessage(input = {}) {
  const display_name = String(input.displayName ?? input.display_name ?? '')
    .trim().slice(0, CHAT_LIMITS.displayName);
  const body = String(input.body ?? '').trim().slice(0, CHAT_LIMITS.body);
  if (!display_name) return { error: 'Add your name so friends know who is writing.' };
  if (!body) return { error: 'Write a message first.' };
  return { value: { display_name, body } };
}

function chatError(err, fallback) {
  const msg = err?.message || '';
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /gymus_chat_messages/.test(msg)) {
    return 'Chat is not set up on the server yet.';
  }
  return readableError(err, fallback);
}

export async function listChatMessages(limit = 100) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const [{ data: rows, error }, { data: adminRow }] = await Promise.all([
    supabase.from('gymus_chat_messages')
      .select('id, user_id, display_name, body, created_at')
      .order('created_at', { ascending: false })
      .limit(limit),
    supabase.from('gymus_admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  if (error) throw new Error(chatError(error, 'Could not load chat.'));
  return { messages: (rows || []).reverse(), userId: user.id, isAdmin: Boolean(adminRow) };
}

export async function sendChatMessage(input) {
  const { value, error: invalid } = validateChatMessage(input);
  if (invalid) throw new Error(invalid);
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_chat_messages')
    .insert({ user_id: user.id, ...value })
    .select('id, user_id, display_name, body, created_at')
    .single();
  if (error) throw new Error(chatError(error, 'Could not send your message.'));
  // Best-effort push to everyone else's devices; never block the chat on it.
  supabase.functions.invoke('gymus-push', {
    body: { action: 'notify', messageId: data.id },
  }).catch(() => {});
  return data;
}

export async function deleteChatMessage(id) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_chat_messages')
    .delete().eq('id', id).select('id');
  if (error) throw new Error(chatError(error, 'Could not delete the message.'));
  if (!data?.length) throw new Error('That message could not be deleted.');
}

// Live inserts/deletes. Returns an unsubscribe function. Each caller gets its
// own channel so the app shell (unread badge) and the chat view can both
// listen without colliding.
export async function subscribeChatMessages(onInsert, onDelete) {
  const supabase = await getClient();
  if (!supabase) return () => {};
  await requireSessionUser(supabase);
  const channel = supabase
    .channel('gymus-chat-' + Math.random().toString(36).slice(2))
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'gymus_chat_messages' },
      payload => onInsert?.(payload.new))
    .on('postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'gymus_chat_messages' },
      payload => onDelete?.(payload.old?.id))
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

// ── Unread badge (device-local last-seen marker) ─────────────────────────────
export function readChatLastSeen() {
  try { return storage()?.getItem(CHAT_SEEN_KEY) || null; } catch { return null; }
}

export function markChatSeen(isoTime) {
  try {
    storage()?.setItem(CHAT_SEEN_KEY, isoTime || new Date().toISOString());
  } catch { /* private mode etc. */ }
}

export async function getChatUnreadCount() {
  const supabase = await getClient();
  if (!supabase) return 0;
  const user = await requireSessionUser(supabase);
  let query = supabase.from('gymus_chat_messages')
    .select('id', { count: 'exact', head: true })
    .neq('user_id', user.id);
  const lastSeen = readChatLastSeen();
  if (lastSeen) query = query.gt('created_at', lastSeen);
  const { count, error } = await query;
  if (error) throw new Error(chatError(error, 'Could not check chat.'));
  return count || 0;
}

// ── Chat push notifications (opt-in per device) ──────────────────────────────
// Subscriptions live in gymus_push_subscriptions (own rows only). The VAPID
// public key comes from the gymus-push Edge Function, which also sends the
// pushes; the private key never leaves the server.

export function pushSupported() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - base64.length % 4) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

// 'unsupported' | 'denied' | 'on' | 'off'
export async function getPushState() {
  // Never throw: a push quirk must not break the chat screen.
  try {
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
  } catch {
    return 'unsupported';
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    return subscription ? 'on' : 'off';
  } catch {
    // The APIs exist but reading the current subscription failed (seen on
    // iOS): still offer Turn on and let enabling surface any real error.
    return 'off';
  }
}

export async function enablePushNotifications() {
  if (!pushSupported()) {
    throw new Error('Notifications need Gymus added to your home screen.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.functions.invoke('gymus-push', {
    body: { action: 'public-key' },
  });
  if (error || !data?.publicKey) {
    throw new Error('Could not reach the notification server.');
  }
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(data.publicKey),
  });
  const json = subscription.toJSON();
  const { error: saveError } = await supabase.from('gymus_push_subscriptions').upsert({
    endpoint: json.endpoint,
    user_id: user.id,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
  }, { onConflict: 'endpoint' });
  if (saveError) {
    await subscription.unsubscribe().catch(() => {});
    throw new Error(readableError(saveError, 'Could not save this device for notifications.'));
  }
  return 'on';
}

export async function disablePushNotifications() {
  if (!pushSupported()) return 'unsupported';
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    const supabase = await getClient();
    if (supabase) {
      await supabase.from('gymus_push_subscriptions')
        .delete().eq('endpoint', subscription.endpoint);
    }
    await subscription.unsubscribe().catch(() => {});
  }
  return 'off';
}

// ── Weekly leaderboard (opt-in) ──────────────────────────────────────────────
// Only users who explicitly joined on the Leaderboard screen publish a row:
// display name + this week's total training minutes + workout count. Nothing
// else leaves the device. Joining is remembered per device/account so stats
// can auto-update after each workout; leaving deletes every published row.

const LEADERBOARD_JOINED_KEY = 'gymus-leaderboard-joined';

// Monday of the week containing `date`, as a local YYYY-MM-DD string.
export function weekStartDate(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Same hygiene as analytics.js: trust the recorded duration when plausible
// (max 4 h), otherwise rebuild it from set/rest timings.
function leaderboardSessionMinutes(log) {
  const d = log?.totalDuration;
  if (d != null && d >= 0 && d <= 240) return d;
  let ms = 0;
  if (log?.warmupMs > 0 && log.warmupMs <= 15 * 60 * 1000) ms += log.warmupMs;
  for (const el of (log?.exerciseLogs || [])) {
    for (const s of (el.sets || [])) {
      if (s.setDurationMs > 0 && s.setDurationMs <= 10 * 60 * 1000) ms += s.setDurationMs;
      if (s.restDurationMs > 0 && s.restDurationMs <= 15 * 60 * 1000) ms += s.restDurationMs;
    }
  }
  return ms ? Math.round(ms / 60000) : 0;
}

// Pure weekly aggregate, unit-tested in Node. Counts finished sessions that
// started in the current (Monday-start) week.
export function weeklyTrainingStats(logs = [], now = new Date()) {
  const weekStart = weekStartDate(now);
  const start = new Date(weekStart + 'T00:00:00');
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  let minutes = 0;
  let workouts = 0;
  for (const log of logs || []) {
    if (!log?.endedAt && log?.totalDuration == null) continue;
    const started = new Date(log.startedAt);
    if (Number.isNaN(started.getTime()) || started < start || started >= end) continue;
    minutes += leaderboardSessionMinutes(log);
    workouts += 1;
  }
  return { weekStart, minutes: Math.min(minutes, 10080), workouts: Math.min(workouts, 50) };
}

export function readLeaderboardJoined() {
  try {
    const raw = storage()?.getItem(LEADERBOARD_JOINED_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export function markLeaderboardJoined(userId, displayName) {
  try {
    storage()?.setItem(LEADERBOARD_JOINED_KEY, JSON.stringify({ userId, displayName }));
  } catch { /* private mode etc. */ }
}

export function clearLeaderboardJoined() {
  try { storage()?.removeItem(LEADERBOARD_JOINED_KEY); } catch { /* ignore */ }
}

function leaderboardError(err, fallback) {
  const msg = err?.message || '';
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /gymus_leaderboard/.test(msg)) {
    return 'The leaderboard is not set up on the server yet.';
  }
  return readableError(err, fallback);
}

export async function getLeaderboard(weekStart = weekStartDate()) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_leaderboard')
    .select('user_id, display_name, minutes, workouts, updated_at')
    .eq('week_start', weekStart)
    .order('minutes', { ascending: false })
    .order('workouts', { ascending: false })
    .limit(50);
  if (error) throw new Error(leaderboardError(error, 'Could not load the leaderboard.'));
  const rows = data || [];
  return { rows, userId: user.id, joined: rows.some(r => r.user_id === user.id) };
}

export async function publishLeaderboardRow({ displayName, weekStart, minutes, workouts }) {
  const name = String(displayName ?? '').trim().slice(0, 40);
  if (!name) throw new Error('Add your name so friends know who is who.');
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_leaderboard').upsert({
    user_id: user.id,
    week_start: weekStart || weekStartDate(),
    display_name: name,
    minutes: Math.max(0, Math.min(10080, Math.round(minutes || 0))),
    workouts: Math.max(0, Math.min(50, Math.round(workouts || 0))),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,week_start' });
  if (error) throw new Error(leaderboardError(error, 'Could not update the leaderboard.'));
  markLeaderboardJoined(user.id, name);
  return { userId: user.id, displayName: name };
}

export async function leaveLeaderboard() {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_leaderboard')
    .delete().eq('user_id', user.id);
  if (error) throw new Error(leaderboardError(error, 'Could not leave the leaderboard.'));
  clearLeaderboardJoined();
}

// Auto-update after a workout / on startup, only for users who joined.
// Never throws into the training flow; returns whether it published.
export async function publishLeaderboardStatsIfJoined() {
  try {
    const joined = readLeaderboardJoined();
    if (!joined?.userId || !isSyncConfigured() || !hasStoredSyncSession()) return false;
    const session = await getSyncSession();
    if (!session || session.user.id !== joined.userId) return false;
    const { getAllLogs } = await loadDb();
    const stats = weeklyTrainingStats(await getAllLogs());
    await publishLeaderboardRow({ displayName: joined.displayName, ...stats });
    return true;
  } catch {
    return false;
  }
}


// ── Chat reactions ───────────────────────────────────────────────────────────
export const CHAT_REACTIONS = ['🔥', '💪', '👏'];

export async function listChatReactions(messageIds = []) {
  if (!messageIds.length) return [];
  const supabase = await getClient();
  if (!supabase) return [];
  await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_chat_reactions')
    .select('message_id, user_id, emoji')
    .in('message_id', messageIds.slice(0, 100));
  if (error) return []; // reactions are decoration; never break chat
  return data || [];
}

export async function toggleChatReaction(messageId, emoji, active) {
  if (!CHAT_REACTIONS.includes(emoji)) throw new Error('Unknown reaction.');
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const query = active
    ? supabase.from('gymus_chat_reactions').delete()
        .eq('message_id', messageId).eq('user_id', user.id).eq('emoji', emoji)
    : supabase.from('gymus_chat_reactions')
        .insert({ message_id: messageId, user_id: user.id, emoji });
  const { error } = await query;
  if (error) throw new Error(readableError(error, 'Could not save your reaction.'));
}

export async function subscribeChatReactions(onChange) {
  const supabase = await getClient();
  if (!supabase) return () => {};
  await requireSessionUser(supabase);
  const channel = supabase
    .channel('gymus-reactions-' + Math.random().toString(36).slice(2))
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'gymus_chat_reactions' },
      () => onChange?.())
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

// ── Training reminders (server sends the push at the chosen local time) ─────
export async function getReminderPrefs() {
  const supabase = await getClient();
  if (!supabase) return null;
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_reminder_prefs')
    .select('enabled, hour, minute, days, timezone')
    .eq('user_id', user.id).maybeSingle();
  if (error) return null;
  return data || { enabled: false, hour: 8, minute: 0, days: [1, 2, 4, 5], timezone: 'Europe/Berlin' };
}

export async function saveReminderPrefs(prefs) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const days = [...new Set((prefs.days || []).map(Number).filter(d => d >= 0 && d <= 6))];
  const { error } = await supabase.from('gymus_reminder_prefs').upsert({
    user_id: user.id,
    enabled: Boolean(prefs.enabled),
    hour: 8, // reminders always land at 08:00 local; only the days are chosen
    minute: 0,
    days: days.length ? days : [1, 2, 4, 5],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin',
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  if (error) throw new Error(readableError(error, 'Could not save the reminder.'));
}

// Tell friends (who turned notifications on) that a workout just finished.
// Only leaderboard members trigger this: joining already consented to sharing
// name + weekly training time, and the server re-checks the row.
export async function notifyWorkoutFinished(minutes) {
  try {
    if (!readLeaderboardJoined() || !isSyncConfigured() || !hasStoredSyncSession()) return;
    const supabase = await getClient();
    if (!supabase) return;
    await supabase.functions.invoke('gymus-push', {
      body: { action: 'workout', minutes: Math.max(0, Math.round(minutes || 0)) },
    });
  } catch { /* best effort */ }
}

// ── Shared programmes ────────────────────────────────────────────────────────
export function validateSharedProgram(payload) {
  const sessions = payload?.sessions;
  if (!Array.isArray(sessions) || !sessions.length || sessions.length > 14) return null;
  const clean = [];
  for (const session of sessions) {
    const name = String(session?.name ?? '').trim().slice(0, 80);
    const exercises = (session?.exercises || []).slice(0, 30).map(ex => ({
      name: String(ex?.name ?? '').trim().slice(0, 80),
      defaultSets: Math.max(1, Math.min(20, Number(ex?.defaultSets) || 3)),
    })).filter(ex => ex.name);
    if (!name || !exercises.length) return null;
    clean.push({ name, exercises });
  }
  return { sessions: clean };
}

export async function listSharedPrograms() {
  const supabase = await getClient();
  if (!supabase) return { rows: [], userId: null };
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_shared_programs')
    .select('id, user_id, display_name, name, payload, created_at')
    .order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(readableError(error, 'Could not load shared programmes.'));
  return { rows: data || [], userId: user.id };
}

export async function shareProgram({ displayName, name, payload }) {
  const clean = validateSharedProgram(payload);
  if (!clean) throw new Error('This programme cannot be shared as it is.');
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_shared_programs').insert({
    user_id: user.id,
    display_name: String(displayName || 'Someone').trim().slice(0, 40) || 'Someone',
    name: String(name || 'Programme').trim().slice(0, 80) || 'Programme',
    payload: clean,
  });
  if (error) throw new Error(readableError(error, 'Could not share the programme.'));
}

export async function deleteSharedProgram(id) {
  const supabase = await getClient();
  if (!supabase) return;
  await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_shared_programs').delete().eq('id', id);
  if (error) throw new Error(readableError(error, 'Could not remove the shared programme.'));
}

// ── Pure helpers: streak, PRs, weekly challenge (unit-tested) ───────────────
// Consecutive Monday-weeks with at least `target` finished workouts. The
// current week counts once it reaches the target, and does not break the
// streak while it is still in progress.
export function trainingStreakWeeks(logs = [], now = new Date(), target = 3) {
  const counts = new Map();
  for (const log of logs || []) {
    if (!log?.endedAt && log?.totalDuration == null) continue;
    const started = new Date(log.startedAt);
    if (Number.isNaN(started.getTime())) continue;
    const key = weekStartDate(started);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let streak = 0;
  const cursor = new Date(weekStartDate(now) + 'T00:00:00');
  if ((counts.get(weekStartDate(cursor)) || 0) >= target) streak += 1;
  cursor.setDate(cursor.getDate() - 7);
  while ((counts.get(weekStartDate(cursor)) || 0) >= target) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 7);
  }
  return streak;
}

// Exercises whose heaviest set in `log` beats every earlier log (same
// exercise id). Bodyweight-only work (weight 0) never counts as a PR.
export function detectPRs(log, previousLogs = []) {
  const bestBefore = new Map();
  for (const prev of previousLogs || []) {
    if (prev === log || (log?.id && prev?.id === log.id)) continue;
    for (const el of (prev?.exerciseLogs || [])) {
      for (const set of (el.sets || [])) {
        if (set.skipped || !(set.weight > 0)) continue;
        if (set.weight > (bestBefore.get(el.exerciseId) || 0)) {
          bestBefore.set(el.exerciseId, set.weight);
        }
      }
    }
  }
  const prs = [];
  for (const el of (log?.exerciseLogs || [])) {
    const heaviest = Math.max(0, ...(el.sets || [])
      .filter(s => !s.skipped && s.weight > 0).map(s => s.weight));
    const before = bestBefore.get(el.exerciseId) || 0;
    if (heaviest > 0 && before > 0 && heaviest > before) {
      prs.push({ exerciseId: el.exerciseId, name: el.exerciseName || 'Exercise', weight: heaviest, previous: before });
    }
  }
  return prs;
}

// Group goal for the week: three hours per leaderboard participant.
export function weeklyChallenge(rows = []) {
  const participants = rows.length;
  const minutes = rows.reduce((sum, r) => sum + (r.minutes || 0), 0);
  const goal = participants * 180;
  return {
    participants, minutes, goal,
    percent: goal ? Math.min(100, Math.round(minutes / goal * 100)) : 0,
    done: goal > 0 && minutes >= goal,
  };
}


// ── Snapshot access (lazy db.js) ─────────────────────────────────────────────
let dbPromise = null;
function loadDb() {
  if (!dbPromise) dbPromise = import('./db.js');
  return dbPromise;
}

export async function collectSnapshot() {
  const { collectSnapshot: collect } = await loadDb();
  return collect();
}

export async function applySnapshot(snapshot) {
  const { applySnapshot: apply, isValidSnapshot } = await loadDb();
  if (!isValidSnapshot(snapshot)) throw new Error('The cloud copy is not a valid Gymus snapshot.');
  return apply(snapshot);
}

// ── Sync ─────────────────────────────────────────────────────────────────────
// Returns a status object; never throws for expected failures:
//   { status: 'not-configured' | 'signed-out' | 'skipped-active-session' |
//             'in-sync' | 'pushed' | 'pulled' | 'conflict' | 'error',
//     revision?, syncedAt?, applied?, message? }
// `applied: true` means local data was replaced — callers should reload.
export async function syncNow({ force = null, auto = false } = {}) {
  if (!isSyncConfigured()) return { status: 'not-configured' };

  try {
    const supabase = await getClient();
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const session = sessionData.session;
    if (!session) return { status: 'signed-out' };
    const userId = session.user.id;

    const snapshot = await collectSnapshot();
    const localHash = await hashSnapshot(snapshot);
    const hasLocalData = (snapshot.programs?.length > 0) || (snapshot.sessionLogs?.length > 0);
    const sessionActive = snapshot.appState?.[0]?.activeSessionLog != null;

    // Never auto-push a half-finished session, and never pull over one.
    if (sessionActive && (auto || force === 'pull')) {
      return { status: 'skipped-active-session', message: 'Finish the current session first, then sync.' };
    }

    const { data: remote, error: fetchError } = await supabase
      .from(SYNC_TABLE)
      .select('data, revision, updated_at, device_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (fetchError) throw fetchError;

    const meta = readSyncMeta();
    const ownMeta = meta && meta.userId === userId ? meta : null;
    const remoteHash = remote ? await hashSnapshot(remote.data) : null;

    let action = force === 'push' ? 'push'
      : force === 'pull' ? (remote ? 'pull' : 'first-push')
      : decideSync({
          localHash,
          lastSyncedHash: ownMeta?.hash ?? null,
          remoteHash,
          remoteRevision: remote?.revision ?? null,
          lastSyncedRevision: ownMeta?.revision ?? null,
          hasRemote: Boolean(remote),
          hasLocalData,
        });

    if (action === 'conflict') {
      return {
        status: 'conflict',
        revision: remote?.revision ?? null,
        remoteUpdatedAt: remote?.updated_at ?? null,
        message: 'Both this device and the cloud changed since the last sync.',
      };
    }

    if (action === 'in-sync') {
      const syncedAt = new Date().toISOString();
      writeSyncMeta({ userId, revision: remote.revision, hash: localHash, syncedAt, deviceId: getDeviceId() });
      return { status: 'in-sync', revision: remote.revision, syncedAt };
    }

    if (action === 'pull' || action === 'first-pull') {
      if (sessionActive) {
        return { status: 'skipped-active-session', message: 'Finish the current session first, then sync.' };
      }
      await applySnapshot(remote.data);
      // Hash what actually landed locally, so the next comparison is exact.
      const appliedHash = await hashSnapshot(await collectSnapshot());
      const syncedAt = new Date().toISOString();
      writeSyncMeta({ userId, revision: remote.revision, hash: appliedHash, syncedAt, deviceId: getDeviceId() });
      return { status: 'pulled', revision: remote.revision, syncedAt, applied: true };
    }

    // push / first-push, guarded by the revision we just read so a device
    // that synced in between turns this into a conflict, not an overwrite.
    const now = new Date().toISOString();
    const deviceId = getDeviceId();
    let newRevision;

    if (!remote) {
      newRevision = 1;
      const { error } = await supabase.from(SYNC_TABLE).insert({
        user_id: userId, data: snapshot, revision: newRevision, updated_at: now, device_id: deviceId,
      });
      if (error) {
        // Unique violation: another device created the row first.
        if (error.code === '23505') return { status: 'conflict', message: 'The cloud copy changed. Sync again to review.' };
        throw error;
      }
    } else {
      newRevision = remote.revision + 1;
      const { data: updated, error } = await supabase
        .from(SYNC_TABLE)
        .update({ data: snapshot, revision: newRevision, updated_at: now, device_id: deviceId })
        .eq('user_id', userId)
        .eq('revision', remote.revision)
        .select('revision')
        .maybeSingle();
      if (error) throw error;
      if (!updated) return { status: 'conflict', message: 'The cloud copy changed. Sync again to review.' };
    }

    writeSyncMeta({ userId, revision: newRevision, hash: localHash, syncedAt: now, deviceId });
    return { status: 'pushed', revision: newRevision, syncedAt: now };
  } catch (err) {
    return { status: 'error', message: readableError(err, 'Sync failed.') };
  }
}


// ── Events + RSVP ────────────────────────────────────────────────────────────
export async function listEvents() {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [{ data: events, error }, { data: adminRow }] = await Promise.all([
    supabase.from('gymus_events')
      .select('id, creator_id, creator_name, title, place, starts_at, created_at')
      .gte('starts_at', since).order('starts_at', { ascending: true }).limit(50),
    supabase.from('gymus_admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  if (error) throw new Error(readableError(error, 'Could not load events.'));
  const ids = (events ?? []).map(e => e.id);
  let rsvps = [];
  if (ids.length) {
    const { data, error: rsvpError } = await supabase.from('gymus_event_rsvps')
      .select('event_id, user_id, display_name, status').in('event_id', ids);
    if (rsvpError) throw new Error(readableError(rsvpError, 'Could not load votes.'));
    rsvps = data ?? [];
  }
  return { events: events ?? [], rsvps, userId: user.id, isAdmin: Boolean(adminRow) };
}

export async function createEvent({ displayName, title, place, startsAt }) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_events').insert({
    creator_id: user.id,
    creator_name: String(displayName || 'Someone').trim().slice(0, 40) || 'Someone',
    title: String(title || '').trim().slice(0, 120),
    place: String(place || '').trim().slice(0, 120),
    starts_at: startsAt,
  }).select('id').single();
  if (error) throw new Error(readableError(error, 'Could not create the event.'));
  // Best-effort push to everyone else; never block event creation on it.
  supabase.functions.invoke('gymus-push', {
    body: { action: 'event', eventId: data.id },
  }).catch(() => {});
}

export async function deleteEvent(id) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_events').delete().eq('id', id);
  if (error) throw new Error(readableError(error, 'Could not delete the event.'));
}

export async function setEventRsvp({ eventId, displayName, status }) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_event_rsvps').upsert({
    event_id: eventId,
    user_id: user.id,
    display_name: String(displayName || 'Someone').trim().slice(0, 40) || 'Someone',
    status,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(readableError(error, 'Could not save your vote.'));
}

// ── Shared run summaries ─────────────────────────────────────────────────────
// Opt-in per run, summary only: display name, date, distance, duration. The
// route and start point stay in IndexedDB and are never sent. Unsharing
// deletes the row. Table: supabase/runs.sql (run once in the SQL Editor);
// until it exists, sharing reports that plainly and runs stay private.

function sharedRunError(err, fallback) {
  const msg = err?.message || '';
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /gymus_shared_runs/.test(msg)) {
    return 'Run sharing is not set up on the server yet (supabase/runs.sql). Your run stays private on this phone.';
  }
  return readableError(err, fallback);
}

export async function listSharedRuns() {
  const supabase = await getClient();
  if (!supabase) return [];
  await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_shared_runs')
    .select('id, user_id, display_name, started_at, distance_m, duration_s, created_at')
    .order('started_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(sharedRunError(error, 'Could not load shared runs.'));
  return (data || []).map(r => ({
    id: r.id, userId: r.user_id, displayName: r.display_name,
    startedAt: r.started_at, distanceM: r.distance_m, durationS: r.duration_s,
    createdAt: r.created_at,
  }));
}

export async function shareRunSummary({ displayName, startedAt, distanceM, durationS }) {
  const name = String(displayName ?? '').trim().slice(0, 40);
  if (!name) throw new Error('Add your name so friends know who ran.');
  const when = new Date(startedAt);
  if (Number.isNaN(when.getTime())) throw new Error('Bad run date.');
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { data, error } = await supabase.from('gymus_shared_runs').insert({
    user_id: user.id,
    display_name: name,
    started_at: when.toISOString(),
    distance_m: Math.max(1, Math.min(500000, Math.round(distanceM || 0))),
    duration_s: Math.max(1, Math.min(86400, Math.round(durationS || 0))),
  }).select('id').single();
  if (error) throw new Error(sharedRunError(error, 'Could not share the run.'));
  return { id: data.id };
}

export async function unshareRunSummary(id) {
  const supabase = await getClient();
  if (!supabase) throw new Error('Cloud sync is not configured in this build.');
  const user = await requireSessionUser(supabase);
  const { error } = await supabase.from('gymus_shared_runs')
    .delete().eq('id', id).eq('user_id', user.id);
  if (error) throw new Error(sharedRunError(error, 'Could not unshare the run.'));
}

// ── Pomodoro end push ────────────────────────────────────────────────────────
// The phone suspends the app in the background, so the end-of-phase
// notification is scheduled on the server: pg_cron asks gymus-push every
// minute for due timers and it pushes to the user's subscribed devices.
export async function schedulePomodoroPush({ phase, endAt, subject }) {
  try {
    const supabase = await getClient();
    if (!supabase) return;
    await supabase.functions.invoke('gymus-push', {
      body: { action: 'schedule-pomodoro', phase, endAt, subject },
    });
  } catch { /* local notification still fires if the app is open */ }
}

export async function cancelPomodoroPush() {
  try {
    const supabase = await getClient();
    if (!supabase) return;
    await supabase.functions.invoke('gymus-push', {
      body: { action: 'cancel-pomodoro' },
    });
  } catch { /* ignore */ }
}
