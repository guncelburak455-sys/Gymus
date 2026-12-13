// gymus-summary — read-only training summary for the owner's assistant.
//
// Auth: a dedicated API key in the `x-api-key` header, compared in constant
// time against the GYMUS_READ_KEY function secret. No Supabase JWT is used
// (deploy with "Verify JWT" OFF); the key grants read access to this summary
// only — there is no write path here. Revoke by changing the secret.
//
// Data: reads the single row of public.gymus_sync with the service role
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
  if (!(await keyMatches(req.headers.get("x-api-key") ?? ""))) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "not configured" }, 500);

  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/gymus_sync?select=data,revision,updated_at`,
    { headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` } },
  );
  if (!res.ok) return json({ error: "database read failed" }, 502);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length !== 1) {
    return json({ error: "expected exactly one sync row" }, 409);
  }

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
