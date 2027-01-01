// ═══════════════════════════════════════════════════════════════════════════════
// BUY / SELL / CASH (CR-21)
//
// Trades are stored in db.trades:
//   { id, portfolioId, investmentId, kind:"buy"|"sell"|"deposit"|"withdraw", date,
//     quantity, price, amount, funding:[{source,amount}], opening?, keepPrice?,
//     costOfSold?, realized?, soldAll?, linkedSaleId?, exit?, planId?, created_at }
//   - buy / sell      : on a normal investment
//   - deposit/withdraw: on the portfolio's cash investment
//   - a withdrawal with linkedSaleId (CR-35) was made with that sale and follows it
//   - a sale with exit (CR-36) recorded the exit of a closed investment; its amount may be 0
//   - planId (CR-36): the goal plan the user linked a buy or a sale to
//   - soldAll (CR-37): this sale took the whole quantity, so its split is the app's own. It stays
//     when an older buy makes the sale a partial one, until the user changes the split
//
// An investment's quantity, average purchase price and split funding are NOT typed by
// hand any more: deriveTradeState() replays the trades and writes them back on the
// investment, so the rest of the app (costBasis, curVal, funding charts) keeps working.
//
// Every portfolio has one cash investment ({ isCash:true }) whose quantity is the cash
// balance (unit price 1). Cash goes up with deposits, the full amount of every sale in
// the portfolio, and income marked Deposited (CR-27). It goes down with withdrawals and
// with income marked Collected (the money was withdrawn to the user's own account).
// ═══════════════════════════════════════════════════════════════════════════════
import { statusValueFor, sameStatus, realizedIncomeStatus } from "./transactionStatus.js";

export const INVESTMENT_RETURN_SOURCE = "Investment Return";
export const CAPITAL_GAIN_CATEGORY = "Capital Gain";
export const TRADE_KINDS = Object.freeze({ BUY: "buy", SELL: "sell", DEPOSIT: "deposit", WITHDRAW: "withdraw" });
// Totals may differ by this much (same rule as split funding today).
export const MONEY_TOLERANCE = 0.01;
const TINY = 1e-9;
// Money keeps its full precision (BA rule), but binary float noise such as
// 346.65999999999997 is removed, and a leftover within TINY of zero becomes 0.
export const cleanMoney = (value) => {
  const n = Number(value) || 0;
  const clean = Number(n.toFixed(9));
  return Math.abs(clean) < TINY ? 0 : clean;
};
// CR-35: a number as text with up to 9 digits after the point, never as 5e-7.
export const plainNumber = (value) => cleanMoney(value).toFixed(9).replace(/\.?0+$/, "");
// CR-35: a typed number with more than 9 digits after the point is rounded; anything else
// (also the value that was already saved) stays as it is.
export const roundTyped = (value, saved) =>
  (String(value ?? "") !== String(saved ?? "") && /\.\d{10,}|e/i.test(String(value ?? "")) ? plainNumber(value) : value);
// CR-35: the result of a sale. Below half a cent it is 0: less than the smallest amount shown,
// and mostly what rounding the quantity left.
export const saleResult = (amount, cost) => {
  const result = num(amount) - cost;
  const clean = cleanMoney(result);
  if (Math.abs(clean) < 0.005) return 0;
  return Math.abs(result) < 0.005 ? clean : result; // exactly 0.005 is 0.004999… in floats
};
const pad2 = (n) => String(n).padStart(2, "0");
// The local calendar date of a timestamp (not the UTC date), like todayIso().
export const localDateOf = (value) => {
  const text = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return text.slice(0, 10);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

export const num = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};
const sameText = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

export const isCashInvestment = (inv) => Boolean(inv?.isCash);
export const isInvestmentReturnSource = (source) => sameText(source, INVESTMENT_RETURN_SOURCE);
export const cashNameFor = (portfolio) => `${portfolio?.name || ""} - Cash`;
/**
 * CR-25: the same list with each portfolio's cash account moved to just before that
 * portfolio's first investment. Every other investment keeps its order. Display order
 * only: the stored data is never reordered.
 */
export function cashFirstInPortfolio(investments) {
  const list = investments || [];
  const cashByPortfolio = new Map();
  list.forEach((inv) => {
    if (isCashInvestment(inv) && !cashByPortfolio.has(inv.portfolioId)) cashByPortfolio.set(inv.portfolioId, inv);
  });
  if (!cashByPortfolio.size) return list;
  const placed = new Set();
  const out = [];
  list.forEach((inv) => {
    const cash = cashByPortfolio.get(inv.portfolioId);
    if (cash && !placed.has(inv.portfolioId)) {
      out.push(cash);
      placed.add(inv.portfolioId);
    }
    if (inv !== cash) out.push(inv);
  });
  return out;
}

