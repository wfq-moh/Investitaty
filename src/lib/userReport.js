// ═══════════════════════════════════════════════════════════════════════════════
// THE EXCEL REPORT OF THE USER (CR-37)
// The app's own numbers on the day of the download, to look at: nothing in the file is a formula.
// Every row is in the currency of its portfolio, and every total in the base currency. The data
// is the market chosen in the app; anything archived is left out, as on the Dashboard.
//
//   buildUserReport({ db, t, lang, base, market, today, app })  →  a workbook for downloadXlsx()
// app: the app's own functions, so the file and the screens can't work a number out differently.
// ═══════════════════════════════════════════════════════════════════════════════
import { num, localDateOf, parseFundingRows, TRADE_KINDS } from "./trades.js";
import { realizedIncomeStatus } from "./transactionStatus.js";
import { shownDueDate, incomeCountYear, yearOfDate, normalizeDepositYears } from "./incomeBasis.js";
import { countsInTotals, statusKind } from "./investmentStatus.js";
import { tradesByInvestment, yearsHeld } from "./yearEnd.js";
import { excelDateSerial } from "./xlsxWriter.js";

const TX = {
  ar: {
    title: "تقرير الاستثمارات", market: "السوق: {m}", asOf: "تاريخ التقرير: {d}", baseIs: "والعملة الأساسية: {c}", rate: "وسعر صرف {c}: {r}", dollar: "الدولار", noRate: "غير مسجل", sep: "، ",
    summary: "الملخص", portfolios: "المحافظ", investments: "الاستثمارات", income: "الأرباح والمصروفات", trades: "الشراء والبيع", tradesTitle: "الشراء والبيع والإيداع والسحب", stats: "الإحصائيات", statsTitle: "الإحصائيات بالسنين",
    rowsSub: "كل سطر بعملة محفظته، والإجمالي بالعملة الأساسية ({c}).", incomeSub: "مرتبة حسب تاريخ الاستحقاق، والإجماليات بالعملة الأساسية ({c}).", tradesSub: "كل سطر بعملة محفظته، ومعه مصدر التمويل.",
    statsSub: "بالعملة الأساسية ({c})، والأسعار كما كانت في آخر كل سنة.", depositYears: " أرباح {y} محسوبة بتاريخ الإيداع.",
    position: "المركز المالي", invested: "المبلغ المستثمر", valueNow: "القيمة الحالية للاستثمارات", cashIn: "النقد في المحافظ", valueWithCash: "إجمالي القيمة مع النقد",
    realized: "المحقق", received: "الأرباح المستلمة", sales: "نتيجة البيع", expenses: "المصروفات", net: "صافي المحقق",
    unrealized: "غير المحقق", paperDiff: "فرق السعر على الورق", scheduledLeft: "أرباح مجدولة لم تصل بعد", spread: "توزيع القيمة على المحافظ",
    archived: "محفظة مؤرشفة واحدة غير محسوبة في هذا التقرير.|محفظتان مؤرشفتان غير محسوبتين في هذا التقرير.|{n} محافظ مؤرشفة غير محسوبة في هذا التقرير.|{n} محفظة مؤرشفة غير محسوبة في هذا التقرير.",
    portfolio: "المحفظة", investment: "الاستثمار", type: "النوع", status: "الحالة", currency: "العملة", quantity: "الكمية", average: "متوسط الشراء", price: "السعر الحالي", value: "القيمة الحالية",
    holdingsValue: "قيمة الاستثمارات", cash: "النقد", withCash: "القيمة مع النقد", diff: "فرق السعر", pct: "النسبة", total: "الإجمالي",
    due: "تاريخ الاستحقاق", amount: "المبلغ", profit: "ربح", expense: "مصروف", scheduled: "الأرباح المجدولة",
    date: "التاريخ", unitPrice: "سعر الوحدة", funding: "مصادر التمويل", salesTotal: "إجمالي نتيجة البيع", and: " و", comma: " و",
    year: "السنة", yearInvested: "المستثمر آخر السنة", yearValue: "القيمة آخر السنة",
  },
  en: {
    title: "Investment Report", market: "Market: {m}", asOf: "Report date: {d}", baseIs: "base currency: {c}", rate: "{c} rate: {r}", dollar: "US dollar", noRate: "not set", sep: ", ",
    summary: "Summary", portfolios: "Portfolios", investments: "Investments", income: "Income & Expenses", trades: "Buy & Sell", tradesTitle: "Buys, Sells, Deposits & Withdrawals", stats: "Statistics", statsTitle: "Statistics by Year",
    rowsSub: "Each row is in its portfolio's currency. The total is in the base currency ({c}).", incomeSub: "Sorted by due date. The totals are in the base currency ({c}).", tradesSub: "Each row is in its portfolio's currency, with its funding source.",
    statsSub: "In the base currency ({c}), at the prices of the end of each year.", depositYears: " Income of {y} is counted by deposit date.",
    position: "Financial Position", invested: "Amount invested", valueNow: "Current value of investments", cashIn: "Cash in portfolios", valueWithCash: "Total value with cash",
    realized: "Realized", received: "Income received", sales: "Sale gain / loss", expenses: "Expenses", net: "Net realized result",
    unrealized: "Unrealized", paperDiff: "Unrealized price gain / loss", scheduledLeft: "Scheduled income not received yet", spread: "Value by Portfolio",
    archived: "{n} archived portfolio is not counted in this report.|{n} archived portfolios are not counted in this report.",
    portfolio: "Portfolio", investment: "Investment", type: "Type", status: "Status", currency: "Currency", quantity: "Quantity", average: "Average purchase price", price: "Current price", value: "Current value",
    holdingsValue: "Investments value", cash: "Cash", withCash: "Value with cash", diff: "Price gain / loss", pct: "Change %", total: "Total",
    due: "Due date", amount: "Amount", profit: "Income", expense: "Expense", scheduled: "Scheduled income",
    date: "Date", unitPrice: "Unit price", funding: "Funding sources", salesTotal: "Total sale gain / loss", and: " and ", comma: ", ",
    year: "Year", yearInvested: "Invested at year end", yearValue: "Value at year end",
  },
};

