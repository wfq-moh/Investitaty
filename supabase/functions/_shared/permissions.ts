// Server copy of the role permissions table (CR-16).
// It MUST match src/lib/permissions.js, which is what the pages read. If you change one,
// change the other in the same commit.

export type RolePermissions = {
  block: boolean;
  unblock: boolean;
  assignableRoles: string[];
  deleteUser: boolean;
  restoreUser: boolean; // CR-16 part 4: bring a deleted user back (Owner only)
};

export const ROLE_PERMISSIONS: Record<string, RolePermissions> = {
  Owner:      { block: true,  unblock: true,  assignableRoles: ["Supervisor", "Admin", "Member"], deleteUser: true,  restoreUser: true },
  Supervisor: { block: true,  unblock: true,  assignableRoles: ["Admin", "Member"],               deleteUser: false, restoreUser: false },
  Admin:      { block: true,  unblock: false, assignableRoles: [],                                deleteUser: false, restoreUser: false },
  Member:     { block: false, unblock: false, assignableRoles: [],                                deleteUser: false, restoreUser: false },
};

export const LOCKED_STATUSES = ["blocked", "paused", "deleted"];

export function normalizeRole(role: unknown): string {
  const value = String(role ?? "").trim().toLowerCase();
  if (!value) return "Member";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function getRolePermissions(role: unknown): RolePermissions {
  return ROLE_PERMISSIONS[normalizeRole(role)] ?? ROLE_PERMISSIONS.Member;
}

export function canManageUsers(role: unknown): boolean {
  const p = getRolePermissions(role);
  return p.block || p.unblock || p.deleteUser || p.assignableRoles.length > 0;
}
