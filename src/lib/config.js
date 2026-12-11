// ═══════════════════════════════════════════════════════════════════════════════
// APP CONFIG (CR-16)
// Keys are read from the Vite env files (.env), not from the code.
// CR-16 part 5: there is no owner email setting. The Owner is the one row in the
// Supabase users table whose role is Owner, and only the Prince changes it there.
// All values here are public client values: they end up in the browser bundle anyway.
// Real protection comes from Supabase RLS + the users-api Edge Function, and from
// restricting the Google keys to the app domain (see docs/security/CR-16-security-report.md).
// ═══════════════════════════════════════════════════════════════════════════════

const env = import.meta.env || {};

function readEnv(name) {
  const value = String(env[name] ?? "").trim();
  if (!value) console.error(`[Config] Missing ${name}. Add it to the .env file.`);
  return value;
}

export const GOOGLE_CLIENT_ID = readEnv("VITE_GOOGLE_CLIENT_ID");
export const GOOGLE_API_KEY = readEnv("VITE_GOOGLE_API_KEY");
export const SUPABASE_URL = readEnv("VITE_SUPABASE_URL");
export const SUPABASE_ANON_KEY = readEnv("VITE_SUPABASE_ANON_KEY");

// "legacy": the app talks to the users table directly with the anon key (old behaviour).
// "edge":   the app goes through the users-api Edge Function, which verifies the Google
//           token and the caller's role on the server. Switch to "edge" only after the
//           function is deployed (see the security report).
export const USERS_API_MODE = String(env.VITE_USERS_API_MODE || "legacy").trim().toLowerCase() === "edge" ? "edge" : "legacy";
