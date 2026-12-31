// ═══════════════════════════════════════════════════════════════════════════════
// TRADING PLANS (CR-31)
//
// A plan sits on one of four levels:
//   - an existing portfolio      portfolio.tradingPlan        (% or a money distance from each asset's cost)
//   - an existing active asset   investment.tradingPlan       (fixed price or % of its cost)
//   - a planned asset            db.plannedAssets[]           (not bought yet: entry zone + planned amount)
//   - a planned portfolio        db.plannedPortfolios[]       (not created yet: % or a money distance)
// Planned items are never real money: no total, card, chart or cash anywhere counts them.
//
// Two plan kinds, by the portfolio type:
//   - "price": assets with a daily market price (stocks, ETF, crypto, commodities):
//              stop loss, support, resistance, DCA levels, take-profit targets.
//   - "goal":  assets with no daily price (bonds/sukuk, deposits, real estate, private
//              equity, any other type): planned amount, yearly return, dates, what happens
//              at maturity.
//
// A level's mode: "fixed" (the price itself, assets only), "percentage" (a % of the cost) or
// "amount" (portfolio plans: a money distance from each asset's cost, CR-31 item 8.4). A positive
// value lies in the level's direction: below the cost for stop, support and DCA, above it for
// resistance and targets.
//
// Size of a DCA level (row.sizeUnit): "amount" | "units" | "percent"; the number is in
// row.allocation. Size of a take-profit target: "percent" (of the quantity) | "units" |
// "amount" (money per asset, portfolio plans).
// Old plans have no sizeUnit: a DCA number reads as an amount (the Planning unit already
// adds it up as money) and a target number reads as a % of the quantity (old default 10).
// Old portfolio plans were % only: a portfolio row with no sizeUnit reads as a % (item 8.7).
// ═══════════════════════════════════════════════════════════════════════════════

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const filled = (v) => String(v ?? "").trim() !== "";
const lower = (v) => String(v || "").trim().toLowerCase();

// ── Plan kind and the word for "asset" by portfolio type ─────────────────────────────
const PRICE_TYPE_MARKS = ["stock", "etf", "crypto", "commodit"];
export const planKindForType = (portfolioType) => {
  const type = lower(portfolioType);
  return PRICE_TYPE_MARKS.some((mark) => type.includes(mark)) ? "price" : "goal";
};
// The translation key of the word for one asset in this type of portfolio.
export const assetWordKey = (portfolioType) => {
  const type = lower(portfolioType);
  if (type.includes("stock")) return "assetStock";
  if (type.includes("etf")) return "assetFund";
  if (type.includes("crypto")) return "assetCoin";
  if (type.includes("commodit")) return "assetCommodity";
  if (type.includes("bond") || type.includes("sukuk")) return "assetBond";
  if (type.includes("real estate") || type.includes("property")) return "assetProperty";
  if (type.includes("private equity")) return "assetStake";
  return "assetGeneric";
};

// ── Prices ──────────────────────────────────────────────────────────────────────────
// Same rule as the plan editor: "percentage" moves from the base price by a %, "amount" by
// money, "fixed" is the price.
export const LEVEL_MODES = Object.freeze(["fixed", "percentage", "amount"]);
export const levelPrice = (base, mode, rawValue, direction = "down") => {
  const price = num(base);
  const value = num(rawValue);
  const sign = direction === "up" ? 1 : -1;
  if (mode === "percentage") return price + (sign * price * value) / 100;
  if (mode === "amount") return price + sign * value;
  return value;
};
// A planned asset: the middle of its entry zone (one end alone if only one is filled).
export const entryMid = (from, to) => {
  const a = num(from), b = num(to);
  if (a > 0 && b > 0) return (a + b) / 2;
  return a > 0 ? a : (b > 0 ? b : 0);
};
// A planned asset's quantity (CR-31, the Prince: DCA is part of the planned amount): what is left of
// the planned amount after the DCA levels, at the middle of the entry zone, plus the DCA levels' units.
// dca: [{ amt, units }] — each DCA level's money and units.
export const plannedQuantity = (plannedAmount, mid, dca = []) => {
  if (!(num(mid) > 0)) return 0;
  const rows = (dca || []).filter((d) => num(d?.amt) > 0 && num(d?.units) > 0);
  const dAmt = rows.reduce((s, d) => s + num(d.amt), 0), dU = rows.reduce((s, d) => s + num(d.units), 0);
  return Math.max(0, num(plannedAmount) - dAmt) / num(mid) + dU;
};

