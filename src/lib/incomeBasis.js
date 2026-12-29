// ═══════════════════════════════════════════════════════════════════════════════
// INCOME BASIS (CR-34)
// The one rule for the year and month an income is counted in. Every year is counted by due
// date, except the years the user picked in Settings, which are counted by deposit date.
// ═══════════════════════════════════════════════════════════════════════════════
import { realizedIncomeStatus } from "./transactionStatus.js";
import { localDateOf } from "./trades.js";

// A stored day or time → that day (YYYY-MM-DD) in the user's time zone, "" when there is none.
const dayOf = (value) => (value ? localDateOf(value) : "");
export const yearOfDate = (value) => {
  const year = Number(dayOf(value).slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
};

// The due date the user saved. The profit made by a sale (tradeId) has none.
export const storedDueDate = (tx) => (tx?.tradeId ? "" : tx?.dueDate || tx?.due_date || "");
// What the Due Date column shows: the due date, or the old transaction date when there is
// none; for the profit of a sale, the sale date.
export const shownDueDate = (tx) => storedDueDate(tx) || tx?.date || "";

// Settings: the years counted by deposit date, newest first.
export const normalizeDepositYears = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number))]
  .filter((year) => Number.isInteger(year) && year >= 1000 && year <= 9999)
  .sort((a, b) => b - a);

// The day an income counts on. Its due year picks the basis, so it is counted once, whatever
// year it lands in. Only a deposited or collected income moves to its deposit date (the
// collection date when it has none); anything still expected stays on its due date.
export function incomeCountDate(tx, depositYears = []) {
  const due = dayOf(shownDueDate(tx) || tx?.created_at);
  if (tx?.tradeId || !realizedIncomeStatus(tx) || !depositYears.includes(yearOfDate(due))) return due;
  return dayOf(tx.depositedAt || tx.deposited_at || tx.collectedAt || tx.collected_at) || due;
}
export const incomeCountYear = (tx, depositYears) => yearOfDate(incomeCountDate(tx, depositYears));

// The due years a user can pick from (the basis never touches the profit of a sale).
export const incomeDueYears = (incomes) => [...new Set((incomes || [])
  .filter((tx) => !tx?.tradeId)
  .map((tx) => yearOfDate(shownDueDate(tx) || tx?.created_at)))]
  .filter(Boolean)
  .sort((a, b) => b - a);

// The due years, outside the years on screen, of the incomes that landed in them. Oldest first.
export function movedDueYears(incomes, shownYears, depositYears) {
  const years = new Set();
  (incomes || []).forEach((tx) => {
    const dueYear = yearOfDate(shownDueDate(tx) || tx?.created_at);
    if (shownYears.includes(dueYear) || !shownYears.includes(incomeCountYear(tx, depositYears))) return;
    if (parseFloat(tx.amount)) years.add(dueYear);
  });
  return [...years].sort((a, b) => a - b);
}
