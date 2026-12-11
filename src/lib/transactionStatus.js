// ═══════════════════════════════════════════════════════════════════════════════
// TRANSACTION STATUSES (CR-03, CR-01)
// The four core statuses and the one-time retirement of "recorded".
// ═══════════════════════════════════════════════════════════════════════════════

// The four core statuses, in display order. They can never be deleted from Settings (CR-09).
export const CORE_TX_STATUSES = ["Scheduled", "Deposited", "Collected", "Cancelled"];

export const sameStatus = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
export const isLegacyRecordedStatus = (status) => sameStatus(status, "recorded");
export const hasNoStatus = (tx) => !String(tx?.status ?? "").trim();
export const todayIso = () => new Date().toISOString().slice(0, 10);
const dateOnlyIso = (value) => (value ? String(value).slice(0, 10) : "");

// Settings list: core statuses first (keeping the user's own spelling), then any custom ones.
// "recorded" is dropped.
export function migrateTransactionStatusList(list) {
  const current = (Array.isArray(list) ? list : []).filter((s) => !isLegacyRecordedStatus(s) && String(s ?? "").trim());
  const core = CORE_TX_STATUSES.map((name) => current.find((s) => sameStatus(s, name)) || name);
  const custom = current.filter((s) => !CORE_TX_STATUSES.some((name) => sameStatus(s, name)));
  return [...core, ...custom];
}

// The user's spelling of a core status in the settings list (e.g. "scheduled" or "Scheduled").
export const statusValueFor = (statuses, coreName) =>
  (Array.isArray(statuses) ? statuses : []).find((s) => sameStatus(s, coreName)) || coreName;

// A "recorded" transaction becomes Collected. Missing collection date → transaction date;
// missing deposit date → same date (the Mark as Collected rule).
export function migrateRecordedTransaction(tx, collectedLabel = "Collected") {
  if (!isLegacyRecordedStatus(tx?.status)) return tx;
  const collectedAt = dateOnlyIso(tx.collectedAt || tx.collected_at || tx.date || tx.created_at) || todayIso();
  const depositedAt = dateOnlyIso(tx.depositedAt || tx.deposited_at) || collectedAt;
  return {
    ...tx,
    status: collectedLabel,
    collectedAt, collected_at: collectedAt,
    depositedAt, deposited_at: depositedAt,
  };
}

/**
 * Runs the whole CR-03 migration on a settings status list and its transactions.
 * Safe to run on every load: the second run changes nothing.
 * A transaction with no status used to get the first status of the OLD list (normally
 * "recorded"); that meaning is kept before the list changes.
 */
export function migrateTransactionStatuses(statusList, transactions) {
  const oldFirstStatus = (Array.isArray(statusList) && statusList[0]) || "recorded";
  const list = migrateTransactionStatusList(statusList);
  const collectedLabel = statusValueFor(list, "Collected");
  const txs = (transactions || []).map((tx) => {
    const withStatus = hasNoStatus(tx) ? { ...tx, status: oldFirstStatus } : tx;
    return migrateRecordedTransaction(withStatus, collectedLabel);
  });
  return { list, transactions: txs };
}

// True when stored data still needs the migration (used to take a backup first).
export function needsTransactionStatusMigration(data) {
  const statuses = data?.settings?.transactionStatuses;
  if (Array.isArray(statuses)) {
    const migratedList = migrateTransactionStatusList(statuses);
    if (migratedList.length !== statuses.length || migratedList.some((s, i) => s !== statuses[i])) return true;
  }
  const txs = data?.transactions || data?.dividends || [];
  return txs.some((tx) => isLegacyRecordedStatus(tx?.status) || hasNoStatus(tx));
}

// CR-01: "realized" income = status exactly Deposited or Collected (any case). Same rule as
// the annual realized income card.
export const realizedIncomeStatus = (tx) => {
  const normalized = String(tx?.status || "").trim().toLowerCase();
  if (normalized === "collected") return "collected";
  if (normalized === "deposited") return "deposited";
  return null;
};
export const isRealizedIncomeTransaction = (tx) => tx?.type === "income" && Boolean(realizedIncomeStatus(tx));