export const cashInvestmentOf = (investments, portfolioId) =>
  (investments || []).find((inv) => isCashInvestment(inv) && inv.portfolioId === portfolioId) || null;

// Old data may keep split funding as "Source:amount|Source:amount".
export function parseFundingRows(funding) {
  const rows = Array.isArray(funding)
    ? funding
    : String(funding || "").split("|").map((part) => {
      const [source, ...rest] = part.split(":");
      return { source: source?.trim(), amount: rest.join(":").trim() };
    });
  return rows
    .filter((row) => String(row?.source ?? "").trim() || String(row?.amount ?? "").trim())
    .map((row) => ({ source: String(row.source ?? "").trim(), amount: row.amount }));
}

export const fundingTotal = (rows) => parseFundingRows(rows).reduce((sum, row) => sum + num(row.amount), 0);

const tradeOrder = (a, b) =>
  String(a?.date || "").localeCompare(String(b?.date || ""))
  || String(a?.created_at || "").localeCompare(String(b?.created_at || ""))
  // CR-35: what takes the money of a sale out comes after the sale, whatever the ids are.
  || (a?.step || 0) - (b?.step || 0)
  || String(a?.id || "").localeCompare(String(b?.id || ""));

function addFunding(map, rows, sign) {
  parseFundingRows(rows).forEach((row) => {
    const key = row.source || "";
    map.set(key, (map.get(key) || 0) + sign * num(row.amount));
  });
}

// A source left within the money tolerance below zero (e.g. -0.0033 after taking out a
// rounded full amount) is stored as empty, never as a negative amount.
const fundingRowsFromMap = (map) =>
  [...map.entries()]
    .map(([source, amount]) => [source, amount < 0 && amount >= -MONEY_TOLERANCE ? 0 : cleanMoney(amount)])
    .filter(([, amount]) => Math.abs(amount) > TINY)
    .map(([source, amount]) => ({ source, amount: String(amount) }));

/**
 * CR-21 (BA): a sale deducts exactly its cost from the split funding. When the cost
 * changes (an earlier buy was edited or deleted, or the typed split was rounded), the
 * deduction is rescaled to the new cost keeping the user's source shares; the remainder
 * goes on the largest source, so split funding always equals the capital.
 */
export function rescaleFunding(rows, target) {
  const parsed = parseFundingRows(rows);
  const list = parsed.map((row) => ({ source: row.source, amount: num(row.amount) }));
  const total = list.reduce((sum, row) => sum + row.amount, 0);
  if (!list.length || total <= TINY || Math.abs(total - target) <= TINY) return parsed;
  let largest = 0;
  list.forEach((row, idx) => { if (row.amount > list[largest].amount) largest = idx; });
  const factor = target / total;
  let used = 0;
  const scaled = list.map((row, idx) => {
    if (idx === largest) return row;
    const amount = cleanMoney(row.amount * factor);
    used += amount;
    return { source: row.source, amount };
  });
  scaled[largest] = { source: list[largest].source, amount: cleanMoney(target - used) };
  return scaled.map((row) => ({ source: row.source, amount: String(row.amount) }));
}

/**
 * CR-37 (BA): the deduction of a sale that took everything and is a partial one now, after an
 * older buy was added. It keeps the saved shares, but takes no more than a source holds (`held`);
 * the rest comes from the others, by what is left in each. When all of them together are less
 * than the cost, everything in them goes.
 */
function splitWithinHeld(rows, target, held) {
  const wanted = new Map();
  addFunding(wanted, rescaleFunding(rows, target), +1);
  if (!wanted.size) return []; // no recorded funding: nothing to deduct, as in any sale
  const taken = new Map();
  let missing = target;
  held.forEach((amount, source) => {
    const share = Math.min(Math.max(amount, 0), wanted.get(source) || 0);
    taken.set(source, share);
    missing -= share;
  });
  if (missing > TINY) {
    const left = [...held].map(([source, amount]) => [source, Math.max(amount, 0) - taken.get(source)]);
    const total = left.reduce((sum, [, amount]) => sum + amount, 0);
    const part = total > TINY ? Math.min(1, missing / total) : 0;
    left.forEach(([source, amount]) => taken.set(source, taken.get(source) + amount * part));
  }
  return fundingRowsFromMap(taken);
}

function negativeFundingSource(map) {
  for (const [source, amount] of map.entries()) if (amount < -MONEY_TOLERANCE) return source;
  return null;
}