// The look the Prince approved (BA/excel-export/investaty-user-report-sample-ar.xls).
const GREEN = "047857";
const under = { side: "bottom", color: "E2E8F0" };
const over = { side: "top", color: "94A3B8" };
const GAIN = '[Color10]+#,##0;[Red]-#,##0;"—"';
const GAIN_PCT = '[Color10]+0.0%;[Red]-0.0%;"—"';
const chip = (color, fill) => ({ size: 10, bold: true, color, fill, line: under, align: "center" });
const sum = (format) => ({ bold: true, fill: "F1F5F9", line: over, format });
export const REPORT_STYLES = {
  plain: {},
  title: { size: 18, bold: true },
  sub: { size: 10, color: "64748B", valign: "top" },
  head: { size: 10, bold: true, color: "FFFFFF", fill: GREEN },
  section: { size: 12, bold: true, color: GREEN, line: { side: "bottom", color: GREEN, style: "medium" }, valign: "bottom" },
  text: { line: under },
  name: { bold: true, line: under },
  whole: { line: under, format: "#,##0" },
  strong: { bold: true, line: under, format: "#,##0" },
  cents: { line: under, format: "#,##0.00" },
  exact: { line: under, format: "#,##0.00#######" }, // a quantity or a price with a fraction
  year: { bold: true, line: under, format: "0" },
  gain: { line: under, format: GAIN },
  gainPct: { line: under, format: GAIN_PCT },
  share: { line: under, format: "0.0%" },
  date: { line: under, format: "dd/mm/yyyy" },
  bar: { size: 10, color: "059669", line: under },
  collected: chip("166534", "DCFCE7"),
  deposited: chip("92400E", "FEF3C7"),
  scheduled: chip("1E40AF", "DBEAFE"),
  cancelled: chip("475569", "F1F5F9"),
  sumText: sum(),
  sumWhole: sum("#,##0"),
  sumCents: sum("#,##0.00"),
  sumGain: sum(GAIN),
  sumPct: sum(GAIN_PCT),
};

