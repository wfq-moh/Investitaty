// ═══════════════════════════════════════════════════════════════════════════════
// ROLE PERMISSIONS (CR-16): the single place that defines what each role can do.
// Every page reads from here. The users-api Edge Function enforces the same table on
// the server (supabase/functions/_shared/permissions.ts): keep the two in step.
// ═══════════════════════════════════════════════════════════════════════════════

export const ROLES = ["Owner", "Supervisor", "Admin", "Member"];

// restoreUser (CR-16 part 4): bring a deleted user back, choosing their role. Owner only.
export const ROLE_PERMISSIONS = Object.freeze({
  Owner:      Object.freeze({ block: true,  unblock: true,  assignableRoles: Object.freeze(["Supervisor", "Admin", "Member"]), deleteUser: true,  restoreUser: true }),
  Supervisor: Object.freeze({ block: true,  unblock: true,  assignableRoles: Object.freeze(["Admin", "Member"]),               deleteUser: false, restoreUser: false }),
  Admin:      Object.freeze({ block: true,  unblock: false, assignableRoles: Object.freeze([]),                                deleteUser: false, restoreUser: false }),
  Member:     Object.freeze({ block: false, unblock: false, assignableRoles: Object.freeze([]),                                deleteUser: false, restoreUser: false }),
});

// CR-16 part 4: deleting a user keeps the row with this status, so they can't sign up again.
export const DELETED_STATUS = "deleted";
export const isDeletedEntry = (entry) => String(entry?.status || "").trim().toLowerCase() === DELETED_STATUS;

export const normalizeRole = (role) => {
  const value = String(role || "").trim().toLowerCase();
  if (!value) return "Member";
  return value.charAt(0).toUpperCase() + value.slice(1);
};

export function getRolePermissions(role) {
  return ROLE_PERMISSIONS[normalizeRole(role)] || ROLE_PERMISSIONS.Member;
}

// The Users & Permissions page shows for anyone with at least one of these permissions.
export function canManageUsers(role) {
  const perms = getRolePermissions(role);
  return perms.block || perms.unblock || perms.deleteUser || perms.assignableRoles.length > 0;
}

export const isOwnerEntry = (entry, ownerEmail) =>
  normalizeRole(entry?.role) === "Owner" || String(entry?.email || "").toLowerCase() === String(ownerEmail || "").toLowerCase();

// Statuses that lock a user out of the app (the owner is always exempt).
export const LOCKED_STATUSES = ["blocked", "paused", "deleted"];