/**
 * Replays the buys and sells of one investment, in date order.
 * Average price is a weighted average that only changes on a buy; a sale removes
 * quantity × average from the capital and keeps the average.
 */
export function replayInvestmentTrades(trades) {
  const ordered = [...(trades || [])].sort(tradeOrder);
  let quantity = 0;
  let avg = null;
  let error = null;
  const funding = new Map();
  const sells = {};

  for (const trade of ordered) {
    const q = num(trade.quantity);
    if (trade.kind === TRADE_KINDS.BUY) {
      const before = quantity;
      quantity += q;
      if (before <= TINY || avg === null) avg = trade.price !== undefined && trade.price !== "" ? num(trade.price) : (q ? num(trade.amount) / q : 0);
      else avg = quantity > TINY ? (before * avg + num(trade.amount)) / quantity : avg;
      addFunding(funding, trade.funding, +1);
    } else if (trade.kind === TRADE_KINDS.SELL) {
      const tooMuch = q - quantity > TINY;
      if (tooMuch && !error) error = { code: "quantity", tradeId: trade.id };
      const avgAtSale = avg ?? 0;
      const costOfSold = q * avgAtSale;
      // CR-35: selling everything leaves exactly 0, not a float leftover (0.1 + 0.2 - 0.3).
      quantity = quantity - q <= TINY ? 0 : quantity - q;
      // CR-37: with nothing left, every source gets back all it holds, also in old data where
      // the sources don't add up to the cost.
      const deducted = quantity === 0 ? fundingRowsFromMap(funding)
        : trade.soldAll ? splitWithinHeld(trade.funding, costOfSold, funding) : rescaleFunding(trade.funding, costOfSold);
      const soldAll = Boolean(trade.soldAll) || (quantity === 0 && !tooMuch);
      addFunding(funding, deducted, -1);
      // CR-35: with nothing held, what a rounded quantity left in a source goes too.
      if (quantity === 0) for (const [source, left] of funding) if (Math.abs(left) <= MONEY_TOLERANCE) funding.delete(source);
      sells[trade.id] = { costOfSold, realized: saleResult(trade.amount, costOfSold), funding: deducted, soldAll, date: trade.date };
    }
    const badSource = negativeFundingSource(funding);
    if (badSource !== null && !error) error = { code: "funding", source: badSource, tradeId: trade.id };
  }

  return { quantity, avgPrice: avg ?? 0, cost: quantity * (avg ?? 0), funding: fundingRowsFromMap(funding), sells, error };
}

// ─── CR-35: a sale with its withdrawal, and collecting the profit of a sale ──────
// The withdrawal made with a sale is a normal withdrawal of the cash account that carries
// linkedSaleId. That link is the only record of it: deriveTradeState() keeps its amount and
// date equal to the sale's, and removes it with the sale.
//
// The profit of a sale (a transaction with tradeId) is collected in one of three ways, kept
// in tx.saleCollect. Its money leaves the cash once:
//   "sale"       : with the sale; the linked withdrawal already took it out
//   "now"        : with the button; the profit alone leaves the cash on tx.collectedAt
//   "withdrawal" : an earlier ordinary withdrawal (tx.withdrawalId) already took it out
export const SALE_COLLECT = Object.freeze({ SALE: "sale", NOW: "now", WITHDRAWAL: "withdrawal" });
const dayOf = (value) => String(value || "").slice(0, 10);

export const isLinkedWithdrawal = (trade) => Boolean(trade?.linkedSaleId);
export const linkedWithdrawalOf = (trades, saleId) =>
  (saleId && (trades || []).find((trade) => trade.linkedSaleId === saleId)) || null;

function linkedWithdrawalFor(sale, cashInvestmentId, current) {
  return {
    notes: "",
    ...current,
    id: current?.id || `wd_${sale.id}`,
    linkedSaleId: sale.id,
    portfolioId: sale.portfolioId,
    investmentId: cashInvestmentId,
    kind: TRADE_KINDS.WITHDRAW,
    date: sale.date,
    quantity: String(sale.amount),
    price: "1",
    amount: String(sale.amount),
    funding: [{ source: INVESTMENT_RETURN_SOURCE, amount: String(sale.amount) }],
    keepPrice: false,
    created_at: sale.created_at,
  };
}
const followsSale = (withdrawal, expected) =>
  ["portfolioId", "investmentId", "date", "quantity", "amount", "created_at"].every((key) => sameValue(withdrawal[key], expected[key]))
  && sameFunding(withdrawal.funding, expected.funding);

