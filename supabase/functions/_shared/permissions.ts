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

// CR-16 part 2 (BA decision): a user acts only on users with a strictly lower role, and
// never on their own row. Must match src/lib/permissions.js.
export const ROLE_RANK: Record<string, number> = { Owner: 4, Supervisor: 3, Admin: 2, Member: 1 };
export function roleRank(role: unknown): number {
  return ROLE_RANK[normalizeRole(role)] ?? ROLE_RANK.Member;
}
export function canActOnUser(
  actor: { email: string; role: unknown } | null,
  target: { email: string; role: unknown } | null,
): boolean {
  if (!actor || !target) return false;
  const actorEmail = String(actor.email ?? "").trim().toLowerCase();
  const targetEmail = String(target.email ?? "").trim().toLowerCase();
  if (!actorEmail || actorEmail === targetEmail) return false;
  return roleRank(actor.role) > roleRank(target.role);
}

export function canManageUsers(role: unknown): boolean {
  const p = getRolePermissions(role);
  return p.block || p.unblock || p.deleteUser || p.assignableRoles.length > 0;
}