// ── Sizes ───────────────────────────────────────────────────────────────────────────
export const DCA_SIZE_UNITS = Object.freeze(["amount", "units", "percent"]);
export const TP_SIZE_UNITS = Object.freeze(["percent", "units", "amount"]);
// ctx.portfolio: a portfolio plan, where an old row with no unit reads as a % (item 8.7).
export const dcaSizeUnit = (row, ctx = {}) => (DCA_SIZE_UNITS.includes(row?.sizeUnit) ? row.sizeUnit : (ctx.portfolio ? "percent" : "amount"));
export const tpSizeUnit = (row) => (TP_SIZE_UNITS.includes(row?.sizeUnit) ? row.sizeUnit : "percent");

// ctx: { quantity, plannedAmount, planned, portfolio } — quantity held now, or the planned
// quantity; in a portfolio plan the numbers are per asset.
// "percent" on a DCA level adds % of the quantity held; on a planned asset it is % of the
// planned amount (CR-31 item 8.1).
export const dcaAmount = (row, price, ctx = {}) => {
  const v = num(row?.allocation);
  const unit = dcaSizeUnit(row, ctx);
  if (unit === "amount") return v;
  if (unit === "units") return v * num(price);
  if (ctx.planned) return (num(ctx.plannedAmount) * v) / 100;
  return ((num(ctx.quantity) * v) / 100) * num(price);
};
export const dcaUnits = (row, price, ctx = {}) => {
  const p = num(price);
  if (dcaSizeUnit(row, ctx) === "units") return num(row?.allocation);
  return p > 0 ? dcaAmount(row, p, ctx) / p : 0;
};
// "amount" sells that much money at the target price (ctx.price), capped by nothing here:
// the plan rules check the totals.
export const tpUnits = (row, ctx = {}) => {
  const v = num(row?.allocation);
  const unit = tpSizeUnit(row);
  if (unit === "units") return v;
  if (unit === "amount") return num(ctx.price) > 0 ? v / num(ctx.price) : 0;
  return (num(ctx.quantity) * v) / 100;
};
export const tpAmount = (row, price, ctx = {}) => (tpSizeUnit(row) === "amount" ? num(row?.allocation) : tpUnits(row, { ...ctx, price }) * num(price));

// ── Metrics shown by themselves (price plans) ───────────────────────────────────────
// base: the cost (or the middle of the entry zone for a planned asset).
export const R_R_WARN_BELOW = 1.5;
export const pricePlanMetrics = (plan = {}, base, ctx = {}) => {
  const b = num(base);
  const qty = num(ctx.quantity);
  const stop = filled(plan?.stopLoss?.value) ? levelPrice(b, plan.stopLoss.mode, plan.stopLoss.value, "down") : 0;
  const targets = (plan?.takeProfitTargets || []).filter((r) => filled(r?.value))
    .map((r) => levelPrice(b, r.mode, r.value, "up")).filter((p) => p > b).sort((x, y) => x - y);
  const firstTarget = targets[0] || 0;
  const riskPerUnit = stop > 0 && b > stop ? b - stop : 0;
  const riskPct = riskPerUnit && b ? (riskPerUnit / b) * 100 : null;
  const riskAmount = riskPerUnit ? riskPerUnit * qty : null;
  const rr = riskPerUnit && firstTarget ? (firstTarget - b) / riskPerUnit : null;
  // Expected average cost if every DCA level is bought.
  let units = qty, cost = qty * b, anyDca = false;
  (plan?.dcaLevels || []).filter((r) => filled(r?.value) && filled(r?.allocation)).forEach((r) => {
    const p = levelPrice(b, r.mode, r.value, "down");
    const u = dcaUnits(r, p, ctx);
    if (p > 0 && u > 0) { units += u; cost += u * p; anyDca = true; }
  });
  const avgCost = anyDca && units > 0 ? cost / units : null;
  return { stop, firstTarget, riskPct, riskAmount, rr, rrLow: rr !== null && rr < R_R_WARN_BELOW, avgCost };
};