/** The data with the withdrawal of a sale's whole amount added (on) or taken off. */
export function setSaleWithdrawal(db, saleId, on) {
  const trades = db?.trades || [];
  const current = linkedWithdrawalOf(trades, saleId);
  if (Boolean(current) === Boolean(on)) return db;
  if (!on) return { ...db, trades: trades.filter((trade) => trade !== current) };
  const sale = trades.find((trade) => trade.id === saleId && trade.kind === TRADE_KINDS.SELL);
  const cash = cashInvestmentOf(db?.investments, sale?.portfolioId);
  if (!sale || !cash) return db;
  return { ...db, trades: [...trades, linkedWithdrawalFor(sale, cash.id)] };
}

// ─── CR-36: recording the exit of an investment that is closed ───────────────────
export const lastTradeDate = (trades, investmentId) =>
  (trades || []).filter((trade) => trade.investmentId === investmentId).map((trade) => dayOf(trade.date)).sort().pop() || "";

/**
 * The data with the whole quantity of each investment sold for the amount received (0 = a
 * write-off), and that amount withdrawn when withdraw is on.
 * exits: [{ investmentId, saleId, amount }]
 */
export function recordExits(db, exits, { date, withdraw = false, stamp }) {
  return (exits || []).reduce((data, exit) => {
    const inv = (data.investments || []).find((x) => x.id === exit.investmentId);
    const quantity = num(inv?.quantity);
    if (!inv || isCashInvestment(inv) || !(quantity > 0)) return data;
    const amount = cleanMoney(num(exit.amount));
    // An investment with no buy recorded gets its opening buy, so there is something to sell.
    const trades = (data.trades || []).some((trade) => trade.investmentId === inv.id) ? data.trades : [...(data.trades || []), openingTradeFor(inv)];
    const sale = {
      id: exit.saleId,
      portfolioId: inv.portfolioId,
      investmentId: inv.id,
      kind: TRADE_KINDS.SELL,
      exit: true,
      date,
      quantity: String(inv.quantity),
      price: plainNumber(amount / quantity),
      amount: plainNumber(amount),
      funding: parseFundingRows(inv.funding),
      keepPrice: false,
      notes: "",
      created_at: stamp,
    };
    const next = { ...data, trades: [...trades, sale] };
    return withdraw && amount > 0 ? setSaleWithdrawal(next, sale.id, true) : next;
  }, db);
}

/**
 * The profit of a sale as collected, or as deposited again (collection null).
 * collection: { how, date, withdrawalId?, stamp? }; stamp = the moment "now" was pressed, so
 * the movement comes after what was already recorded on that day.
 */
export function withSaleCollection(tx, collection, statuses) {
  const { saleCollect, withdrawalId, saleCollectStamp, collected_at, ...rest } = tx;
  if (!collection) return { ...rest, status: statusValueFor(statuses, "Deposited"), collectedAt: "" };
  return {
    ...rest,
    status: statusValueFor(statuses, "Collected"),
    collectedAt: collection.date,
    collected_at: collection.date,
    saleCollect: collection.how,
    ...(collection.withdrawalId ? { withdrawalId: collection.withdrawalId } : {}),
    ...(collection.stamp ? { saleCollectStamp: collection.stamp } : {}),
  };
}

// How the profit of a sale should stand now; undefined = leave it as it is.
function saleCollectionFor(tx, sale, withdrawnWithSale, tradeById) {
  const saleDate = dayOf(sale.date);
  if (withdrawnWithSale) return { how: SALE_COLLECT.SALE, date: saleDate };
  if (!tx.saleCollect) return undefined;
  if (tx.saleCollect === SALE_COLLECT.NOW) {
    // Never collected before the sale (as CR-03).
    const collected = dayOf(tx.collectedAt);
    return { how: SALE_COLLECT.NOW, date: collected > saleDate ? collected : saleDate, stamp: tx.saleCollectStamp };
  }
  const withdrawal = tx.saleCollect === SALE_COLLECT.WITHDRAWAL ? tradeById.get(tx.withdrawalId) : null;
  if (withdrawal?.kind !== TRADE_KINDS.WITHDRAW || isLinkedWithdrawal(withdrawal) || withdrawal.portfolioId !== sale.portfolioId) return null;
  return { how: SALE_COLLECT.WITHDRAWAL, date: dayOf(withdrawal.date), withdrawalId: withdrawal.id };
}
function followCollection(tx, sale, withdrawnWithSale, tradeById, statuses) {
  const want = saleCollectionFor(tx, sale, withdrawnWithSale, tradeById);
  if (want === undefined) return tx;
  if (want && sameStatus(tx.status, "Collected") && tx.saleCollect === want.how
    && sameValue(tx.collectedAt, want.date) && sameValue(tx.withdrawalId, want.withdrawalId)) return tx;
  return withSaleCollection(tx, want, statuses);
}

