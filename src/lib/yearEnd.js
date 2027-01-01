// ═══════════════════════════════════════════════════════════════════════════════
// WHAT WAS HELD AT THE END OF A YEAR (CR-37)
// A past year closes on its last day: what was bought or sold after it does not change it.
// The Statistics page and the Excel report both read a year from here.
// ═══════════════════════════════════════════════════════════════════════════════
import { TRADE_KINDS, num, replayInvestmentTrades } from "./trades.js";
import { countsInTotals, isExitMissing } from "./investmentStatus.js";
import { yearOfDate } from "./incomeBasis.js";

const TINY = 1e-9;
const today = (inv) => ({ quantity: num(inv.quantity), cost: num(inv.quantity) * num(inv.purchasePrice) });

/** The buys and sells of each investment: Map(investment id → trades). */
export function tradesByInvestment(trades) {
  const map = new Map();
  (trades || []).forEach((trade) => {
    if (!map.has(trade.investmentId)) map.set(trade.investmentId, []);
    map.get(trade.investmentId).push(trade);
  });
  return map;
}

/**
 * { quantity, cost } of one investment at the end of a year, or null when it is not in it.
 * trades: its own buys and sells. The cash account is never in it.
 */
export function heldAtYearEnd(inv, trades, year, currentYear) {
  if (!inv || inv.isCash || year > currentYear) return null;
  if (year === currentYear) return countsInTotals(inv) ? today(inv) : null;
  const list = trades || [];
  const endYear = yearOfDate(inv.endDate) || currentYear;
  // With no buy recorded, only its start and end dates say when it was held.
  if (!list.some((trade) => trade.kind === TRADE_KINDS.BUY)) {
    const startYear = yearOfDate(inv.startDate || inv.purchaseDate || inv.created_at);
    return startYear && year >= startYear && year <= endYear ? today(inv) : null;
  }
  // Closed with no exit recorded: the day it left is not known, so its end date stands for it.
  if (isExitMissing(inv) && year > endYear) return null;
  const { quantity, cost } = replayInvestmentTrades(list.filter((trade) => String(trade.date || "").slice(0, 10) <= `${year}-12-31`));
  return quantity > TINY ? { quantity, cost } : null;
}

/** The past years an investment was held at the end of. */
export function yearsHeld(inv, trades, currentYear) {
  const started = yearOfDate(inv?.startDate || inv?.purchaseDate || inv?.created_at) || currentYear;
  const first = Math.max(1900, Math.min(...(trades || []).map((trade) => yearOfDate(trade.date) || currentYear), started, currentYear));
  const years = [];
  for (let year = first; year < currentYear; year += 1) if (heldAtYearEnd(inv, trades, year, currentYear)) years.push(year);
  return years;
}

/** The last price recorded up to the end of a year, or null when there is none. */
export function recordedPriceAt(priceHistory, investmentId, year) {
  let best = null;
  (priceHistory || []).forEach((entry) => {
    if (entry.investmentId !== investmentId) return;
    const at = entry.timestamp || entry.created_at;
    const recordedIn = yearOfDate(at);
    const price = Number(entry.currentPrice);
    if (!recordedIn || recordedIn > year || String(entry.currentPrice ?? "").trim() === "" || !Number.isFinite(price)) return;
    const time = new Date(at).getTime() || 0;
    if (!best || time > best.time) best = { time, price };
  });
  return best ? best.price : null;
}