// ── Rules that block a plan that makes no sense (price plan, a buy) ──────────────────
// Returns { field: messageKey }. Fields: stopLoss, supportFrom, supportTo, resistanceFrom,
// resistanceTo, dca.<i>, tp.<i>, tpTotal, dcaTotal. Only filled values are compared.
export const validatePricePlan = (plan = {}, base, ctx = {}) => {
  const b = num(base);
  const errors = {};
  const at = (key, dir) => (filled(plan?.[key]?.value) ? levelPrice(b, plan[key].mode, plan[key].value, dir) : null);
  const stop = at("stopLoss", "down");
  const supA = at("supportFrom", "down"), supB = at("supportTo", "down");
  const resA = at("resistanceFrom", "up"), resB = at("resistanceTo", "up");
  const sup = [supA, supB].filter((v) => v !== null);
  const res = [resA, resB].filter((v) => v !== null);
  const supLow = sup.length ? Math.min(...sup) : null, supHigh = sup.length ? Math.max(...sup) : null;
  const resLow = res.length ? Math.min(...res) : null, resHigh = res.length ? Math.max(...res) : null;
  if (stop !== null && stop >= b && b > 0) errors.stopLoss = "planErrStopBelowEntry";
  if (stop !== null && supLow !== null && stop >= supLow) errors.stopLoss = errors.stopLoss || "planErrStopBelowSupport";
  if (supHigh !== null && b > 0 && supHigh >= b) errors.supportFrom = "planErrSupportBelowEntry";
  if (supA !== null && supB !== null && supA === supB) errors.supportTo = "planErrZoneTwoPrices";
  if (resLow !== null && b > 0 && resLow <= b) errors.resistanceFrom = "planErrResistanceAboveEntry";
  if (resA !== null && resB !== null && resA === resB) errors.resistanceTo = "planErrZoneTwoPrices";
  if (supHigh !== null && resLow !== null && supHigh >= resLow) errors.resistanceFrom = errors.resistanceFrom || "planErrResistanceAboveSupport";
  (plan?.dcaLevels || []).forEach((r, i) => {
    if (!filled(r?.value)) return;
    const p = levelPrice(b, r.mode, r.value, "down");
    if (b > 0 && p >= b) errors[`dca.${i}`] = "planErrDcaBelowEntry";
    else if (stop !== null && p <= stop) errors[`dca.${i}`] = "planErrDcaAboveStop";
  });
  (plan?.takeProfitTargets || []).forEach((r, i) => {
    if (!filled(r?.value)) return;
    const p = levelPrice(b, r.mode, r.value, "up");
    if (b > 0 && p <= b) errors[`tp.${i}`] = "planErrTargetAboveEntry";
  });
  const targets = (plan?.takeProfitTargets || []).filter((r) => filled(r?.allocation));
  const pctSum = targets.filter((r) => tpSizeUnit(r) === "percent").reduce((s, r) => s + num(r.allocation), 0);
  const unitSum = targets.filter((r) => tpSizeUnit(r) === "units").reduce((s, r) => s + num(r.allocation), 0);
  if (pctSum > 100 + 1e-9) errors.tpTotal = "planErrTargetsOver100";
  else if (unitSum > num(ctx.quantity) + 1e-9) errors.tpTotal = "planErrTargetsOverQuantity";
  if (num(ctx.plannedAmount) > 0) {
    const dcaSum = (plan?.dcaLevels || []).filter((r) => filled(r?.value) && filled(r?.allocation))
      .reduce((s, r) => s + dcaAmount(r, levelPrice(b, r.mode, r.value, "down"), ctx), 0);
    if (dcaSum > num(ctx.plannedAmount) + 0.01) errors.dcaTotal = "planErrDcaOverPlanned";
  }
  return errors;
};