/**
 * The withdrawals that can already hold the profit of a sale: ordinary ones of the same
 * portfolio, on the day of the sale or after it, with enough left for it beside the other
 * sale profits they hold. Oldest first.
 */
export function withdrawalsForSaleProfit(db, tx) {
  const trades = db?.trades || [];
  const sale = trades.find((trade) => trade.id === tx?.tradeId);
  if (!sale) return [];
  const held = new Map();
  (db?.transactions || []).forEach((other) => {
    if (other.id === tx.id || other.saleCollect !== SALE_COLLECT.WITHDRAWAL) return;
    held.set(other.withdrawalId, (held.get(other.withdrawalId) || 0) + num(other.amount));
  });
  return trades
    .filter((trade) => trade.kind === TRADE_KINDS.WITHDRAW && !isLinkedWithdrawal(trade) && trade.portfolioId === sale.portfolioId)
    .filter((trade) => dayOf(trade.date) >= dayOf(sale.date))
    .filter((trade) => num(tx.amount) + (held.get(trade.id) || 0) - num(trade.amount) <= MONEY_TOLERANCE + TINY)
    .sort(tradeOrder);
}

// CR-27 (the Prince): "Deposited" income was put INTO the portfolio cash on its deposit
// date. "Collected" income was then withdrawn to the user's own account, so the same amount
// leaves the cash on its collection date (net 0, also when collected straight from
// Scheduled). Sale profit (tradeId) never enters a second time: the sale money already did.
// It leaves the cash only when it was collected "now" (CR-35).
// Archived or deleted income has no cash effect. The old CR-21 "cashIn" flag is not used.
export function cashIncomeMoves(tx) {
  if (tx?.type !== "income") return [];
  const status = realizedIncomeStatus(tx);
  if (!status) return [];
  const amount = num(tx.amount);
  if (!amount) return [];
  if (tx.tradeId) {
    // Also when it is archived with its investment: the sale money stays in the cash then too.
    return status === "collected" && tx.saleCollect === SALE_COLLECT.NOW
      ? [{ kind: "collection", date: localDateOf(tx.collectedAt), delta: -amount }]
      : [];
  }
  if (tx.is_hidden) return [];
  const collectedRaw = tx.collectedAt || tx.collected_at || "";
  const depositRaw = tx.depositedAt || tx.deposited_at || (status === "collected" ? collectedRaw : "") || tx.date || "";
  const depositDate = localDateOf(depositRaw);
  const moves = [{ kind: "profit", date: depositDate, delta: amount }];
  if (status === "collected") {
    let outDate = localDateOf(collectedRaw || depositRaw);
    // A collection can't happen before the deposit it takes out.
    if (String(outDate) < String(depositDate)) outDate = depositDate;
    moves.push({ kind: "collection", date: outDate, delta: -amount });
  }
  return moves;
}

/** Every cash movement of a portfolio, with the funding source of each. */
export function cashEntries(db, portfolioId, cashInvestmentId) {
  const entries = [];
  (db?.trades || []).forEach((trade) => {
    if (cashInvestmentId && trade.investmentId === cashInvestmentId) {
      if (trade.kind === TRADE_KINDS.DEPOSIT) entries.push({ kind: "deposit", date: trade.date, created_at: trade.created_at, id: trade.id, delta: num(trade.amount), funding: trade.funding, sign: +1 });
      if (trade.kind === TRADE_KINDS.WITHDRAW) entries.push({ kind: "withdraw", date: trade.date, created_at: trade.created_at, id: trade.id, delta: -num(trade.amount), funding: trade.funding, sign: -1, step: isLinkedWithdrawal(trade) ? 1 : 0 });
    } else if (trade.kind === TRADE_KINDS.SELL && trade.portfolioId === portfolioId) {
      entries.push({ kind: "sale", date: trade.date, created_at: trade.created_at, id: trade.id, delta: num(trade.amount), funding: [{ source: INVESTMENT_RETURN_SOURCE, amount: trade.amount }], sign: +1 });
    }
  });
  (db?.transactions || []).forEach((tx) => {
    if (tx.portfolioId !== portfolioId) return;
    cashIncomeMoves(tx).forEach((move) => {
      const sign = move.delta > 0 ? +1 : -1;
      // The deposit and the collection of one income share created_at; the ids keep the
      // deposit first on the same day ("x" < "x:out").
      entries.push({
        kind: move.kind, date: move.date, created_at: (tx.tradeId && tx.saleCollectStamp) || tx.created_at, txId: tx.id, step: tx.tradeId ? 1 : 0,
        id: move.kind === "collection" ? `${tx.id}:out` : String(tx.id),
        delta: move.delta, funding: [{ source: INVESTMENT_RETURN_SOURCE, amount: Math.abs(move.delta) }], sign,
      });
    });
  });
  return entries.sort(tradeOrder);
}

