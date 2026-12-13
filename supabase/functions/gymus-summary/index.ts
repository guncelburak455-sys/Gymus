// gymus-summary — read-only training summary for the owner's assistant.
//
// Auth: a per-user read key in the `x-api-key` header. The app generates the
// key and stores only its SHA-256 hash in public.gymus_read_keys; the hash
// identifies whose summary to return. The legacy GYMUS_READ_KEY function
// secret still works and maps to the (first) admin's row. No Supabase JWT is
// used (deploy with "Verify JWT" OFF); a key grants read access to this
// summary only — there is no write path here.
//
// Data: reads the key owner's row of public.gymus_sync with the service role
// (injected by the platform, never exposed) and returns only recent session
// summaries, not the whole snapshot.

const READ_KEY = (Deno.env.get("GYMUS_READ_KEY") ?? "").trim();
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest);
}

async function keyMatches(providedRaw) {
  const provided = (providedRaw ?? "").trim();
  if (!READ_KEY || !provided) return false;
  const [a, b] = await Promise.all([sha256(provided), sha256(READ_KEY)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256Hex(text) {
  return [...(await sha256(text))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function restGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!res.ok) return null;
  return res.json();
}

// Resolve the presented key to a user id, or null when it matches nobody.
async function resolveKeyOwner(providedRaw) {
  const provided = (providedRaw ?? "").trim();
  if (!provided) return null;
  const hash = await sha256Hex(provided);
  const keyRows = await restGet(
    `gymus_read_keys?select=user_id&key_hash=eq.${hash}&limit=1`,
  );
  if (Array.isArray(keyRows) && keyRows[0]?.user_id) return keyRows[0].user_id;
  if (await keyMatches(provided)) {
    const admins = await restGet("gymus_admins?select=user_id&order=created_at.asc&limit=1");
    if (Array.isArray(admins) && admins[0]?.user_id) return admins[0].user_id;
  }
  return null;
}

function summarizeSession(log, nameById) {
  const exercises = (log.exerciseLogs || [])
    .map((el) => ({
      name: el.exerciseName || el.exerciseId || "Exercise",
      note: el.note || undefined,
      sets: (el.sets || [])
        .filter((s) => !s.skipped)
        .map((s) => ({ weight: s.weight ?? null, reps: s.reps ?? null, rpe: s.rpe ?? null })),
    }))
    .filter((el) => el.sets.length > 0);
  return {
    date: log.startedAt ?? null,
    name: log.sessionName || nameById.get(log.templateId) || "Session",
    cycle: log.cycleNumber ?? null,
    minutes: log.totalDuration ?? null,
    totalSets: exercises.reduce((n, el) => n + el.sets.length, 0),
    evaluation: log.evaluation ?? undefined,
    exercises,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "not configured" }, 500);

  const ownerId = await resolveKeyOwner(req.headers.get("x-api-key") ?? "");
  if (!ownerId) return json({ error: "unauthorized" }, 401);

  const rows = await restGet(
    `gymus_sync?select=data,revision,updated_at&user_id=eq.${ownerId}&limit=1`,
  );
  if (!Array.isArray(rows)) return json({ error: "database read failed" }, 502);
  if (rows.length !== 1) return json({ error: "no synced data for this key yet" }, 404);

  const { data, revision, updated_at } = rows[0];
  const nameById = new Map((data.sessionTemplates || []).map((t) => [t.id, t.name]));
  const cutoff = Date.now() - 28 * 24 * 60 * 60 * 1000;
  const sessions = (data.sessionLogs || [])
    .filter((log) => {
      const t = Date.parse(log.startedAt);
      return Number.isFinite(t) && t >= cutoff;
    })
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, 20)
    .map((log) => summarizeSession(log, nameById));

  const state = (data.appState || [])[0] || {};
  return json({
    revision,
    syncedAt: updated_at,
    program: (data.programs || []).map((p) => p.name),
    templates: (data.sessionTemplates || [])
      .slice()
      .sort((a, b) => (a.sessionIndex ?? 0) - (b.sessionIndex ?? 0))
      .map((t) => t.name),
    currentCycle: state.currentCycleNumber ?? null,
    currentSessionIndex: state.currentSessionIndex ?? null,
    sessionInProgress: state.activeSessionLog != null,
    sessions,
  });
});