const DASH = "—";
const fill = (text, values) => Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);
const add = (list, of) => list.reduce((total, item) => total + of(item), 0);
const ratio = (part, whole) => (whole > 0 ? part / whole : 0);
const shortDate = (iso) => iso.split("-").reverse().join("/");
const currencyName = (code, lang) => {
  try { return new Intl.DisplayNames([lang], { type: "currency" }).of(code) || code; } catch { return code; }
};
const plainAmount = (value) => num(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
// Points in the sample → the character widths an xlsx file is written in.
const charsOf = (points) => Math.round((((points * 4) / 3 - 5) / 7) * 10) / 10;

export function buildUserReport({ db, t, lang, base, market, today, app }) {
  const X = TX[lang] || TX.en;
  const rtl = lang === "ar";
  const shown = (list) => (list || []).filter((item) => !item.is_hidden);
  const portfolios = shown(db.portfolios);
  const portfolioById = new Map(portfolios.map((item) => [item.id, item]));
  const investments = shown(db.investments).filter((inv) => portfolioById.has(inv.portfolioId));
  const investmentById = new Map(investments.map((inv) => [inv.id, inv]));
  const holdings = investments.filter((inv) => !inv.isCash);
  const transactions = shown(db.transactions);
  const trades = (db.trades || []).filter((trade) => portfolioById.has(trade.portfolioId) && investmentById.has(trade.investmentId));
  const currencyOf = (portfolioId) => app.portfolioCurrency(db, portfolioId);
  const toBase = (value, portfolioId) => app.toBaseAmount(db, value, currencyOf(portfolioId), base);
  const inBase = (list, of) => add(list, (item) => toBase(of(item), item.portfolioId));
  const amountOf = (item) => num(item.amount);

  // ── The figures, each with the rule of the screen that shows it ──
  const counted = holdings.filter(countsInTotals);
  const cashAccounts = investments.filter((inv) => inv.isCash && countsInTotals(inv));
  const cost = (inv) => app.costBasis(inv);
  const value = (inv) => app.investmentValue(inv, db);
  const live = transactions.filter((tx) => !app.isCancelledTransaction(tx));
  // The profit of a sale is in the sale result, and only there.
  const incomes = live.filter((tx) => tx.type === "income" && !tx.tradeId);
  const received = incomes.filter((tx) => realizedIncomeStatus(tx));
  const scheduled = incomes.filter((tx) => !realizedIncomeStatus(tx));
  const paid = live.filter((tx) => tx.type === "expense" && realizedIncomeStatus(tx));
  const sales = trades.filter((trade) => trade.kind === TRADE_KINDS.SELL);
  const resultOf = (trade) => num(trade.realized);
  const totals = {
    invested: inBase(counted, cost), value: inBase(counted, value), cash: inBase(cashAccounts, value),
    received: inBase(received, amountOf), scheduled: inBase(scheduled, amountOf), expenses: inBase(paid, amountOf), sales: inBase(sales, resultOf),
  };
  totals.all = totals.value + totals.cash;
  totals.diff = totals.value - totals.invested;
  totals.net = totals.received + totals.sales - totals.expenses;

  // ── Cells ──
  const baseName = currencyName(base, lang);
  const text = (v) => ({ v, s: "text" });
  const name = (v) => ({ v, s: "name" });
  const whole = (v) => ({ v, s: "whole" });
  const gain = (v) => ({ v, s: "gain" });
  const gainPct = (v) => ({ v, s: "gainPct" });
  const fine = (v, usual) => ({ v, s: Number.isInteger(v) || (usual === "cents" && Math.abs(v) >= 1) ? usual : "exact" });
  const total = (v, s = "sumText") => ({ v, s });
  const dateCell = (day) => ({ v: excelDateSerial(day) ?? "", s: "date" });
  // A table sheet: the title, a line about it, the header, the rows, then the totals.
  const table = (sheetName, title, sub, columns, rows, sums, { filter = true } = {}) => {
    const lines = [
      { height: 36, cells: [{ v: title, s: "title" }] },
      { height: 20, cells: [{ v: sub, s: "sub" }] },
      { height: 28, cells: columns.map(([header]) => ({ v: header, s: "head" })) },
      ...rows.map((cells) => ({ cells })),
      ...sums.map((cells) => ({ height: 26, cells })),
    ];
    // As wide as in the sample, or as its longest text needs.
    const widths = columns.map(([header, points], c) => Math.max(
      charsOf(points),
      Math.min(60, Math.max(String(header).length, ...[...rows, ...sums].map((cells) => (typeof cells[c]?.v === "string" ? cells[c].v.length : 0))) + 3),
    ));
    return { name: sheetName, rtl, widths, lines, freeze: 3, filter: filter ? { from: 3, to: 3 + rows.length } : null };
  };

  // ── 1. Summary ──
  const foreign = [...new Set(portfolios.map((item) => currencyOf(item.id)))].filter((code) => code !== base);
  const rates = foreign.map((code) => {
    const rate = app.toBaseAmount(db, 1, code, base);
    return fill(X.rate, { c: code === "USD" ? X.dollar : currencyName(code, lang), r: rate > 0 ? String(Number(rate.toFixed(4))) : X.noRate });
  });
  const empty = (s) => [{ v: "", s }, { v: "", s }, { v: "", s }];
  const section = (label, height = 32) => ({ height, cells: [{ v: label, s: "section" }, ...empty("section")] });
  const line = (label, cell, third) => ({ cells: [text(label), cell, third || text(""), text("")] });
  const sumLine = (label, v, s) => ({ cells: [total(label), total(v, s), total(""), total("")] });
  const withCashOf = (portfolioId) => inBase([...counted, ...cashAccounts].filter((inv) => inv.portfolioId === portfolioId), value);
  const archivedCount = (db.portfolios || []).length - portfolios.length;
  const summary = {
    name: X.summary,
    rtl,
    widths: [210, 120, 80, 230].map(charsOf),
    lines: [
      { height: 36, cells: [{ v: X.title, s: "title" }] },
      ...(market ? [{ height: 18, cells: [{ v: fill(X.market, { m: market }), s: "sub" }] }] : []),
      { height: 20, cells: [{ v: [fill(X.asOf, { d: shortDate(today) }), fill(X.baseIs, { c: baseName }), ...rates].join(X.sep), s: "sub" }] },
      section(X.position, 28),
      line(X.invested, whole(totals.invested)),
      line(X.valueNow, whole(totals.value)),
      line(X.cashIn, whole(totals.cash)),
      sumLine(X.valueWithCash, totals.all, "sumWhole"),
      section(X.realized),
      line(X.received, gain(totals.received)),
      line(X.sales, gain(totals.sales)),
      line(X.expenses, gain(-totals.expenses)),
      sumLine(X.net, totals.net, "sumGain"),
      section(X.unrealized),
      line(X.paperDiff, gain(totals.diff), gainPct(ratio(totals.diff, totals.invested))),
      line(X.scheduledLeft, whole(totals.scheduled)),
      section(X.spread),
      ...portfolios.map((item) => {
        const all = withCashOf(item.id);
        const share = ratio(all, totals.all);
        return { cells: [text(item.name || DASH), whole(all), { v: share, s: "share" }, { v: "█".repeat(Math.max(0, Math.min(50, Math.round(share * 50)))), s: "bar" }] };
      }),
      ...(archivedCount > 0 ? [{ height: 24, cells: [{ v: app.countPhrase(X.archived, archivedCount), s: "sub" }] }] : []),
    ],
  };

  // ── 2. Portfolios ──
  const portfolioRows = portfolios.map((item) => {
    const mine = (list) => list.filter((entry) => entry.portfolioId === item.id);
    const own = mine(counted);
    const invested = add(own, cost);
    const worth = add(own, value);
    const cash = add(mine(cashAccounts), value);
    return [
      name(item.name || DASH), text(item.type || ""), text(currencyOf(item.id)), whole(own.filter((inv) => num(inv.quantity) > 0).length),
      whole(invested), whole(worth), whole(cash), { v: worth + cash, s: "strong" }, gain(worth - invested), gainPct(ratio(worth - invested, invested)),
      whole(add(mine(received), amountOf)), gain(add(mine(sales), resultOf)),
    ];
  });
  const portfoliosSheet = table(X.portfolios, X.portfolios, fill(X.rowsSub, { c: baseName }),
    [[X.portfolio, 130], [X.type, 90], [X.currency, 65], [X.investments, 85], [X.invested, 105], [X.holdingsValue, 115], [X.cash, 80], [X.withCash, 110], [X.diff, 90], [X.pct, 75], [X.received, 110], [X.sales, 90]],
    portfolioRows,
    [[total(X.total), total(""), total(base), total(counted.filter((inv) => num(inv.quantity) > 0).length, "sumWhole"), total(totals.invested, "sumWhole"), total(totals.value, "sumWhole"), total(totals.cash, "sumWhole"), total(totals.all, "sumWhole"),
      total(totals.diff, "sumGain"), total(ratio(totals.diff, totals.invested), "sumPct"), total(totals.received, "sumWhole"), total(totals.sales, "sumGain")]]);

  // ── 3. Investments: one that is not in the totals (closed) has no value, and keeps its income ──
  const statusText = (status) => t[{ active: "active", paused: "paused", closed: "closed" }[statusKind(status)]] || String(status || "");
  const investmentRows = portfolios.flatMap((item) => holdings.filter((inv) => inv.portfolioId === item.id).map((inv) => {
    const on = countsInTotals(inv);
    const diff = value(inv) - cost(inv);
    return [
      name(inv.name || DASH), text(item.name || DASH), text(statusText(inv.status)), text(currencyOf(item.id)),
      fine(num(inv.quantity), "whole"), fine(num(inv.purchasePrice), "cents"), fine(num(app.effectiveCurrentPrice(db, inv)), "cents"),
      ...(on ? [whole(cost(inv)), { v: value(inv), s: "strong" }, gain(diff), gainPct(ratio(diff, cost(inv)))] : [text(DASH), text(DASH), text(DASH), text(DASH)]),
      whole(add(received.filter((tx) => tx.investmentId === inv.id), amountOf)),
    ];
  }));
  const investmentsSheet = table(X.investments, X.investments, fill(X.rowsSub, { c: baseName }),
    [[X.investment, 140], [X.portfolio, 120], [X.status, 65], [X.currency, 65], [X.quantity, 70], [X.average, 100], [X.price, 95], [X.invested, 105], [X.value, 100], [X.diff, 85], [X.pct, 75], [X.received, 110]],
    investmentRows,
    [[total(X.total), total(""), total(""), total(base), total(""), total(""), total(""), total(totals.invested, "sumWhole"), total(totals.value, "sumWhole"), total(totals.diff, "sumGain"), total(ratio(totals.diff, totals.invested), "sumPct"), total(totals.received, "sumWhole")]]);

  // ── 4. Income and expenses, the oldest first, those with no date last ──
  const byDay = (a, b) => (!a.day !== !b.day ? (a.day ? -1 : 1) : a.day.localeCompare(b.day)) || String(a.item.created_at || "").localeCompare(String(b.item.created_at || ""));
  const listed = (list, dayOf) => list.map((item) => ({ item, day: dayOf(item) ? localDateOf(dayOf(item)) : "" })).sort(byDay);
  const incomeRows = listed(transactions.filter((tx) => !tx.tradeId && (tx.type === "income" || tx.type === "expense")), shownDueDate).map(({ item: tx, day }) => {
    const key = app.coreStatusKey(tx.status);
    return [
      dateCell(day), name(investmentById.get(tx.investmentId)?.name || DASH), text(portfolioById.get(tx.portfolioId)?.name || DASH), text(tx.type === "income" ? X.profit : X.expense),
      { v: app.transactionStatusLabel(tx.status, t), s: key || "text" }, { v: amountOf(tx), s: "cents" }, text(currencyOf(tx.portfolioId)),
    ];
  });
  const incomeSum = (label, v) => [total(label), total(""), total(""), total(""), total(""), total(v, "sumCents"), total(base)];
  const incomeSheet = table(X.income, X.income, fill(X.incomeSub, { c: baseName }),
    [[X.due, 125], [X.investment, 150], [X.portfolio, 130], [X.type, 80], [X.status, 80], [X.amount, 100], [X.currency, 65]],
    incomeRows,
    [incomeSum(X.received, totals.received), incomeSum(X.scheduled, totals.scheduled), incomeSum(X.expenses, totals.expenses)]);

  // ── 5. Buys, sales, deposits and withdrawals ──
  const fundingText = (rows) => {
    const list = parseFundingRows(rows).filter((row) => row.source);
    if (list.length < 2) return list[0]?.source || "";
    const parts = list.map((row) => `${row.source} ${plainAmount(row.amount)}`);
    return `${parts.slice(0, -1).join(X.comma)}${X.and}${parts[parts.length - 1]}`;
  };
  const kindText = { buy: t.buy, sell: t.sell, deposit: t.deposit, withdraw: t.withdraw };
  const tradeRows = listed(trades, (trade) => trade.date).map(({ item: trade, day }) => {
    const inv = investmentById.get(trade.investmentId);
    return [
      dateCell(day), text(kindText[trade.kind] || trade.kind), text(portfolioById.get(trade.portfolioId)?.name || DASH), inv.isCash ? text(X.cash) : name(inv.name || DASH),
      inv.isCash ? whole("") : fine(num(trade.quantity), "whole"), inv.isCash ? whole("") : fine(num(trade.price), "cents"), { v: amountOf(trade), s: "strong" }, text(currencyOf(trade.portfolioId)),
      gain(trade.kind === TRADE_KINDS.SELL ? resultOf(trade) : ""), text(fundingText(trade.funding)),
    ];
  });
  const tradesSheet = table(X.trades, X.tradesTitle, X.tradesSub,
    [[X.date, 125], [X.type, 70], [X.portfolio, 125], [X.investment, 140], [X.quantity, 70], [X.unitPrice, 90], [X.amount, 90], [X.currency, 65], [X.sales, 90], [X.funding, 260]],
    tradeRows,
    [[total(X.salesTotal), total(""), total(""), total(""), total(""), total(""), total(""), total(base), total(totals.sales, "sumGain"), total("")]]);

  // ── 6. Year by year: income by the basis chosen for each year, and what was held at its end ──
  const currentYear = Number(today.slice(0, 4));
  const depositYears = normalizeDepositYears(db.settings?.incomeDepositYears);
  const byInvestment = tradesByInvestment(trades);
  const yearOf = {
    income: (tx) => incomeCountYear(tx, depositYears),
    expense: (tx) => yearOfDate(shownDueDate(tx) || tx.created_at),
    sale: (trade) => yearOfDate(trade.date),
  };
  const years = [...new Set([
    currentYear,
    ...holdings.flatMap((inv) => [...yearsHeld(inv, byInvestment.get(inv.id), currentYear)]),
    ...received.map(yearOf.income), ...paid.map(yearOf.expense), ...sales.map(yearOf.sale),
  ])].filter(Boolean).sort((a, b) => a - b);
  const yearRows = years.map((year) => {
    const income = inBase(received.filter((tx) => yearOf.income(tx) === year), amountOf);
    const spent = inBase(paid.filter((tx) => yearOf.expense(tx) === year), amountOf);
    const sold = inBase(sales.filter((trade) => yearOf.sale(trade) === year), resultOf);
    const held = year > currentYear ? null : holdings.map((inv) => app.yearEndFigures(db, inv, byInvestment.get(inv.id), year, currentYear, base)).filter(Boolean);
    const invested = add(held || [], (item) => item.invested);
    const worth = add(held || [], (item) => item.value);
    return [
      { v: year, s: "year" }, whole(income), gain(sold), whole(spent), gain(income + sold - spent),
      ...(held ? [whole(invested), whole(worth), gain(worth - invested), gainPct(ratio(worth - invested, invested))] : [text(DASH), text(DASH), text(DASH), text(DASH)]),
    ];
  });
  const pickedYears = depositYears.filter((year) => years.includes(year)).sort((a, b) => a - b);
  // The price difference of the years is never added up: each year is measured from the cost.
  const statsSheet = table(X.stats, X.statsTitle, fill(X.statsSub, { c: baseName }) + (pickedYears.length ? fill(X.depositYears, { y: pickedYears.join(X.sep) }) : ""),
    [[X.year, 85], [X.received, 110], [X.sales, 90], [X.expenses, 90], [X.net, 100], [X.yearInvested, 125], [X.yearValue, 115], [X.paperDiff, 135], [X.pct, 75]],
    yearRows,
    [[total(X.total), total(totals.received, "sumWhole"), total(totals.sales, "sumGain"), total(totals.expenses, "sumWhole"), total(totals.net, "sumGain"), total(""), total(""), total(""), total("")]],
    { filter: false });

  return { styles: REPORT_STYLES, sheets: [summary, portfoliosSheet, investmentsSheet, incomeSheet, tradesSheet, statsSheet], totals };
}