/**
 * Running cash balance; refuses a balance or a source that goes below zero.
 * CR-27: the balance is returned as it is, also below zero (old data rebuilt under the new
 * rule may be negative; the cash window warns about it). New changes that would make it
 * negative are refused by the error.
 */
export function replayCash(entries) {
  let balance = 0;
  let error = null;
  const funding = new Map();
  for (const entry of entries) {
    balance += entry.delta;
    addFunding(funding, entry.funding, entry.sign);
    if (balance < -MONEY_TOLERANCE && !error) error = { code: "cash", entryId: entry.id, kind: entry.kind };
    const badSource = negativeFundingSource(funding);
    if (badSource !== null && !error) error = { code: "cashFunding", source: badSource, short: -funding.get(badSource), entryId: entry.id };
  }
  return { balance: cleanMoney(balance), funding: fundingRowsFromMap(funding), error };
}

const sameValue = (a, b) => String(a ?? "") === String(b ?? "");
// Same money per source (rows with no amount and number formatting don't count), so
// stored funding that already matches the trades is kept exactly as it is.
function sameFunding(a, b) {
  const totals = (rows) => {
    const map = new Map();
    addFunding(map, rows, +1);
    return map;
  };
  const left = totals(a);
  const right = totals(b);
  const keys = new Set([...left.keys(), ...right.keys()]);
  for (const key of keys) if (Math.abs((left.get(key) || 0) - (right.get(key) || 0)) > TINY) return false;
  return true;
}

/**
 * Recomputes everything that follows from trades, and checks the rules.
 * Returns { db, errors }. Safe to run on every change: with nothing to change it
 * returns the same objects.
 */
