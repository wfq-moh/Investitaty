// ═══════════════════════════════════════════════════════════════════════════════
// USERS API (CR-16)
// One place for every read/write on the Supabase "users" table.
//
// - legacy mode: talks to the table directly with the anon key, exactly like before.
// - edge mode:   goes through the "users-api" Edge Function. The function verifies the
//                caller's Google access token and role on the server, so nobody can
//                change a role or status from outside the app.
//
// The mode comes from VITE_USERS_API_MODE in .env (see src/lib/config.js).
// ═══════════════════════════════════════════════════════════════════════════════
import { supabase } from "./supabaseClient";
import { USERS_API_MODE } from "./config";

const USER_COLUMNS = "email, role, status, full_name, last_login";

export const usersApiMode = USERS_API_MODE;

async function callEdge(action, googleToken, payload = {}) {
  if (!googleToken) throw new Error("Missing Google token.");
  const { data, error } = await supabase.functions.invoke("users-api", {
    body: { action, ...payload },
    headers: { "x-google-token": googleToken },
  });
  if (error) {
    let message = error.message || "users-api failed";
    try {
      const body = await error.context?.json?.();
      if (body?.error) message = body.error;
    } catch (_) { /* keep the generic message */ }
    throw new Error(message);
  }
  if (!data?.ok) throw new Error(data?.error || "users-api failed");
  return data;
}

/**
 * Login check. Creates the user row on first login, refreshes name + last login.
 * Returns { locked: boolean, status: string }.
 * CR-16 part 5: a new account is always a Member; the Owner is the row whose role is Owner.
 */
export async function gatekeeper({ googleToken, email, fullName }) {
  if (USERS_API_MODE === "edge") {
    const data = await callEdge("gatekeeper", googleToken, { fullName });
    return { locked: Boolean(data.locked), status: String(data.status || "active").toLowerCase() };
  }

  const now = new Date().toISOString();
  const { data: existing, error: readError } = await supabase
    .from("users")
    .select(USER_COLUMNS)
    .eq("email", email)
    .maybeSingle();
  if (readError) throw readError;

  if (!existing) {
    const { error: insertError } = await supabase.from("users").insert({
      full_name: fullName || String(email).split("@")[0],
      email,
      role: "Member",
      status: "active",
      last_login: now,
    });
    if (insertError) throw insertError;
    return { locked: false, status: "active" };
  }

  const status = String(existing.status || "active").toLowerCase();
  const isOwner = String(existing.role || "").trim().toLowerCase() === "owner";
  if (!isOwner && ["blocked", "paused", "deleted"].includes(status)) {
    return { locked: true, status };
  }

  const { error: updateError } = await supabase.from("users").update({
    full_name: fullName || existing.full_name || String(email).split("@")[0],
    last_login: now,
  }).eq("email", email);
  if (updateError) throw updateError;
  return { locked: false, status };
}

/** Returns the user rows the caller may see. */
export async function listUsers({ googleToken }) {
  if (USERS_API_MODE === "edge") {
    const data = await callEdge("list", googleToken);
    return data.users || [];
  }
  const { data, error } = await supabase
    .from("users")
    .select(USER_COLUMNS)
    .order("email", { ascending: true });
  if (error) throw error;
  return data || [];
}

/**
 * Changes a user's role and/or status.
 * legacyPayload is the full row the old code used to write; the Edge Function only
 * accepts { role, status } and checks the permission table on the server.
 */
export async function updateUser({ googleToken, email, changes, legacyPayload }) {
  if (USERS_API_MODE === "edge") {
    await callEdge("update", googleToken, { email, changes });
    return;
  }
  const { error } = await supabase.from("users").update(legacyPayload).eq("email", email);
  if (error) throw error;
}

/**
 * CR-16 part 4: "delete" keeps the row and sets its status to deleted, so the account is
 * refused at login instead of being signed up again as a new Member.
 */
export async function deleteUser({ googleToken, email }) {
  if (USERS_API_MODE === "edge") {
    await callEdge("delete", googleToken, { email });
    return;
  }
  const { error } = await supabase.from("users").update({ status: "deleted" }).eq("email", email);
  if (error) throw error;
}

/** CR-16 part 4: the Owner brings a deleted user back with the role they choose. */
export async function restoreUser({ googleToken, email, role }) {
  if (USERS_API_MODE === "edge") {
    await callEdge("restore", googleToken, { email, role });
    return;
  }
  const { error } = await supabase.from("users").update({ status: "active", role }).eq("email", email);
  if (error) throw error;
}
