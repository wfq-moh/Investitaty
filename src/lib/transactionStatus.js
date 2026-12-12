// ═══════════════════════════════════════════════════════════════════════════════
// TRANSACTION STATUSES (CR-03, CR-01)
// The four core statuses and the one-time retirement of "recorded".
// ═══════════════════════════════════════════════════════════════════════════════

// The four core statuses, in display order. They can never be deleted from Settings (CR-09).
export const CORE_TX_STATUSES = ["Scheduled", "Deposited", "Collected", "Cancelled"];

export const sameStatus = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
export const isLegacyRecordedStatus = (status) => sameStatus(status, "recorded");
export const hasNoStatus = (tx) => !String(tx?.status ?? "").trim();
// Today in the device's own time zone (not UTC), as YYYY-MM-DD. toISOString() gives the
// UTC date, which east of UTC is still yesterday for the first hours after midnight.
export const todayIso = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};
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

// A "recorded" transaction becomes Collected (CR-03 AC3, as corrected by the BA):
//   - missing collection date, deposit date present → the deposit date
//     (the collection is never dated before the deposit);
//   - both missing → the transaction date;
//   - missing deposit date → the collection date (the Mark as Collected rule).
// Dates the user already stored are kept as they are.
export function migrateRecordedTransaction(tx, collectedLabel = "Collected") {
  if (!isLegacyRecordedStatus(tx?.status)) return tx;
  const storedDeposit = dateOnlyIso(tx.depositedAt || tx.deposited_at);
  const collectedAt = dateOnlyIso(tx.collectedAt || tx.collected_at)
    || storedDeposit
    || dateOnlyIso(tx.date || tx.created_at)
    || todayIso();
  const depositedAt = storedDeposit || collectedAt;
  return {
    ...tx,
    status: collectedLabel,
    collectedAt, collected_at: collectedAt,
    depositedAt, deposited_at: depositedAt,
  };
}

// A transaction with no status was never counted as realized, so it must not become
// realized just because of the migration (BA decision). Its dates decide:
// collection date → Collected (deposit date = collection date if missing),
// deposit date only → Deposited, neither → Scheduled.
export function migrateNoStatusTransaction(tx, list) {
  if (!hasNoStatus(tx)) return tx;
  const collectedAt = dateOnlyIso(tx.collectedAt || tx.collected_at);
  const depositedAt = dateOnlyIso(tx.depositedAt || tx.deposited_at);
  if (collectedAt) {
    const deposit = depositedAt || collectedAt;
    return {
      ...tx,
      status: statusValueFor(list, "Collected"),
      collectedAt, collected_at: collectedAt,
      depositedAt: deposit, deposited_at: deposit,
    };
  }
  if (depositedAt) return { ...tx, status: statusValueFor(list, "Deposited"), depositedAt, deposited_at: depositedAt };
  return { ...tx, status: statusValueFor(list, "Scheduled") };
}

/**
 * Runs the whole CR-03 migration on a settings status list and its transactions.
 * Safe to run on every load: the second run changes nothing.
 * Returns the new list, the new transactions and a summary of what changed (for the log).
 */
export function migrateTransactionStatuses(statusList, transactions) {
  const list = migrateTransactionStatusList(statusList);
  const collectedLabel = statusValueFor(list, "Collected");
  const summary = { recordedToCollected: 0, noStatusToCollected: 0, noStatusToDeposited: 0, noStatusToScheduled: 0 };
  const txs = (transactions || []).map((tx) => {
    if (hasNoStatus(tx)) {
      const migrated = migrateNoStatusTransaction(tx, list);
      if (sameStatus(migrated.status, "Collected")) summary.noStatusToCollected += 1;
      else if (sameStatus(migrated.status, "Deposited")) summary.noStatusToDeposited += 1;
      else summary.noStatusToScheduled += 1;
      return migrated;
    }
    if (isLegacyRecordedStatus(tx?.status)) summary.recordedToCollected += 1;
    return migrateRecordedTransaction(tx, collectedLabel);
  });
  return { list, transactions: txs, summary };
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
