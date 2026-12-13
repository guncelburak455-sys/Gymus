// sync-config.js — optional Supabase cloud sync configuration.
//
// Cloud sync is OFF unless both values below are filled in. With either one
// empty, Gymus behaves exactly as the local-only app always has: no account,
// no network calls, data never leaves the device.
//
// To enable sync (see README "Optional cloud sync (Supabase)")):
//   1. Create a Supabase project and run supabase/schema.sql in its SQL editor.
//   2. Copy the project URL and the anon / publishable key from
//      Project Settings → API into the two constants below.
//
// The anon/publishable key is safe to commit ONLY because Row Level Security
// is enabled on the sync table (schema.sql): it identifies the project, and
// the policies restrict every user to their own row. NEVER put the
// service-role key here — it bypasses RLS and must stay secret.

export const SUPABASE_URL = 'https://oqzbtduiiadglhdcrxki.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_aPLLImCBVU1hxrJlFuAEJQ_zUx_-c58';