// ── Goal plans ──────────────────────────────────────────────────────────────────────
export const GOAL_FREQUENCIES = Object.freeze(["monthly", "quarterly", "semiannual", "annual", "atMaturity"]);
export const GOAL_AT_MATURITY = Object.freeze(["renew", "withdrawToCash", "moveToPortfolio"]);
// Expected profit until maturity, simple yearly rate: amount × rate × years.
export const goalExpectedProfit = (plannedAmount, yearlyRatePct, startDate, endDate) => {
  const start = Date.parse(startDate || ""), end = Date.parse(endDate || "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const years = (end - start) / (365.25 * 24 * 3600 * 1000);
  return (num(plannedAmount) * num(yearlyRatePct) * years) / 100;
};

// ── Portfolio plans: a money distance that leaves an asset at zero or below ─────────
// assets: [{ id, name, cost }] with cost = the asset's average cost per unit. Returns, for each
// level whose price would be 0 or less for some asset, { key, index, names } (item 8.4).
const PF_LEVEL_KEYS = [["stopLoss", "down"], ["supportFrom", "down"], ["supportTo", "down"], ["resistanceFrom", "up"], ["resistanceTo", "up"]];
export const portfolioLevelWarnings = (plan = {}, assets = []) => {
  const out = [];
  const check = (key, index, e, dir) => {
    if (!e || !filled(e.value)) return;
    const names = (assets || []).filter((a) => num(a?.cost) > 0 && levelPrice(a.cost, e.mode || "percentage", e.value, dir) <= 0).map((a) => a.name || "—");
    if (names.length) out.push({ key, index, names });
  };
  PF_LEVEL_KEYS.forEach(([k, dir]) => check(k, null, plan?.[k], dir));
  (plan?.dcaLevels || []).forEach((r, i) => check("dcaLevels", i, r, "down"));
  (plan?.takeProfitTargets || []).forEach((r, i) => check("takeProfitTargets", i, r, "up"));
  return out;
};

// ── Planned items ───────────────────────────────────────────────────────────────────
// The Planning unit's planned money of one plan's pending DCA levels (always an amount).
export const pendingDcaAmount = (plan = {}, base, current, ctx = {}) => (plan?.dcaLevels || [])
  .filter((r) => !r?.executed && filled(r?.value))
  .map((r) => ({ r, p: levelPrice(base, r.mode || "percentage", r.value, "down") }))
  .filter(({ p }) => num(current) <= p)
  .reduce((s, { r, p }) => s + dcaAmount(r, p, ctx), 0);

// A new asset that matches a planned one in the same portfolio, by symbol or by name.
const sameText = (a, b) => lower(a) !== "" && lower(a) === lower(b);
export const findPlannedAssetMatch = (plannedAssets = [], asset = {}) => (plannedAssets || []).find((p) => (
  !p?.linkedInvestmentId && p.portfolioId && p.portfolioId === asset.portfolioId
  && (sameText(p.symbol, asset.symbol) || sameText(p.name, asset.name))
)) || null;
export const findPlannedPortfolioMatch = (plannedPortfolios = [], portfolio = {}) => (plannedPortfolios || []).find((p) => (
  !p?.linkedPortfolioId && sameText(p.name, portfolio.name)
)) || null;

// ─── CR-36: how much of a goal plan is executed ──────────────────────────────────────
// A buy or a sale chosen for a plan carries planId. A plan has its own id, so a new plan on
// the same portfolio starts from zero. A plan saved before CR-36 has none: its id is made
// from its owner until it is saved again, and keeps that value then.
// plan.amountIsNew: the amount is new money the user typed. Before CR-36 the field was filled
// with the portfolio's cost, so an old plan is reviewed (saved once) before it is measured.
export const goalPlanId = (plan, ownerId) => plan?.id || `old:${ownerId}`;
export const isGoalPlan = (plan) => plan?.kind === "goal" && plan.isActive !== false && plan.active !== false && plan.status !== "inactive"
  && ["plannedAmount", "yearlyReturn", "endDate"].some((k) => filled(plan[k]));

const costOf = (inv) => num(inv?.quantity) * num(inv?.purchasePrice);
// A gap of less than 0.01 is no gap. Rounded first: 2,000 - 1,999.99 is 0.00999… in the computer.
export const planGap = (v) => {
  const gap = Math.round(v * 1e6) / 1e6;
  return Math.abs(gap) < 0.01 ? 0 : gap;
};

/**
 * The figures of a goal plan. owner: { portfolioId, investmentId? } (investmentId for a plan
 * on one asset). counts(inv) = is it in the cost now. exceptId = a trade left out (the buy
 * being edited).
 */
export function goalPlanProgress(db, plan, owner, counts, exceptId = "") {
  const id = goalPlanId(plan, owner.investmentId || owner.portfolioId);
  const investments = new Map((db?.investments || []).map((inv) => [inv.id, inv]));
  const linked = (db?.trades || []).filter((trade) => trade.planId === id && trade.id !== exceptId
    && trade.portfolioId === owner.portfolioId && (!owner.investmentId || trade.investmentId === owner.investmentId) && investments.has(trade.investmentId));
  const newest = (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.created_at || "").localeCompare(String(a.created_at || ""));
  const buys = linked.filter((trade) => trade.kind === "buy").sort(newest);
  const sales = linked.filter((trade) => trade.kind === "sell").sort(newest);
  const sum = (list, key) => list.reduce((total, trade) => total + num(trade[key]), 0);
  const cost = [...investments.values()]
    .filter((inv) => inv.portfolioId === owner.portfolioId && (!owner.investmentId || inv.id === owner.investmentId))
    .filter((inv) => !inv.isCash && !inv.is_hidden && counts(inv))
    .reduce((total, inv) => total + costOf(inv), 0);
  const planned = num(plan?.plannedAmount);
  const executed = sum(buys, "amount");
  const gap = planGap(planned - executed);
  const remaining = Math.max(0, gap);
  const over = Math.max(0, -gap);
  const noAmount = !(planned > 0);
  const share = noAmount ? 0 : Math.floor((executed / planned) * 100 + 1e-9);
  return {
    id, planned, executed, remaining, over, cost, after: cost + remaining, buys, sales,
    salesAmount: sum(sales, "amount"), salesCost: sum(sales, "costOfSold"),
    noAmount, needsReview: !noAmount && !plan?.amountIsNew,
    pct: remaining === 0 ? Math.max(100, share) : Math.min(99, share), // 100% only when nothing is left
  };
}

/** The goal plans a buy or a sale can be linked to: on its portfolio, or on its asset. */
export function goalPlansFor(db, portfolioId, investmentId) {
  const out = [];
  const portfolio = (db?.portfolios || []).find((p) => p.id === portfolioId);
  if (isGoalPlan(portfolio?.tradingPlan)) out.push({ id: goalPlanId(portfolio.tradingPlan, portfolio.id), scope: "pf", name: portfolio.name, plan: portfolio.tradingPlan, owner: { portfolioId } });
  const asset = investmentId && (db?.investments || []).find((inv) => inv.id === investmentId && inv.portfolioId === portfolioId);
  if (asset && isGoalPlan(asset.tradingPlan)) out.push({ id: goalPlanId(asset.tradingPlan, asset.id), scope: "asset", name: asset.name, plan: asset.tradingPlan, owner: { portfolioId, investmentId } });
  return out;
}

/** The trades with the links to a deleted plan taken off. */
export const withoutPlanLinks = (trades, planId) => ((trades || []).some((trade) => trade.planId === planId)
  ? trades.map((trade) => { if (trade.planId !== planId) return trade; const { planId: gone, ...rest } = trade; return rest; })
  : trades);

/** A price plan's levels, buys and targets: { done, total }. */
export const levelCount = (plan) => {
  const rows = [...(plan?.dcaLevels || []), ...(plan?.takeProfitTargets || [])].filter((r) => filled(r?.value));
  return { done: rows.filter((r) => r.executed).length, total: rows.length };
};

/**
 * The money of all the DCA levels of a price plan, on every asset it covers.
 * assets: [{ cost, quantity }]. null = no levels, or the size of one can't be worked out.
 */
export function dcaTotal(plan, assets, ctx = {}) {
  const rows = (plan?.dcaLevels || []).filter((r) => filled(r?.value));
  if (!rows.length || !assets?.length) return null;
  let total = 0;
  for (const asset of assets) {
    for (const row of rows) {
      const needsCost = row.mode === "percentage" || row.mode === "amount";
      const price = needsCost && !(num(asset.cost) > 0) ? 0 : levelPrice(asset.cost, row.mode, row.value, "down");
      const amount = price > 0 && filled(row.allocation) ? dcaAmount(row, price, { ...ctx, quantity: asset.quantity }) : 0;
      if (!(amount > 0)) return null;
      total += amount;
    }
  }
  return total;
}