export function deriveTradeState(db) {
  if (!db) return { db, errors: [] };
  const errors = [];
  const trades = db.trades || [];
  const portfolios = db.portfolios || [];
  const byInvestment = new Map();
  trades.forEach((trade) => {
    if (!byInvestment.has(trade.investmentId)) byInvestment.set(trade.investmentId, []);
    byInvestment.get(trade.investmentId).push(trade);
  });

  const sellInfo = {};
  let investmentsChanged = false;
  let investments = (db.investments || []).map((inv) => {
    if (isCashInvestment(inv)) return inv;
    const list = byInvestment.get(inv.id);
    if (!list?.length) return inv;
    const result = replayInvestmentTrades(list);
    // The sale where a source goes below zero is named in the message (BA rule).
    if (result.error) errors.push({ ...result.error, investmentId: inv.id, name: inv.name, date: list.find((x) => x.id === result.error.tradeId)?.date || "" });
    Object.assign(sellInfo, result.sells);
    const patch = { quantity: String(result.quantity), purchasePrice: String(result.avgPrice), funding: result.funding };
    if (num(inv.quantity) === result.quantity && num(inv.purchasePrice) === result.avgPrice && sameFunding(inv.funding, result.funding)) return inv;
    investmentsChanged = true;
    return { ...inv, ...patch };
  });

  // Sales: keep their cost, realized result and (rescaled) funding deduction up to date.
  let tradesChanged = false;
  let nextTrades = trades.map((trade) => {
    const info = sellInfo[trade.id];
    if (!info) return trade;
    const fundingSame = sameFunding(trade.funding, info.funding);
    if (num(trade.costOfSold) === info.costOfSold && num(trade.realized) === info.realized && trade.costOfSold !== undefined && fundingSame && Boolean(trade.soldAll) === info.soldAll) return trade;
    tradesChanged = true;
    return { ...trade, costOfSold: info.costOfSold, realized: info.realized, ...(info.soldAll ? { soldAll: true } : {}), ...(fundingSame ? {} : { funding: info.funding }) };
  });

  // CR-35: a withdrawal made with a sale has the sale's amount and date, and goes with it.
  const withdrawnSales = new Set();
  if (nextTrades.some(isLinkedWithdrawal)) {
    const sales = new Map(nextTrades.filter((trade) => trade.kind === TRADE_KINDS.SELL).map((trade) => [trade.id, trade]));
    nextTrades = nextTrades.flatMap((trade) => {
      if (!isLinkedWithdrawal(trade)) return [trade];
      const sale = sales.get(trade.linkedSaleId);
      if (!sale || withdrawnSales.has(sale.id)) { tradesChanged = true; return []; }
      withdrawnSales.add(sale.id);
      const expected = linkedWithdrawalFor(sale, cashInvestmentOf(investments, sale.portfolioId)?.id || trade.investmentId, trade);
      if (followsSale(trade, expected)) return [trade];
      tradesChanged = true;
      return [expected];
    });
  }

  // The profit transaction made automatically for a sale with a gain (CR-21).
  const statuses = db.settings?.transactionStatuses;
  const depositedLabel = statusValueFor(statuses, "Deposited");
  const tradeById = new Map(nextTrades.map((trade) => [trade.id, trade]));
  const heldProfits = new Map(); // withdrawal id → the sale profits the user linked to it
  let transactionsChanged = false;
  const seenLinked = new Set();
  let transactions = [];
  (db.transactions || []).forEach((tx) => {
    if (!tx.tradeId) { transactions.push(tx); return; }
    const trade = tradeById.get(tx.tradeId);
    const gain = trade?.kind === TRADE_KINDS.SELL ? num(trade.realized) : 0;
    if (!trade || gain <= TINY || seenLinked.has(tx.tradeId)) { transactionsChanged = true; return; }
    seenLinked.add(tx.tradeId);
    const date = String(trade.date || "").slice(0, 10);
    const same = num(tx.amount) === gain && tx.date === date && tx.investmentId === trade.investmentId && tx.portfolioId === trade.portfolioId;
    const next = followCollection(
      same ? tx : { ...tx, amount: String(gain), date, depositedAt: date, deposited_at: date, investmentId: trade.investmentId, portfolioId: trade.portfolioId },
      trade, withdrawnSales.has(trade.id), tradeById, statuses,
    );
    if (next !== tx) transactionsChanged = true;
    if (next.saleCollect === SALE_COLLECT.WITHDRAWAL) {
      if (!heldProfits.has(next.withdrawalId)) heldProfits.set(next.withdrawalId, []);
      heldProfits.get(next.withdrawalId).push({ sale: trade, gain });
    }
    transactions.push(next);
  });

  // CR-35: a chosen withdrawal must hold all the profits linked to it, and none of a later
  // sale. Before the cash check, so this reason is the one shown.
  heldProfits.forEach((list, withdrawalId) => {
    const withdrawal = tradeById.get(withdrawalId);
    const total = list.reduce((sum, item) => sum + item.gain, 0);
    const lastSaleDate = list.map((item) => dayOf(item.sale.date)).sort().pop();
    list.forEach(({ sale, gain }) => {
      const error = {
        saleId: sale.id, withdrawalId, investmentId: sale.investmentId, portfolioId: sale.portfolioId,
        name: investments.find((inv) => inv.id === sale.investmentId)?.name, date: dayOf(sale.date),
        withdrawalDate: dayOf(withdrawal.date), lastSaleDate,
        profit: gain, total, available: Math.max(0, num(withdrawal.amount) - (total - gain)),
      };
      if (error.date > error.withdrawalDate) errors.push({ ...error, code: "saleAfterWithdrawal" });
      if (total - num(withdrawal.amount) > MONEY_TOLERANCE + TINY) errors.push({ ...error, code: "saleOverWithdrawal" });
    });
  });
  const portfolioIds = new Set(portfolios.map((p) => p.id));
  nextTrades.forEach((trade) => {
    if (trade.kind !== TRADE_KINDS.SELL || seenLinked.has(trade.id) || num(trade.realized) <= TINY) return;
    // Never create a gain income for a portfolio this data does not hold (e.g. a view
    // scoped to one country): it would land with no portfolio and the wrong currency.
    if (!portfolioIds.has(trade.portfolioId)) return;
    const date = String(trade.date || "").slice(0, 10);
    transactionsChanged = true;
    const profit = {
      id: `gain_${trade.id}`,
      tradeId: trade.id,
      portfolioId: trade.portfolioId,
      investmentId: trade.investmentId,
      type: "income",
      category: CAPITAL_GAIN_CATEGORY,
      amount: String(num(trade.realized)),
      date,
      dueDate: "",
      depositedAt: date,
      deposited_at: date,
      collectedAt: "",
      status: depositedLabel,
      notes: "",
      created_at: trade.created_at || new Date().toISOString(),
    };
    transactions.push(followCollection(profit, trade, withdrawnSales.has(trade.id), tradeById, statuses));
  });
  if (!transactionsChanged) transactions = db.transactions || [];

  // Cash investments: name, status and archive follow the portfolio; quantity = balance.
  const working = { ...db, trades: nextTrades, transactions };
  investments = investments.map((inv) => {
    if (!isCashInvestment(inv)) return inv;
    const portfolio = portfolios.find((p) => p.id === inv.portfolioId);
    if (!portfolio) return inv;
    const ledger = replayCash(cashEntries(working, portfolio.id, inv.id));
    if (ledger.error) errors.push({ ...ledger.error, investmentId: inv.id, name: inv.name, portfolioId: portfolio.id });
    const patch = {
      name: cashNameFor(portfolio),
      status: portfolio.status || "Active",
      is_hidden: Boolean(portfolio.is_hidden),
      quantity: String(ledger.balance),
      purchasePrice: "1",
      currentPrice: "1",
      inheritPrice: false,
      funding: ledger.funding,
    };
    const unchanged = sameValue(inv.name, patch.name) && sameValue(inv.status, patch.status)
      && Boolean(inv.is_hidden) === patch.is_hidden && num(inv.quantity) === ledger.balance
      && sameValue(inv.purchasePrice, "1") && sameValue(inv.currentPrice, "1") && !inv.inheritPrice
      && sameFunding(inv.funding, ledger.funding);
    if (unchanged) return inv;
    investmentsChanged = true;
    return { ...inv, ...patch };
  });

  if (!investmentsChanged && !tradesChanged && !transactionsChanged) return { db, errors };
  return {
    db: {
      ...db,
      investments: investmentsChanged ? investments : db.investments,
      trades: tradesChanged ? nextTrades : db.trades,
      transactions,
    },
    errors,
  };
}

