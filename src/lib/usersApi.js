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

// ─── CR-24: telling an outage apart from a real answer ───
// An outage is Supabase not answering properly: no network, no answer in time, or a 5xx.
// A real answer (a locked account, a refused or bad token, a 4xx) is not an outage.
const USERS_API_TIMEOUT_MS = 10000;

function outageError(message, cause) {
  const error = new Error(message);
  error.isOutage = true;
  if (cause) error.cause = cause;
  return error;
}

export const isOutageError = (error) => Boolean(error?.isOutage);

function withTimeout(promise, ms = USERS_API_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(outageError(`Supabase did not answer in ${Math.round(ms / 1000)} s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// A failed fetch throws a TypeError before any answer comes back.
async function guarded(run) {
  try {
    return await withTimeout(run());
  } catch (error) {
    if (error?.isOutage || error?.status) throw error;
    if (error instanceof TypeError) throw outageError(error.message, error);
    throw error;
  }
}

// Legacy queries: supabase-js gives status 0 when the request got no answer at all.
function throwIfFailed(result) {
  if (!result?.error) return result;
  const status = Number(result.status) || 0;
  const message = result.error.message || "Supabase request failed";
  const outage = status === 0 || status >= 500 || /failed to fetch|network|timeout/i.test(message);
  const error = outage ? outageError(message, result.error) : Object.assign(new Error(message), { cause: result.error });
  error.status = status;
  throw error;
}

async function callEdge(action, googleToken, payload = {}) {
  if (!googleToken) throw new Error("Missing Google token.");
  const { data, error } = await supabase.functions.invoke("users-api", {
    body: { action, ...payload },
    headers: { "x-google-token": googleToken },
  });
  if (error) {
    let message = error.message || "users-api failed";
    const status = Number(error.context?.status) || 0;
    try {
      const body = await error.context?.json?.();
      if (body?.error) message = body.error;
    } catch (_) { /* keep the generic message */ }
    // CR-24: no answer (FunctionsFetchError), a relay failure or a 5xx is an outage.
    const outage = error.name === "FunctionsFetchError" || error.name === "FunctionsRelayError" || status >= 500;
    throw Object.assign(outage ? outageError(message, error) : new Error(message), { status });
  }
  if (!data?.ok) throw new Error(data?.error || "users-api failed");
  return data;
}

/**
 * Login check. Creates the user row on first login, refreshes name + last login.
 * Returns { locked: boolean, status: string }.
 * CR-16 part 5: a new account is always a Member; the Owner is the row whose role is Owner.
 */
export function gatekeeper(args) {
  return guarded(() => runGatekeeper(args));
}

async function runGatekeeper({ googleToken, email, fullName }) {
  if (USERS_API_MODE === "edge") {
    const data = await callEdge("gatekeeper", googleToken, { fullName });
    return { locked: Boolean(data.locked), status: String(data.status || "active").toLowerCase() };
  }

  const now = new Date().toISOString();
  const readResult = throwIfFailed(await supabase
    .from("users")
    .select(USER_COLUMNS)
    .eq("email", email)
    .maybeSingle());
  const existing = readResult.data;

  if (!existing) {
    throwIfFailed(await supabase.from("users").insert({
      full_name: fullName || String(email).split("@")[0],
      email,
      role: "Member",
      status: "active",
      last_login: now,
    }));
    return { locked: false, status: "active" };
  }

  const status = String(existing.status || "active").toLowerCase();
  const isOwner = String(existing.role || "").trim().toLowerCase() === "owner";
  if (!isOwner && ["blocked", "paused", "deleted"].includes(status)) {
    return { locked: true, status };
  }

  throwIfFailed(await supabase.from("users").update({
    full_name: fullName || existing.full_name || String(email).split("@")[0],
    last_login: now,
  }).eq("email", email));
  return { locked: false, status };
}

/** Returns the user rows the caller may see. */
export function listUsers({ googleToken }) {
  return guarded(async () => {
    if (USERS_API_MODE === "edge") {
      const data = await callEdge("list", googleToken);
      return data.users || [];
    }
    const result = throwIfFailed(await supabase
      .from("users")
      .select(USER_COLUMNS)
      .order("email", { ascending: true }));
    return result.data || [];
  });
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
