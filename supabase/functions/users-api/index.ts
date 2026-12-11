// ═══════════════════════════════════════════════════════════════════════════════
// users-api Edge Function (CR-16)
//
// Every read/write on public.users goes through here once the app runs with
// VITE_USERS_API_MODE=edge. The function:
//   1. verifies the caller's Google access token with Google, and that it was issued
//      to the Investaty OAuth client (so a token from another app is refused),
//   2. reads the caller's role from public.users,
//   3. checks the action against the permissions table (../_shared/permissions.ts),
//   4. only then reads/writes the table with the service role key.
//
// Secrets it needs (set with `supabase secrets set`, see the security report):
//   GOOGLE_CLIENT_ID, OWNER_EMAIL, ALLOWED_ORIGINS (comma separated, optional)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// ═══════════════════════════════════════════════════════════════════════════════
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  LOCKED_STATUSES,
  canManageUsers,
  getRolePermissions,
  normalizeRole,
} from "../_shared/permissions.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const OWNER_EMAIL = (Deno.env.get("OWNER_EMAIL") ?? "").trim().toLowerCase();
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const USER_COLUMNS = "email, role, status, full_name, last_login";
const SETTABLE_STATUSES = ["active", "blocked"];

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin = !ALLOWED_ORIGINS.length
    ? "*"
    : origin && ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-google-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

// Verifies the Google access token and returns the caller's verified email.
async function verifyGoogleToken(token: string): Promise<string> {
  if (!token) throw new HttpError(401, "Missing Google token.");
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (!res.ok) throw new HttpError(401, "Invalid or expired Google token.");
  const info = await res.json();
  const issuedToUs = info?.aud === GOOGLE_CLIENT_ID || info?.azp === GOOGLE_CLIENT_ID;
  if (!GOOGLE_CLIENT_ID || !issuedToUs) throw new HttpError(401, "Google token was not issued to this app.");
  const verified = info?.email_verified === true || info?.email_verified === "true";
  const email = String(info?.email ?? "").trim().toLowerCase();
  if (!email || !verified) throw new HttpError(401, "Google account email is not verified.");
  return email;
}

type UserRow = { email: string; role: string; status: string; full_name: string | null; last_login: string | null };

async function getUserRow(email: string): Promise<UserRow | null> {
  const { data, error } = await admin.from("users").select(USER_COLUMNS).eq("email", email).maybeSingle();
  if (error) throw new HttpError(500, "Unable to read users.");
  return data as UserRow | null;
}

const isOwnerEmail = (email: string) => Boolean(OWNER_EMAIL) && email === OWNER_EMAIL;
const isOwnerRow = (row: UserRow) => isOwnerEmail(String(row.email).toLowerCase()) || normalizeRole(row.role) === "Owner";
const statusOf = (row: UserRow | null) => String(row?.status ?? "active").toLowerCase();

function callerRole(email: string, row: UserRow | null): string {
  if (isOwnerEmail(email)) return "Owner";
  return normalizeRole(row?.role ?? "Member");
}

function assertCallerActive(email: string, row: UserRow | null) {
  if (isOwnerEmail(email)) return;
  if (!row) throw new HttpError(403, "Account not found.");
  if (LOCKED_STATUSES.includes(statusOf(row))) throw new HttpError(403, "Account is locked.");
}

// ─── actions ─────────────────────────────────────────────────────────────────

async function gatekeeper(email: string, body: Record<string, unknown>) {
  const now = new Date().toISOString();
  const fullName = String(body.fullName ?? "").trim().slice(0, 200) || email.split("@")[0];
  const existing = await getUserRow(email);

  if (!existing) {
    const { error } = await admin.from("users").insert({
      full_name: fullName,
      email,
      role: isOwnerEmail(email) ? "Owner" : "Member",
      status: "active",
      last_login: now,
    });
    if (error) throw new HttpError(500, "Unable to create user.");
    return { ok: true, locked: false, status: "active" };
  }

  const status = statusOf(existing);
  if (!isOwnerEmail(email) && LOCKED_STATUSES.includes(status)) {
    return { ok: true, locked: true, status };
  }

  const { error } = await admin.from("users")
    .update({ full_name: fullName || existing.full_name, last_login: now })
    .eq("email", email);
  if (error) throw new HttpError(500, "Unable to update user.");
  return { ok: true, locked: false, status };
}

async function list(email: string) {
  const me = await getUserRow(email);
  const locked = !isOwnerEmail(email) && (!me || LOCKED_STATUSES.includes(statusOf(me)));
  // A locked or deleted caller still gets their own row (or nothing), so the app can see
  // the new status and sign them out. Only active managers see the whole list.
  if (locked || !canManageUsers(callerRole(email, me))) {
    return { ok: true, users: me ? [me] : [] };
  }
  const { data, error } = await admin.from("users").select(USER_COLUMNS).order("email", { ascending: true });
  if (error) throw new HttpError(500, "Unable to read users.");
  return { ok: true, users: data ?? [] };
}