export const tradeErrorKey = (error) => [error.code, error.investmentId, error.source || "", error.saleId || ""].join("|");

// ─── CR-21 migration: a cash investment for every portfolio ──────────────────────
// Portfolios made before CR-21 have no cash investment. This creates one with a zero
// balance, but only inside the one-time CR-21 migration (old data or an old backup, see
// isPreTradesData). CR-25: it no longer runs on every load. New portfolios get their cash
// investment when they are created.
function addMissingCashInvestments(data) {
  const portfolios = data?.portfolios || [];
  const investments = data?.investments || [];
  const missing = portfolios.filter((p) => !cashInvestmentOf(investments, p.id));
  if (!missing.length) return data;
  return { ...data, investments: [...investments, ...missing.map((p) => newCashInvestment(p))] };
}

export function newCashInvestment(portfolio) {
  const now = new Date().toISOString();
  return {
    id: `cash_${portfolio.id}`,
    isCash: true,
    portfolioId: portfolio.id,
    name: cashNameFor(portfolio),
    quantity: "0",
    purchasePrice: "1",
    currentPrice: "1",
    inheritPrice: false,
    // The local date the portfolio was made (not the UTC date).
    purchaseDate: localDateOf(portfolio.created_at || now),
    startDate: localDateOf(portfolio.created_at || now),
    endDate: "",
    investmentMethod: "",
    investmentType: portfolio.investmentType || portfolio.type || "",
    risk: "",
    funding: [],
    status: portfolio.status || "Active",
    notes: "",
    is_hidden: Boolean(portfolio.is_hidden),
    created_at: now,
  };
}

// ─── One-time migration: an opening buy for every existing investment ───────────
export function openingTradeFor(inv) {
  const quantity = num(inv.quantity);
  const price = num(inv.purchasePrice);
  return {
    id: `open_${inv.id}`,
    portfolioId: inv.portfolioId,
    investmentId: inv.id,
    kind: TRADE_KINDS.BUY,
    opening: true,
    date: String(inv.purchaseDate || inv.startDate || inv.created_at || "").slice(0, 10),
    quantity: String(inv.quantity ?? ""),
    price: String(inv.purchasePrice ?? ""),
    amount: String(quantity * price),
    funding: parseFundingRows(inv.funding),
    keepPrice: false,
    created_at: inv.created_at || new Date().toISOString(),
  };
}

// CR-25: data from before CR-21 has no "trades" list at all; data saved since always has
// one (it may be empty). Only that old data (or an old backup) gets the CR-21 migration.
export const isPreTradesData = (data) => !Array.isArray(data?.trades);

export function needsTradeMigration(data) {
  return isPreTradesData(data);
}

export function migrateTrades(data) {
  let next = { ...data, trades: [...(data.trades || [])] };
  const traded = new Set(next.trades.map((trade) => trade.investmentId));
  (next.investments || []).forEach((inv) => {
    if (isCashInvestment(inv) || traded.has(inv.id)) return;
    next.trades.push(openingTradeFor(inv));
  });
  next = addMissingCashInvestments(next);
  const sources = next.settings?.fundingSources || [];
  if (!sources.some(isInvestmentReturnSource)) {
    next = { ...next, settings: { ...next.settings, fundingSources: [...sources, INVESTMENT_RETURN_SOURCE] } };
  }
  return next;
}
