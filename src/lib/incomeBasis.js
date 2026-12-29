// ═══════════════════════════════════════════════════════════════════════════════
// INCOME BASIS (CR-34)
// The one rule for the year and month an income is counted in. Every year is counted by due
// date, except the years the user picked in Settings, which are counted by deposit date. A
// picked year also takes the income of a later year that was deposited in it.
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

const dueDayOf = (tx) => dayOf(shownDueDate(tx) || tx?.created_at);
// The day the money came in: the deposit date, or the collection date when there is none.
// "" for anything still expected and for the profit of a sale, which the basis never touches.
const depositDayOf = (tx) => (tx?.tradeId || !realizedIncomeStatus(tx)
  ? ""
  : dayOf(tx.depositedAt || tx.deposited_at || tx.collectedAt || tx.collected_at));

// The day an income counts on, once:
// 1. its due year is picked: the deposit date, whatever year that is;
// 2. it was deposited in a picked year before its due year (paid early): the deposit date;
// 3. otherwise the due date. So an income due in a year that is not picked and deposited later
//    stays in its due year.
export function incomeCountDate(tx, depositYears = []) {
  const due = dueDayOf(tx);
  const deposited = depositDayOf(tx);
  if (!deposited) return due;
  const dueYear = yearOfDate(due);
  const depositYear = yearOfDate(deposited);
  const byDeposit = depositYears.includes(dueYear) || (depositYear < dueYear && depositYears.includes(depositYear));
  return byDeposit ? deposited : due;
}
export const incomeCountYear = (tx, depositYears) => yearOfDate(incomeCountDate(tx, depositYears));

// The years a user can pick from: the due years, and the deposit year of an income paid in a
// year before its due year. Newest first.
export const pickableIncomeYears = (incomes) => [...new Set((incomes || [])
  .filter((tx) => !tx?.tradeId)
  .flatMap((tx) => {
    const dueYear = yearOfDate(dueDayOf(tx));
    const depositYear = yearOfDate(depositDayOf(tx));
    return depositYear && depositYear < dueYear ? [dueYear, depositYear] : [dueYear];
  }))]
  .filter(Boolean)
  .sort((a, b) => b - a);

// The due years, outside the years on screen, of the incomes that landed in them. Oldest first.
export function movedDueYears(incomes, shownYears, depositYears) {
  const years = new Set();
  (incomes || []).forEach((tx) => {
    const dueYear = yearOfDate(dueDayOf(tx));
    if (shownYears.includes(dueYear) || !shownYears.includes(incomeCountYear(tx, depositYears))) return;
    if (parseFloat(tx.amount)) years.add(dueYear);
  });
  return [...years].sort((a, b) => a - b);
}