async function update(email: string, body: Record<string, unknown>) {
  const me = await getUserRow(email);
  assertCallerActive(email, me);
  const perms = getRolePermissions(callerRole(email, me));

  const targetEmail = String(body.email ?? "").trim().toLowerCase();
  const changes = (body.changes ?? {}) as Record<string, unknown>;
  const target = targetEmail ? await getUserRow(targetEmail) : null;
  if (!target) throw new HttpError(404, "User not found.");
  if (isOwnerRow(target)) throw new HttpError(403, "The owner account is protected.");
  // CR-16 part 4: a deleted user can only come back through "restore" (Owner only).
  if (statusOf(target) === "deleted") throw new HttpError(403, "This user is deleted. Only the owner can restore them.");

  const patch: Record<string, string> = {};

  if (changes.role !== undefined) {
    const role = normalizeRole(changes.role);
    if (!perms.assignableRoles.includes(role)) throw new HttpError(403, "Not allowed to assign this role.");
    patch.role = role;
  }

  if (changes.status !== undefined) {
    const status = String(changes.status).trim().toLowerCase();
    if (!SETTABLE_STATUSES.includes(status)) throw new HttpError(400, "Unsupported status.");
    const currentlyBlocked = statusOf(target) === "blocked";
    if (status === "active" && currentlyBlocked && !perms.unblock) throw new HttpError(403, "Not allowed to unblock.");
    if (status === "blocked" && !perms.block) throw new HttpError(403, "Not allowed to block.");
    if (status === "active" && !currentlyBlocked && !perms.unblock && !perms.block) throw new HttpError(403, "Not allowed.");
    patch.status = status;
  }

  if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to change.");
  const { error } = await admin.from("users").update(patch).eq("email", targetEmail);
  if (error) throw new HttpError(500, "Unable to update user.");
  return { ok: true };
}

async function remove(email: string, body: Record<string, unknown>) {
  const me = await getUserRow(email);
  assertCallerActive(email, me);
  if (!getRolePermissions(callerRole(email, me)).deleteUser) throw new HttpError(403, "Not allowed to delete users.");

  const targetEmail = String(body.email ?? "").trim().toLowerCase();
  const target = targetEmail ? await getUserRow(targetEmail) : null;
  if (!target) throw new HttpError(404, "User not found.");
  if (isOwnerRow(target)) throw new HttpError(403, "The owner account is protected.");

  // CR-16 part 4: keep the row and mark it deleted, so the gatekeeper refuses this account
  // instead of signing it up again as a new Member.
  const { error } = await admin.from("users").update({ status: "deleted" }).eq("email", targetEmail);
  if (error) throw new HttpError(500, "Unable to delete user.");
  return { ok: true };
}

// CR-16 part 4: the Owner brings a deleted user back and chooses their role.
async function restore(email: string, body: Record<string, unknown>) {
  const me = await getUserRow(email);
  assertCallerActive(email, me);
  const perms = getRolePermissions(callerRole(email, me));
  if (!perms.restoreUser) throw new HttpError(403, "Only the owner can restore a deleted user.");

  const targetEmail = String(body.email ?? "").trim().toLowerCase();
  const target = targetEmail ? await getUserRow(targetEmail) : null;
  if (!target) throw new HttpError(404, "User not found.");
  if (isOwnerRow(target)) throw new HttpError(403, "The owner account is protected.");
  if (statusOf(target) !== "deleted") throw new HttpError(400, "This user is not deleted.");

  const role = normalizeRole(body.role);
  if (!body.role || !perms.assignableRoles.includes(role)) throw new HttpError(400, "Choose a valid role for the restored user.");

  const { error } = await admin.from("users").update({ status: "active", role }).eq("email", targetEmail);
  if (error) throw new HttpError(500, "Unable to restore user.");
  return { ok: true };
}

// ─── entry point ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405, origin);

  try {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new HttpError(500, "Function is not configured.");
    const email = await verifyGoogleToken(req.headers.get("x-google-token") ?? "");
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;

    switch (body.action) {
      case "gatekeeper": return json(await gatekeeper(email, body), 200, origin);
      case "list":       return json(await list(email), 200, origin);
      case "update":     return json(await update(email, body), 200, origin);
      case "delete":     return json(await remove(email, body), 200, origin);
      case "restore":    return json(await restore(email, body), 200, origin);
      default:           throw new HttpError(400, "Unknown action.");
    }
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : "Unexpected error.";
    if (!(error instanceof HttpError)) console.error("[users-api]", error);
    return json({ ok: false, error: message }, status, origin);
  }
});
