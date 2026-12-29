import React, { useState, useEffect, useLayoutEffect, createContext, useContext, useCallback, useRef, useMemo, useId } from "react";
import { createPortal } from "react-dom";
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import {
  X, Trash2, Check, Edit3, MoreVertical, BookOpen,
  RefreshCw, ChevronDown, ChevronRight, ChevronLeft, Plus, Settings,
  TrendingUp, Wallet, DollarSign, BarChart2, Globe, LogOut,
  Cloud, Shield, Layers, Tag, FolderOpen, ArrowUpRight, PieChart as PieChartIcon,
  ArrowDownRight, Eye, EyeOff, AlertCircle, CheckCircle2, ChevronUp,
  Menu, Search, Landmark, ListTree, CircleDollarSign, Lock, Unlock, Undo2, RotateCcw, Calendar, Info, Download, CheckSquare,
} from "lucide-react";
import { supabase, hasSupabaseConfig, hasSupabaseClient } from "./lib/supabaseClient";
import { GOOGLE_CLIENT_ID, GOOGLE_API_KEY, EMERGENCY_OWNER_SHA256 } from "./lib/config";
import { normalizeRole, getRolePermissions, canManageUsers as roleCanManageUsers, isOwnerEntry, isDeletedEntry, LOCKED_STATUSES, canActOnUser } from "./lib/permissions";
import * as usersApi from "./lib/usersApi";
import {
  CORE_TX_STATUSES, sameStatus, statusValueFor, todayIso,
  migrateTransactionStatuses, needsTransactionStatusMigration,
  realizedIncomeStatus, isRealizedIncomeTransaction,
} from "./lib/transactionStatus";
import { storedDueDate, shownDueDate, yearOfDate, normalizeDepositYears, incomeCountDate, incomeCountYear, pickableIncomeYears, movedDueYears } from "./lib/incomeBasis"; // CR-34
import {
  INVESTMENT_RETURN_SOURCE, TRADE_KINDS, MONEY_TOLERANCE, num, isCashInvestment, isInvestmentReturnSource,
  cashInvestmentOf, newCashInvestment, parseFundingRows, fundingTotal, replayInvestmentTrades,
  deriveTradeState, tradeErrorKey, cashFirstInPortfolio, migrateTrades, needsTradeMigration,
  cashEntries, replayCash, openingTradeFor, cleanMoney,
} from "./lib/trades";
import { downloadXlsx } from "./lib/xlsxWriter";
import { DEFAULT_CALENDAR, DEFAULT_DATE_FORMAT, dateFormatsFor, setDatePrefs, getDatePrefs, formatDate, formatDateWithTime } from "./lib/dates"; // CR-32
import DateField, { focusBadDate } from "./DateField"; // CR-32: the app's own calendar
import {
  planKindForType, assetWordKey, levelPrice, entryMid, plannedQuantity, dcaSizeUnit, tpSizeUnit,
  dcaAmount, dcaUnits, tpUnits, tpAmount, pricePlanMetrics, validatePricePlan, goalExpectedProfit,
  findPlannedAssetMatch, findPlannedPortfolioMatch, DCA_SIZE_UNITS, TP_SIZE_UNITS, GOAL_FREQUENCIES, GOAL_AT_MATURITY,
} from "./lib/tradingPlans";
import BackupService from "./services/BackupService";
import { DRIVE_DB_PATH, clearDriveFolderCache, ensureDriveOk, getDriveAppFolders, setDriveUnauthorizedHandler } from "./services/DrivePaths";
import pkg from "../package.json";

// ═══════════════════════════════════════════════════════════════════════════════
// CONFIG
// ═══════════════════════════════════════════════════════════════════════════════
// CR-16: Google keys and the owner email live in .env (see src/lib/config.js).
const CLIENT_ID = GOOGLE_CLIENT_ID;
const API_KEY = GOOGLE_API_KEY;
const REQUIRED_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email",
];
const DB_FILENAME = "investitaty_db.json";
const DB_RELATIVE_PATH = `${DRIVE_DB_PATH}/${DB_FILENAME}`;
const AUTH_STORAGE_KEY = "investitaty_auth_v1";
const AUTH_CONSENT_STORAGE_KEY = "investitaty_auth_consent_v1";
const AUTH_LOGIN_DAY_KEY = "investitaty_auth_login_day_v1";
const TAB_STORAGE_KEY = "investitaty_active_tab_v1";
const SIDEBAR_STATUS_STORAGE_KEY = "sidebarStatus";
const POST_LOGIN_REDIRECT_KEY = "investitaty_post_login_redirect_v1";
const SESSION_EXPIRED_NOTICE_KEY = "investitaty_session_expired_notice_v1";
const SESSION_EXPIRED_MESSAGE_KEY = "investitaty_session_expired_message_v1";
const PORTFOLIOS_COLLAPSE_STORAGE_KEY = "investitaty_portfolios_collapsed_v1";
const PORTFOLIOS_UI_STORAGE_KEY = "investitaty_portfolios_ui_v1";
const INVESTMENTS_COLLAPSE_STORAGE_KEY = "investitaty_investments_collapsed_v1";
const SELECTED_COUNTRY_STORAGE_KEY = "investitaty_selected_country_v1";
const INACTIVITY_TIMEOUT_MS = 20 * 60 * 1000;
// Diagnostics (Prince, 2026-12-12): every automatic sign-out writes its reason to the
// console and keeps the last one in localStorage, so it can still be read after the page
// has gone back to the sign-in screen (it is printed again when the app opens).
const LAST_SIGNOUT_KEY = "investaty_last_signout_v1";
const SIGNED_IN_AT_KEY = "investaty_signed_in_at_v1";
const recordSignOutReason = (reason, details = {}) => {
  let minutesSinceSignIn = null;
  try {
    const at = Number(localStorage.getItem(SIGNED_IN_AT_KEY));
    if (at > 0) minutesSinceSignIn = Math.round((Date.now() - at) / 600) / 100;
  } catch (_) {}
  const entry = { reason, at: new Date().toString(), minutesSinceSignIn, ...details };
  try { localStorage.setItem(LAST_SIGNOUT_KEY, JSON.stringify(entry)); } catch (_) {}
  console.warn(`[Investaty] Signed out: ${reason}`, entry);
};
const markSignedInNow = () => {
  try { localStorage.setItem(SIGNED_IN_AT_KEY, String(Date.now())); } catch (_) {}
};
const USERS_POLL_INTERVAL_MS = 5000;
const AUTH_DEBUG_PREFIX = "[AuthFlow]";
// ─── CR-28 item 7: Google sign-in by a full-page redirect (no popup anywhere) ──────
// The OAuth implicit flow gives the same 1-hour access token as the old popup. A random
// state is kept in sessionStorage before leaving and checked on return; the token is
// taken out of the address at once, before anything is drawn, so a refresh or the Back
// button never uses it again.
const GOOGLE_STATE_KEY = "investaty_google_state_v1";
const GOOGLE_RETRY_KEY = "investaty_google_consent_retry_v1";
const googleRedirectUri = () => `${window.location.origin}/`;
const GOOGLE_RETURN = (() => {
  if (typeof window === "undefined") return null;
  const hash = String(window.location.hash || "");
  if (!/(^#|&)(access_token|error|state)=/.test(hash)) return null;
  const params = new URLSearchParams(hash.slice(1));
  if (!params.has("state")) return null;
  let expected = null;
  let retried = false;
  try {
    expected = sessionStorage.getItem(GOOGLE_STATE_KEY);
    retried = sessionStorage.getItem(GOOGLE_RETRY_KEY) === "1";
    sessionStorage.removeItem(GOOGLE_STATE_KEY);
    sessionStorage.removeItem(GOOGLE_RETRY_KEY);
  } catch (_) {}
  try { window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search); } catch (_) {}
  if (!expected || params.get("state") !== expected) return { error: "state_mismatch", retried };
  if (params.get("error")) return { error: params.get("error"), retried };
  if (!params.get("access_token")) return { error: "no_token", retried };
  return { access_token: params.get("access_token"), scope: params.get("scope") || "", expires_in: params.get("expires_in"), retried };
})();
const randomGoogleState = () => {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};
// WhatsApp, Instagram and Facebook browsers: Google refuses sign-in there.
const IN_APP_BROWSER = typeof navigator !== "undefined" && /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(navigator.userAgent || "");
const IS_ANDROID = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent || "");
const ARCHIVED_FILTER = "__archived__";
// CR-03: a filter value for a custom transaction status from Settings (prefix + its name).
const CUSTOM_STATUS_FILTER = "__status__:";
const RUNTIME_ENV = String(pkg?.environment || "").trim().toLowerCase();
const DISABLE_SUPABASE = pkg.disableSupabase === true;

// ─── New nested schema ────────────────────────────────────────────────────────
// portfolios[]  → investments[]  → transactions[]
// lookup categories stored in settings for dropdown menus
// CR-27: version of the rule that turns income into cash movements (2 = Deposited goes
// into the cash, Collected goes out of it). Data saved under an older rule is migrated once.
const CASH_RULE_VERSION = 2;
// CR-28: the status the Investments page opens on.
const DEFAULT_INVESTMENT_STATUS = "Active";
const INITIAL_SCHEMA = {
  settings: {
    portfolioTypes:   ["Real Estate", "Stocks", "Crypto", "Bonds", "Commodities", "ETF", "Private Equity"],
    riskLevels:       ["Low", "Medium", "High", "Speculative"],
    fundingSources:   ["Personal Savings", "Bank Loan", "Brokerage", "Exchange", "Partner Capital", INVESTMENT_RETURN_SOURCE], // CR-21: Investment Return is fixed
    investmentMethods: ["Lump Sum", "DCA", "SIP", "Manual"],
    investmentTargets: ["Growth", "Income", "Balanced"],
    investmentStatuses: ["Active", "Paused", "Closed"],
    transactionStatuses: ["Scheduled", "Deposited", "Collected", "Cancelled"], // CR-03
    transactionCategories: ["Rental Income", "Dividend", "Capital Gain", "Interest", "Maintenance", "Management Fee", "Tax", "Insurance", "Other"],
    currencies:       ["USD", "SAR", "AED", "EUR", "GBP"],
    countries: ["USA", "Saudi Arabia", "Egypt"],
    countryBaseCurrencies: { USA: "USD", "Saudi Arabia": "USD", Egypt: "USD" },
    defaultCountry: "USA",
    baseCurrency: "USD",
    cashRuleVersion: CASH_RULE_VERSION, // CR-27: new data starts on the new cash rule
    calendarType: DEFAULT_CALENDAR, // CR-32: how dates are shown, see src/lib/dates.js
    dateFormat: DEFAULT_DATE_FORMAT,
    incomeDepositYears: [], // CR-34: the years counted by deposit date, see src/lib/incomeBasis.js
    currencyRates: { USD: 1, SAR: 3.75, AED: 3.67, EUR: 0.92, GBP: 0.79 },
  },
  portfolios:   [],   // { id, name, type, currency, risk, status, color, current_price, notes, created_at, is_hidden }
  investments:  [],   // { id, portfolioId, name, quantity, purchasePrice, currentPrice, purchaseDate, startDate, endDate, investmentMethod, risk, funding:[{source,amount}], notes, status, is_hidden, created_at }
  transactions: [],   // { id, investmentId, portfolioId, category, amount, date, dueDate, depositedAt, collectedAt, type:"income"|"expense", notes, status:"Scheduled"|"Deposited"|"Collected"|"Cancelled", is_hidden, created_at }
  priceHistory: [],   // { id, investmentId, investmentName, purchasePrice, currentPrice, timestamp, created_at }
  trades:       [],   // CR-21, see src/lib/trades.js
  plannedPortfolios: [], // CR-31, see src/lib/tradingPlans.js: { id, name, type, country, currency, tradingPlan, created_at }
  plannedAssets:     [], // CR-31: { id, portfolioId | plannedPortfolioId, name, symbol, entryFrom, entryTo, plannedAmount, currentPrice, tradingPlan, created_at }
};

// ═══════════════════════════════════════════════════════════════════════════════
// i18n — Arabic / English
// ═══════════════════════════════════════════════════════════════════════════════
const TRANSLATIONS = {
  en: {
    appName: "Investaty",
    appTagline: "Professional Investment Manager",
    signIn: "Sign in with Google",
    connecting: "Connecting...",
    goingToGoogle: "Going to Google…",
    signInNotCompleted: "Sign-in wasn’t completed. Please try again.",
    openInBrowserTitle: "Open Investaty in your browser",
    openInBrowserBody: "Google sign-in doesn’t work inside this app. Open the link in Chrome or Safari.",
    copyLink: "Copy link",
    linkCopied: "Link copied ✓",
    openInChrome: "Open in Chrome",
    inAppHint: "Or tap ⋯ at the top of the screen, then “Open in browser”.",
    continueAnyway: "Continue anyway",
    loadingApis: "Loading Google APIs...",
    privacyFirst: "Privacy-First",
    driveSynced: "Drive-Synced",
    privacyNote: "Your data is stored exclusively in your own Google Drive. We never see your investments.",
    loading: "LOADING YOUR PORTFOLIO...",
    synced: "SYNCED",
    syncing: "SYNCING...",
    notSaved: "NOT SAVED", // CR-02
    sync: "Sync",
    signOut: "Sign Out",
    planningUnit: "Planning Unit",
    dashboard: "Dashboard",
    portfolios: "Portfolios",
    investments: "Investments",
    transactions: "Transactions",
    stockAnalysis: "Trading Plan Center",
    // CR-26: sidebar
    mainMenu: "Main menu",
    openMenu: "Open menu",
    closeMenu: "Close menu",
    expandMenu: "Expand menu",
    collapseMenu: "Collapse menu",
    pagesIn: "Pages in {name}",
    syncSavedDrive: "Saved to Google Drive",
    syncSavingNow: "Saving…",
    syncNotSavedNow: "Not saved",
    syncLastAt: "Last sync {time} · click to sync",
    syncClickToSync: "Click to sync",
    syncKeepOpen: "Keep this page open",
    syncRetryHint: "Unsaved changes · click to retry",
    themeLabel: "Theme",
    themeLight: "Light",
    themeDark: "Dark",
    switchTheme: "Switch theme",
    statistics: "Statistics",
    settings: "Settings",
    goodMorning: "Good morning",
    goodAfternoon: "Good afternoon",
    goodEvening: "Good evening",
    totalPortfolioValue: "Total Portfolio Value",
    totalActivePrincipal: "Amount invested",
    amountInvestedHint: "Cost of active investments, cash excluded.",
    totalAnnualIncomeYear: "Total Annual Income {year}",
    expectedAnnualIncomeYear: "Expected Annual Income {year}",
    achievedVsExpectedIncome: "Percentage of achieved income vs. expected target.",
    expectedVsPrincipalIncome: "Expected income ratio vs the amount invested.",
    totalIncome: "Total Income",
    incomeYearLabel: "Income {year}",
    collectedTransactions: "collected transactions",
    depositedTransactions: "deposited transactions",
    performanceVsPrincipal: "vs amount invested",
    capitalGains: "Capital Gains",
    activePositions: "active positions",
    dividendsCapital: "income + capital gains",
    unrealised: "unrealised",
    payments: "payments",
    portfolioOverview: "Portfolio Overview",
    portfolioList: "Portfolios",
    scrollHint: "← scroll →",
    noPortfolioData: "No portfolios yet. Create your first portfolio below.",
    assetAllocation: "Asset Allocation",
    upcomingCashFlow: "Upcoming Cash Flow",
    // CR-26: Dashboard
    incomeOfYear: "{year} income",
    ofExpected: "of expected",
    achievedWord: "achieved",
    collectedCountLink: "{n} collected",
    depositedCountLink: "{n} deposited",
    expectedEquals: "Expected =",
    ofPrincipalShort: "of amount invested",
    inclCash: "incl. cash",
    allScheduledLink: "All scheduled transactions →",
    allScheduledLinkN: "All scheduled transactions ({n}) →",
    showAllSources: "Show all sources ({n})",
    allocBySub: "By portfolio type · current value",
    typesCount: "{n} types",
    sourcesCount: "{n} sources",
    fundingClickSub: "click a source to see its investments",
    allPortfoliosLink: "All portfolios →",
    investmentsCountShort: "{n} investments",
    inDays: "in {n} days",
    fundingSourcesDistribution: "Funding Sources Distribution",
    activeInvestments: "Active Investments",
    statisticsCenter: "Statistics Center",
    yearFilter: "Year Filter",
    allYears: "All Years",
    yearLabel: "Year",
    riskLevelLabel: "Risk Level",
    lowLabel: "Low",
    mediumLabel: "Medium",
    highLabel: "High",
    transactionStatusLabel: "Transaction Status",
    allPortfolios: "All Portfolios",
    totalCapitalLabel: "Total amount invested",
    grandTotalLabel: "Grand Total",
    totalLabel: "Total",
    investmentVolumeRiskMatrix: "Investment Volume vs Risk Matrix",
    annualProfitsByRiskLevel: "Annual Profits by Risk Level",
    annualProfitsByStatus: "Annual Profits by Transaction Status",
    totalProfitsPerMonth: "Total Profits per Month",
    stAmountsIn: "All amounts in",
    stMoreFilters: "More filters",
    stDone: "Done",
    stRemoveFilter: "Remove filter: {f}",
    dateType: "Date type",
    activeFiltersCount: "{n} active",
    listSep: ", ",
    stViewAs: "View as",
    stChart: "Chart",
    stTable: "Table",
    stRealized: "Realized",
    stExpected: "Expected",
    stLoss: "← Loss",
    stGain: "Gain →",
    stCashExcluded: "Cash excluded",
    stIncomeInPeriod: "Income in period",
    stIncomeSub: "Realized, of expected {e} · {p}",
    stIncomeRealizedLine: "Realized {p}",
    stIncomeExpectedLine: "Expected {e}",
    stPriceChange: "Price change",
    gainLossTitle: "Gain or loss for the year",
    latestChosenYear: "Latest selected year",
    gainLossItem: "Item",
    gainLossInvested: "Amount invested",
    gainLossPrice: "Price gain or loss",
    gainLossIncome: "Income received",
    gainLossTitleTwo: "Gain or loss for the 2 years",
    gainLossTitleFew: "Gain or loss for the {n} years",
    gainLossTitleMany: "Gain or loss for the {n} years",
    yearsCountTwo: "2 years",
    yearsCountFew: "{n} years",
    yearsCountMany: "{n} years",
    olderYears: "Older years",
    pickYears: "Pick one or more",
    searchYear: "Search a year",
    noMatchingYear: "No matching year",
    gainLossNet: "Net",
    gainLossEachYear: "Each year on its own · ",
    gainLossNoteOne: "Net = price gain or loss + income. Gains or losses from sales are not included.",
    gainLossNoteMany: "Net = price gain or loss + income. Years are not added together, because each year is measured from the purchase price.",
    gainLossNoData: "No data for this year",
    gainLossNoDataShort: "no data",
    yearsNotAdded: "Years are not added together, because each year is measured from the purchase price.",
    stPriceChangeSub: "Versus purchase price, by year",
    stPeriod: "Period: {p}",
    stPeriodTotal: "total {v}",
    stPeriodNet: "net {v}",
    stMonthlyProfits: "Monthly profits",
    stProfitsByRisk: "Profits by risk level",
    stProfitsByStatus: "Profits by status",
    stCapitalByRisk: "Amount invested by risk level",
    stCapitalSub: "At cost · cash excluded",
    stAllocationSub: "Current value by portfolio type",
    stPriceByRisk: "Price change by risk level",
    stFundingTitle: "Funding sources",
    stFundingSub: "{n} sources · click a source to see its investments",
    stRisk: "Risk",
    stCapital: "Amount invested",
    stShare: "Share",
    stType: "Type",
    stValue: "Value",
    stSource: "Source",
    stInvestments: "Investments",
    totalProfits: "Total Profits",
    lossAnalysisMatrix: "Capital Profits/Loss Analysis Matrix",
    assetAllocationOverview: "Asset Allocation Overview",
    centralizedCategoryAnalytics: "Centralized Item/Category Analytics",
    fundingSourceBreakdown: "Funding Sources Distribution",
    sourceName: "Source Name",
    totalAllocatedAmount: "Total Allocated Amount",
    investmentsList: "Investments List",
    categoryNameLabel: "Category Name",
    breakdownByInvestment: "Breakdown by Investment",
    uncategorized: "Uncategorized",
    unassignedInvestment: "Unassigned Investment",
    noScheduled: "No scheduled transactions.",
    noFunding: "No funding records yet.",
    showAll: "Show all",
    showLess: "Show less",
    noAllocation: "No allocation data yet.",
    addPortfolio: "Add Portfolio",
    addInvestment: "Add Investment",
    addTransaction: "Add Transaction",
    name: "Name",
    type: "Type",
    risk: "Risk Level",
    currency: "Currency",
    notes: "Notes",
    source: "Funding Source",
    splitFunding: "Split Funding",
    addSplit: "Add Split",
    riskLow: "Low",
    unspecifiedRisk: "Unspecified", // CR-10
    riskMedium: "Medium",
    riskHigh: "High",
    riskSpeculative: "Speculative",
    investmentStatuses: "All Inv. Statuses",
    transactionStatuses: "Transaction Statuses",
    collapseSidebar: "Toggle sidebar",
    pinSidebar: "Pin sidebar",
    unpinSidebar: "Auto-hide sidebar",
    addInvestmentAction: "Add investment",
    addTransactionAction: "Add transaction",
    filterByInvestment: "All Investments",
    view: "View",
    returnLabel: "Back",
    // CR-33: the save button, the view windows and their messages
    saveAndClose: "Save & Close",
    saveOptions: "Save options",
    addNewTransaction: "Add New Transaction",
    viewTransactionTitle: "View Transaction",
    editTransactionTitle: "Edit Transaction",
    editPortfolioTitle: "Edit Portfolio",
    editInvestmentTitle: "Edit Investment",
    viewTradeTitle: { buy:"View Buy", sell:"View Sell", deposit:"View Deposit", withdraw:"View Withdraw" },
    editTradeTitle: { buy:"Edit Buy", sell:"Edit Sell", deposit:"Edit Deposit", withdraw:"Edit Withdraw" },
    tradeResult: "Realized result",
    notSavedPreview: "Not saved. You are previewing a backup.",
    savedHiddenByFilter: "Saved. The record is hidden by the current filter.",
    smartBackToInvestments: "Return to Investments",
    viewTransactions: "View transactions",
    addPlan: "Add Plan",
    viewPlan: "View Plan",
    deletePlan: "Delete Plan",
    noPlanSaved: "No plan saved yet.",
    viewInvestmentsTooltip: "View Investments",
    viewDetails: "View details",
    editInModal: "Edit",
    deleteItem: "Delete",
    archivedFilter: "Archived",
    smartStatusLabel: "Due Status",
    smartStatusColumn: "Due Status",
    smartStatusUpcoming: "Upcoming",
    smartStatusLate: "Late payment",
    smartStatusDefaulted: "Defaulted",
    smartStatusEarly: "Early Payment",
    smartStatusOnTime: "On Time",
    smartStatusOverdue: "Overdue",
    dayCount: (n) => `${n} ${n === 1 ? "day" : "days"}`,
    dayShort: (n) => `${n}d`,
    smartStatusSearchPlaceholder: "Filter by due status",
    smartStatusAll: "All Due Statuses",
    transactionDateRange: "Transaction Date Range",
    dateFrom: "From",
    dateTo: "To",
    investmentDateRange: "Investment Date Range",
    allLabel: "All",
    allStatuses: "All statuses",
    unarchive: "Unarchive",
    deleteCascadeWarning: "This will also delete all related investments and transactions. This action cannot be undone.",
    // CR-11
    reactivateInvestmentsTitle: "Re-activate investments?",
    reactivateInvestmentsIntro: "The portfolio is active again. Choose the investments to make active too. Those closed with the portfolio are ticked; those you closed yourself are not.",
    activateSelected: "Activate selected",
    skip: "Skip",
    currencyColumn: "Currency", // CR-13
    sellNeedsQuantity: "Nothing to sell: the quantity is zero.",
    totalExpenses: "Total Expenses",
    expensesLabel: "Expenses",
    noActivePlans: "No active plans found. Go to Stock Analysis to start planning.",
    recordsCount: "{n} record|{n} records",
    // CR-12
    endDateBeforeStart: "The end date can't be before the start date.",
    quantityMustBePositive: "The quantity must be greater than zero.",
    purchasePriceMustBePositive: "The purchase price must be greater than zero.",
    currentPriceMustBePositive: "The current price must be greater than zero.",
    fundingAmountMustBePositive: "Every split funding amount must be greater than zero.",
    amountMustBePositive: "The amount must be greater than zero.",
    // CR-14: delete messages with what will really be deleted (archived items included)
    deletePortfolioConfirm: "Delete the portfolio \"{name}\" with its {investments}, {transactions} and {trades}? This can't be undone.",
    deleteInvestmentConfirm: "Delete the investment \"{name}\" with its {transactions} and {trades}? This can't be undone.",
    // Count wording: "one|other" ({n} is the number).
    countInvestments: "{n} investment|{n} investments",
    countPortfolios: "{n} portfolio|{n} portfolios",
    countTransactions: "{n} transaction|{n} transactions",
    countTrades: "{n} buy / sell record|{n} buy / sell records",
    quantity: "Quantity",
    initialCapital: "Initial Capital",
    purchasePrice: "Purchase Price (Per Unit)",
    currentPrice: "Current Price (Per Unit)",
    currentUnitPrice: "Current Unit Price",
    viewPriceHistory: "View Price History",
    priceHistoryLog: "Price History Log",
    inheritPrice: "Sync with Portfolio",
    totalInvestmentValue: "Total Investment Value",
    totalSplitAmount: "Total Split Amount",
    splitFundingMismatchError: "Split funding total must equal Total Investment Value.",
    dueDateOutOfRange: "Due date must be within the investment start and end dates.",
    investmentRequiredForTransaction: "Please select an investment before saving the transaction.",
    requiredFieldsError: "Please fill in all required fields.",
    purchaseDate: "Purchase Date",
    startDate: "Start Date",
    endDate: "End Date",
    investmentMethod: "Investment Method",
    investmentType: "Investment Type",
    year: "Year",
    month: "Month",
    allMonths: "All Months",
    status: "Status",
    category: "Category",
    amount: "Amount",
    date: "Date",
    depositedDate: "Deposited Date",
    remainingTime: "Remaining Time",
    more: "More...",
    actions: "Actions",
    done: "Done",
    hideLate: "Hide Late",
    collectedDate: "Collected Date",
    transactionType: "Type",
    income: "Income",
    expense: "Expense",
    scheduled: "Scheduled",
    recorded: "Recorded",
    deposited: "Deposited",
    collected: "Collected",
    cancelled: "Cancelled",
    active: "Active",
    paused: "Paused",
    closed: "Closed",
    save: "Save",
    cancel: "Cancel",
    close: "Close",
    edit: "Edit",
    archive: "Archive",
    markDeposited: "Mark as Deposited",
    markCollected: "Mark as Collected",
    markScheduled: "Mark as Scheduled",
    markScheduledConfirm: "Put this transaction back to Scheduled? Its deposit date will be cleared and it will no longer count as realized income.",
    dueDateRequiredForScheduled: "A scheduled transaction needs a due date. Enter it, then save.",
    collectedBeforeDeposited: "The collected date can't be before the deposit date ({date}). Set it on or after that date, then save.",
    cancelItem: "Cancel",
    portfolio: "Portfolio",
    investment: "Investment",
    roi: "ROI %",
    priceRoi: "Price ROI %", // CR-08
    totalReturn: "Total Return",
    priceReturn: "Price Return",
    incomeReturn: "Income Return",
    principal: "Amount invested",
    unitPurchasePrice: "Unit Purchase Price",
    currentValue: "Current Value",
    noRecords: "No records yet.",
    fundingBreakdown: "Funding Breakdown",
    transactionLedger: "Transaction Ledger",
    archiveInvestment: "Archive Investment",
    archivePortfolio: "Archive Portfolio",
    // CR-26: Portfolios
    portfolioTradingPlan: "Portfolio trading plan",
    archiveInstead: "Archive instead",
    deletePortfolioTitle: "Delete portfolio?",
    deleteCannotUndo: "This can't be undone.",
    portfolioArchivedToast: "“{name}” archived",
    undoAction: "Undo",
    closeNotice: "Close",
    searchPortfoliosPlaceholder: "Search portfolios…",
    searchByInvestment: "Search investment",
    txStatusGroup: "Transaction status · you can pick more than one",
    tradeKindGroup: "Trade type · you can pick more than one",
    clearCloseSearch: "Clear and close search",
    portfolioValueLabel: "Value",
    returnAmountLabel: "Return amount",
    viewInvestmentsCount: "View investments ({n})",
    noPortfoliosMatch: "No portfolios match these filters.",
    clearFilters: "Clear filters",
    dashboardLinkChip: "From the Dashboard: {n} transactions",
    moreActions: "More actions",
    settingsTitle: "Settings & Lookup Categories",
    settingsDesc: "Manage dropdown options used across all forms",
    sSections: "Settings sections",
    sgLists: "Dropdown Lists",
    sgCore: "Core Definitions",
    sgData: "Data",
    sgDisplay: "Display",
    ibTitle: "Income Basis", // CR-34
    ibDesc: "Sets the year and month each profit is counted in.",
    ibRule: "Every year is counted by {b}, except the years you add here.",
    ibRuleBasis: "due date",
    ibYears: "Years by deposit date",
    ibAdd: "Add year",
    ibRemove: "Remove {y}",
    ibMore: "and {n} more|and {n} more",
    ibPick: "Pick one or more years when profits are due, including future ones.",
    ibNone: "No years with profits yet.",
    ibExample: "Example: a profit due {a} and deposited {b} is counted in December 2025. If 2025 is by deposit date, it is counted in January 2026.",
    ibMark: "by deposit date",
    ibMarkTip: "Income due in {y} is counted on its deposit date",
    ibStats: "{y} income {m}",
    ibStatsYears: "{n} year|{n} years",
    ibMoved: "Includes income due in {y}",
    ibMovedYear: "{s} includes income due in {y}",
    ibOtherYears: "{n} other year|{n} other years",
    ibYearSep: ", ",
    ibYearLast: " and ",
    dcTitle: "Date & Calendar", // CR-32
    dcType: "Calendar",
    dcTypeHint: "Hijri follows the Umm al-Qura calendar; dates are still saved in Gregorian.",
    dcTypes: { gregorian:"Gregorian", hijri:"Hijri" },
    dcFormat: "Date format",
    dcFormatHint: "Every date in the app shows this way.",
    dcFormats: { dayFirst:"Day first", yearFirst:"Year first", monthFirst:"Month first", long:"Month name, full", short:"Month name, short" },
    dcDefault: "Default",
    dcPreview: "Preview",
    dcPreviewDue: "Due date",
    dcPreviewEdited: "Last edited",
    sdPortfolioTypes: "Used when adding a portfolio and in asset allocation.",
    sdInvestmentTargets: "Used in portfolios and the Statistics filter.",
    sdRiskLevels: "Their order (lowest first) is the order of the Statistics columns.",
    sdFundingSources: "\"Investment Return\" is fixed.",
    sdInvestmentMethods: "Used when adding an investment.",
    sdInvestmentStatuses: "The first is the default; the order is fixed.",
    sdTransactionStatuses: "Core statuses can't be deleted.",
    sdTransactionCategories: "Used when adding a transaction.",
    sdCountries: "Each market has a base currency. The default is the one the app opens on.", // CR-32: "country" is shown as "financial market"; the stored names stay
    sMarketExample: "e.g. Saudi Arabia",
    sdCurrencies: "Exchange rates against the US dollar.",
    sdBackup: "Back up now, preview a backup, or restore one.",
    sOrderHint: "This order is used in forms and reports.",
    sAdd: "Add",
    sNotUsed: "Not used",
    sUsedIn: "Used in {c}",
    countRecords: "{n} record|{n} records",
    sLockCore: "Core",
    sLockFixed: "Fixed",
    sLockBaseCurrency: "Base currency",
    sLockCountryCurrency: "Base currency of {country}",
    sLockDefaultCountry: "Default market: set another default first",
    sCantDelete: "Can't delete: {why}",
    sErrEmpty: "Type a name first",
    sErrExists: "\"{value}\" already exists",
    sToastAdded: "Added \"{value}\"",
    sToastSaved: "Saved \"{value}\"",
    sToastDeleted: "Deleted \"{value}\"",
    sDeleteBody: "It will be removed from this list in every form.",
    sAppBaseCurrency: "App base currency",
    sRestoreTitle: "Restore this backup?",
    portfolioTypes: "Portfolio Types",
    investmentTargets: "Investment Target",
    growth: "Growth",
    incomeTarget: "Income",
    balanced: "Balanced",
    riskLevels: "Risk Levels",
    fundingSources: "Funding Sources",
    investmentMethods: "Investment Methods",
    transactionCategories: "Transaction Categories",
    currencies: "Currencies",
    usersPermissions: "Users & Permissions",
    usersPermissionsDesc: "Manage user access, account status, and role assignments.",
    uUser: "User",
    uYou: "(you)",
    uNever: "Never",
    uLockSelf: "Your account",
    uLockRank: "Same or higher role",
    uRoleOf: "Role of {name}",
    uDeleteAria: "Delete {name}",
    uDeleteTitle: "Delete {name}?",
    uDeleteBody: "They will lose access. The Owner can restore them later from the \"Deleted\" filter.",
    uRestoreTitle: "Restore {name}?",
    uRestoreBody: "They will be able to sign in again with the role you choose.",
    uRestoreAs: "Restore as",
    uToastRole: "{name} is now {role}",
    uToastBlocked: "{name} is blocked from signing in",
    uToastUnblocked: "{name} is unblocked",
    uToastDeleted: "{name} is deleted",
    uToastRestored: "{name} is restored as {role}",
    uActionFailed: "The change wasn't saved. Please try again.",
    uEmpty: "No users match this filter",
    uShowing: "Showing {n} of {total}",
    uRule: "You can act only on users with a lower role than yours, and the buttons follow your role's permissions. The Owner rows and your own row are locked.",
    searchUsersPlaceholder: "Search by full name or email...",
    showingResults: "Showing",
    ofLabel: "of",
    previous: "Previous",
    next: "Next",
    goToPage: "Go to Page",
    pageSize: "Page Size",
    allRecords: "All",
    exportToExcel: "Export to Excel",
    expandAll: "Expand all",
    tradeCountText: "Trades: {count}", // CR-23
    groupsPerPage: "Investments per page",
    collapseAll: "Collapse all",
    pageLabel: "Page",
    addItem: "Add",
    dataStorage: "Data stored in",
    language: "Language",
    country: "Financial Market",
    countries: "Financial Markets",
    countryBaseCurrency: "Currency",
    defaultCountry: "Default Market",
    setAsDefault: "Set as Default",
    selectPortfolio: "Select Portfolio",
    selectType: "Select type",
    selectRisk: "Select risk",
    selectSource: "Select source",
    selectCategory: "Select category",
    selectCurrency: "Select currency",
    selectStatus: "Select status",
    selectMethod: "Select method",
    selectInvestment: "Select investment",
    optional: "optional",
    positions: "Positions",
    allocation: "Allocation",
    totalValue: "Total Value",
    activeInvestmentValue: "Amount invested",
    usersName: "Name",
    usersEmail: "Email",
    usersLastLogin: "Last Login",
    usersRole: "Role",
    usersStatus: "Status",
    usersActions: "Actions",
    block: "Block",
    unblock: "Unblock",
    restoreUser: "Restore",
    restoreUserConfirm: "Restore {email} as {role}? They will be able to sign in again.",
    delete: "Delete",
    dominantRisk: "Risk",
    noInvestments: "No investments yet.",
    dueDate: "Due Date",
    dueShort: "Due {d}", // CR-34
    dueDateRange: "Due Date Range",
    depositedDateRange: "Deposited Date Range",
    collectedDateRange: "Collected Date Range",
    saleDate: "Sale Date",
    authTimeout: "Sign-in timed out. Please try again.",
    authError: "Auth error",
    profileError: "Signed in but could not fetch profile. Check API key.",
    failedGIS: "Failed to load Google Identity Services.",
    failedGAPI: "Failed to load Google API.",
    drivePermissionRequired: "Please grant Google Drive access to enable reading and updating your investment files.",
    failedDrive: "Failed to access Google Drive. Please try again.",
    backupTitle: "Backup",
    backupInfo: "Last backup date",
    backupNow: "Backup Now",
    backupRestoreConfirm: "Your current data will be replaced by this backup.",
    restoreBackupAction: "Restore",
    // CR-25: the Dashboard eye icon.
    hideAmounts: "Hide amounts",
    amountsLabel: "Amounts",
    showAmounts: "Show amounts",
    // CR-25: reorder a Settings list.
    // CR-25: transactions inside the investment window.
    detailsTab: "Details",
    statementTab: "Statement",
    saleProceeds: "Sale proceeds",
    depositedProfits: "Deposited profits",
    profitsWithdrawn: "Withdrawn to your account",
    cashNegativeWarning: "The cash balance is below zero: profits were withdrawn to your account after this cash was used. Add a deposit to fix it.",
    totalBuy: "Total buy",
    totalSell: "Total sell",
    netIncomeExpense: "Net income − expenses",
    totalLabel: "Total",
    collectedOfIt: "Collected",
    depositedOfIt: "Deposited",
    countLabel: "Count",
    avgUnitPrice: "Average unit price",
    realizedProfit: "Realized profit",
    noTxOfType: "No transactions of this type.",
    noTxYet: "No transactions yet.",
    openInTransactionsPage: "Open in Transactions page",
    autoFromSale: "Auto · from sale",
    autoFromInvestment: "Auto · from {name}",
    stmtMovement: "Movement",
    stmtIn: "In",
    stmtOut: "Out",
    stmtBalanceAfter: "Balance after",
    runningBalanceNote: "\"Balance after\" is worked out over all movements, so it does not change with the filter.",
    cashStatusFollows: "follows the portfolio",
    withdrawNeedsBalance: "Nothing to withdraw: the balance is zero.",
    changeFromTo: "{field} from {from} to {to}",
    savedNoDetailChange: "Transaction saved.",
    previousValue: "Was: {value}",
    investmentFilterChip: "Investment: {name}",
    clearInvestmentFilter: "Remove the investment filter",
    // CR-25 QA fixes.
    addItemPlaceholder: "Add {label}...",
    onYourGoogleDrive: "on your Google Drive",
    safetyBackupFailed: "Safety backup before the data update failed",
    moveUp: "Move up",
    discardChangesConfirm: "You have unsaved changes. Close without saving?",
    moveDown: "Move down",
    baseCurrencyOption: "Base · {code}",
    // CR-25: texts that were written in English in the code.
    color: "Color",
    balance: "Balance",
    createdAt: "Created At",
    pendingDate: "Pending",
    transactionTimeline: "Transaction Timeline",
    txDueOn: "Due on {d}",
    txCollectedOn: "Withdrawn to your personal account on {d}",
    txDepositedCashOn: "Deposited into cash on {d}",
    txPaidOn: "Paid on {d}",
    txDepositedOn: "Deposited on {d}",
    txCancelledNote: "Cancelled",
    txNotCollectedYet: "Not withdrawn to your account yet",
    txNotDepositedCashYet: "Not deposited into cash yet",
    txNotPaidYet: "Not paid yet",
    txNotDepositedYet: "Not deposited yet",
    txExecuted: "Executed",
    txExecutedOn: "Executed on {d}",
    ldStepAccount: "Checking your account",
    ldStepAccountNow: "Checking your account",
    ldStepRead: "Reading your portfolio files from Google Drive",
    ldStepReadNow: "Reading your portfolio files from Google Drive",
    ldStepLoad: "Loading your data",
    ldStepLoadNow: "Loading your data",
    ldStepMigrate: "Updating your data (one time)",
    ldStepMigrateNow: "Updating your data",
    ldStepOf: "Step {n} of {total}",
    ldProgress: "Loading the app",
    ldReady: "Ready, opening the app…",
    ldFailed: "Loading failed",
    ldDone: "Done",
    ldMigrateNote: "A one-time update of your data, after a backup. It can take up to a minute; please keep this page open.",
    puTracking: "Tracking {n} trading plan|Tracking {n} trading plans",
    puNoPlansYet: "No plans yet",
    puEmptyTitle: "No active trading plans",
    puEmptyBody: "Add a plan for a stock or a stock portfolio, and this page will flag prices near support, targets or stop loss.",
    puNewPlan: "+ New plan",
    puNewPlanShort: "New plan",
    puLiquidity: "Planned liquidity",
    puLiquidityNote: "Sum of DCA amounts the price has reached but not yet executed.",
    puPlannedNewLiquidity: "Planned liquidity for new assets",
    puAvgReturn: "Average potential return",
    puAvgReturnNote: "From the purchase price to the first target, averaged over the plans.",
    puHealth: "Plan health",
    puHealthNote: "{n} of {total} above the lower support.",
    puNow: "now",
    puDistance: "distance",
    puRuleSupport: "Price within 2% of support.",
    puRuleTargets: "Price under a target by less than 2%.",
    puRuleDanger: "Price less than 2% above stop loss or support.",
    puTarget: "Target",
    puStopLoss: "Stop loss",
    puLevelsOf: "{n} of {total}",
    puDcaTitle: "DCA levels the price has reached",
    puDcaSub: "Levels not yet executed where the current price is at or below the level.",
    puLevels: "Levels",
    puLevel: "Level",
    puPlannedAmount: "Planned amount",
    puDcaNone: "No DCA level has been reached.",
    tpDeleted: "The {name} plan was deleted",
    tpStopLoss: "Stop loss",
    tpPurchase: "Purchase price",
    tpTargets: "Targets",
    tpTarget: "Target",
    tpSupportZone: "Support zone",
    tpDcaLevels: "DCA levels",
    tpDone: "Done ✓",
    tpReached: "Reached",
    tpResistanceFrom: "Resistance from",
    tpTargetsTitle: "Take-profit targets",
    tpTargetN: "T{n}",
    tpScopePortfolio: "Portfolio-level plan for \"{name}\" · applies to its investments without their own plan",
    tpScopeInvestment: "Plan for this investment",
    tpRulerAria: "{name} plan on a price ruler, current price {current}",
    tpEditPlan: "Edit plan",
    tpPortfolioPlan: "Portfolio plan",
    tpSearch: "Search by stock name or symbol",
    tpNoRows: "No plans match these filters.",
    tpCollapse: "Collapse plan for",
    tpExpand: "Expand plan for",
    tpNewTitle: "New trading plan",
    tpStep1: "Step 1 of 2 · Scope",
    tpHintPick: "Pick the portfolio, then a specific investment if you want.",
    tpHintInvestment: "The plan will apply to {name} only.",
    tpHintPortfolio: "The plan applies to every investment in \"{name}\" without its own plan.",
    tpDeleteTitle: "Delete the {name} plan?",
    tpDeletePortfolioTitle: "Delete the {name} portfolio plan?",
    tpDeletedPortfolio: "The {name} portfolio plan was deleted",
    tpDeletePortfolioBody: "This is the plan of the whole \"{name}\" portfolio. It is removed from every investment without its own plan. The investments stay.",
    tpDeleteInvestmentBody: "Only the plan is deleted. The investment stays as it is.",
    tpDismiss: "Dismiss",
    txDetails: "Details",
    defaultBadge: "DEFAULT",
    baseBadge: "BASE",
    noItemsYet: "No items yet",
    noMatches: "No matches",
    unassignedType: "Unassigned",
    plannedLiquidity: "Total Planned Liquidity",
    potentialRoi: "Potential ROI",
    portfolioHealth: "Portfolio Health",
    watchlistNearSupport: "Watchlist (Near Support)",
    takeProfitNearTargets: "Take Profit (Near Targets)",
    dangerZone: "Danger Zone",
    dcaActionTracker: "DCA Action Tracker",
    stockColumn: "Stock",
    triggeredLevels: "Triggered Levels",
    currentPriceShort: "Current Price",
    allClearSupport: "All clear. No stocks are currently near support.",
    allClearTargets: "All clear. No take-profit targets are near.",
    allClearDanger: "All clear. No positions are near stop-loss/support zones.",
    zoneCurrent: "Current: {value}",
    zoneLevel: "Zone: {value}",
    zoneAway: "{value}% away",
    planSupport: "Support",
    planResistance: "Resistance",
    planDca: "DCA",
    planExitStrategy: "Exit Strategy",
    planFromTo: "From: {from} · To: {to}",
    roleOwner: "Owner",
    roleSupervisor: "Supervisor",
    roleAdmin: "Admin",
    roleMember: "Member",
    userBlocked: "Blocked",
    userDeleted: "Deleted",
    sessionExpired: "Session expired or connection failed. Please log in again.",
    unknownError: "Unknown error",
    autoBackupFailed: "Auto backup failed",
    backupFailed: "Backup failed",
    restoreFailed: "Restore failed",
    previewFailed: "Preview failed",
    previewCancelFailed: "Preview cancel failed",
    backupListFailed: "Backup list failed",
    syncFailed: "Sync failed",
    syncNotSavedReload: "Sync failed: your latest changes could not be saved ({detail}). Nothing was reloaded.",
    syncNotSavedYet: "Sync failed: your latest changes are not saved yet ({detail}). They will be uploaded on the next Sync.",
    backupRestoreSuccess: "Backup restored successfully.",
    backupNoDate: "No backup yet",
    backupNoItems: "No backups available.",
    backupPreview: "Preview backup",
    backupPreviewBanner: "Preview mode",
    settingsValueInUse: "\"{value}\" is used by {count} record(s), so it can't be deleted.",
    settingsCountryInUse: "\"{value}\" has {count} portfolio(s). Move or delete them before removing this market.",
    settingsCoreStatusLocked: "\"{value}\" is a core transaction status and can't be deleted.",
    settingsFixedSourceLocked: "\"{value}\" is a fixed funding source and can't be deleted or renamed.",
    settingsDeleteConfirm: "Delete \"{value}\"?",
    backupPreviewEditWarning: "You are previewing a backup. Any change you make now will be saved inside this backup file, not in your current data. Continue?",
    backupPreviewApply: "Apply",
    backupPreviewCancel: "Cancel",
    backupPreviewActive: "Previewing",
    sessionExpiredSecurity: "Session expired for your security",
    // CR-21
    tradeErrorQuantity: "This change can't be saved: the quantity of \"{name}\" would go below zero.",
    tradeErrorFunding: "This change can't be saved: the funding source \"{source}\" in \"{name}\" would go below zero at the sale on {date}. Adjust that sale's deduction first.",
    tradeErrorCash: "This change can't be saved: the cash balance of \"{name}\" would go below zero.",
    tradeErrorCashCollect: "This can't be marked Collected: collecting withdraws the deposited amount from the cash of \"{name}\" to your account, and the cash balance would go below zero.",
    tradeErrorCashFunding: "This change can't be saved: the source \"{source}\" in \"{name}\" would go below zero.",
    notEnoughQuantity: "Not enough quantity. Available: {n}",
    notEnoughBalance: "Not enough balance. Available: {n}",
    incomeExpensesTab: "Income & Expenses",
    buySellTab: "Buy & Sell",
    newTransactionType: "Transaction type",
    buy: "Buy",
    sell: "Sell",
    deposit: "Deposit",
    withdraw: "Withdraw",
    tradeKind: "Type",
    price: "Unit price",
    totalAmount: "Total amount",
    realizedResult: "Realized Gain / Loss",
    totalBuys: "Total Buys",
    totalSells: "Total Sells",
    netRealized: "Net Realized Gain",
    enterBy: "Enter by",
    byQuantityPrice: "Quantity & unit price",
    byAmountPrice: "Total amount & unit price",
    keepPriceLabel: "Don't affect the current price (the current price becomes the new average purchase price)",
    saleCost: "Cost of the sold quantity",
    deductFunding: "Deduct the cost from",
    fundingAvailable: "available",
    fundingAvailableLine: "Available",
    fundingMustEqualAmount: "The funding total must equal the amount ({amount}).",
    fundingMustEqualCost: "The deducted total must equal the cost of the sold quantity ({amount}).",
    fundingRowSourceRequired: "Choose a source for every funding row.",
    positiveNumberRequired: "Quantity, price and amount must be greater than zero.",
    holdingQuantity: "Current quantity",
    cashBalance: "Cash balance",
    depositNotActive: "Deposits are allowed only while the portfolio is active.",
    portfolioArchivedNoCash: "The portfolio is archived: no deposit or withdrawal.",
    lockedByTrades: "Changed only through buy and sell transactions",
    cashLockedNote: "The cash account follows its portfolio: name and status can't be edited.",
    saleProfitLocked: "Linked to a sale (locked)",
    saleProfitNote: "Made automatically from a sale. It changes and is deleted with the sale.",
    deleteTradeConfirm: "Delete this {kind}? The investment will be recalculated.",
    lastTradeNoDelete: "This is the only buy of the investment. Delete the investment instead.",
    openingTrade: "Opening",
    noTrades: "No buy or sell transactions yet",
    avgPurchasePrice: "Average purchase price",
    selectFundingSource: "Select source",
    addFundingSource: "Add source",
    editTrade: "Edit",
    deleteTransactionConfirm: "Delete this transaction? This can't be undone.",
    statusMigrationTitle: "Transaction statuses were updated",
    statusMigrationIntro: "Some transactions had no status. Each one got a status from its dates (a backup was taken first):",
    statusMigrationToCollected: "{count} became Collected (they had a collection date)",
    statusMigrationToDeposited: "{count} became Deposited (they had a deposit date only)",
    statusMigrationToScheduled: "{count} became Scheduled (they had no deposit or collection date)",
    syncFailed: "Sync failed. Changes may not be saved.",
    overdue: "Overdue",
    today: "Today",
    deployed: "deployed",
    footerBranding: "© 2026 Investaty. Developed and Owned by Wafiq Abdulrahman. All rights reserved.",
    blockedTitle: "Account access blocked",
    blockedMessage: "Your account has been blocked by an administrator. You cannot access investment data until your account is unblocked.",
    accountBlockedLeader: "Access Denied. You do not have permission to use the application at this time. Please contact the administration.",
    permissionsVerifyFailed: "Unable to verify permissions at this time",
    // CR-24: Supabase down
    supabaseOutage: "There's a problem right now and we're working on it. Please try again later.",
    emergencyTitle: "User database unavailable",
    emergencyBody: "Supabase isn't answering right now, so your permissions can't be checked. As the app owner, you can open the app in emergency mode. Your data stays on your Google Drive and saves as usual. Managing users is off until Supabase is back.",
    emergencyEnable: "Enable emergency mode",
    emergencyConfirmTitle: "Enable emergency mode?",
    emergencyConfirmBody: "On this browser, the app will open without Supabase and with full Owner rights, until you turn it off from the Users page.",
    emergencyConfirm: "Yes, enable",
    emergencyBack: "Back",
    emergencyRetry: "Try again",
    emergencySignedInAs: "Signed in as {email}",
    emergencyBanner: "Emergency mode: the users database is unavailable. Managing users is off.",
    emergencyUsersUnavailable: "The user list isn't available in emergency mode.",
    emergencyTurnOff: "Turn off emergency mode",
    emergencyTurnOffHint: "The app checks Supabase again. If it's still down, you'll see the emergency page again.",
    emergencyTurnOffFailed: "Your latest changes couldn't be saved, so emergency mode is still on. Try again.",
    accountInactive: "Your account is currently inactive. Please contact administration.",
  },
  ar: {
    appName: "Investaty",
    appTagline: "مدير الاستثمار الاحترافي",
    signIn: "تسجيل الدخول بجوجل",
    connecting: "جارٍ الاتصال...",
    goingToGoogle: "جارٍ الانتقال إلى Google…",
    signInNotCompleted: "لم يكتمل تسجيل الدخول. حاول مرة أخرى.",
    openInBrowserTitle: "افتح Investaty في المتصفح",
    openInBrowserBody: "تسجيل الدخول بحساب Google لا يعمل داخل هذا التطبيق. افتح الرابط في Chrome أو Safari.",
    copyLink: "نسخ الرابط",
    linkCopied: "تم نسخ الرابط ✓",
    openInChrome: "فتح في Chrome",
    inAppHint: "أو اضغط ⋯ في أعلى الشاشة ثم «فتح في المتصفح».",
    continueAnyway: "المتابعة على أي حال",
    loadingApis: "تحميل واجهات Google...",
    privacyFirst: "خصوصية أولاً",
    driveSynced: "مزامنة Drive",
    privacyNote: "بياناتك محفوظة في Google Drive الخاص بك فقط. نحن لا نرى استثماراتك.",
    loading: "جارٍ تحميل محفظتك...",
    synced: "تمت المزامنة",
    syncing: "جارٍ المزامنة...",
    notSaved: "غير محفوظ",
    sync: "المزامنة",
    signOut: "تسجيل الخروج",
    planningUnit: "وحدة التخطيط",
    dashboard: "لوحة التحكم",
    portfolios: "المحافظ",
    investments: "الاستثمارات",
    transactions: "المعاملات",
    stockAnalysis: "مركز خطط التداول",
    // CR-26: sidebar
    mainMenu: "القائمة الرئيسية",
    openMenu: "فتح القائمة",
    closeMenu: "إغلاق القائمة",
    expandMenu: "توسيع القائمة",
    collapseMenu: "تصغير القائمة",
    pagesIn: "صفحات {name}",
    syncSavedDrive: "محفوظ على Google Drive",
    syncSavingNow: "جارٍ الحفظ…",
    syncNotSavedNow: "غير محفوظ",
    syncLastAt: "آخر مزامنة {time} · اضغط للمزامنة",
    syncClickToSync: "اضغط للمزامنة",
    syncKeepOpen: "لا تغلق الصفحة",
    syncRetryHint: "توجد تعديلات غير محفوظة · اضغط لإعادة المحاولة",
    themeLabel: "المظهر",
    themeLight: "فاتح",
    themeDark: "داكن",
    switchTheme: "تبديل المظهر",
    statistics: "الإحصائيات",
    settings: "الإعدادات",
    addPlan: "إضافة خطة",
    viewPlan: "عرض الخطة",
    deletePlan: "حذف الخطة",
    noPlanSaved: "لا توجد خطة محفوظة بعد.",
    goodMorning: "صباح الخير",
    goodAfternoon: "مساء الخير",
    goodEvening: "طاب مساؤك",
    totalPortfolioValue: "إجمالي قيمة المحفظة",
    totalActivePrincipal: "المبلغ المستثمر",
    amountInvestedHint: "تكلفة الاستثمارات النشطة، دون الكاش.",
    totalAnnualIncomeYear: "إجمالي دخل السنة {year}",
    expectedAnnualIncomeYear: "إجمالي الدخل المتوقع {year}",
    achievedVsExpectedIncome: "نسبة الدخل المُنجز مقابل الهدف المتوقع.",
    expectedVsPrincipalIncome: "نسبة الدخل المتوقع مقابل المبلغ المستثمر.",
    totalIncome: "إجمالي الدخل",
    incomeYearLabel: "دخل عام {year}",
    collectedTransactions: "معاملات محصّلة",
    depositedTransactions: "معاملات مودعة",
    performanceVsPrincipal: "مقابل المبلغ المستثمر",
    capitalGains: "مكاسب رأس المال",
    activePositions: "مركز نشط",
    dividendsCapital: "دخل + مكاسب رأسمالية",
    unrealised: "غير محقق",
    payments: "دفعات",
    portfolioOverview: "نظرة عامة على المحفظة",
    portfolioList: "المحافظ",
    scrollHint: "← تمرير →",
    noPortfolioData: "لا توجد محافظ بعد. أنشئ محفظتك الأولى أدناه.",
    assetAllocation: "توزيع الأصول",
    upcomingCashFlow: "التدفق النقدي القادم",
    // CR-26: Dashboard
    incomeOfYear: "دخل {year}",
    ofExpected: "من المتوقع",
    achievedWord: "تحقق",
    collectedCountLink: "{n} محصّلة",
    depositedCountLink: "{n} مودعة",
    expectedEquals: "المتوقع =",
    ofPrincipalShort: "من المبلغ المستثمر",
    inclCash: "منها نقد",
    allScheduledLink: "كل المعاملات المجدولة ←",
    allScheduledLinkN: "كل المعاملات المجدولة ({n}) ←",
    showAllSources: "عرض كل المصادر ({n})",
    allocBySub: "حسب نوع المحفظة · القيمة الحالية",
    typesCount: "{n} أنواع",
    sourcesCount: "{n} مصادر",
    fundingClickSub: "اضغط على المصدر لعرض استثماراته",
    allPortfoliosLink: "كل المحافظ ←",
    investmentsCountShort: "{n} استثمارات",
    inDays: "بعد {n} يوم",
    fundingSourcesDistribution: "توزيع مصادر التمويل",
    activeInvestments: "الاستثمارات النشطة",
    statisticsCenter: "مركز الإحصائيات",
    yearFilter: "مرشح السنة",
    allYears: "كل السنوات",
    yearLabel: "السنة",
    riskLevelLabel: "مستوى المخاطرة",
    lowLabel: "منخفض",
    mediumLabel: "متوسط",
    highLabel: "مرتفع",
    transactionStatusLabel: "حالة المعاملة",
    allPortfolios: "كل المحافظ",
    totalCapitalLabel: "إجمالي المبلغ المستثمر",
    grandTotalLabel: "الإجمالي الكلي",
    totalLabel: "الإجمالي",
    investmentVolumeRiskMatrix: "مصفوفة حجم الاستثمار مقابل المخاطرة",
    annualProfitsByRiskLevel: "الأرباح السنوية حسب المخاطرة",
    annualProfitsByStatus: "الأرباح السنوية حسب حالة المعاملة",
    totalProfitsPerMonth: "مجمل الأرباح بالشهر",
    stAmountsIn: "كل المبالغ بـ",
    stMoreFilters: "فلاتر أكثر",
    stDone: "تم",
    stRemoveFilter: "إزالة الفلتر: {f}",
    dateType: "نوع التاريخ",
    activeFiltersCount: "المفعّل: {n}",
    listSep: "، ",
    stViewAs: "طريقة العرض",
    stChart: "رسم",
    stTable: "جدول",
    stRealized: "محقق",
    stExpected: "متوقع",
    stLoss: "← خسارة",
    stGain: "ربح →",
    stCashExcluded: "دون النقد",
    stIncomeInPeriod: "دخل الفترة",
    stIncomeSub: "المحقق من المتوقع {e} · {p}",
    stIncomeRealizedLine: "محقق {p}",
    stIncomeExpectedLine: "متوقع {e}",
    stPriceChange: "تغيّر السعر",
    gainLossTitle: "كم ربحنا أو خسرنا في العام",
    latestChosenYear: "آخر سنة مختارة",
    gainLossItem: "البند",
    gainLossInvested: "المبلغ المستثمر",
    gainLossPrice: "ربح أو خسارة السعر",
    gainLossIncome: "الأرباح المستلمة",
    gainLossTitleTwo: "كم ربحنا أو خسرنا في العامين",
    gainLossTitleFew: "كم ربحنا أو خسرنا في {n} أعوام",
    gainLossTitleMany: "كم ربحنا أو خسرنا في {n} عامًا",
    yearsCountTwo: "عامين",
    yearsCountFew: "{n} أعوام",
    yearsCountMany: "{n} عامًا",
    olderYears: "أعوام أقدم",
    pickYears: "اختر عامًا أو أكثر",
    searchYear: "ابحث عن عام",
    noMatchingYear: "لا يوجد عام مطابق",
    gainLossNet: "الصافي",
    gainLossEachYear: "كل سنة على حدة · ",
    gainLossNoteOne: "الصافي = ربح أو خسارة السعر + الأرباح. لا يشمل أرباح أو خسائر البيع.",
    gainLossNoteMany: "الصافي = ربح أو خسارة السعر + الأرباح. لا تُجمع السنوات معًا، لأن كل سنة محسوبة من سعر الشراء.",
    gainLossNoData: "لا توجد بيانات لهذا العام",
    gainLossNoDataShort: "لا توجد بيانات",
    yearsNotAdded: "لا تُجمع السنوات معًا، لأن كل سنة محسوبة من سعر الشراء.",
    stPriceChangeSub: "مقارنة بسعر الشراء، حسب السنة",
    stPeriod: "الفترة: {p}",
    stPeriodTotal: "الإجمالي {v}",
    stPeriodNet: "الصافي {v}",
    stMonthlyProfits: "الأرباح الشهرية",
    stProfitsByRisk: "الأرباح حسب المخاطرة",
    stProfitsByStatus: "الأرباح حسب الحالة",
    stCapitalByRisk: "المبلغ المستثمر حسب المخاطرة",
    stCapitalSub: "بالتكلفة · دون النقد",
    stAllocationSub: "القيمة الحالية حسب نوع المحفظة",
    stPriceByRisk: "تغيّر السعر حسب المخاطرة",
    stFundingTitle: "مصادر التمويل",
    stFundingSub: "{n} مصادر · اضغط على المصدر لعرض استثماراته",
    stRisk: "المخاطرة",
    stCapital: "المبلغ المستثمر",
    stShare: "النسبة",
    stType: "النوع",
    stValue: "القيمة",
    stSource: "المصدر",
    stInvestments: "الاستثمارات",
    totalProfits: "مجمل الأرباح",
    lossAnalysisMatrix: "مصفوفة تحليل أرباح/خسائر رأس المال",
    assetAllocationOverview: "نظرة توزيع الأصول",
    centralizedCategoryAnalytics: "تحليلات العناصر/الفئات المركزية",
    fundingSourceBreakdown: "توزيع مصادر التمويل",
    sourceName: "اسم المصدر",
    totalAllocatedAmount: "إجمالي المبلغ المخصص",
    investmentsList: "قائمة الاستثمارات",
    categoryNameLabel: "اسم الفئة",
    breakdownByInvestment: "تفصيل حسب الاستثمار",
    uncategorized: "غير مصنف",
    unassignedInvestment: "استثمار غير محدد",
    noScheduled: "لا توجد معاملات مجدولة.",
    noFunding: "لا توجد سجلات تمويل بعد.",
    showAll: "عرض الكل",
    showLess: "عرض أقل",
    noAllocation: "لا توجد بيانات توزيع بعد.",
    addPortfolio: "إضافة محفظة",
    addInvestment: "إضافة استثمار",
    addTransaction: "إضافة معاملة",
    name: "الاسم",
    type: "النوع",
    risk: "مستوى المخاطرة",
    currency: "العملة",
    notes: "ملاحظات",
    source: "مصدر التمويل",
    splitFunding: "تقسيم التمويل",
    addSplit: "إضافة تقسيم",
    riskLow: "منخفض",
    unspecifiedRisk: "غير محدد", // CR-10
    riskMedium: "متوسط",
    riskHigh: "مرتفع",
    riskSpeculative: "مضاربي",
    investmentStatuses: "كل حالات الاستثمار",
    transactionStatuses: "حالات المعاملة",
    collapseSidebar: "تبديل الشريط الجانبي",
    pinSidebar: "تثبيت الشريط الجانبي",
    unpinSidebar: "إخفاء تلقائي للشريط الجانبي",
    addInvestmentAction: "إضافة استثمار",
    addTransactionAction: "إضافة معاملة",
    filterByInvestment: "كل الاستثمارات",
    view: "عرض",
    returnLabel: "عودة",
    saveAndClose: "حفظ وإغلاق",
    saveOptions: "خيارات الحفظ",
    addNewTransaction: "إضافة معاملة جديدة",
    viewTransactionTitle: "عرض المعاملة",
    editTransactionTitle: "تعديل المعاملة",
    editPortfolioTitle: "تعديل المحفظة",
    editInvestmentTitle: "تعديل الاستثمار",
    viewTradeTitle: { buy:"عرض عملية شراء", sell:"عرض عملية بيع", deposit:"عرض عملية إيداع", withdraw:"عرض عملية سحب" },
    editTradeTitle: { buy:"تعديل عملية شراء", sell:"تعديل عملية بيع", deposit:"تعديل عملية إيداع", withdraw:"تعديل عملية سحب" },
    tradeResult: "النتيجة المحققة",
    notSavedPreview: "لم يتم الحفظ. أنت تعاين نسخة احتياطية.",
    savedHiddenByFilter: "تم الحفظ. السجل غير ظاهر بسبب الفلتر الحالي.",
    smartBackToInvestments: "العودة إلى الاستثمارات",
    viewTransactions: "عرض المعاملات",
    viewInvestmentsTooltip: "عرض الاستثمارات",
    viewDetails: "عرض التفاصيل",
    editInModal: "تعديل",
    deleteItem: "حذف",
    archivedFilter: "المؤرشفة",
    smartStatusLabel: "حالة الاستحقاق",
    smartStatusColumn: "حالة الاستحقاق",
    smartStatusUpcoming: "قادمة",
    smartStatusLate: "سداد متأخر",
    smartStatusDefaulted: "متعثرة",
    smartStatusEarly: "سداد مبكر",
    smartStatusOnTime: "في الموعد",
    smartStatusOverdue: "متأخرة",
    dayCount: (n) => (n === 1 ? "يوم واحد" : n === 2 ? "يومان" : `${n} ${tpArNoun(n, "يوم", "أيام")}`),
    dayShort: (n) => (n === 1 ? "يوم واحد" : n === 2 ? "يومان" : `${n} ${tpArNoun(n, "يوم", "أيام")}`),
    smartStatusSearchPlaceholder: "تصفية حسب حالة الاستحقاق",
    smartStatusAll: "كل حالات الاستحقاق",
    transactionDateRange: "نطاق تاريخ المعاملة",
    dateFrom: "من",
    dateTo: "إلى",
    investmentDateRange: "نطاق تاريخ الاستثمار",
    allLabel: "الكل",
    allStatuses: "كل الحالات",
    unarchive: "إلغاء الأرشفة",
    deleteCascadeWarning: "سيؤدي هذا أيضًا إلى حذف جميع الاستثمارات والمعاملات المرتبطة. لا يمكن التراجع عن هذا الإجراء.",
    reactivateInvestmentsTitle: "إعادة تفعيل الاستثمارات؟",
    reactivateInvestmentsIntro: "أصبحت المحفظة فعالة مرة أخرى. اختر الاستثمارات التي تريد إعادة تفعيلها أيضًا. الاستثمارات التي أُغلقت مع المحفظة محددة، والتي أغلقتها بنفسك غير محددة.",
    activateSelected: "تفعيل المحدد",
    skip: "تخطي",
    currencyColumn: "العملة",
    sellNeedsQuantity: "لا يوجد ما يُباع: الكمية صفر.",
    totalExpenses: "إجمالي المصروفات",
    expensesLabel: "المصروفات",
    noActivePlans: "لم يتم العثور على خطط مفعلة. توجه إلى وحدة التحليل الفني لبدء التخطيط.",
    recordsCount: "عدد السجلات: {n}",
    endDateBeforeStart: "تاريخ النهاية لا يمكن أن يكون قبل تاريخ البداية.",
    quantityMustBePositive: "يجب أن تكون الكمية أكبر من صفر.",
    purchasePriceMustBePositive: "يجب أن يكون سعر الشراء أكبر من صفر.",
    currentPriceMustBePositive: "يجب أن يكون السعر الحالي أكبر من صفر.",
    fundingAmountMustBePositive: "يجب أن يكون كل مبلغ في التمويل المقسّم أكبر من صفر.",
    amountMustBePositive: "يجب أن يكون المبلغ أكبر من صفر.",
    deletePortfolioConfirm: "حذف المحفظة «{name}» ومعها {investments} و{transactions} و{trades}؟ لا يمكن التراجع عن هذا.",
    deleteInvestmentConfirm: "حذف الاستثمار «{name}» ومعه {transactions} و{trades}؟ لا يمكن التراجع عن هذا.",
    // صيغ العدد: واحد|اتنين|من 3 لـ 10|غير كده ({n} هو الرقم).
    countInvestments: "استثمار واحد|استثماران|{n} استثمارات|{n} استثمار",
    countPortfolios: "محفظة واحدة|محفظتان|{n} محافظ|{n} محفظة",
    countTransactions: "معاملة واحدة|معاملتان|{n} معاملات|{n} معاملة",
    countTrades: "عملية شراء وبيع واحدة|عمليتا شراء وبيع|{n} عمليات شراء وبيع|{n} عملية شراء وبيع",
    quantity: "الكمية",
    initialCapital: "رأس المال الابتدائي",
    purchasePrice: "سعر الشراء (لكل وحدة)",
    currentPrice: "السعر الحالي (لكل وحدة)",
    currentUnitPrice: "سعر الوحدة الحالي",
    viewPriceHistory: "عرض سجل الأسعار",
    priceHistoryLog: "سجل الأسعار",
    inheritPrice: "مزامنة مع المحفظة",
    totalInvestmentValue: "إجمالي قيمة الاستثمار",
    totalSplitAmount: "إجمالي مبلغ التقسيم",
    splitFundingMismatchError: "يجب أن يساوي إجمالي التمويل المقسم إجمالي قيمة الاستثمار.",
    dueDateOutOfRange: "يجب أن يكون تاريخ الاستحقاق ضمن تاريخ بداية ونهاية الاستثمار.",
    investmentRequiredForTransaction: "يرجى اختيار استثمار قبل حفظ المعاملة.",
    requiredFieldsError: "يرجى تعبئة جميع الحقول المطلوبة.",
    purchaseDate: "تاريخ الشراء",
    startDate: "تاريخ البداية",
    endDate: "تاريخ النهاية",
    investmentMethod: "طريقة الاستثمار",
    investmentType: "نوع الاستثمار",
    year: "السنة",
    month: "الشهر",
    allMonths: "كل الأشهر",
    status: "الحالة",
    category: "الفئة",
    amount: "المبلغ",
    date: "التاريخ",
    collectedDate: "تاريخ التحصيل",
    depositedDate: "تاريخ الإيداع",
    transactionType: "النوع",
    income: "دخل",
    expense: "مصروف",
    scheduled: "مجدول",
    recorded: "مسجل",
    deposited: "مودع",
    collected: "محصل",
    cancelled: "ملغى",
    active: "نشط",
    paused: "موقوف",
    closed: "مغلق",
    save: "حفظ",
    cancel: "إلغاء",
    close: "إغلاق",
    edit: "تعديل",
    archive: "أرشفة",
    markDeposited: "تحديد كمودَع",
    markCollected: "تحديد كمحصّل",
    remainingTime: "الوقت المتبقي",
    more: "المزيد...",
    actions: "الإجراءات",
    done: "منتهي",
    hideLate: "إخفاء المتأخر",
    markScheduled: "تحديد كمجدول",
    markScheduledConfirm: "هل تريد إرجاع هذه المعاملة إلى مجدولة؟ سيتم مسح تاريخ الإيداع ولن تُحسب ضمن الأرباح المحققة.",
    dueDateRequiredForScheduled: "المعاملة المجدولة تحتاج إلى تاريخ استحقاق. أدخله ثم احفظ.",
    collectedBeforeDeposited: "تاريخ التحصيل لا يمكن أن يكون قبل تاريخ الإيداع ({date}). اجعله في اليوم نفسه أو بعده، ثم احفظ.",
    cancelItem: "إلغاء",
    portfolio: "المحفظة",
    investment: "الاستثمار",
    roi: "نسبة العائد %",
    priceRoi: "عائد السعر %", // CR-08
    totalReturn: "العائد الكلي",
    priceReturn: "عائد السعر",
    incomeReturn: "عائد الأرباح",
    principal: "المبلغ المستثمر",
    unitPurchasePrice: "سعر شراء الوحدة",
    currentValue: "القيمة الحالية",
    noRecords: "لا توجد سجلات بعد.",
    fundingBreakdown: "تفصيل التمويل",
    transactionLedger: "سجل المعاملات",
    archiveInvestment: "أرشفة الاستثمار",
    archivePortfolio: "أرشفة المحفظة",
    // CR-26: Portfolios
    portfolioTradingPlan: "خطة تداول المحفظة",
    archiveInstead: "أرشفة بدلًا منه",
    deletePortfolioTitle: "حذف المحفظة؟",
    deleteCannotUndo: "لا يمكن التراجع عن الحذف.",
    portfolioArchivedToast: "تمت أرشفة «{name}»",
    undoAction: "تراجع",
    closeNotice: "إغلاق",
    searchPortfoliosPlaceholder: "ابحث في المحافظ…",
    searchByInvestment: "ابحث باسم الاستثمار",
    txStatusGroup: "حالة المعاملة · يمكنك اختيار أكثر من حالة",
    tradeKindGroup: "نوع العملية · يمكنك اختيار أكثر من نوع",
    clearCloseSearch: "مسح البحث وإغلاقه",
    portfolioValueLabel: "القيمة",
    returnAmountLabel: "قيمة العائد",
    viewInvestmentsCount: "عرض الاستثمارات ({n})",
    noPortfoliosMatch: "لا توجد محافظ تطابق هذه الفلاتر.",
    clearFilters: "مسح الفلاتر",
    dashboardLinkChip: "من لوحة التحكم: {n} معاملة",
    moreActions: "إجراءات أخرى",
    settingsTitle: "الإعدادات وفئات القوائم",
    settingsDesc: "إدارة خيارات القوائم المنسدلة المستخدمة في جميع النماذج",
    sSections: "أقسام الإعدادات",
    sgLists: "قوائم الاختيار",
    sgCore: "التعريفات الأساسية",
    sgData: "البيانات",
    sgDisplay: "العرض",
    ibTitle: "أساس حساب الأرباح", // CR-34
    ibDesc: "يحدّد السنة والشهر اللذين يُحسب فيهما كل ربح.",
    ibRule: "كل السنوات تُحسب على {b}، ما عدا السنوات التي تضيفها هنا.",
    ibRuleBasis: "تاريخ الاستحقاق",
    ibYears: "سنوات على تاريخ الإيداع",
    ibAdd: "إضافة سنة",
    ibRemove: "إزالة {y}",
    ibMore: "وسنة أخرى|وسنتان أخريان|و{n} سنوات أخرى|و{n} سنة أخرى",
    ibPick: "اختر سنة أو أكثر من سنوات استحقاق الأرباح، ومنها القادمة.",
    ibNone: "لا توجد سنوات فيها أرباح بعد.",
    ibExample: "مثال: ربح استحقاقه {a} وأُودع في {b}، يُحسب في ديسمبر 2025. وإذا كانت سنة 2025 على الإيداع، يُحسب في يناير 2026.",
    ibMark: "حسب الإيداع",
    ibMarkTip: "أرباح استحقاق {y} محسوبة بتاريخ إيداعها",
    ibStats: "أرباح {y} {m}",
    ibStatsYears: "سنة|سنتين|{n} سنوات|{n} سنة",
    ibMoved: "تشمل أرباحًا مستحقة في {y}",
    ibMovedYear: "سنة {s} تشمل أرباحًا مستحقة في {y}",
    ibOtherYears: "سنة أخرى|سنتين أخريين|{n} سنوات أخرى|{n} سنة أخرى",
    ibYearSep: " و",
    ibYearLast: " و",
    dcTitle: "التاريخ والتقويم", // CR-32
    dcType: "نوع التقويم",
    dcTypeHint: "الهجري حسب تقويم أم القرى، وتُحفظ التواريخ بالميلادي كما هي.",
    dcTypes: { gregorian:"ميلادي", hijri:"هجري" },
    dcFormat: "شكل التاريخ",
    dcFormatHint: "يظهر به كل تاريخ في التطبيق.",
    dcFormats: { dayFirst:"اليوم أولًا", yearFirst:"السنة أولًا", monthFirst:"الشهر أولًا", long:"اسم الشهر" },
    dcDefault: "الأساسي",
    dcPreview: "معاينة",
    dcPreviewDue: "تاريخ الاستحقاق",
    dcPreviewEdited: "آخر تعديل",
    sdPortfolioTypes: "تظهر عند إضافة محفظة وفي توزيع الأصول.",
    sdInvestmentTargets: "تظهر في المحافظ وفي فلتر الإحصائيات.",
    sdRiskLevels: "ترتيبها من الأقل إلى الأعلى هو ترتيب أعمدة الإحصائيات.",
    sdFundingSources: "\"عائد الاستثمار\" ثابت لا يتغير.",
    sdInvestmentMethods: "تظهر عند إضافة استثمار.",
    sdInvestmentStatuses: "الأولى هي الافتراضية، والترتيب ثابت.",
    sdTransactionStatuses: "الحالات الأساسية ثابتة ولا تُحذف.",
    sdTransactionCategories: "تظهر عند إضافة معاملة.",
    sdCountries: "لكل سوق مالية عملة أساسية. والافتراضية هي التي يفتح عليها التطبيق.",
    sMarketExample: "مثل: السعودية",
    sdCurrencies: "أسعار التحويل مقابل الدولار الأمريكي.",
    sdBackup: "أنشئ نسخة الآن، أو اعرض نسخة، أو استرجعها.",
    sOrderHint: "هذا الترتيب هو ترتيب القائمة في النماذج والتقارير.",
    sAdd: "إضافة",
    sNotUsed: "غير مستخدمة",
    sUsedIn: "مستخدمة في {c}",
    countRecords: "سجل واحد|سجلين|{n} سجلات|{n} سجل",
    sLockCore: "أساسية",
    sLockFixed: "ثابت",
    sLockBaseCurrency: "العملة الأساسية",
    sLockCountryCurrency: "العملة الأساسية لـ {country}",
    sLockDefaultCountry: "السوق المالية الافتراضية: اختر سوقًا افتراضية أخرى أولًا",
    sCantDelete: "لا يمكن الحذف: {why}",
    sErrEmpty: "اكتب الاسم أولًا",
    sErrExists: "\"{value}\" موجودة من قبل",
    sToastAdded: "تمت إضافة \"{value}\"",
    sToastSaved: "تم حفظ \"{value}\"",
    sToastDeleted: "تم حذف \"{value}\"",
    sDeleteBody: "ستختفي من هذه القائمة في كل النماذج.",
    sAppBaseCurrency: "العملة الأساسية للتطبيق",
    sRestoreTitle: "استرجاع هذه النسخة؟",
    portfolioTypes: "أنواع المحافظ",
    investmentTargets: "هدف الاستثمار",
    growth: "النمو",
    incomeTarget: "الدخل",
    balanced: "متوازن",
    riskLevels: "مستويات المخاطرة",
    fundingSources: "مصادر التمويل",
    investmentMethods: "طرق الاستثمار",
    transactionCategories: "فئات المعاملات",
    currencies: "العملات",
    usersPermissions: "المستخدمون والصلاحيات",
    usersPermissionsDesc: "إدارة وصول المستخدمين وحالة الحساب وتعيينات الأدوار.",
    uUser: "المستخدم",
    uYou: "(أنت)",
    uNever: "لم يدخل بعد",
    uLockSelf: "حسابك",
    uLockRank: "دور مساوٍ أو أعلى",
    uRoleOf: "دور {name}",
    uDeleteAria: "حذف {name}",
    uDeleteTitle: "حذف {name}؟",
    uDeleteBody: "لن يتمكن من دخول التطبيق مرة أخرى. ويمكن للمالك استرجاعه لاحقًا من فلتر \"محذوف\".",
    uRestoreTitle: "استرجاع {name}؟",
    uRestoreBody: "سيتمكن من الدخول مرة أخرى بالدور الذي تختاره.",
    uRestoreAs: "يعود بدور",
    uToastRole: "أصبح دور {name}: {role}",
    uToastBlocked: "تم حظر {name}، ولن يتمكن من الدخول",
    uToastUnblocked: "تم فك حظر {name}",
    uToastDeleted: "تم حذف {name}",
    uToastRestored: "تم استرجاع {name} بدور {role}",
    uActionFailed: "لم يتم حفظ التغيير. حاول مرة أخرى.",
    uEmpty: "لا يوجد مستخدمون بهذا الفلتر",
    uShowing: "عرض {n} من {total}",
    uRule: "يمكنك التعديل فقط على من دوره أقل من دورك، والأزرار تظهر حسب صلاحيات دورك. صفوف المالك وصفك أنت مقفلة.",
    searchUsersPlaceholder: "ابحث بالبريد الإلكتروني أو الاسم الكامل...",
    showingResults: "عرض",
    ofLabel: "من",
    previous: "السابق",
    next: "التالي",
    goToPage: "اذهب إلى الصفحة",
    pageSize: "حجم الصفحة",
    allRecords: "الكل",
    exportToExcel: "تصدير إلى Excel",
    expandAll: "فتح الكل",
    tradeCountText: "الحركات: {count}",
    groupsPerPage: "استثمارات في الصفحة",
    collapseAll: "طي الكل",
    pageLabel: "الصفحة",
    addItem: "إضافة",
    dataStorage: "البيانات محفوظة في",
    language: "اللغة",
    country: "السوق المالية",
    countries: "الأسواق المالية",
    countryBaseCurrency: "العملة",
    defaultCountry: "السوق المالية الافتراضية",
    setAsDefault: "تعيين كافتراضي",
    selectPortfolio: "اختر المحفظة",
    selectType: "اختر النوع",
    selectRisk: "اختر المخاطرة",
    selectSource: "اختر المصدر",
    selectCategory: "اختر الفئة",
    selectCurrency: "اختر العملة",
    selectStatus: "اختر الحالة",
    selectMethod: "اختر الطريقة",
    selectInvestment: "اختر الاستثمار",
    optional: "اختياري",
    positions: "مراكز",
    allocation: "التخصيص",
    totalValue: "القيمة الإجمالية",
    activeInvestmentValue: "المبلغ المستثمر",
    usersName: "الاسم",
    usersEmail: "البريد الإلكتروني",
    usersLastLogin: "آخر تسجيل دخول",
    usersRole: "الدور",
    usersStatus: "الحالة",
    usersActions: "الإجراءات",
    block: "حظر",
    unblock: "إلغاء الحظر",
    restoreUser: "استرجاع",
    restoreUserConfirm: "هل تريد استرجاع {email} بدور {role}؟ سيتمكن من الدخول إلى التطبيق مرة أخرى.",
    delete: "حذف",
    dominantRisk: "المخاطرة",
    noInvestments: "لا توجد استثمارات بعد.",
    dueDate: "تاريخ الاستحقاق",
    dueShort: "الاستحقاق {d}", // CR-34
    dueDateRange: "نطاق تاريخ الاستحقاق",
    depositedDateRange: "نطاق تاريخ الإيداع",
    collectedDateRange: "نطاق تاريخ التحصيل",
    saleDate: "تاريخ البيع",
    authTimeout: "انتهت مهلة تسجيل الدخول. حاول مرة أخرى.",
    authError: "خطأ في المصادقة",
    profileError: "تم تسجيل الدخول لكن تعذّر جلب الملف الشخصي.",
    failedGIS: "فشل تحميل خدمات Google.",
    failedGAPI: "فشل تحميل Google API.",
    drivePermissionRequired: "يرجى منح صلاحية الوصول لـ Google Drive لتتمكن من قراءة وتحديث ملفات الاستثمارات الخاصة بك.",
    failedDrive: "فشل الوصول إلى Google Drive.",
    backupTitle: "النسخ الاحتياطي",
    backupInfo: "تاريخ آخر نسخة احتياطية",
    backupNow: "نسخ احتياطي الآن",
    backupRestoreConfirm: "سيتم استبدال البيانات الحالية بهذه النسخة.",
    restoreBackupAction: "استرجاع",
    // CR-25: the Dashboard eye icon.
    hideAmounts: "إخفاء المبالغ",
    amountsLabel: "المبالغ",
    showAmounts: "إظهار المبالغ",
    // CR-25: reorder a Settings list.
    // CR-25: transactions inside the investment window.
    detailsTab: "التفاصيل",
    statementTab: "كشف الحساب",
    saleProceeds: "عائد البيع",
    depositedProfits: "الأرباح المودعة",
    profitsWithdrawn: "مسحوب إلى حسابك",
    cashNegativeWarning: "رصيد الكاش أقل من صفر: سُحبت أرباح إلى حسابك بعد استخدام هذا الكاش. أضف إيداعًا لتصحيحه.",
    totalBuy: "إجمالي الشراء",
    totalSell: "إجمالي البيع",
    netIncomeExpense: "صافي الأرباح والمصروفات",
    totalLabel: "الإجمالي",
    collectedOfIt: "المحصّل منه",
    depositedOfIt: "المودع منه",
    countLabel: "العدد",
    avgUnitPrice: "متوسط سعر الوحدة",
    realizedProfit: "الربح المحقق",
    noTxOfType: "لا توجد معاملات من هذا النوع.",
    noTxYet: "لا توجد معاملات بعد.",
    openInTransactionsPage: "فتح في صفحة المعاملات",
    autoFromSale: "تلقائي · من البيع",
    autoFromInvestment: "تلقائي · من {name}",
    stmtMovement: "الحركة",
    stmtIn: "الداخل",
    stmtOut: "الخارج",
    stmtBalanceAfter: "الرصيد بعدها",
    runningBalanceNote: "\"الرصيد بعدها\" محسوب على كل الحركات، لذلك لا يتغير مع الفلتر.",
    cashStatusFollows: "تتبع المحفظة",
    withdrawNeedsBalance: "لا يمكن السحب: الرصيد صفر.",
    changeFromTo: "{field} من {from} إلى {to}",
    savedNoDetailChange: "تم حفظ المعاملة.",
    previousValue: "كانت: {value}",
    investmentFilterChip: "الاستثمار: {name}",
    clearInvestmentFilter: "إزالة فلتر الاستثمار",
    // CR-25 QA fixes.
    addItemPlaceholder: "إضافة {label}...",
    onYourGoogleDrive: "على Google Drive الخاص بك",
    safetyBackupFailed: "فشل النسخ الاحتياطي قبل تحديث البيانات",
    moveUp: "تحريك لأعلى",
    discardChangesConfirm: "لديك تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟",
    moveDown: "تحريك لأسفل",
    baseCurrencyOption: "الأساسية · {code}",
    // CR-25: texts that were written in English in the code.
    color: "اللون",
    balance: "الرصيد",
    createdAt: "تاريخ الإنشاء",
    pendingDate: "لم يحدد بعد",
    transactionTimeline: "مراحل المعاملة",
    txDueOn: "مستحقة في {d}",
    txCollectedOn: "سُحبت إلى حسابك الشخصي في {d}",
    txDepositedCashOn: "أُودعت في الكاش في {d}",
    txPaidOn: "دُفعت في {d}",
    txDepositedOn: "أُودعت في {d}",
    txCancelledNote: "أُلغيت",
    txNotCollectedYet: "لم تُسحب إلى حسابك بعد",
    txNotDepositedCashYet: "لم تُودع في الكاش بعد",
    txNotPaidYet: "لم تُدفع بعد",
    txNotDepositedYet: "لم تُودع بعد",
    txExecuted: "منفّذ",
    txExecutedOn: "نُفّذت في {d}",
    ldStepAccount: "التحقق من حسابك",
    ldStepAccountNow: "جارٍ التحقق من حسابك",
    ldStepRead: "قراءة ملفات محفظتك من Google Drive",
    ldStepReadNow: "جارٍ قراءة ملفات محفظتك من Google Drive",
    ldStepLoad: "تحميل بياناتك",
    ldStepLoadNow: "جارٍ تحميل بياناتك",
    ldStepMigrate: "تحديث بياناتك (مرة واحدة)",
    ldStepMigrateNow: "جارٍ تحديث بياناتك",
    ldStepOf: "الخطوة {n} من {total}",
    ldProgress: "تحميل التطبيق",
    ldReady: "جاهز، جارٍ فتح التطبيق…",
    ldFailed: "فشل التحميل",
    ldDone: "تم",
    ldMigrateNote: "تحديث لبياناتك لمرة واحدة بعد أخذ نسخة احتياطية. قد يستغرق حتى دقيقة، فأبقِ هذه الصفحة مفتوحة.",
    puTracking: "متابعة خطة تداول واحدة|متابعة خطتي تداول|متابعة {n} خطط تداول|متابعة {n} خطة تداول",
    puNoPlansYet: "لا توجد خطط بعد",
    puEmptyTitle: "لا توجد خطط تداول نشطة",
    puEmptyBody: "أضف خطة لسهم أو لمحفظة أسهم، وستنبهك هذه الصفحة عندما يقترب السعر من الدعم أو الأهداف أو وقف الخسارة.",
    puNewPlan: "+ خطة جديدة",
    puNewPlanShort: "خطة جديدة",
    puLiquidity: "السيولة المخططة",
    puLiquidityNote: "مجموع مبالغ الشراء المتدرج التي وصلها السعر ولم تُنفّذ بعد.",
    puPlannedNewLiquidity: "سيولة مخططة لأصول جديدة",
    puAvgReturn: "متوسط العائد المحتمل",
    puAvgReturnNote: "من سعر الشراء إلى أول هدف، متوسط كل الخطط.",
    puHealth: "صحة الخطط",
    puHealthNote: "{n} من {total} فوق أدنى الدعم.",
    puNow: "الحالي",
    puDistance: "المسافة",
    puRuleSupport: "السعر في حدود 2% من الدعم.",
    puRuleTargets: "السعر تحت الهدف بأقل من 2%.",
    puRuleDanger: "السعر فوق وقف الخسارة أو الدعم بأقل من 2%.",
    puTarget: "الهدف",
    puStopLoss: "وقف الخسارة",
    puLevelsOf: "{n} من {total}",
    puDcaTitle: "مستويات الشراء المتدرج التي وصلها السعر",
    puDcaSub: "مستويات لم تُنفّذ بعد والسعر الحالي عندها أو تحتها.",
    puLevels: "المستويات",
    puLevel: "المستوى",
    puPlannedAmount: "المبلغ المخطط",
    puDcaNone: "لم يصل السعر إلى أي مستوى شراء متدرج.",
    tpDeleted: "حُذفت خطة {name}",
    tpStopLoss: "وقف الخسارة",
    tpPurchase: "سعر الشراء",
    tpTargets: "أهداف البيع",
    tpTarget: "هدف",
    tpSupportZone: "منطقة الدعم",
    tpDcaLevels: "الشراء المتدرج",
    tpDone: "نُفّذ ✓",
    tpReached: "وصلها السعر",
    tpResistanceFrom: "المقاومة من",
    tpTargetsTitle: "أهداف البيع",
    tpTargetN: "هدف {n}",
    tpScopePortfolio: "خطة على مستوى محفظة \"{name}\" · تنطبق على كل استثمار فيها ليس له خطة خاصة",
    tpScopeInvestment: "خطة خاصة بهذا الاستثمار",
    tpRulerAria: "خطة {name} على مسطرة الأسعار، السعر الحالي {current}",
    tpEditPlan: "تعديل الخطة",
    tpPortfolioPlan: "خطة المحفظة",
    tpSearch: "ابحث باسم السهم أو الرمز",
    tpNoRows: "لا توجد خطط بهذه الفلاتر.",
    tpCollapse: "إغلاق خطة",
    tpExpand: "فتح خطة",
    tpNewTitle: "خطة تداول جديدة",
    tpStep1: "الخطوة 1 من 2 · النطاق",
    tpHintPick: "اختر المحفظة، ثم استثمارًا معينًا إن أردت.",
    tpHintInvestment: "ستكون الخطة خاصة بـ {name} فقط.",
    tpHintPortfolio: "ستنطبق الخطة على كل استثمار في \"{name}\" ليس له خطة خاصة.",
    tpDeleteTitle: "حذف خطة {name}؟",
    tpDeletePortfolioTitle: "حذف خطة محفظة {name}؟",
    tpDeletedPortfolio: "حُذفت خطة محفظة {name}",
    tpDeletePortfolioBody: "هذه خطة محفظة \"{name}\" كلها، وستُزال من كل استثمار فيها ليس له خطة خاصة. الاستثمارات نفسها لن تُحذف.",
    tpDeleteInvestmentBody: "ستُحذف الخطة فقط، ويبقى الاستثمار كما هو.",
    tpDismiss: "إغلاق الرسالة",
    txDetails: "التفاصيل",
    defaultBadge: "افتراضية",
    baseBadge: "الأساسية",
    noItemsYet: "لا توجد عناصر بعد",
    noMatches: "لا توجد نتائج",
    unassignedType: "غير محدد",
    plannedLiquidity: "إجمالي السيولة المخططة",
    potentialRoi: "العائد المحتمل",
    portfolioHealth: "صحة المحفظة",
    watchlistNearSupport: "قائمة المتابعة (قرب الدعم)",
    takeProfitNearTargets: "جني الأرباح (قرب الأهداف)",
    dangerZone: "منطقة الخطر",
    dcaActionTracker: "متابعة مستويات الشراء المتدرج",
    stockColumn: "السهم",
    triggeredLevels: "المستويات المفعّلة",
    currentPriceShort: "السعر الحالي",
    allClearSupport: "لا توجد أسهم قريبة من الدعم حاليًا.",
    allClearTargets: "لا توجد أهداف لجني الأرباح قريبة حاليًا.",
    allClearDanger: "لا توجد مراكز قريبة من مناطق وقف الخسارة أو الدعم.",
    zoneCurrent: "الحالي: {value}",
    zoneLevel: "المنطقة: {value}",
    zoneAway: "على بعد {value}%",
    planSupport: "الدعم",
    planResistance: "المقاومة",
    planDca: "الشراء المتدرج",
    planExitStrategy: "استراتيجية الخروج",
    planFromTo: "من: {from} · إلى: {to}",
    roleOwner: "المالك",
    roleSupervisor: "مشرف",
    roleAdmin: "مسؤول",
    roleMember: "عضو",
    userBlocked: "محظور",
    userDeleted: "محذوف",
    sessionExpired: "انتهت الجلسة أو تعذر الاتصال. يرجى تسجيل الدخول مرة أخرى.",
    unknownError: "خطأ غير معروف",
    autoBackupFailed: "فشل النسخ الاحتياطي التلقائي",
    backupFailed: "فشل النسخ الاحتياطي",
    restoreFailed: "فشل الاسترجاع",
    previewFailed: "فشلت المعاينة",
    previewCancelFailed: "فشل إلغاء المعاينة",
    backupListFailed: "فشل تحميل قائمة النسخ الاحتياطية",
    syncFailed: "فشلت المزامنة",
    syncNotSavedReload: "فشلت المزامنة: تعذر حفظ آخر تغييراتك ({detail}). لم يُعَد تحميل أي شيء.",
    syncNotSavedYet: "فشلت المزامنة: آخر تغييراتك لم تُحفظ بعد ({detail}). ستُرفع في المزامنة القادمة.",
    backupRestoreSuccess: "تمت استعادة النسخة الاحتياطية بنجاح.",
    backupNoDate: "لا توجد نسخة احتياطية بعد",
    backupNoItems: "لا توجد نسخ احتياطية متاحة.",
    backupPreview: "معاينة النسخة",
    backupPreviewBanner: "وضع المعاينة",
    settingsValueInUse: "لا يمكن حذف \"{value}\" لأنه مستخدم في {count} سجل.",
    settingsCountryInUse: "لا يمكن حذف السوق المالية \"{value}\" لأن بها {count} محفظة. انقل المحافظ أو احذفها أولًا.",
    settingsCoreStatusLocked: "\"{value}\" حالة أساسية للمعاملات ولا يمكن حذفها.",
    settingsFixedSourceLocked: "«{value}» مصدر تمويل ثابت في النظام ولا يمكن حذفه أو تغيير اسمه.",
    settingsDeleteConfirm: "هل تريد حذف \"{value}\"؟",
    backupPreviewEditWarning: "أنت تعاين نسخة احتياطية. أي تعديل تقوم به الآن سيُحفظ داخل ملف النسخة الاحتياطية نفسه، وليس في بياناتك الحالية. هل تريد المتابعة؟",
    backupPreviewApply: "تطبيق",
    backupPreviewCancel: "إلغاء",
    backupPreviewActive: "تتم المعاينة",
    sessionExpiredSecurity: "انتهت الجلسة حفاظًا على أمانك",
    // CR-21
    tradeErrorQuantity: "لا يمكن حفظ هذا التغيير: كمية \"{name}\" ستصبح أقل من صفر.",
    tradeErrorFunding: "لا يمكن حفظ هذا التغيير: مصدر التمويل \"{source}\" في \"{name}\" سيصبح أقل من صفر عند البيع بتاريخ {date}. عدّل الخصم في عملية البيع هذه أولًا.",
    tradeErrorCash: "لا يمكن حفظ هذا التغيير: رصيد الكاش في \"{name}\" سيصبح أقل من صفر.",
    tradeErrorCashCollect: "لا يمكن تحصيل هذه المعاملة: التحصيل يسحب المبلغ المودع من كاش \"{name}\" إلى حسابك، فسيصبح الرصيد أقل من صفر.",
    tradeErrorCashFunding: "لا يمكن حفظ هذا التغيير: المصدر \"{source}\" في \"{name}\" سيصبح أقل من صفر.",
    notEnoughQuantity: "الكمية غير كافية. المتاح: {n}",
    notEnoughBalance: "الرصيد غير كافٍ. المتاح: {n}",
    incomeExpensesTab: "الأرباح والمصروفات",
    buySellTab: "الشراء والبيع",
    newTransactionType: "نوع المعاملة",
    buy: "شراء",
    sell: "بيع",
    deposit: "إيداع",
    withdraw: "سحب",
    tradeKind: "النوع",
    price: "سعر الوحدة",
    totalAmount: "إجمالي المبلغ",
    realizedResult: "الربح / الخسارة المحققة",
    totalBuys: "إجمالي الشراء",
    totalSells: "إجمالي البيع",
    netRealized: "صافي الربح المحقق",
    enterBy: "الإدخال بـ",
    byQuantityPrice: "الكمية وسعر الوحدة",
    byAmountPrice: "إجمالي المبلغ وسعر الوحدة",
    keepPriceLabel: "لا تؤثر على السعر الحالي (السعر الحالي يصبح متوسط سعر الشراء الجديد)",
    saleCost: "تكلفة الكمية المباعة",
    deductFunding: "خصم التكلفة من",
    fundingAvailable: "متاح",
    fundingAvailableLine: "متاح",
    fundingMustEqualAmount: "يجب أن يساوي مجموع التمويل المبلغ ({amount}).",
    fundingMustEqualCost: "يجب أن يساوي مجموع الخصم تكلفة الكمية المباعة ({amount}).",
    fundingRowSourceRequired: "اختر مصدرًا لكل سطر تمويل.",
    positiveNumberRequired: "يجب أن تكون الكمية والسعر والمبلغ أكبر من صفر.",
    holdingQuantity: "الكمية الحالية",
    cashBalance: "رصيد الكاش",
    depositNotActive: "الإيداع مسموح فقط عندما تكون المحفظة فعالة.",
    portfolioArchivedNoCash: "المحفظة مؤرشفة: لا إيداع ولا سحب.",
    lockedByTrades: "يتغير فقط من معاملات الشراء والبيع",
    cashLockedNote: "حساب الكاش يتبع المحفظة: لا يمكن تعديل الاسم أو الحالة.",
    saleProfitLocked: "مرتبطة بعملية بيع (مقفلة)",
    saleProfitNote: "أُنشئت تلقائيًا من عملية بيع، وتُعدَّل وتُحذف مع البيع.",
    deleteTradeConfirm: "حذف عملية {kind} هذه؟ سيُعاد حساب الاستثمار.",
    lastTradeNoDelete: "هذه عملية الشراء الوحيدة للاستثمار. احذف الاستثمار نفسه بدلًا منها.",
    openingTrade: "افتتاحي",
    noTrades: "لا توجد معاملات شراء أو بيع بعد",
    avgPurchasePrice: "متوسط سعر الشراء",
    selectFundingSource: "اختر المصدر",
    addFundingSource: "إضافة مصدر",
    editTrade: "تعديل",
    deleteTransactionConfirm: "حذف هذه المعاملة؟ لا يمكن التراجع.",
    statusMigrationTitle: "تم تحديث حالات المعاملات",
    statusMigrationIntro: "بعض المعاملات لم تكن لها حالة، فأُعطيت كل واحدة حالة حسب تواريخها (بعد أخذ نسخة احتياطية):",
    statusMigrationToCollected: "{count} أصبحت محصّلة (كان لها تاريخ تحصيل)",
    statusMigrationToDeposited: "{count} أصبحت مودعة (كان لها تاريخ إيداع فقط)",
    statusMigrationToScheduled: "{count} أصبحت مجدولة (لم يكن لها تاريخ إيداع ولا تحصيل)",
    syncFailed: "فشلت المزامنة. ربما لم تُحفظ التغييرات.",
    overdue: "متأخر",
    today: "اليوم",
    deployed: "مُودَع",
    footerBranding: "© 2026 Investaty. مطور ومملوك بواسطة وفيق عبد الرحمن. جميع الحقوق محفوظة.",
    blockedTitle: "تم حظر الوصول للحساب",
    blockedMessage: "تم حظر حسابك من قبل الإدارة. لا يمكنك الوصول إلى بيانات الاستثمار حتى يتم إلغاء الحظر.",
    accountBlockedLeader: "عذراً، لا تملك صلاحية الوصول حالياً. يرجى التواصل مع إدارة التطبيق للمزيد من المعلومات.",
    permissionsVerifyFailed: "غير قادر على التحقق من الصلاحيات حالياً",
    // CR-24: تعطل Supabase
    supabaseOutage: "توجد مشكلة حاليًا ويجري العمل على حلها. يرجى المحاولة لاحقًا.",
    emergencyTitle: "قاعدة بيانات المستخدمين غير متاحة",
    emergencyBody: "خدمة Supabase لا تستجيب حاليًا، لذلك لا يمكن التحقق من صلاحياتك. بصفتك مالك التطبيق، يمكنك فتحه في وضع الطوارئ. تبقى بياناتك على Google Drive وتُحفظ كالمعتاد، وتتوقف إدارة المستخدمين حتى تعود Supabase.",
    emergencyEnable: "تفعيل وضع الطوارئ",
    emergencyConfirmTitle: "تفعيل وضع الطوارئ؟",
    emergencyConfirmBody: "على هذا المتصفح، سيفتح التطبيق بدون Supabase وبكامل صلاحيات المالك، حتى توقفه من صفحة المستخدمين.",
    emergencyConfirm: "نعم، فعّل",
    emergencyBack: "رجوع",
    emergencyRetry: "حاول مرة أخرى",
    emergencySignedInAs: "مسجّل الدخول باسم {email}",
    emergencyBanner: "وضع الطوارئ: قاعدة بيانات المستخدمين غير متاحة، وإدارة المستخدمين متوقفة.",
    emergencyUsersUnavailable: "قائمة المستخدمين غير متاحة في وضع الطوارئ.",
    emergencyTurnOff: "إيقاف وضع الطوارئ",
    emergencyTurnOffHint: "سيتحقق التطبيق من Supabase مرة أخرى. وإذا كانت ما زالت متعطلة، ستظهر صفحة الطوارئ من جديد.",
    emergencyTurnOffFailed: "تعذّر حفظ آخر تعديلاتك، لذلك ما زال وضع الطوارئ مفعّلًا. حاول مرة أخرى.",
    accountInactive: "عذراً، حسابك غير مفعل حالياً. يرجى التواصل مع إدارة التطبيق.",
  },
};

// Role permissions are defined once in src/lib/permissions.js (CR-16).
// `remote` is true only when the list came from the server, so a missing row can be
// trusted to mean "this user was deleted".
// CR-16 part 5: no built-in owner here. The Owner is the row whose role is Owner on the server.
const DEFAULT_USERS_CONFIG = {
  remote: false,
  users: [],
};

// ─── CR-24: emergency mode when Supabase is down ───
// Saved in this browser only, for the one allowed account (matched by the email hash).
const EMERGENCY_MODE_KEY = "investaty_emergency_mode_v1";
function readEmergencyMode() {
  try {
    const value = JSON.parse(localStorage.getItem(EMERGENCY_MODE_KEY) || "null");
    return value && value.emailHash ? value : null;
  } catch (_) {
    return null;
  }
}
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ═══════════════════════════════════════════════════════════════════════════════
// DESIGN TOKENS — Professional Wealth Management Theme
// ═══════════════════════════════════════════════════════════════════════════════
const T = {
  // Backgrounds
  // Revamp v1: every main-area colour is a CSS variable, so the light/dark theme switch
  // needs no re-render of the styles. Values live in index.html (:root and html.th-dark).
  bgApp:      "var(--bg)",
  bgSidebar:  "#0f172a",   // deep navy
  bgCard:     "var(--surface)",
  bgCardHover:"var(--surface-2)",
  bgInput:    "var(--surface)",
  surface2:   "var(--surface-2)",
  bgOverlay:  "rgba(15,23,42,0.75)",

  // Borders
  border:     "var(--line)",
  borderStrong:"var(--line-strong)",
  borderDark: "rgba(255,255,255,0.08)",

  // Text
  textPrimary:   "var(--ink)",
  textInk2:      "var(--ink-2)",
  textSecondary: "var(--muted)",
  textMuted:     "var(--muted)",
  textSidebar:   "rgba(255,255,255,0.85)",
  textSidebarMuted:"rgba(255,255,255,0.45)",

  // Accent
  emerald:    "#10b981",
  emeraldDim: "#059669",
  emeraldBg:  "rgba(16,185,129,0.1)",
  emeraldBorder:"rgba(16,185,129,0.3)",

  // Semantic
  positive:   "var(--pos)",
  negative:   "var(--neg)",
  warning:    "var(--warn)",
  info:       "var(--info)",
  positiveBg: "var(--pos-bg)",
  negativeBg: "var(--neg-bg)",
  warningBg:  "var(--warn-bg)",
  infoBg:     "var(--info-bg)",
  bar:        "var(--bar)",
  track:      "var(--track)",
  // The main action button: same in both themes (white text on #047857).
  primary:    "#047857",
  primaryHover:"#065f46",

  // Chart palette
  chart: ["#10b981","#3b82f6","#8b5cf6","#f59e0b","#ec4899","#06b6d4","#84cc16","#f97316"],

  // Typography
  fontSans:  "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
  fontMono:  "'JetBrains Mono', 'Fira Code', 'Courier New', monospace",
  fontAr:    "'Cairo', 'Noto Kufi Arabic', 'Segoe UI', sans-serif",
};

// CR-26: a see-through version of any colour, hex or CSS variable ("${color}18" only works
// with hex, and the theme colours are variables now).
const tint = (color, pct) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

// ═══════════════════════════════════════════════════════════════════════════════
// CONTEXT
// ═══════════════════════════════════════════════════════════════════════════════
const AppContext = createContext(null);
const useApp = () => useContext(AppContext);

// ═══════════════════════════════════════════════════════════════════════════════
// GOOGLE DRIVE SERVICE (unchanged from Sprint 3)
// ═══════════════════════════════════════════════════════════════════════════════
// CR-26 (QA R1): while the page reloads or closes, the browser cuts the running requests.
// Such a cut is not a Supabase outage, so it must never sign the user out.
let pageIsUnloading = false;
if (typeof window !== "undefined") {
  // If the page is still here a few seconds later, the leave was cancelled: count again.
  window.addEventListener("beforeunload", () => { pageIsUnloading = true; setTimeout(() => { pageIsUnloading = false; }, 3000); });
  window.addEventListener("pagehide", () => { pageIsUnloading = true; });
  // Back / forward cache: the same page comes back alive.
  window.addEventListener("pageshow", (event) => { if (event.persisted) pageIsUnloading = false; });
}

async function findOrCreateDB(token, options = {}) {
  const { signal, onLongTask, onStage } = options;
  const searchDbFile = async (fresh) => {
    const { dbFolder } = await getDriveAppFolders(token, { fresh });
    const q = encodeURIComponent(`name='${DB_FILENAME}' and trashed=false and '${dbFolder.id}' in parents`);
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${token}` }, signal }
    );
    await ensureDriveOk(searchRes, "Unable to locate database file");
    return { dbFolder, searchData: await searchRes.json() };
  };
  let found;
  try {
    found = await searchDbFile(false);
    // The folder IDs may be remembered from earlier (DrivePaths). Before ever creating a new,
    // empty database, look the folders up again, in case they were moved or trashed.
    if (!(found.searchData?.files?.length > 0)) found = await searchDbFile(true);
  } catch (error) {
    clearDriveFolderCache();
    throw error;
  }
  const { dbFolder, searchData } = found;

  if (searchData?.files?.length > 0) {
    const fileId = searchData.files[0].id;
    onStage?.("load");
    const fileRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` }, signal }
    );
    await ensureDriveOk(fileRes, "Unable to read database file");
    const data = await fileRes.json();

    // CR-03 / CR-21 / CR-14: before a one-time data migration, take a backup of the data
    // as it is on Drive, then save the migrated data. If the backup fails nothing is
    // changed on Drive.
    if (needsDataMigration(data)) {
      onLongTask?.();
      onStage?.("migrate");
      try {
        await BackupService.createBackup(token, data);
      } catch (error) {
        const failure = new Error(`Safety backup before the data update failed: ${error?.message || "Unknown error"}`);
        failure.isMigrationBackupFailure = true;
        throw failure;
      }
      const migrated = migrateSchema(data);
      await saveDB(token, fileId, migrated);
      // CR-03: record what the one-time migration changed, so it can be reviewed.
      const { summary } = migrateTransactionStatuses(data?.settings?.transactionStatuses, data?.transactions || data?.dividends);
      console.info("[Investaty] CR-03 status migration (a backup was taken first):", summary);
      return { fileId, data: migrated, statusMigrationSummary: summary };
    }

    const migrated = migrateSchema(data);
    return { fileId, data: migrated };
  }

  onStage?.("load");
  const boundary = "investitaty_boundary";
  const metadata = JSON.stringify({
    name: DB_FILENAME,
    parents: [dbFolder.id],
    mimeType: "application/json",
  });
  const body_content = JSON.stringify(INITIAL_SCHEMA);
  const multipart = [
    `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", metadata,
    `--${boundary}`, "Content-Type: application/json", "", body_content, `--${boundary}--`,
  ].join("\r\n");
  const createRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart, signal }
  );
  await ensureDriveOk(createRes, "Unable to initialize database file");
  const created = await createRes.json();
  return { fileId: created.id, data: INITIAL_SCHEMA };
}

// Migrate v1/v2/v3 flat schema → v4 nested schema
function migrateSchema(data) {
  const out = {
    settings: { ...INITIAL_SCHEMA.settings, ...(data.settings || {}) },
    portfolios:   data.portfolios   || [],
    investments:  [],
    transactions: [],
    priceHistory: data.priceHistory || [],
    trades:       data.trades || [], // CR-21
    plannedPortfolios: data.plannedPortfolios || [], // CR-31
    plannedAssets:     data.plannedAssets || [],     // CR-31
  };

  // Ensure all new settings keys exist
  for (const k of Object.keys(INITIAL_SCHEMA.settings)) {
    if (!out.settings[k]) out.settings[k] = INITIAL_SCHEMA.settings[k];
  }
  if (!out.settings.baseCurrency) out.settings.baseCurrency = "USD";
  if (!Array.isArray(out.settings.countries) || out.settings.countries.length === 0) {
    out.settings.countries = [...INITIAL_SCHEMA.settings.countries];
  }
  if (!out.settings.defaultCountry || !out.settings.countries.includes(out.settings.defaultCountry)) {
    out.settings.defaultCountry = out.settings.countries[0];
  }
  const countryBaseCurrencies = out.settings.countryBaseCurrencies && typeof out.settings.countryBaseCurrencies === "object"
    ? { ...out.settings.countryBaseCurrencies }
    : {};
  const validCurrencies = Array.isArray(out.settings.currencies) && out.settings.currencies.length
    ? out.settings.currencies
    : INITIAL_SCHEMA.settings.currencies;
  out.settings.countryBaseCurrencies = {};
  (out.settings.countries || []).forEach((country) => {
    const mappedCurrency = countryBaseCurrencies[country];
    out.settings.countryBaseCurrencies[country] = validCurrencies.includes(mappedCurrency)
      ? mappedCurrency
      : (out.settings.baseCurrency || "USD");
  });
  const existingRates = out.settings.currencyRates && typeof out.settings.currencyRates === "object" ? out.settings.currencyRates : {};
  out.settings.currencyRates = { ...INITIAL_SCHEMA.settings.currencyRates, ...existingRates };

  // Migrate old flat investments → new investments (no portfolioId = they become orphans in a "Migrated" portfolio)
  if (data.investments && data.investments.length > 0 && out.portfolios.length === 0) {
    const migratedPortfolio = {
      id: "migrated_" + Date.now(),
      name: "Migrated Portfolio",
      type: "Stocks",
      currency: "USD",
      risk: "Medium",
      status: out.settings.investmentStatuses?.[0] || "Active",
      color: T.chart[0],
      notes: "Auto-migrated from previous version",
      created_at: new Date().toISOString(),
    };
    out.portfolios.push(migratedPortfolio);
    out.investments = data.investments.map(inv => ({
      ...inv,
      portfolioId: migratedPortfolio.id,
    }));
    // Migrate old dividends/funding → transactions
    const oldDivs = data.dividends || [];
    const oldFunding = data.funding || [];
    oldDivs.forEach(d => {
      out.transactions.push({
        id: d.id || Date.now() + Math.random(),
        investmentId: (out.investments.find(i => i.name === d.investmentName) || {}).id || null,
        portfolioId: migratedPortfolio.id,
        category: "Dividend",
        amount: d.amount,
        date: d.date,
        dueDate: d.dueDate,
        type: "income",
        notes: d.notes,
        status: d.status || "recorded",
        created_at: new Date().toISOString(),
      });
    });
    oldFunding.forEach(f => {
      out.transactions.push({
        id: f.id || Date.now() + Math.random(),
        investmentId: (out.investments.find(i => i.name === f.investmentName) || {}).id || null,
        portfolioId: migratedPortfolio.id,
        category: "Capital Gain",
        amount: f.amount,
        date: f.date,
        type: "income",
        notes: f.notes,
        status: "recorded",
        created_at: new Date().toISOString(),
      });
    });
  } else {
    out.investments = data.investments || [];
    out.transactions = data.transactions || data.dividends || [];
  }

  out.portfolios = (out.portfolios || []).map((p, idx) => ({
    ...p,
    country: p.country || out.settings.defaultCountry || out.settings.countries?.[0] || "USA",
    status: p.status || out.settings.investmentStatuses?.[0] || "Active",
    color: p.color || T.chart[idx % T.chart.length],
    current_price: Number.isFinite(Number(p.current_price)) ? Number(p.current_price) : 0,
  }));

  out.investments = (out.investments || []).map(inv => ({
    ...inv,
    risk: isCashInvestment(inv) ? (inv.risk || "") : (inv.risk || "Medium"),
    startDate: inv.startDate || inv.purchaseDate || "",
    endDate: inv.endDate || "",
    investmentMethod: inv.investmentMethod || "",
    funding: Array.isArray(inv.funding)
      ? inv.funding
      : (inv.source ? [{ source: inv.source, amount: "" }] : []),
    status: inv.status || out.settings.investmentStatuses?.[0] || "Active",
    inheritPrice: Boolean(inv.inheritPrice),
  }));
  // CR-03: retire "recorded" (see src/lib/transactionStatus.js). Runs on every load and
  // changes nothing the second time.
  const statusMigration = migrateTransactionStatuses(out.settings.transactionStatuses, out.transactions);
  out.settings.transactionStatuses = statusMigration.list;
  out.transactions = statusMigration.transactions;
  out.priceHistory = (out.priceHistory || []).map((entry) => ({
    ...entry,
    timestamp: entry.timestamp || entry.created_at || new Date().toISOString(),
  }));
  // CR-14: price history of an investment that no longer exists is removed (one-time
  // clean-up; running it again changes nothing).
  out.priceHistory = removeOrphanPriceHistory(out.priceHistory, out.investments);

  // CR-21: an opening buy for every existing investment, a cash investment for every
  // portfolio, and the fixed "Investment Return" funding source. CR-25: only for data
  // from before CR-21 (no "trades" list), so a normal load writes nothing. Then every
  // number that follows from the trades is recomputed.
  const withTrades = needsTradeMigration(data) ? migrateTrades(out) : out;
  // CR-27: the cash balances are rebuilt from all movements under the new rule (that
  // happens in deriveTradeState below on every load). The old CR-21 "cashIn" flag is
  // removed. A balance that ends below zero is kept as it is: no transaction is changed.
  if (needsCashRuleMigration(data)) {
    withTrades.transactions = (withTrades.transactions || []).map((tx) => {
      if (!tx || !Object.prototype.hasOwnProperty.call(tx, "cashIn")) return tx;
      const { cashIn, ...rest } = tx;
      return rest;
    });
  }
  withTrades.settings = { ...withTrades.settings, cashRuleVersion: CASH_RULE_VERSION };
  return deriveTradeState(withTrades).db;
}

// CR-14: price history entries whose investment was deleted.
function removeOrphanPriceHistory(priceHistory, investments) {
  const ids = new Set((investments || []).map((inv) => inv.id));
  const kept = (priceHistory || []).filter((entry) => ids.has(entry.investmentId));
  return kept.length === (priceHistory || []).length ? priceHistory : kept;
}

const hasOrphanPriceHistory = (data) =>
  removeOrphanPriceHistory(data?.priceHistory || [], data?.investments || []) !== (data?.priceHistory || []);

// CR-27: data saved under the old cash rule that has income whose cash movements change
// (any Deposited or Collected income that is not a sale profit, or an old cashIn flag).
function needsCashRuleMigration(data) {
  if (Number(data?.settings?.cashRuleVersion || 0) >= CASH_RULE_VERSION) return false;
  return (data?.transactions || []).some((tx) => tx && (Object.prototype.hasOwnProperty.call(tx, "cashIn")
    || (tx.type === "income" && !tx.tradeId && Boolean(realizedIncomeStatus(tx)))));
}

// True when the stored data needs a one-time change that must be backed up first
// (CR-03 statuses, CR-21 opening buys and cash, CR-14 orphan price history, CR-27 cash rule).
const needsDataMigration = (data) =>
  needsTransactionStatusMigration(data) || needsTradeMigration(data) || hasOrphanPriceHistory(data) || needsCashRuleMigration(data);

async function saveDB(token, fileId, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
    { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: blob }
  );
  await ensureDriveOk(res, "Unable to save database file");
}

function isLocalStorageAvailable() {
  try {
    const key = "__investitaty_storage_probe__";
    localStorage.setItem(key, "1");
    localStorage.removeItem(key);
    return true;
  } catch (_) {
    return false;
  }
}

function decodeJwtPayload(token) {
  try {
    if (!token || !String(token).includes(".")) return null;
    const payload = token.split(".")[1];
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(normalized));
  } catch (_) {
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// AUTH HOOK (robust login tracing)
// ═══════════════════════════════════════════════════════════════════════════════
function useGoogleAuth(lang = "en") {
  const translations = TRANSLATIONS[lang] || TRANSLATIONS.en;
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.user || null;
    } catch (_) {
      return null;
    }
  });
  const [token, setToken] = useState(() => {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.token || null;
    } catch (_) {
      return null;
    }
  });
  // CR-28 item 7: coming back from Google with a token, the app goes straight to the
  // loading screen (never the login page) while the sign-in is finished.
  const [authLoading, setAuthLoading] = useState(() => Boolean(GOOGLE_RETURN && !GOOGLE_RETURN.error));
  const [returningFromGoogle, setReturningFromGoogle] = useState(() => Boolean(GOOGLE_RETURN && !GOOGLE_RETURN.error));
  const [signInNotCompleted, setSignInNotCompleted] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [gapiReady, setGapiReady] = useState(false);
  const [storageReady, setStorageReady] = useState(() => isLocalStorageAvailable());
  const tokenClientRef = useRef(null);
  const authTimeoutRef = useRef(null);
  const activeAttemptRef = useRef(0);
  const [hasGrantedConsent, setHasGrantedConsent] = useState(() => localStorage.getItem(AUTH_CONSENT_STORAGE_KEY) === "true");

  const authLog = useCallback((step, extra) => {
    if (extra !== undefined) console.log(`${AUTH_DEBUG_PREFIX} ${step}`, extra);
    else console.log(`${AUTH_DEBUG_PREFIX} ${step}`);
  }, []);

  const clearStaleSessionStorage = useCallback(() => {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(AUTH_LOGIN_DAY_KEY);
    localStorage.removeItem(SESSION_EXPIRED_NOTICE_KEY);
    localStorage.removeItem(SESSION_EXPIRED_MESSAGE_KEY);
    sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
  }, []);

  // QA R2: true = valid, false = Google says the token is invalid or expired, null = unknown
  // (network error, a request cut by a reload, a Google outage). Only false may sign out.
  const validateToken = useCallback(async (tokenToValidate) => {
    const activeToken = tokenToValidate || token;
    if (!activeToken) return false;
    try {
      const res = await fetch("https://www.googleapis.com/oauth2/v1/tokeninfo", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_token: activeToken }),
      });
      if (!res.ok) return res.status === 400 || res.status === 401 ? false : null;
      const data = await res.json();
      const expiresIn = Number(data?.expires_in || 0);
      return Number.isFinite(expiresIn) && expiresIn > 0;
    } catch (_) {
      return null;
    }
  }, [token]);

  useEffect(() => {
    const storageOK = isLocalStorageAvailable();
    setStorageReady(storageOK);
    authLog("Boot", { origin: window.location.origin, storageOK, lang });
    try {
      const last = localStorage.getItem(LAST_SIGNOUT_KEY);
      if (last) console.info("[Investaty] Last sign-out:", JSON.parse(last));
    } catch (_) {}

    if (!storageOK) {
      const msg = "Local storage is blocked. Please enable storage/cookies and retry login.";
      setAuthError(msg);
      window.alert(msg);
    }

    if (!window.location.origin) return;
    authLog("Origin check", {
      currentOrigin: window.location.origin,
      advice: "Ensure this exact origin is configured in Google OAuth + Supabase SITE_URL / redirect allowlist.",
      accountChooserMode: "select_account + popup",
    });
  }, [authLog, lang]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      const loginDay = localStorage.getItem(AUTH_LOGIN_DAY_KEY);
      if (!raw || !loginDay) return;
      const today = todayIso();
      if (today !== loginDay) {
        authLog("Daily re-auth required", { loginDay, today });
        recordSignOutReason("login-day-changed (daily sign-in)", { loginDay, today });
        localStorage.removeItem(AUTH_STORAGE_KEY);
        localStorage.removeItem(AUTH_LOGIN_DAY_KEY);
        localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
        setUser(null);
        setToken(null);
      }
    } catch (error) {
      authLog("Daily re-auth check failed", error);
    }
  }, [authLog]);

  useEffect(() => {
    let gisLoaded = false;
    let gapiLoaded = false;
    const trySetReady = () => {
      if (gisLoaded && gapiLoaded) {
        authLog("Google APIs ready");
        setGapiReady(true);
      }
    };

    authLog("Loading GIS/GAPI scripts");
    const gisScript = document.createElement("script");
    gisScript.src = "https://accounts.google.com/gsi/client";
    gisScript.async = true; gisScript.defer = true;
    gisScript.onload = () => { gisLoaded = true; authLog("GIS loaded"); trySetReady(); };
    gisScript.onerror = () => {
      authLog("GIS load failed");
      setAuthError("Failed to load Google Identity Services.");
    };
    document.head.appendChild(gisScript);

    const gapiScript = document.createElement("script");
    gapiScript.src = "https://apis.google.com/js/api.js";
    gapiScript.async = true; gapiScript.defer = true;
    gapiScript.onload = () => {
      authLog("GAPI script loaded");
      window.gapi.load("client", async () => {
        try {
          await window.gapi.client.init({ apiKey: API_KEY, discoveryDocs: [] });
          authLog("GAPI client initialized");
        } catch (error) {
          authLog("GAPI init warning", error);
        }
        gapiLoaded = true; trySetReady();
      });
    };
    gapiScript.onerror = () => {
      authLog("GAPI load failed");
      setAuthError("Failed to load Google API.");
    };
    document.head.appendChild(gapiScript);
    return () => { if (authTimeoutRef.current) clearTimeout(authTimeoutRef.current); };
  }, [authLog]);

  const startGoogleRedirect = useCallback((prompt, isConsentRetry = false) => {
    const state = randomGoogleState();
    try {
      sessionStorage.setItem(GOOGLE_STATE_KEY, state);
      if (isConsentRetry) sessionStorage.setItem(GOOGLE_RETRY_KEY, "1");
    } catch (_) {}
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: googleRedirectUri(),
      response_type: "token",
      scope: REQUIRED_SCOPES.join(" "),
      include_granted_scopes: "true",
      prompt,
      state,
    });
    authLog("Redirecting to Google", { prompt, redirectUri: googleRedirectUri() });
    window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }, [authLog]);

  // The token is back: the same checks as the old popup callback (scopes, profile).
  const finishGoogleSignIn = useCallback(async (response) => {
    const granted = String(response?.scope || "").split(/\s+/).filter(Boolean);
    const grantedAllScopes = REQUIRED_SCOPES.every((scope) => granted.includes(scope));
    authLog("Scope check", { grantedAllScopes });
    if (!grantedAllScopes) {
      setAuthLoading(false);
      setReturningFromGoogle(false);
      setAuthError(translations.drivePermissionRequired);
      setUser(null);
      setToken(null);
      localStorage.removeItem(AUTH_STORAGE_KEY);
      localStorage.removeItem(AUTH_CONSENT_STORAGE_KEY);
      setHasGrantedConsent(false);
      return;
    }
    localStorage.setItem(AUTH_CONSENT_STORAGE_KEY, "true");
    setHasGrantedConsent(true);
    const accessToken = response.access_token;
    try {
      authLog("Fetching user profile via OAuth userinfo endpoint");
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!userRes.ok) throw new Error(`userinfo ${userRes.status}`);
      const userInfo = await userRes.json();
      const normalizedUser = { ...userInfo, id: userInfo?.id || userInfo?.sub || null };
      authLog("User profile loaded", { id: normalizedUser?.id, email: normalizedUser?.email });
      setUser(normalizedUser);
      setToken(accessToken);
      localStorage.setItem(AUTH_LOGIN_DAY_KEY, todayIso());
      markSignedInNow();
      sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, "dashboard");
    } catch (err) {
      authLog("User profile fetch failed", err);
      setSignInNotCompleted(true);
    } finally {
      authLog("Sign-in completed");
      setAuthLoading(false);
      setReturningFromGoogle(false);
    }
  }, [authLog, translations.drivePermissionRequired]);

  // Once, on load: the return from Google (read before the first render, see GOOGLE_RETURN).
  useEffect(() => {
    const ret = GOOGLE_RETURN;
    if (!ret || ret.consumed) return;
    ret.consumed = true;
    if (ret.error) {
      authLog("Google sign-in not completed", { error: ret.error });
      // Google asks for consent again: one more redirect with the consent prompt (no popup).
      if ((ret.error === "consent_required" || ret.error === "interaction_required") && !ret.retried) {
        setAuthLoading(true);
        startGoogleRedirect("select_account consent", true);
        return;
      }
      setSignInNotCompleted(true);
      return;
    }
    clearStaleSessionStorage();
    finishGoogleSignIn(ret);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from Google's page without signing in (the page comes back from the cache).
  useEffect(() => {
    const onShow = (event) => { if (event.persisted) setAuthLoading(false); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const signIn = useCallback(() => {
    authLog("Sign-in requested", { storageReady, hasGrantedConsent });
    if (!storageReady) {
      const msg = "Local storage is blocked. Enable storage/cookies, then retry sign-in.";
      setAuthError(msg);
      window.alert(msg);
      return;
    }
    if (authLoading) return;
    clearStaleSessionStorage();
    setUser(null);
    setToken(null);
    setAuthError(null);
    setSignInNotCompleted(false);
    setAuthLoading(true);
    startGoogleRedirect(hasGrantedConsent ? "select_account" : "select_account consent");
  }, [authLog, authLoading, hasGrantedConsent, storageReady, clearStaleSessionStorage, startGoogleRedirect]);

  const signOut = useCallback((reason) => {
    authLog("Sign-out requested", { hasToken: Boolean(token) });
    if (typeof reason === "string") recordSignOutReason(reason);
    else if (reason && typeof reason === "object") recordSignOutReason("user clicked Sign out");
    if (token) { try { window.google.accounts.oauth2.revoke(token); } catch(_) {} }
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(AUTH_CONSENT_STORAGE_KEY);
    localStorage.removeItem(AUTH_LOGIN_DAY_KEY);
    sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
    setHasGrantedConsent(false);
    setUser(null); setToken(null); setAuthError(null); tokenClientRef.current = null;
  }, [authLog, token]);

  useEffect(() => {
    if (user && token) {
      try {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user, token }));
        authLog("Auth session persisted", { userId: user?.id, email: user?.email });
      } catch (error) {
        authLog("Auth session persistence failed", error);
        setAuthError("Unable to save session locally. Check browser storage/cookie permissions.");
      }
    }
  }, [user, token, authLog]);

  return useMemo(() => ({ user, token, authLoading, authError, gapiReady, signIn, signOut, validateToken, returningFromGoogle, signInNotCompleted }), [
    user, token, authLoading, authError, gapiReady, signIn, signOut, validateToken, returningFromGoogle, signInNotCompleted,
  ]);
}

// ═══════════════════════════════════════════════════════════════════════════════
// APP PROVIDER
// ═══════════════════════════════════════════════════════════════════════════════
const LANG_KEY = "investaty_lang_v1";
const readLangStore = () => {
  try { const v = JSON.parse(localStorage.getItem(LANG_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};
const validLang = (v) => (v === "ar" || v === "en" ? v : null);
function AppProvider({ children }) {
  const [lang, setLangState] = useState(() => validLang(readLangStore().last) || "en");
  const auth = useGoogleAuth(lang);
  const [usersConfig, setUsersConfig] = useState(DEFAULT_USERS_CONFIG);
  const [usersConfigReady, setUsersConfigReady] = useState(false);
  const [gatekeeperError, setGatekeeperError] = useState(null);
  // CR-16/CR-18: message shown on the login page after a lockout. Unlike gatekeeperError it
  // survives the sign-out cleanup, so the user actually sees why they were signed out.
  const [lockoutNotice, setLockoutNotice] = useState(null);
  const [userSyncDone, setUserSyncDone] = useState(false);
  // ─── CR-24: emergency mode (Supabase down, the allowed account only) ───
  const [emailHash, setEmailHash] = useState({ email: "", hash: "" });
  const [emergencyStored, setEmergencyStored] = useState(() => readEmergencyMode());
  const [emergencyOffer, setEmergencyOffer] = useState(false); // show the Emergency page
  const [gatekeeperRun, setGatekeeperRun] = useState(0); // bumped to run the check again
  const signedInEmail = String(auth?.user?.email || "").trim().toLowerCase();
  useEffect(() => {
    let cancelled = false;
    setEmergencyOffer(false); // a sign-out or another account never inherits the Emergency page
    if (!signedInEmail) { setEmailHash({ email: "", hash: "" }); return undefined; }
    sha256Hex(signedInEmail)
      .then((hash) => { if (!cancelled) setEmailHash({ email: signedInEmail, hash }); })
      .catch(() => { if (!cancelled) setEmailHash({ email: signedInEmail, hash: "" }); });
    return () => { cancelled = true; };
  }, [signedInEmail]);
  const emailHashReady = Boolean(signedInEmail) && emailHash.email === signedInEmail;
  const isEmergencyAccount = Boolean(emailHashReady && EMERGENCY_OWNER_SHA256 && emailHash.hash === EMERGENCY_OWNER_SHA256);
  const emergencyActive = Boolean(isEmergencyAccount && emergencyStored?.emailHash === emailHash.hash);
  // CR-26: theme. The class on <html> switches every CSS variable at once, popups included.
  const themeAccountKey = auth?.user?.id || auth?.user?.email || "";
  const [theme, setThemeState] = useState(() => readTheme(themeAccountKey));
  useEffect(() => { setThemeState(readTheme(themeAccountKey)); }, [themeAccountKey]);
  const setTheme = useCallback((next) => { setThemeState(next); saveTheme(themeAccountKey, next); }, [themeAccountKey]);
  // CR-30 part 2: hide amounts in the whole app (display only), per account on this browser.
  const [hideAmounts, setHideAmountsState] = useState(() => readHiddenAmounts(themeAccountKey));
  useEffect(() => { setHideAmountsState(readHiddenAmounts(themeAccountKey)); }, [themeAccountKey]);
  const toggleHideAmounts = useCallback(() => setHideAmountsState((prev) => {
    saveHiddenAmounts(themeAccountKey, !prev);
    return !prev;
  }), [themeAccountKey]);
  const setLang = useCallback((next) => {
    const value = validLang(next) || "en";
    setLangState(value);
    try {
      const store = readLangStore();
      store.last = value;
      if (themeAccountKey) store.accounts = { ...(store.accounts || {}), [themeAccountKey]: value };
      localStorage.setItem(LANG_KEY, JSON.stringify(store));
    } catch { /* storage unavailable */ }
  }, [themeAccountKey]);
  // When the account becomes known, open in its own saved language.
  useEffect(() => {
    if (!themeAccountKey) return;
    const saved = validLang(readLangStore().accounts?.[themeAccountKey]);
    if (saved) setLangState(saved);
  }, [themeAccountKey]);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("th-dark", theme === "dark");
    root.classList.toggle("th-light", theme !== "dark");
  }, [theme]);
  const [rawDb, setRawDb] = useState(null);
  const [selectedCountryName, setSelectedCountryName] = useState(() => localStorage.getItem(SELECTED_COUNTRY_STORAGE_KEY) || null);
  const [fileId, setFileId] = useState(null);
  const [primaryFileId, setPrimaryFileId] = useState(null);
  const [previewState, setPreviewState] = useState({ active: false, backup: null });
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  // CR-03: counts of no-status transactions the one-time migration moved, shown once.
  const [statusMigrationNotice, setStatusMigrationNotice] = useState(null);
  const dismissStatusMigrationNotice = useCallback(() => setStatusMigrationNotice(null), []);
  const [dbLoading, setDbLoading] = useState(false);
  // CR-26 item 12: which loading stage the Drive load is in, for the loading screen.
  const [loadStage, setLoadStage] = useState(null);
  const [supabaseSessionReady, setSupabaseSessionReady] = useState(!hasSupabaseClient);
  const [backupFiles, setBackupFiles] = useState([]);
  const [lastBackupAt, setLastBackupAt] = useState(() => BackupService.getStoredMeta()?.lastBackupAt || null);
  const [backupBusy, setBackupBusy] = useState(false);
  const inactivityTimerRef = useRef(null);
  const saveTimerRef = useRef(null);
  // CR-16: the edit waiting for the debounced auto-save, so it can be saved right away
  // before a forced sign-out.
  const pendingSaveRef = useRef(null);
  // CR-02: the auto-save currently uploading, if any, and whether a manual Sync is running
  // (so the auto-save doesn't turn the orange "syncing" state off in the middle of it).
  const inFlightSaveRef = useRef(null);
  const manualSyncActiveRef = useRef(false);
  // CR-02 (TC-02-04): true while an edit is not on Drive yet (waiting, uploading, or after a
  // failed upload). A failed upload is kept as the pending save, so the next Sync (or the
  // network coming back) uploads it BEFORE anything is downloaded; it is never dropped.
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  // QA S4: a change waiting for its save (the 800 ms pause before upload) is "Saving…",
  // not "Not saved"; red is only for a save that failed or could not start.
  const [saveQueued, setSaveQueued] = useState(false);
  const keepFailedSave = useCallback((failed) => {
    if (!pendingSaveRef.current) pendingSaveRef.current = failed; // a newer edit wins
    setSaveQueued(false);
    setHasUnsavedChanges(true);
  }, []);
  const markSaveDone = useCallback(() => {
    if (!pendingSaveRef.current) setHasUnsavedChanges(false);
  }, []);
  const dbFetchAbortRef = useRef(null);
  const dbLoadingWatchdogRef = useRef(null);

  const clearLocalSessionState = useCallback((shouldSignOut = false) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    pendingSaveRef.current = null;
    setSaveQueued(false);
    setHasUnsavedChanges(false);
    clearDriveFolderCache();
    if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
    if (dbFetchAbortRef.current) {
      dbFetchAbortRef.current.abort();
      dbFetchAbortRef.current = null;
    }
    setRawDb(null);
    setFileId(null);
    setPrimaryFileId(null);
    setPreviewState({ active: false, backup: null });
    setSyncError(null);
    setDbLoading(false);
    setGatekeeperError(null);
    setUserSyncDone(false);
    setBackupFiles((prev) => (prev.length ? [] : prev));
    if (shouldSignOut) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      localStorage.removeItem(AUTH_CONSENT_STORAGE_KEY);
      localStorage.removeItem(AUTH_LOGIN_DAY_KEY);
    }
    if (shouldSignOut) auth.signOut();
  }, [auth.signOut]);

  // CR-16: save the pending auto-save now instead of waiting for its timer.
  const flushPendingSave = useCallback(async () => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSaveQueued(false);
    pendingSaveRef.current = null;
    try {
      await saveDB(pending.token, pending.fileId, pending.data);
    } catch (error) {
      keepFailedSave(pending);
      throw error;
    }
    markSaveDone();
  }, [keepFailedSave, markSaveDone]);

  // CR-02: when the connection comes back, upload a change that failed while offline.
  useEffect(() => {
    const retry = () => {
      if (!pendingSaveRef.current || saveTimerRef.current || inFlightSaveRef.current || manualSyncActiveRef.current) return;
      flushPendingSave().then(() => setSyncError(null)).catch(() => {});
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [flushPendingSave]);

  useEffect(() => {
    const onUnauthorized = () => {
      recordSignOutReason("google-drive-401 (Google token expired or revoked)");
      localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
      localStorage.setItem(SESSION_EXPIRED_MESSAGE_KEY, "Session expired or connection failed. Please log in again.");
      setSyncError("Session expired or connection failed. Please log in again.");
      clearLocalSessionState(true);
    };
    setDriveUnauthorizedHandler(onUnauthorized);
    return () => setDriveUnauthorizedHandler(null);
  }, [clearLocalSessionState]);

  const fetchBackups = useCallback(async () => {
    if (!auth.token) return [];
    const folderId = await BackupService.findOrCreateBackupFolder(auth.token);
    const files = await BackupService.listBackups(auth.token, folderId);
    setBackupFiles(files);
    const localMetaDate = BackupService.getStoredMeta()?.lastBackupAt || null;
    const driveLatest = files[0]?.createdTime || null;
    setLastBackupAt(localMetaDate || driveLatest);
    return files;
  }, [auth.token]);

  const triggerBackup = useCallback(async ({ isAuto = false } = {}) => {
    if (!auth.token || !rawDb || backupBusy || previewState.active) return null;
    setBackupBusy(true);
    try {
      const result = await BackupService.createBackup(auth.token, rawDb);
      setBackupFiles(result.backups || []);
      setLastBackupAt(result.lastBackupAt || new Date().toISOString());
      return result;
    } catch (error) {
      const label = isAuto ? "Auto backup failed" : "Backup failed";
      setSyncError(`${label}: ${error?.message || "Unknown error"}`);
      return null;
    } finally {
      setBackupBusy(false);
    }
  }, [auth.token, rawDb, backupBusy, previewState.active]);

  const restoreBackup = useCallback(async (backup) => {
    if (!auth.token || !primaryFileId || !backup?.id) return false;
    try {
      const snapshot = await BackupService.downloadBackup(auth.token, backup.id);
      const migrated = migrateSchema(snapshot);
      setRawDb(migrated);
      await saveDB(auth.token, primaryFileId, migrated);
      setFileId(primaryFileId);
      setPreviewState({ active: false, backup: null });
      return true;
    } catch (error) {
      setSyncError(`Restore failed: ${error?.message || "Unknown error"}`);
      return false;
    }
  }, [auth.token, primaryFileId]);

  const enterBackupPreview = useCallback(async (backup) => {
    if (!auth.token || !backup?.id) return false;
    try {
      const snapshot = await BackupService.downloadBackup(auth.token, backup.id);
      const migrated = migrateSchema(snapshot);
      setRawDb(migrated);
      setFileId(backup.id);
      setPreviewState({ active: true, backup });
      return true;
    } catch (error) {
      setSyncError(`Preview failed: ${error?.message || "Unknown error"}`);
      return false;
    }
  }, [auth.token]);

  const cancelBackupPreview = useCallback(async () => {
    if (!auth.token || !primaryFileId) return false;
    try {
      const fileRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${primaryFileId}?alt=media`,
        { headers: { Authorization: `Bearer ${auth.token}` } },
      );
      await ensureDriveOk(fileRes, "Unable to reload primary database file");
      const data = await fileRes.json();
      const migrated = migrateSchema(data);
      setRawDb(migrated);
      setFileId(primaryFileId);
      setPreviewState({ active: false, backup: null });
      return true;
    } catch (error) {
      setSyncError(`Preview cancel failed: ${error?.message || "Unknown error"}`);
      return false;
    }
  }, [auth.token, primaryFileId]);

  const applyBackupPreview = useCallback(async () => {
    if (!previewState.active || !previewState.backup) return false;
    const ok = await restoreBackup(previewState.backup);
    return ok;
  }, [previewState.active, previewState.backup, restoreBackup]);

  const t = TRANSLATIONS[lang];
  const isRTL = lang === "ar";
  const font = isRTL ? T.fontAr : T.fontSans;

  // The page font follows the language on every screen (login, popups, tooltips), not only
  // inside the main layout. The fonts themselves are loaded in index.html.
  useEffect(() => {
    document.body.style.fontFamily = font;
    document.documentElement.lang = lang;
  }, [font, lang]);

  // CR-18: paused users get "account inactive"; blocked or deleted users get the block message.
  // The login-page notices are stored as translation keys (not text), so they follow the
  // language toggle on the login page. The context hands out the translated text.
  const lockoutMessageFor = useCallback(
    (status) => (String(status || "").toLowerCase() === "paused" ? "accountInactive" : "accountBlockedLeader"),
    [],
  );

  const buildUsersConfig = useCallback((rows = []) => {
    const normalizedRows = rows.map((row) => {
      const status = String(row?.status || "active").toLowerCase();
      return {
        ...row,
        name: row?.full_name || row?.name || null,
        role: normalizeRole(row?.role || "Member"),
        status,
        blocked: status === "blocked",
        lastLogin: row?.lastLogin || row?.last_login || null,
      };
    });
    return { ...DEFAULT_USERS_CONFIG, remote: true, users: normalizedRows };
  }, []);

  // CR-16: on a failed background refresh keep the last list we got from the server.
  // Falling back to the default list would drop everyone's role (and, with the instant
  // logout below, would look like every user was deleted).
  const keepLastRemoteConfig = useCallback(() => {
    setUsersConfig((prev) => (prev?.remote ? prev : DEFAULT_USERS_CONFIG));
  }, []);

  const fetchUsersConfig = useCallback(async ({ requireRemote = false } = {}) => {
    if (DISABLE_SUPABASE) {
      setUsersConfig(DEFAULT_USERS_CONFIG);
      return DEFAULT_USERS_CONFIG;
    }
    if (!hasSupabaseClient) {
      const configError = new Error("Supabase client is not initialized.");
      console.log("[Supabase] fetchUsersConfig skipped:", configError.message);
      if (requireRemote) throw configError;
      keepLastRemoteConfig();
      return null;
    }

    try {
      const rows = await usersApi.listUsers({ googleToken: auth.token });
      const next = buildUsersConfig(rows);
      setUsersConfig(next);
      return next;
    } catch (err) {
      console.log("[Supabase] fetchUsersConfig error:", err);
      if (requireRemote) throw err;
      keepLastRemoteConfig();
      return null;
    }
  }, [buildUsersConfig, keepLastRemoteConfig, auth.token]);

  /*useEffect(() => {
    fetchUsersConfig().finally(() => setUsersConfigReady(true));
  }, [fetchUsersConfig]);*/

  useEffect(() => {
  if (DISABLE_SUPABASE) {
    setUsersConfig(DEFAULT_USERS_CONFIG);
    setUsersConfigReady(true);
    return;
  }

  // CR-24: in emergency mode Supabase is never called. With a saved emergency flag, wait
  // for the email check first, so the startup load doesn't hit a Supabase that is down.
  if (emergencyStored && signedInEmail && !emailHashReady) return;
  if (emergencyActive) {
    setUsersConfig(DEFAULT_USERS_CONFIG);
    setUsersConfigReady(true);
    return;
  }

  fetchUsersConfig().finally(() => setUsersConfigReady(true));
}, [fetchUsersConfig, emergencyActive, emergencyStored, signedInEmail, emailHashReady]);

  /*useEffect(() => {
    if (!usersConfigReady || !auth.user) return;
    const intervalId = setInterval(() => {
      fetchUsersConfig().catch(() => {});
    }, 10000);
    return () => clearInterval(intervalId);
  }, [usersConfigReady, auth.user, fetchUsersConfig]);*/

  useEffect(() => {
  if (DISABLE_SUPABASE || emergencyActive || !usersConfigReady || !auth.user) return;

  // CR-16: refresh often enough that a blocked user is signed out within seconds.
  const intervalId = setInterval(() => {
    fetchUsersConfig().catch(() => {});
  }, USERS_POLL_INTERVAL_MS);

  return () => clearInterval(intervalId);
}, [usersConfigReady, auth.user, fetchUsersConfig, emergencyActive]);

  const currentEmail = String(auth?.user?.email || "").toLowerCase();
  const listedUser = (usersConfig?.users || []).find((u) => String(u.email || "").toLowerCase() === currentEmail) || null;
  // CR-16 part 5: the role comes from the user's row only (the Owner is the row with role Owner).
  // CR-24: in emergency mode the allowed account has full Owner rights.
  const currentRole = emergencyActive ? normalizeRole("Owner") : normalizeRole(listedUser?.role || "member");
  // CR-16: a user whose row disappeared from the server list was deleted.
  const userRowMissing = Boolean(currentEmail && usersConfig?.remote && !listedUser);
  const userStatus = userRowMissing
    ? "deleted"
    : String(listedUser?.status || (listedUser?.blocked ? "blocked" : "active")).toLowerCase();
  const isBlocked = !emergencyActive && currentEmail && !isOwnerEntry(listedUser) ? LOCKED_STATUSES.includes(userStatus) : false;
  const rolePermissions = useMemo(() => getRolePermissions(currentRole), [currentRole]);

  // CR-02: Sync = upload anything not saved yet, then reload the latest copy from Drive.
  // If the upload fails, nothing is reloaded (so no edit is lost) and an error shows.
  const manualSync = useCallback(async () => {
    if (!auth.token || isBlocked || !userSyncDone || manualSyncActiveRef.current) return false;
    manualSyncActiveRef.current = true;
    setSyncError(null);
    setSyncing(true);
    try {
      try {
        // an auto-save already uploading; if it fails, its change is kept as pending
        if (inFlightSaveRef.current) await inFlightSaveRef.current.catch(() => {});
        await flushPendingSave(); // an edit waiting for its timer, or one that failed before
      } catch (error) {
        setSyncError(`Sync failed: your latest changes could not be saved (${error?.message || "Unknown error"}). Nothing was reloaded.`);
        return false;
      }
      const { fileId: fid, data } = await findOrCreateDB(auth.token);
      setFileId(fid);
      setPrimaryFileId(fid);
      setPreviewState({ active: false, backup: null });
      setRawDb(data);
      try { await fetchBackups(); } catch (_) {}
      return true;
    } catch (error) {
      setSyncError(`Sync failed: ${error?.message || "Unknown error"}`);
      return false;
    } finally {
      manualSyncActiveRef.current = false;
      setSyncing(false);
    }
  }, [auth.token, isBlocked, userSyncDone, fetchBackups, flushPendingSave]);


  useEffect(() => {
    if (!usersConfigReady) return;
    if (!auth.user || !auth.token) {
      setUserSyncDone(false);
      return;
    }

    if (DISABLE_SUPABASE) {
      setUsersConfig(DEFAULT_USERS_CONFIG);
      setGatekeeperError(null);
      setUserSyncDone(true);
      console.log("[Supabase] Disabled: using local config.");
      return;
    }

    // CR-24: wait until the email check is ready; in emergency mode skip Supabase.
    if (!emailHashReady) return;
    if (emergencyActive) {
      setUsersConfig(DEFAULT_USERS_CONFIG);
      setGatekeeperError(null);
      setEmergencyOffer(false);
      setUserSyncDone(true);
      console.log("[Supabase] Emergency mode: Supabase is skipped.");
      return;
    }

    let isCancelled = false;
    // CR-24: when Supabase is down (no answer, timeout, 5xx) the allowed account gets the
    // Emergency page, and every other account sees the "problem" message and is signed out.
    // Any other failure keeps the old "permissions couldn't be verified" message.
    const onGateFailure = (error, reason) => {
      if (isCancelled || pageIsUnloading) return;
      setUserSyncDone(false);
      if (usersApi.isOutageError(error)) {
        if (isEmergencyAccount) {
          setGatekeeperError(null);
          setEmergencyOffer(true);
          return;
        }
        setLockoutNotice("supabaseOutage");
        auth.signOut(`supabase-outage (${reason})`);
        return;
      }
      setGatekeeperError("permissionsVerifyFailed");
      auth.signOut(`gatekeeper-failed (${reason})`);
    };
    const runGatekeeper = async () => {
      if (!hasSupabaseClient) {
        console.log("[Supabase] Gatekeeper skipped: Supabase client not initialized.");
        setGatekeeperError("permissionsVerifyFailed");
        setUserSyncDone(false);
        return;
      }

      const email = String(auth.user.email || "").toLowerCase();

      try {
        let gate;
        try {
          gate = await usersApi.gatekeeper({ googleToken: auth.token, email, fullName: auth.user.name });
        } catch (gateError) {
          console.log("[Supabase] Gatekeeper error:", gateError);
          onGateFailure(gateError, "users-api not reachable");
          return;
        }
        if (isCancelled) return;

        if (gate.locked) {
          // CR-18: a paused user sees "account inactive"; blocked/deleted see the block message.
          setLockoutNotice(lockoutMessageFor(gate.status));
          auth.signOut(`account-locked at sign-in (${gate.status})`);
          setUserSyncDone(false);
          return;
        }

        let freshConfig;
        try {
          freshConfig = await fetchUsersConfig({ requireRemote: true });
        } catch (error) {
          console.log("[Supabase] Gatekeeper refresh config error:", error);
          onGateFailure(error, "users list not loaded");
          return;
        }
        if (isCancelled) return;

        setUsersConfig(freshConfig);
        setGatekeeperError(null);
        setEmergencyOffer(false);
        setUserSyncDone(true);
      } catch (error) {
        console.log("[Supabase] Gatekeeper unexpected error:", error);
        onGateFailure(error, "unexpected error");
      }
    };

    runGatekeeper();
    return () => { isCancelled = true; };
  }, [auth.user, auth.token, auth.signOut, fetchUsersConfig, usersConfigReady, lockoutMessageFor, t.permissionsVerifyFailed, t.supabaseOutage, emailHashReady, emergencyActive, isEmergencyAccount, gatekeeperRun]);

  // ─── CR-16: instant logout when the current user gets blocked, paused or deleted ───
  // The users list is refreshed every few seconds (see the polling effect above). Once
  // the current user is locked: save any pending edit, sign out, then show the message.
  const lockoutInProgressRef = useRef(false);
  useEffect(() => {
    if (!isBlocked || !userSyncDone || !auth.user || lockoutInProgressRef.current) return;
    lockoutInProgressRef.current = true;
    const message = lockoutMessageFor(userStatus);
    (async () => {
      try {
        await flushPendingSave();
      } catch (error) {
        console.log("[RBAC] Saving pending edits before lockout failed:", error);
      } finally {
        recordSignOutReason(`account-locked while signed in (${userStatus})`);
        clearLocalSessionState(true);
        setLockoutNotice(message);
        lockoutInProgressRef.current = false;
      }
    })();
  }, [isBlocked, userSyncDone, auth.user, userStatus, lockoutMessageFor, flushPendingSave, clearLocalSessionState]);

  // A new sign-in attempt clears the previous lockout message.
  useEffect(() => {
    if (auth.authLoading) setLockoutNotice(null);
  }, [auth.authLoading]);

  useEffect(() => {
    let cancelled = false;
    const runSessionValidation = async () => {
      if (!auth.user?.id || !auth.token) return;
      //if (hasSupabaseClient && supabase?.auth?.getSession) {
      if (!DISABLE_SUPABASE && hasSupabaseClient && supabase?.auth?.getSession) {
        const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
        const supabaseExpired = Boolean(data?.session?.expires_at && data.session.expires_at * 1000 <= Date.now());
        if (data?.session && supabaseExpired) {
          if (cancelled) return;
          recordSignOutReason("supabase-session-expired (checked on load)");
          localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
          localStorage.setItem(SESSION_EXPIRED_MESSAGE_KEY, "Session expired or connection failed. Please log in again.");
          setSyncError("Session expired or connection failed. Please log in again.");
          clearLocalSessionState(true);
          return;
        }
      }
      const tokenValid = await auth.validateToken(auth.token);
      // QA R2: sign out only when Google really says no; never during a reload or on a network error.
      if (cancelled || pageIsUnloading || tokenValid !== false) return;
      recordSignOutReason("google-token-invalid (checked on load; Google tokens last ~60 min)");
      localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
      localStorage.setItem(SESSION_EXPIRED_MESSAGE_KEY, "Session expired or connection failed. Please log in again.");
      setSyncError("Session expired or connection failed. Please log in again.");
      clearLocalSessionState(true);
    };
    runSessionValidation();
    return () => { cancelled = true; };
  }, [auth.user?.id, auth.token, auth.validateToken, clearLocalSessionState]);

  useEffect(() => {
    if (!auth.user?.id || !auth.token || auth.authLoading || isBlocked || !userSyncDone) return;
    if (dbFetchAbortRef.current) dbFetchAbortRef.current.abort();
    const controller = new AbortController();
    dbFetchAbortRef.current = controller;
    setDbLoading(true);
    setLoadStage("read");
    if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
    dbLoadingWatchdogRef.current = setTimeout(() => {
      recordSignOutReason("db-load-timeout (Drive data not loaded in 10 s)");
      localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
      localStorage.setItem(SESSION_EXPIRED_MESSAGE_KEY, "Session expired or connection failed. Please log in again.");
      setSyncError("Session expired or connection failed. Please log in again.");
      clearLocalSessionState(true);
    }, 10000);
    // CR-03: the one-time migration takes a backup and saves first, so give it more time
    // before the "connection failed" watchdog signs the user out.
    const onLongTask = () => {
      if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
      dbLoadingWatchdogRef.current = setTimeout(() => {
        recordSignOutReason("db-load-timeout (data update not done in 60 s)");
        localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
        localStorage.setItem(SESSION_EXPIRED_MESSAGE_KEY, "Session expired or connection failed. Please log in again.");
        setSyncError("Session expired or connection failed. Please log in again.");
        clearLocalSessionState(true);
      }, 60000);
    };
    const onStage = (stage) => { if (!controller.signal.aborted) setLoadStage(stage); };
    findOrCreateDB(auth.token, { signal: controller.signal, onLongTask, onStage })
      .then(({ fileId: fid, data, statusMigrationSummary }) => {
        if (controller.signal.aborted) return;
        if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
        // CR-03: only present on the load that ran the migration, so the message shows once.
        const s = statusMigrationSummary;
        if (s && (s.noStatusToCollected + s.noStatusToDeposited + s.noStatusToScheduled) > 0) setStatusMigrationNotice(s);
        setFileId(fid);
        setPrimaryFileId(fid);
        setPreviewState({ active: false, backup: null });
        setRawDb(data);
        setLoadStage("done");
        setDbLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
        setSyncError(error?.isMigrationBackupFailure ? error.message : "Failed to access Google Drive.");
        setLoadStage("failed");
        setDbLoading(false);
      });
    return () => {
      controller.abort();
      if (dbFetchAbortRef.current === controller) dbFetchAbortRef.current = null;
      if (dbLoadingWatchdogRef.current) clearTimeout(dbLoadingWatchdogRef.current);
    };
  }, [auth.user?.id, auth.token, auth.authLoading, isBlocked, userSyncDone, clearLocalSessionState]);

  // CR-15: check the auto-backup schedule once when the app opens, not after every edit
  // (listing the Drive backups on each edit slowed the app down).
  const autoBackupCheckedRef = useRef(false);
  const dbReady = Boolean(rawDb);
  useEffect(() => {
    if (!auth.token) { autoBackupCheckedRef.current = false; return; } // new login = new check
    if (!dbReady || isBlocked || !userSyncDone || previewState.active) return;
    if (autoBackupCheckedRef.current) return;
    autoBackupCheckedRef.current = true;
    let cancelled = false;
    let finished = false;
    const run = async () => {
      try {
        const files = await fetchBackups();
        if (cancelled) return;
        const localMetaDate = BackupService.getStoredMeta()?.lastBackupAt || null;
        const mostRecent = localMetaDate || files?.[0]?.createdTime || null;
        if (BackupService.shouldAutoBackup(mostRecent)) {
          setTimeout(() => {
            if (!cancelled) triggerBackup({ isAuto: true });
          }, 0);
        }
      } catch (error) {
        if (!cancelled) setSyncError(`Backup list failed: ${error?.message || "Unknown error"}`);
      } finally {
        finished = true;
      }
    };
    run();
    return () => {
      cancelled = true;
      if (!finished) autoBackupCheckedRef.current = false; // interrupted: check again
    };
    // triggerBackup is left out on purpose: it changes with every edit, and this check
    // must not re-run because of that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.token, dbReady, isBlocked, userSyncDone, previewState.active, fetchBackups]);

  useEffect(() => {
    if (!auth.user?.id || !auth.token) return;
    const onExpire = () => {
      recordSignOutReason("inactivity (20 min without mouse or keyboard)");
      localStorage.setItem(SESSION_EXPIRED_NOTICE_KEY, "1");
      clearLocalSessionState(true);
    };
    const resetTimer = () => {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = setTimeout(onExpire, INACTIVITY_TIMEOUT_MS);
    };
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "click"];
    events.forEach((name) => window.addEventListener(name, resetTimer));
    resetTimer();
    return () => {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
      events.forEach((name) => window.removeEventListener(name, resetTimer));
    };
  }, [auth.user?.id, auth.token, clearLocalSessionState]);

  useEffect(() => {
    if (!hasSupabaseClient || !supabase?.auth?.getSession) return;
    let mounted = true;
    supabase.auth.getSession()
      .catch(() => null)
      .finally(() => {
        if (mounted) setSupabaseSessionReady(true);
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    //if (!hasSupabaseClient || !supabase?.auth?.onAuthStateChange) return;
    if (DISABLE_SUPABASE || !hasSupabaseClient || !supabase?.auth?.onAuthStateChange) return;
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const sessionExpired = Boolean(session?.expires_at && session.expires_at * 1000 <= Date.now());
      const shouldForceLogout = event === "SIGNED_OUT" || sessionExpired;
      console.log(`${AUTH_DEBUG_PREFIX} Supabase auth state changed`, {
        event,
        hasSession: Boolean(session),
        sessionExpired,
        supabaseSessionReady,
        authLoading: auth.authLoading,
      });
      if (!supabaseSessionReady || auth.authLoading || !shouldForceLogout) return;
      recordSignOutReason(`supabase-auth-event (${event}${sessionExpired ? ", session expired" : ""})`);
      clearLocalSessionState(true);
    });

    return () => {
      listener?.subscription?.unsubscribe?.();
    };
  }, [clearLocalSessionState, supabaseSessionReady, auth.authLoading]);

  useEffect(() => {
    if (!auth.user?.id || !auth.token) {
      clearLocalSessionState(false);
    }
  }, [auth.user?.id, auth.token, clearLocalSessionState]);

  // ─── CR-15: warn once before editing while a backup is being previewed ───
  // While previewing, edits are saved into the backup file itself, not the live data.
  // The first add/edit/delete asks for confirmation; after "OK" no more prompts until
  // the preview ends. "Cancel" drops the edit (and any other edit fired by the same click).
  const previewActiveRef = useRef(false);
  const previewEditConfirmedRef = useRef(false);
  const previewEditDeclinedRef = useRef(false);
  useEffect(() => {
    previewActiveRef.current = previewState.active;
    previewEditConfirmedRef.current = false;
    previewEditDeclinedRef.current = false;
  }, [previewState.active, previewState.backup?.id]);

  const allowEditDuringPreview = useCallback(() => {
    if (!previewActiveRef.current || previewEditConfirmedRef.current) return true;
    if (previewEditDeclinedRef.current) return false;
    if (window.confirm(t.backupPreviewEditWarning)) {
      previewEditConfirmedRef.current = true;
      return true;
    }
    previewEditDeclinedRef.current = true;
    setTimeout(() => { previewEditDeclinedRef.current = false; }, 0);
    return false;
  }, [t.backupPreviewEditWarning]);

  // ─── CR-21: trade rules on every change ─────────────────────────────────────
  // Every change goes through deriveTradeState(): quantities, average prices, funding,
  // cash balances and automatic profit transactions are recomputed from the trades.
  // A change that makes a quantity, a funding source or a cash balance negative is
  // refused. Problems that were already in the data before the change don't block it.
  const rawDbRef = useRef(rawDb);
  rawDbRef.current = rawDb;
  const lastTradeAlertRef = useRef({ key: "", at: 0 });

  const tradeErrorMessage = useCallback((error) => {
    const values = { name: error?.name || "—", source: error?.source || "—", date: formatDateDisplay(error?.date) || "—" };
    const template = {
      quantity: t.tradeErrorQuantity,
      funding: t.tradeErrorFunding,
      cash: t.tradeErrorCash,
      cashFunding: t.tradeErrorCashFunding,
    }[error?.code] || t.tradeErrorCash;
    // CR-27: a collection takes the deposited amount out of the cash; say so.
    const finalTemplate = error?.code === "cash" && error?.kind === "collection" ? t.tradeErrorCashCollect : template;
    return Object.entries(values).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), String(finalTemplate || ""));
  }, [t]);

  const checkTradeRules = useCallback((prev, candidate) => {
    if (!candidate || candidate === prev) return { next: candidate };
    const { db: next, errors } = deriveTradeState(candidate);
    if (!errors.length) return { next };
    const before = new Set(deriveTradeState(prev).errors.map(tradeErrorKey));
    const fresh = errors.filter((error) => !before.has(tradeErrorKey(error)));
    return fresh.length ? { error: fresh[0] } : { next };
  }, []);

  const alertTradeError = useCallback((error) => {
    const key = tradeErrorKey(error);
    const now = Date.now();
    // React may run a state updater twice in development; show the message once.
    if (lastTradeAlertRef.current.key === key && now - lastTradeAlertRef.current.at < 1000) return;
    lastTradeAlertRef.current = { key, at: now };
    const message = tradeErrorMessage(error);
    setTimeout(() => window.alert(message), 0);
  }, [tradeErrorMessage]);

  const updateDb = useCallback((updater) => {
    if (!allowEditDuringPreview()) return false;
    setRawDb((prev) => {
      const candidate = typeof updater === "function" ? updater(prev) : updater;
      const checked = checkTradeRules(prev, candidate);
      if (checked.error) {
        alertTradeError(checked.error);
        return prev;
      }
      const next = checked.next;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = auth.token && fileId ? { token: auth.token, fileId, data: next } : null;
      // set outside the state updater (it must stay free of other state changes)
      if (pendingSaveRef.current) queueMicrotask(() => { setHasUnsavedChanges(true); setSaveQueued(true); });
      saveTimerRef.current = setTimeout(async () => {
        saveTimerRef.current = null;
        setSaveQueued(false);
        const thisSave = pendingSaveRef.current;
        pendingSaveRef.current = null;
        if (!auth.token || !fileId) return;
        setSyncing(true);
        // CR-02: keep the running save so the Sync button can wait for it.
        const savePromise = saveDB(auth.token, fileId, next);
        inFlightSaveRef.current = savePromise;
        try {
          await savePromise;
          markSaveDone();
        } catch (error) {
          // CR-02: keep the change to upload later instead of losing it.
          keepFailedSave(thisSave || { token: auth.token, fileId, data: next });
          setSyncError(`Sync failed: your latest changes are not saved yet (${error?.message || "Unknown error"}). They will be uploaded on the next Sync.`);
        }
        finally {
          if (inFlightSaveRef.current === savePromise) inFlightSaveRef.current = null;
          if (!manualSyncActiveRef.current) setSyncing(false);
        }
      }, 800);
      return next;
    });
    return true;
  }, [auth.token, fileId, allowEditDuringPreview, checkTradeRules, alertTradeError, keepFailedSave, markSaveDone]);

  // CR-21: check a change first and get the reason back instead of an alert, so a form
  // can show it and stay open. Returns { ok, message, code }; preview: true when the user
  // chose not to edit while a backup is being previewed (CR-33).
  const tryUpdateDb = useCallback((updater) => {
    const prev = rawDbRef.current;
    if (!prev) return { ok: false, message: "" };
    const checked = checkTradeRules(prev, updater(prev));
    if (checked.error) return { ok: false, message: tradeErrorMessage(checked.error), code: checked.error.code };
    const ok = updateDb(updater) !== false;
    return { ok, message: "", preview: !ok };
  }, [checkTradeRules, tradeErrorMessage, updateDb]);

  // ─── Archive / restore (CR-11) ──────────────────────────────────────────────
  // archiveReason: "self" = the user archived this item; "parent" = it was archived
  // because its portfolio / investment was. Restoring a parent brings back only the
  // children it archived ("parent") and old items with no reason recorded (they were
  // archived before CR-11, so we can't tell). Restoring clears the reason.
  const hideItem = (item, reason) => (item.is_hidden ? item : { ...item, is_hidden: true, archiveReason: reason });
  const showItem = (item) => {
    if (!item.is_hidden) return item;
    const { archiveReason, ...rest } = item;
    return { ...rest, is_hidden: false };
  };
  const restoredWithParent = (item) => item.is_hidden && item.archiveReason !== "self";

  const archiveItem = useCallback((collection, id) => {
    updateDb(prev => {
      const next = { ...prev };
      if (collection === "portfolios") {
        const invIds = (prev.investments || []).filter(inv => inv.portfolioId === id).map(inv => inv.id);
        next.portfolios = (prev.portfolios || []).map(item => item.id === id ? hideItem(item, "self") : item);
        next.investments = (prev.investments || []).map(item => item.portfolioId === id ? hideItem(item, "parent") : item);
        next.transactions = (prev.transactions || []).map(item => (item.portfolioId === id || invIds.includes(item.investmentId)) ? hideItem(item, "parent") : item);
        return next;
      }
      if (collection === "investments") {
        // CR-21: the cash investment is archived only with its portfolio.
        if (isCashInvestment((prev.investments || []).find(item => item.id === id))) return prev;
        next.investments = (prev.investments || []).map(item => item.id === id ? hideItem(item, "self") : item);
        next.transactions = (prev.transactions || []).map(item => item.investmentId === id ? hideItem(item, "parent") : item);
        return next;
      }
      next[collection] = (prev[collection] || []).map(item => item.id === id ? hideItem(item, "self") : item);
      return next;
    });
  }, [updateDb]);

  const unarchiveItem = useCallback((collection, id) => {
    updateDb(prev => {
      const next = { ...prev };
      if (collection === "portfolios") {
        const restoredInvIds = new Set((prev.investments || [])
          .filter(inv => inv.portfolioId === id && (restoredWithParent(inv) || isCashInvestment(inv)))
          .map(inv => inv.id));
        next.portfolios = (prev.portfolios || []).map(item => item.id === id ? showItem(item) : item);
        next.investments = (prev.investments || []).map(item => restoredInvIds.has(item.id) ? showItem(item) : item);
        next.transactions = (prev.transactions || []).map(item => {
          const underPortfolio = item.portfolioId === id && (!item.investmentId || restoredInvIds.has(item.investmentId));
          return underPortfolio && restoredWithParent(item) ? showItem(item) : item;
        });
        return next;
      }
      if (collection === "investments") {
        next.investments = (prev.investments || []).map(item => item.id === id ? showItem(item) : item);
        next.transactions = (prev.transactions || []).map(item => item.investmentId === id && restoredWithParent(item) ? showItem(item) : item);
        return next;
      }
      next[collection] = (prev[collection] || []).map(item => item.id === id ? showItem(item) : item);
      return next;
    });
  }, [updateDb]);

  const hardDeleteItem = useCallback((collection, id) => {
    updateDb(prev => {
      const next = { ...prev };
      const dropPriceHistory = (invIds) => (prev.priceHistory || []).filter(entry => !invIds.includes(entry.investmentId)); // CR-14
      if (collection === "portfolios") {
        const invIds = (prev.investments || []).filter(inv => inv.portfolioId === id).map(inv => inv.id);
        next.portfolios = (prev.portfolios || []).filter(item => item.id !== id);
        next.investments = (prev.investments || []).filter(item => item.portfolioId !== id);
        next.transactions = (prev.transactions || []).filter(item => item.portfolioId !== id && !invIds.includes(item.investmentId));
        next.trades = (prev.trades || []).filter(item => item.portfolioId !== id && !invIds.includes(item.investmentId));
        next.priceHistory = dropPriceHistory(invIds);
        next.plannedAssets = (prev.plannedAssets || []).filter(item => item.portfolioId !== id); // CR-31
        return next;
      }
      if (collection === "plannedPortfolios") { // CR-31: its planned assets go with it
        next.plannedPortfolios = (prev.plannedPortfolios || []).filter(item => item.id !== id);
        next.plannedAssets = (prev.plannedAssets || []).filter(item => item.plannedPortfolioId !== id);
        return next;
      }
      if (collection === "investments") {
        // CR-21: the cash investment can't be deleted while its portfolio exists.
        if (isCashInvestment((prev.investments || []).find(item => item.id === id))) return prev;
        next.investments = (prev.investments || []).filter(item => item.id !== id);
        next.transactions = (prev.transactions || []).filter(item => item.investmentId !== id);
        next.trades = (prev.trades || []).filter(item => item.investmentId !== id);
        next.priceHistory = dropPriceHistory([id]);
        return next;
      }
      // CR-21: the automatic profit transaction of a sale is deleted only with the sale.
      if (collection === "transactions" && (prev.transactions || []).find(item => item.id === id)?.tradeId) return prev;
      next[collection] = (prev[collection] || []).filter(item => item.id !== id);
      return next;
    });
  }, [updateDb]);

  const softDelete = archiveItem;

  // CR-33: the change itself, apart from the save, so a window can also save it with the
  // reason back (tryPatchItem / tryAddItem) and stay open when it is refused.
  const patchChange = useCallback((collection, id, patch) => (prev) => {
    // CR-11: a status the user sets on an investment is their own choice, not the portfolio's.
    const ownPatch = collection === "investments" && Object.prototype.hasOwnProperty.call(patch || {}, "status")
      ? { ...patch, statusByParent: false }
      : patch;
    const next = {
      ...prev,
      [collection]: (prev[collection] || []).map(item => item.id === id ? { ...item, ...ownPatch } : item),
    };
    if (collection === "portfolios") {
      const nextStatus = String(patch?.status || "").toLowerCase();
      if (["cancelled", "paused", "closed"].includes(nextStatus)) {
        // CR-11: remember which investments took the portfolio's status, so they can be
        // offered for re-activation when the portfolio becomes active again.
        next.investments = (prev.investments || []).map((inv) => {
          if (inv.portfolioId !== id || isCashInvestment(inv)) return inv;
          if (String(inv.status || "").toLowerCase() === nextStatus) return inv;
          return { ...inv, status: patch.status, statusByParent: isActiveInvestment(inv) ? true : Boolean(inv.statusByParent) };
        });
      }
      const existingPortfolio = (prev.portfolios || []).find((item) => item.id === id);
      const hasCurrentPricePatch = Object.prototype.hasOwnProperty.call(patch || {}, "current_price");
      if (existingPortfolio && hasCurrentPricePatch) {
        const prevPriceRaw = existingPortfolio.current_price;
        const nextPriceRaw = patch.current_price;
        const priceChanged = !isSamePriceValue(prevPriceRaw, nextPriceRaw);

        if (priceChanged) {
          const timestamp = new Date().toISOString();
          const syncedInvestments = (prev.investments || []).filter((inv) => inv.portfolioId === id && Boolean(inv.inheritPrice));
          if (syncedInvestments.length) {
            const syncedEntries = syncedInvestments
              .filter((inv) => {
                const lastEntry = (prev.priceHistory || [])
                  .filter((entry) => entry.investmentId === inv.id)
                  .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0))[0];
                if (!lastEntry) return true;
                return !isSamePriceValue(lastEntry.currentPrice, nextPriceRaw);
              })
              .map((inv, idx) => ({
                id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2)}`,
                created_at: timestamp,
                investmentId: inv.id,
                investmentName: inv.name || "—",
                purchasePrice: String(inv.purchasePrice ?? ""),
                currentPrice: String(nextPriceRaw ?? ""),
                timestamp,
              }));
            next.priceHistory = [...(prev.priceHistory || []), ...syncedEntries];
          }
        }
      }
    }
    return next;
  }, []);
  const patchItem = useCallback((collection, id, patch) => { updateDb(patchChange(collection, id, patch)); }, [updateDb, patchChange]);
  const tryPatchItem = useCallback((collection, id, patch) => tryUpdateDb(patchChange(collection, id, patch)), [tryUpdateDb, patchChange]);

  const setSelectedCountry = useCallback((nextCountry) => {
    setSelectedCountryName(typeof nextCountry === "string" ? nextCountry : (nextCountry?.name || null));
  }, []);

  const newItemFor = useCallback((collection, item) => ({
    ...item,
    ...(collection === "portfolios" && !item.country ? { country: selectedCountryName || "" } : {}),
    id: Date.now() + "_" + Math.random().toString(36).slice(2),
    created_at: new Date().toISOString(),
  }), [selectedCountryName]);
  const addChange = useCallback((collection, newItem) => (prev) => {
    const next = { ...prev, [collection]: [...(prev[collection] || []), newItem] };
    // CR-21: every new portfolio gets its cash investment right away.
    if (collection === "portfolios") next.investments = [...(prev.investments || []), newCashInvestment(newItem)];
    return next;
  }, []);
  const addItem = useCallback((collection, item) => {
    const newItem = newItemFor(collection, item);
    updateDb(addChange(collection, newItem));
    return newItem;
  }, [updateDb, newItemFor, addChange]);
  const tryAddItem = useCallback((collection, item) => {
    const newItem = newItemFor(collection, item);
    return { ...tryUpdateDb(addChange(collection, newItem)), item: newItem };
  }, [tryUpdateDb, newItemFor, addChange]);

  const updateUserEntry = useCallback(async (email, updater) => {
   // CR-24: user management is off in emergency mode.
   if (DISABLE_SUPABASE || emergencyActive || !hasSupabaseClient) {
  console.log("[Supabase] updateUserEntry skipped User management disabled. or Supabase client not initialized.");
  return false;
}

    const normalized = String(email || "").toLowerCase();
    const users = [...(usersConfig?.users || [])];
    const idx = users.findIndex((u) => String(u.email || "").toLowerCase() === normalized);
    if (idx < 0) return false;
    const nextUser = typeof updater === "function" ? updater(users[idx]) : { ...users[idx], ...updater };
    const nextStatus = String(nextUser?.status || "active").toLowerCase();
    const payload = {
      full_name: nextUser?.name || null,
      role: normalizeRole(nextUser?.role || "Member"),
      status: nextStatus,
      last_login: nextUser?.lastLogin || null,
    };

    // Only the fields the caller asked to change go to the server (edge mode).
    const requested = typeof updater === "function" ? nextUser : (updater || {});
    const changes = {};
    if (Object.prototype.hasOwnProperty.call(requested, "role")) changes.role = payload.role;
    if (Object.prototype.hasOwnProperty.call(requested, "status")) changes.status = payload.status;

    try {
      await usersApi.updateUser({ googleToken: auth.token, email: normalized, changes, legacyPayload: payload });
      await fetchUsersConfig({ requireRemote: true });
      return true;
    } catch (error) {
      console.log("[Supabase] updateUserEntry error:", error);
      return false;
    }
  }, [usersConfig, fetchUsersConfig, auth.token, emergencyActive]);

  const deleteUserEntry = useCallback(async (email) => {
    /*if (!hasSupabaseClient) {
      console.log("[Supabase] deleteUserEntry skipped: Supabase client not initialized.");
      return false;
    }*/

    if (DISABLE_SUPABASE || emergencyActive || !hasSupabaseClient) {
  console.log("[Supabase] deleteUserEntry skipped User management disabled. or Supabase client not initialized.");
  return false;
}

    const normalized = String(email || "").toLowerCase();
    try {
      await usersApi.deleteUser({ googleToken: auth.token, email: normalized });
      await fetchUsersConfig({ requireRemote: true });
      return true;
    } catch (error) {
      console.log("[Supabase] deleteUserEntry error:", error);
      return false;
    }
  }, [fetchUsersConfig, auth.token, emergencyActive]);

  // CR-16 part 4: Owner only. Brings a deleted user back as active with the chosen role.
  const restoreUserEntry = useCallback(async (email, role) => {
    if (DISABLE_SUPABASE || emergencyActive || !hasSupabaseClient) return false;
    if (!rolePermissions.restoreUser) return false;
    const normalized = String(email || "").toLowerCase();
    try {
      await usersApi.restoreUser({ googleToken: auth.token, email: normalized, role: normalizeRole(role) });
      await fetchUsersConfig({ requireRemote: true });
      return true;
    } catch (error) {
      console.log("[Supabase] restoreUserEntry error:", error);
      return false;
    }
  }, [fetchUsersConfig, auth.token, rolePermissions, emergencyActive]);

  // ─── CR-24: emergency mode actions ───
  // Turning it on is saved in this browser only, for the allowed account. A later phase adds
  // an email code before this call (see EmergencyPage); nothing else here changes for that.
  const enableEmergencyMode = useCallback(() => {
    if (!isEmergencyAccount || !emailHash.hash) return false;
    const record = { emailHash: emailHash.hash, enabledAt: new Date().toISOString() };
    try { localStorage.setItem(EMERGENCY_MODE_KEY, JSON.stringify(record)); } catch (_) {}
    setEmergencyStored(record);
    setEmergencyOffer(false);
    return true;
  }, [isEmergencyAccount, emailHash.hash]);

  // "Try again" on the Emergency page: run the Supabase check again.
  const retryGatekeeper = useCallback(() => {
    setEmergencyOffer(false);
    setGatekeeperRun((n) => n + 1);
  }, []);

  // From the Users page: save any pending edit first (the data reloads from Drive after the
  // check), then turn it off and check Supabase again. Still down → the Emergency page again.
  const disableEmergencyMode = useCallback(async () => {
    try {
      await flushPendingSave();
    } catch (error) {
      console.log("[Emergency] Saving before turning emergency mode off failed:", error);
      return false;
    }
    try { localStorage.removeItem(EMERGENCY_MODE_KEY); } catch (_) {}
    setEmergencyStored(null);
    setUserSyncDone(false);
    setGatekeeperRun((n) => n + 1);
    return true;
  }, [flushPendingSave]);

  // CR-32: every shown date follows the user's calendar and format. Set while rendering, so
  // the pages below already read the new choice in the same pass (no refresh needed).
  setDatePrefs({ calendar:rawDb?.settings?.calendarType, format:rawDb?.settings?.dateFormat, lang });

  // CR-25: every screen reads investments with each portfolio's cash account first
  // (display order only; the stored list keeps its order).
  const db = useMemo(() => {
    if (!rawDb) return null;
    if (!selectedCountryName) return { ...rawDb, investments: cashFirstInPortfolio(rawDb.investments) };
    const allowedPortfolioIds = new Set((rawDb.portfolios || []).filter((p) => p.country === selectedCountryName).map((p) => p.id));
    const investments = cashFirstInPortfolio((rawDb.investments || []).filter((inv) => allowedPortfolioIds.has(inv.portfolioId)));
    const allowedInvestmentIds = new Set(investments.map((inv) => inv.id));
    const transactions = (rawDb.transactions || []).filter((tx) => allowedPortfolioIds.has(tx.portfolioId) || allowedInvestmentIds.has(tx.investmentId));
    // CR-21: trades are scoped to the country too. Left unscoped, the Dashboard's
    // migrateSchema() re-created other countries' sale-gain incomes (in the wrong currency).
    const trades = (rawDb.trades || []).filter((trade) => allowedPortfolioIds.has(trade.portfolioId) || allowedInvestmentIds.has(trade.investmentId));
    // CR-31: planned portfolios by the country chosen for them, planned assets by their portfolio.
    const plannedPortfolios = (rawDb.plannedPortfolios || []).filter((p) => p.country === selectedCountryName);
    const allowedPlannedIds = new Set(plannedPortfolios.map((p) => p.id));
    const plannedAssets = (rawDb.plannedAssets || []).filter((a) => allowedPortfolioIds.has(a.portfolioId) || allowedPlannedIds.has(a.plannedPortfolioId));
    return { ...rawDb, portfolios: [...allowedPortfolioIds].length ? (rawDb.portfolios || []).filter((p) => allowedPortfolioIds.has(p.id)) : [], investments, transactions, trades, plannedPortfolios, plannedAssets };
  }, [rawDb, selectedCountryName]);

  const selectedCountry = useMemo(() => {
    if (!rawDb?.settings?.countries?.length) return null;
    const fallbackCountry = rawDb.settings.defaultCountry || rawDb.settings.countries[0];
    const name = selectedCountryName && rawDb.settings.countries.includes(selectedCountryName) ? selectedCountryName : fallbackCountry;
    if (!name) return null;
    return {
      name,
      baseCurrency: countryBaseCurrencyCode(rawDb, name),
    };
  }, [rawDb, selectedCountryName]);

  useEffect(() => {
    if (!rawDb?.settings?.countries?.length) return;
    const countries = rawDb.settings.countries;
    const fallbackCountry = rawDb.settings.defaultCountry || countries[0] || null;
    if (!selectedCountryName || !countries.includes(selectedCountryName)) {
      setSelectedCountryName(fallbackCountry);
    }
  }, [rawDb, selectedCountryName]);

  useEffect(() => {
    if (selectedCountryName) localStorage.setItem(SELECTED_COUNTRY_STORAGE_KEY, selectedCountryName);
    else localStorage.removeItem(SELECTED_COUNTRY_STORAGE_KEY);
  }, [selectedCountryName]);

  const value = useMemo(() => ({
    ...auth, db, rawDb, fileId, syncing, saveQueued, syncError, dbLoading, loadStage, hasUnsavedChanges,
    updateDb, tryUpdateDb, softDelete, archiveItem, unarchiveItem, hardDeleteItem, patchItem, addItem, tryPatchItem, tryAddItem,
    selectedCountry, setSelectedCountry,
    lang, setLang, t, isRTL, font, theme, setTheme, hideAmounts, toggleHideAmounts,
    usersConfig, usersConfigReady, currentRole, isBlocked, rolePermissions,
    updateUserEntry, deleteUserEntry, restoreUserEntry, userSyncDone,
    gatekeeperError: gatekeeperError ? (t[gatekeeperError] || gatekeeperError) : null,
    lockoutNotice: lockoutNotice ? (t[lockoutNotice] || lockoutNotice) : null,
    statusMigrationNotice, dismissStatusMigrationNotice,
    backupFiles, lastBackupAt, backupBusy, triggerBackup, restoreBackup, fetchBackups, manualSync,
    previewState, enterBackupPreview, cancelBackupPreview, applyBackupPreview,
    emergencyActive, emergencyOffer, enableEmergencyMode, disableEmergencyMode, retryGatekeeper,
  }), [
    auth, db, rawDb, fileId, syncing, saveQueued, syncError, dbLoading, loadStage, hasUnsavedChanges,
    updateDb, tryUpdateDb, softDelete, archiveItem, unarchiveItem, hardDeleteItem, patchItem, addItem, tryPatchItem, tryAddItem,
    selectedCountry, setSelectedCountry,
    lang, t, isRTL, font, theme, setTheme, hideAmounts, toggleHideAmounts,
    usersConfig, usersConfigReady, currentRole, isBlocked, rolePermissions,
    updateUserEntry, deleteUserEntry, restoreUserEntry, gatekeeperError, lockoutNotice, userSyncDone,
    statusMigrationNotice, dismissStatusMigrationNotice,
    backupFiles, lastBackupAt, backupBusy, triggerBackup, restoreBackup, fetchBackups, manualSync,
    previewState, enterBackupPreview, cancelBackupPreview, applyBackupPreview,
    emergencyActive, emergencyOffer, enableEmergencyMode, disableEmergencyMode, retryGatekeeper,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// ═══════════════════════════════════════════════════════════════════════════════
// GOOGLE FONTS LOADER
// ═══════════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════════
// SHARED UI PRIMITIVES
// ═══════════════════════════════════════════════════════════════════════════════

function Chip({ children, color = T.emerald }) {
  return (
    <span style={{
      display:"inline-flex",alignItems:"center",padding:"2px 10px",
      borderRadius:"100px",fontSize:"0.7rem",fontWeight:500,
      background:`${tint(color, 8)}`,border:`1px solid ${tint(color, 21)}`,color,
      letterSpacing:"0.02em",
    }}>{children}</span>
  );
}

function Btn({ children, onClick, variant = "primary", size = "md", icon, disabled = false, style: extra = {}, menuOpen }) {
  const base = {
    display:"inline-flex",alignItems:"center",justifyContent:"center",gap:"6px",
    borderRadius:"8px",fontWeight:500,cursor:disabled?"not-allowed":"pointer",
    // Colours only: with "all", a button of a window that comes back stays hidden for a moment and can't take the focus.
    transition:"background-color 0.15s, border-color 0.15s, color 0.15s, opacity 0.15s",border:"none",opacity:disabled?0.5:1,
  };
  const sizes = { sm:{ padding:"5px 12px", fontSize:"0.78rem" }, md:{ padding:"8px 18px", fontSize:"0.85rem" }, lg:{ padding:"11px 24px", fontSize:"0.95rem" } };
  const variants = {
    primary:  { background:T.primary,           color:"#fff",           boxShadow:"0 1px 3px rgba(4,120,87,0.3)" },
    secondary:{ background:T.surface2,          color:T.textPrimary,    border:`1px solid ${T.borderStrong}`, boxShadow:"0 1px 2px rgba(0,0,0,0.05)" },
    ghost:    { background:"transparent",       color:T.textSecondary,  border:`1px solid ${T.border}` },
    danger:   { background:T.negativeBg,        color:T.negative,       border:`1px solid color-mix(in srgb, ${T.negative} 30%, transparent)` },
    sidebar:  { background:"rgba(255,255,255,0.08)", color:"rgba(255,255,255,0.7)", border:"1px solid rgba(255,255,255,0.12)" },
  };
  return (
    <button disabled={disabled} onClick={onClick} {...(menuOpen === undefined ? {} : { "aria-haspopup":"menu", "aria-expanded":menuOpen })}
      style={{ ...base, ...sizes[size], ...variants[variant], ...extra }}
      onMouseEnter={e => { if(!disabled && variant==="primary") e.currentTarget.style.background=T.primaryHover; if(!disabled && variant==="secondary") e.currentTarget.style.background="var(--line)"; }}
      onMouseLeave={e => { if(!disabled && variant==="primary") e.currentTarget.style.background=T.primary; if(!disabled && variant==="secondary") e.currentTarget.style.background=T.surface2; }}
    >
      {icon && icon}{children}
    </button>
  );
}

function Card({ children, style: extra = {}, onClick, hover = false }) {
  const [hov, setHov] = useState(false);
  return (
    <div onClick={onClick}
      onMouseEnter={() => hover && setHov(true)}
      onMouseLeave={() => hover && setHov(false)}
      style={{
        background:T.bgCard,border:`1px solid ${T.border}`,borderRadius:"12px",
        boxShadow:hov?"0 8px 24px rgba(0,0,0,0.1)":"0 1px 3px rgba(0,0,0,0.06)",
        transition:"box-shadow 0.2s,transform 0.2s",
        transform:hov?"translateY(-2px)":"none",
        cursor:onClick?"pointer":"default",
        ...extra,
      }}
    >{children}</div>
  );
}

function SectionHeader({ title, action }) {
  return (
    <div style={{ display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:"16px" }}>
      <h3 style={{ margin:0,fontSize:"0.7rem",fontWeight:600,letterSpacing:"0.1em",textTransform:"uppercase",color:T.textMuted }}>{title}</h3>
      {action}
    </div>
  );
}

// Form primitives
function FormField({ label, children, required }) {
  return (
    <div style={{ marginBottom:"14px" }}>
      <label style={{ display:"block",fontSize:"0.78rem",fontWeight:500,color:T.textSecondary,marginBottom:"5px" }}>
        {label}{required && <span style={{ color:T.negative,marginLeft:"3px" }}>*</span>}
      </label>
      {children}
    </div>
  );
}

const inputCss = (isRTL) => ({
  width:"100%",padding:"9px 12px",background:T.bgInput,
  border:`1px solid ${T.border}`,borderRadius:"8px",
  color:T.textPrimary,fontSize:"0.9rem",outline:"none",
  boxSizing:"border-box",transition:"border-color 0.15s",
  textAlign: isRTL ? "right" : "left",
  fontFamily: "inherit",
});

const filterBarCss = {
  display:"flex",
  alignItems:"center",
  gap:"12px",
  flexWrap:"wrap",
  marginBottom:"16px",
  padding:"12px",
  background:T.surface2,
  border:`1px solid ${T.border}`,
  borderRadius:"12px",
};

const filterInputCss = (isRTL) => ({
  ...inputCss(isRTL),
  flex:"1 1 180px",
  background:T.bgCard,
  border:`1px solid ${T.borderStrong}`,
  minHeight:"38px",
  fontSize:"0.82rem",
});

// CR-28 item 5 / 8: the search is a 36px magnifier. A click opens a 240px box (180px at
// least) with the focus inside and an ✕ at the end. It stays open while it holds text (so
// a search is never active while hidden), closes when it loses focus empty, and Esc clears
// it, closes it and gives the focus back to the magnifier. Emptied from outside (Clear
// filters) it closes too.
function IconSearchBox({ value, onChange, label }) {
  const { t } = useApp();
  const [open, setOpen] = useState(() => Boolean(String(value || "").trim()));
  const inputRef = useRef(null);
  const buttonRef = useRef(null);
  const focusButtonRef = useRef(false);
  const hasText = Boolean(String(value || "").trim());
  const shown = open || hasText;
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  useEffect(() => {
    if (!hasText && open && document.activeElement !== inputRef.current) setOpen(false);
  }, [hasText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!shown && focusButtonRef.current) { focusButtonRef.current = false; buttonRef.current?.focus(); }
  }, [shown]);
  const close = (backToButton) => { onChange(""); setOpen(false); focusButtonRef.current = backToButton; };
  if (!shown) {
    return (
      <button ref={buttonRef} type="button" onClick={() => setOpen(true)} aria-label={label} data-icon-tooltip={label}
        style={{ flex:"none", width:"36px", height:"36px", display:"inline-flex", alignItems:"center", justifyContent:"center", border:`1px solid ${T.borderStrong}`, borderRadius:"6px", background:T.bgCard, color:T.textInk2, cursor:"pointer", padding:0 }}>
        <Search size={16} aria-hidden="true"/>
      </button>
    );
  }
  return (
    <label style={{ flex:"0 1 240px", minWidth:"180px", display:"flex", alignItems:"center", gap:"8px", height:"36px", boxSizing:"border-box", paddingInlineStart:"10px", paddingInlineEnd:"4px", border:`1px solid ${T.positive}`, borderRadius:"6px", background:T.bgCard, color:T.textMuted }}>
      <Search size={16} aria-hidden="true" style={{ flex:"none" }}/>
      <input ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label}
        onBlur={() => { if (!String(value || "").trim()) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } }}
        style={{ border:"none", outline:"none", flex:1, minWidth:0, fontSize:"13px", background:"transparent", color:T.textPrimary, fontFamily:"inherit" }}/>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => close(true)} aria-label={t.clearCloseSearch} data-icon-tooltip={t.clearCloseSearch}
        style={{ flex:"none", width:"28px", height:"28px", border:"none", borderRadius:"4px", background:"none", color:T.textMuted, fontSize:"14px", cursor:"pointer", padding:0 }}>✕</button>
    </label>
  );
}

// CR-28 item 8: buttons that can be picked together. "All" stands alone (an empty pick
// list). Counts never change with the picks. On Income & Expenses picking every button
// does not turn back into "All" (All hides cancelled and archived rows); on Buy & Sell it does.
function MultiChipRow({ options, picks, onChange, label, foldBack = true }) {
  const keys = options.map((option) => option.value);
  const pick = (value) => {
    if (!value) { onChange([]); return; }
    const next = picks.includes(value) ? picks.filter((key) => key !== value) : [...picks, value];
    onChange(foldBack && next.length >= keys.length ? [] : next);
  };
  const chip = (value, text, count, color, icon) => {
    const on = value ? picks.includes(value) : !picks.length;
    return (
      <button key={value || "all"} type="button" aria-pressed={on} onClick={() => pick(value)}
        style={{ height:"28px", padding:"0 11px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : (color || T.textPrimary), fontSize:"12px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", flex:"none", fontFamily:"inherit", display:"inline-flex", alignItems:"center", gap:"5px", "--chip-bg":on ? T.textPrimary : T.bgCard }}>
        {on && value ? <span aria-hidden="true">✓</span> : null}<StatusIcon name={icon}/>{text} <span className="n">{count}</span>
      </button>
    );
  };
  return (
    <div role="group" aria-label={label} className="chip-row" style={{ display:"flex", gap:"6px", alignItems:"center", overflowX:"auto", maxWidth:"100%" }}>
      {chip("", options.allLabel, options.allCount)}
      {options.map((option) => chip(option.value, option.label, option.count, option.color, option.icon))}
    </div>
  );
}
// The filter box of CR-28: buttons in the first row, the other filters in the second.
const filterBoxCss = { display:"flex", flexDirection:"column", gap:"8px", padding:"8px 10px", marginBottom:"20px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px" };
const filterRowCss = { display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center" };

// CR-27 part 3: one "Clear filters" button for every page, with the look the Trading Plan
// Center and Statistics already use. Shown only while a filter differs from its default.
function ClearFiltersButton({ show, onClick }) {
  const { t } = useApp();
  if (!show) return null;
  return (
    <button type="button" onClick={onClick}
      style={{ height:"32px", padding:"0 6px", border:"none", background:"none", color:T.primary, fontWeight:600, cursor:"pointer", fontFamily:"inherit", fontSize:"13px", whiteSpace:"nowrap" }}>
      {t.clearFilters}
    </button>
  );
}

// CR-29 part 3: one filter bar, like Statistics: the status buttons, the search, "More filters"
// (with the count of active filters inside it), a removable chip per active filter, then Clear.
// The panel only moves the same filters; each one filters exactly as before. On the phone the
// buttons keep their row, the rest goes on the next one, and the panel opens in the page.
const PanelPhoneContext = createContext(false);
// CR-32: the arrow follows the reading direction, from the start date to the end date.
// The whole range is isolated in that direction: numbers alone would read left to right.
const dateRangeText = (start, end) => {
  const rtl = getDatePrefs().lang === "ar";
  return `${rtl ? "\u2067" : "\u2066"}${formatDate(start) || "--"} ${rtl ? "←" : "→"} ${formatDate(end) || "--"}\u2069`;
};
function MoreFiltersBar({ chips, search, fields, extra, onClearPanel, showClear, onClearAll }) {
  const { t } = useApp();
  const phone = useIsMobile(760);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const idBase = useId();
  const [clears, setClears] = useState(0); // CR-32: clearing also drops a date typed wrong
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (e.target.closest?.("[data-date-pop]")) return; if (!phone && wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape" && !e.defaultPrevented) { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, phone]);
  const active = fields.filter((f) => f.active);
  const moreButton = (
    <button ref={buttonRef} type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
      aria-label={active.length ? `${t.stMoreFilters}${t.listSep}${fillTemplate(t.activeFiltersCount, { n: active.length })}` : undefined}
      style={{ height:"36px", padding:"0 12px", borderRadius:"8px", border:`1px solid ${T.borderStrong}`, background:T.bgCard, color:T.textPrimary, fontSize:"13px", fontWeight:600, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"6px", fontFamily:"inherit", flex:"none" }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
      {t.stMoreFilters}
      {active.length > 0 && <span className="n" style={{ minWidth:"18px", height:"18px", padding:"0 5px", boxSizing:"border-box", borderRadius:"999px", background:T.primary, color:"#fff", fontSize:"11px", display:"inline-flex", alignItems:"center", justifyContent:"center" }}>{active.length}</span>}
    </button>
  );
  const activeChips = active.map((f) => (
    <button key={f.key} type="button" onClick={f.onRemove} aria-label={fillTemplate(t.stRemoveFilter, { f: f.label })}
      style={{ height:"28px", padding:"0 10px", borderRadius:"999px", border:`1px solid ${T.borderStrong}`, background:T.surface2, color:T.textInk2, fontSize:"12px", fontWeight:600, cursor:"pointer", fontFamily:"inherit", maxWidth:"100%", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
      {f.label}: <span dir="auto">{f.valueText}</span> ✕
    </button>
  ));
  const clear = <ClearFiltersButton show={showClear} onClick={() => { onClearAll(); setOpen(false); }}/>;
  const row = { display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center" };
  const panel = open && (
    <div role="dialog" aria-label={t.stMoreFilters}
      style={phone
        ? { marginTop:"8px", background:"var(--surface-2)", border:"1px solid var(--line-strong)", borderRadius:"12px", padding:"12px" }
        : { position:"absolute", top:"calc(100% + 6px)", insetInlineStart:0, zIndex:20, width:"min(640px, 100%)", boxSizing:"border-box", background:T.bgCard, border:"1px solid var(--line-strong)", borderRadius:"12px", boxShadow:"var(--menu-shadow)", padding:"14px" }}>
      <div style={{ display:"grid", gridTemplateColumns:phone ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(180px, 1fr))", gap:"10px" }}>
        {fields.map((f) => (
          <div key={f.key} role="group" aria-labelledby={`${idBase}-${f.key}`} style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0, ...(f.wide ? { gridColumn:"1 / -1" } : {}) }}>
            <span id={`${idBase}-${f.key}`} style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary }}>{f.label}</span>
            <PanelPhoneContext.Provider key={clears} value={phone}>{f.control}</PanelPhoneContext.Provider>
          </div>
        ))}
      </div>
      {extra}
      <div style={{ display:"flex", gap:"8px", marginTop:"12px" }}>
        <Btn onClick={() => { setOpen(false); buttonRef.current?.focus(); }}>{t.stDone}</Btn>
        <Btn variant="secondary" onClick={() => { onClearPanel(); setClears((n) => n + 1); }}>{t.clearFilters}</Btn>
      </div>
    </div>
  );
  return (
    <div ref={wrapRef} style={{ position:"relative", display:"flex", flexDirection:"column", gap:"8px", padding:"8px 10px", marginBottom:"20px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px" }}>
      {phone ? (
        <>
          {chips}
          <div style={row}>{search}{moreButton}{activeChips}{clear}</div>
        </>
      ) : (
        <div style={row}>
          {chips}
          <span aria-hidden="true" style={{ width:"1px", height:"24px", background:T.borderStrong, margin:"0 2px", flex:"none" }}/>
          {search}{moreButton}{activeChips}{clear}
        </div>
      )}
      {panel}
    </div>
  );
}
// Native selects inside the panel: full width, "All" first (40px / 16px on the phone).
const panelSelectCss = (isRTL, phone) => ({ ...filterInputCss(isRTL), flex:"none", width:"100%", minWidth:0, boxSizing:"border-box", ...(phone ? { minHeight:"40px", fontSize:"16px" } : {}) });

// CR-32: two fields side by side (one under the other on the phone), each with the app's
// calendar. A day that would put the start after the end is blocked in both.
function DateRangeFilter({ startDate, endDate, onChange }) {
  const { t } = useApp();
  const phone = useContext(PanelPhoneContext);
  const cell = (label, field) => (
    <div style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0 }}>
      <span aria-hidden="true" style={{ fontSize:"12px", color:T.textSecondary }}>{label}</span>
      {field}
    </div>
  );
  return (
    <div style={{ display:"grid", gridTemplateColumns:phone ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)", gap:"10px" }}>
      {cell(t.dateFrom, <DateField label={t.dateFrom} value={startDate} max={endDate} rangeOther={endDate} clearable group="filter" onChange={(v) => onChange(v, endDate)}/>)}
      {cell(t.dateTo, <DateField label={t.dateTo} value={endDate} min={startDate} rangeOther={startDate} clearable group="filter" onChange={(v) => onChange(startDate, v)}/>)}
    </div>
  );
}

function Input({ value, onChange, type="text", placeholder, isRTL, readOnly = false, disabled = false, className = "", invalid = false, style: extraStyle = {} }) {
  const [focused, setFocused] = useState(false);
  return (
    <input type={type} value={value} onChange={onChange} placeholder={placeholder} readOnly={readOnly} disabled={disabled} className={className}
      style={{ ...inputCss(isRTL), borderColor: invalid ? T.negative : (focused ? T.emerald : T.border), background: (readOnly || disabled) ? T.surface2 : inputCss(isRTL).background, opacity: disabled ? 0.85 : 1, cursor: disabled ? "not-allowed" : "text", ...extraStyle }}
      onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
    />
  );
}

// closedText: what the closed field shows when the open list says more (CR-33: the source's
// name alone; the list keeps the available amount beside each name).
// wrapText (CR-34): a long name goes to a second line inside the closed field instead of being
// cut. The two share one grid cell, so the list stretches behind a name of two lines.
function Select({ value, onChange, options, placeholder, isRTL, style, disabled = false, invalid = false, closedText = "", wrapText = false }) {
  const [focused, setFocused] = useState(false);
  if (wrapText) {
    const picked = options.find((o) => String(o.value ?? o) === String(value));
    return (
      <div style={{ display:"grid", gridTemplateColumns:"minmax(0, 1fr)" }}>
        <Select {...{ value, onChange, options, placeholder, isRTL, disabled, invalid }} style={{ ...style, gridArea:"1 / 1", WebkitTextFillColor:"transparent" }}/>
        <span aria-hidden="true" dir="auto" style={{ gridArea:"1 / 1", alignSelf:"center", padding:isRTL ? "9px 17px 9px 30px" : "9px 30px 9px 17px", textAlign:isRTL ? "right" : "left", pointerEvents:"none", fontSize:"0.9rem", lineHeight:1.45, overflowWrap:"anywhere", color:T.textPrimary }}>{picked ? picked.label ?? picked : placeholder || "\u00a0"}</span>
      </div>
    );
  }
  if (closedText) return (
    <div style={{ position:"relative", minWidth:0 }}>
      <Select {...{ value, onChange, options, placeholder, isRTL, disabled, invalid }} style={{ ...style, WebkitTextFillColor:"transparent" }}/>
      <span aria-hidden="true" style={{ position:"absolute", insetBlock:0, insetInlineStart:"4px", insetInlineEnd:"14px", paddingInline:style?.paddingInline || "12px", display:"flex", alignItems:"center", pointerEvents:"none", fontSize:"0.9rem", color:T.textPrimary }}>
        <span style={{ overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{closedText}</span>
      </span>
    </div>
  );
  return (
    <select value={value} onChange={onChange} disabled={disabled}
      style={{ ...inputCss(isRTL), borderColor: invalid ? T.negative : (focused?T.emerald:T.border), cursor:disabled?"not-allowed":"pointer", opacity:disabled?0.7:1, ...style }}
      onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map(o => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}
    </select>
  );
}

// Large modal overlay
// zIndex: a modal opened from inside another modal passes a higher value so it shows on top.
// CR-25: open windows, newest last, so Esc closes only the window on top.
const openModalStack = [];
// CR-33: slot = its place in the stack of windows (see WindowHost). A window under the top
// one keeps its state but is hidden; the top one shows the edge and the name of the one below.
// The bottom buttons of a window live here, outside the part that scrolls (see WindowFooter).
const WindowFooterContext = createContext(null);
// CR-33: the name of the record beside a window's title. The dash shows only while the name is
// on the title's own line: at the start of a line it falls outside the clipped box.
function WindowTitle({ title, name, size = "0.84em" }) {
  const phone = useIsMobile(PHONE_WINDOW);
  const side = useContext(AppContext)?.isRTL ? "right" : "left"; // an English name stays on the Arabic title's side
  if (!name) return <span>{title}</span>;
  if (phone) {
    return (
      <span style={{ display:"flex", flexDirection:"column", alignItems:"flex-start", gap:"2px" }}>
        <span>{title}</span>
        <span dir="auto" style={{ fontSize:"13px", fontWeight:500, color:T.textMuted, overflowWrap:"anywhere", textAlign:side }}>{name}</span>
      </span>
    );
  }
  return (
    <span style={{ display:"block", overflow:"hidden" }}>
      <span style={{ display:"flex", flexWrap:"wrap", alignItems:"baseline", marginInlineStart:"-18px" }}>
        <span style={{ marginInlineStart:"18px" }}>{title}</span>
        <span style={{ display:"inline-flex", alignItems:"baseline", fontSize:size, fontWeight:500, color:T.textSecondary }}>
          <span aria-hidden="true" style={{ width:"18px", flex:"none", textAlign:"center" }}>-</span>
          <span dir="auto" style={{ overflowWrap:"anywhere", textAlign:side }}>{name}</span>
        </span>
      </span>
    </span>
  );
}
function Modal({ title, children, onClose, maxWidth = "520px", badge, zIndex = 300, closeOnEsc = false, slot = null }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const modalApp = useContext(AppContext); // CR-31: the close button has a name
  const closeLabel = modalApp?.isRTL ? "إغلاق" : "Close";
  const titleId = useId();
  useEffect(() => {
    const id = {};
    openModalStack.push(id);
    const onKey = (e) => {
      if (e.key !== "Escape" || !closeOnEsc || e.defaultPrevented) return;
      if (openModalStack[openModalStack.length - 1] !== id) return;
      e.preventDefault();
      closeRef.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const idx = openModalStack.indexOf(id);
      if (idx >= 0) openModalStack.splice(idx, 1);
    };
  }, [closeOnEsc]);
  // CR-33: the keyboard starts inside the window, not on the page behind it.
  const panelRef = useRef(null);
  const slotHidden = slot ? slot.hidden : true;
  useEffect(() => {
    if (slotHidden || !panelRef.current) return;
    panelRef.current.focus({ preventScroll:true });
  }, [slotHidden]);
  useEffect(() => {
    if (!slotHidden && document.activeElement === document.body) panelRef.current?.focus({ preventScroll:true });
  });
  const phoneEdge = useIsMobile(PHONE_WINDOW);
  const edge = slot?.edge || "";
  const phoneWindow = Boolean(slot) && phoneEdge;
  const [footerBox, setFooterBox] = useState(null);
  const inStack = Boolean(slot);
  const footerSlot = useMemo(() => (inStack ? { box: footerBox } : null), [inStack, footerBox]);
  const tallest = slot ? "calc(100dvh - 32px)" : "92vh";
  // The line above the buttons: always on a phone, elsewhere only while the fields scroll.
  const bodyRef = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const body = bodyRef.current;
    if (!inStack || !body || typeof ResizeObserver === "undefined") return undefined;
    const check = () => setScrolls(body.scrollHeight > body.clientHeight + 1);
    const observer = new ResizeObserver(check);
    const watch = () => { observer.disconnect(); observer.observe(body); [...body.children].forEach((child) => observer.observe(child)); check(); };
    const changes = new MutationObserver(watch);
    changes.observe(body, { childList:true });
    watch();
    return () => { observer.disconnect(); changes.disconnect(); };
  }, [inStack]);
  const inEdgeFrame = (panel) => (slot ? (
    <div style={{ position:"relative", width:"100%", maxWidth, paddingTop:edge ? "20px" : 0, maxHeight:tallest, display:"flex", flexDirection:"column" }}>
      {edge && <div aria-hidden="true" data-window-edge="" style={{ position:"absolute", top:0, insetInline:phoneEdge ? "14px" : "28px", height:"40px", background:T.surface2, border:`1px solid ${T.borderStrong}`, borderBottom:0, borderRadius:"16px 16px 0 0", opacity:0.8, padding:"4px 18px 0", fontSize:"11.5px", lineHeight:"15px", fontWeight:600, color:T.textMuted, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", pointerEvents:"none" }}>{edge}</div>}
      {panel}
    </div>
  ) : panel);
  return (
    <div aria-hidden={slot?.hidden || undefined} style={{
      visibility:slot?.hidden ? "hidden" : undefined,
      position:"fixed",inset:0,zIndex,
      background:T.bgOverlay,backdropFilter:"blur(6px)",
      display:"flex",alignItems:"center",justifyContent:"center",padding:"16px",
      overflowY:"auto",
    }} onClick={e=>{ if(e.target===e.currentTarget) onClose(); }}>
      {inEdgeFrame(<div key="panel" ref={panelRef} {...(slot ? { role:"dialog", "aria-modal":true, "aria-labelledby":titleId, tabIndex:-1 } : {})} style={{
        background:T.bgCard,border:`1px solid ${T.border}`,borderRadius:"16px",
        width:"100%",maxWidth,boxShadow:"0 24px 80px rgba(0,0,0,0.2)",
        animation:"modalIn 0.22s cubic-bezier(0.34,1.56,0.64,1) both",
        maxHeight:tallest,display:"flex",flexDirection:"column",
        ...(slot ? { position:"relative", outline:"none", minHeight:0 } : {}),
      }}>
        <div style={{ display:"flex",alignItems:"center",justifyContent:"space-between",gap:"10px",padding:phoneWindow ? "14px 16px" : "18px 22px",borderBottom:`1px solid ${T.border}`,flexShrink:0 }}>
          <div style={{ display:"flex",alignItems:"center",gap:"10px",minWidth:0 }}>
            <h3 id={titleId} style={{ margin:0,fontSize:"1rem",fontWeight:600,color:T.textPrimary }}>{title}</h3>
            {badge}
          </div>
          <button type="button" onClick={onClose} aria-label={closeLabel} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"6px",display:"flex" }}
            onMouseEnter={e=>e.currentTarget.style.background=T.bgApp}
            onMouseLeave={e=>e.currentTarget.style.background="none"}
          ><X size={18} /></button>
        </div>
        <WindowFooterContext.Provider value={footerSlot}>
          <div ref={bodyRef} style={{ padding:phoneWindow ? "14px 16px" : slot ? "20px 22px 6px" : "20px 22px",overflowY:"auto",flex:1,...(slot ? { minHeight:0 } : {}) }}>{children}</div>
        </WindowFooterContext.Provider>
        {slot && <div ref={setFooterBox} data-window-footer="" style={{ flexShrink:0,position:"relative",zIndex:1,padding:phoneWindow ? "0 16px 16px" : "0 22px 20px",borderTop:`1px solid ${phoneWindow || scrolls ? T.border : "transparent"}` }}/>}
      </div>)}
    </div>
  );
}

// ─── KPI number card ──────────────────────────────────────────────────────────
function KPICard({ label, value, sub, trend, accent = T.emerald, icon: Icon_, currency = "USD", badge, valueDecimals = 3 }) {
  const isPos = trend === undefined || trend >= 0;
  return (
    <Card style={{ padding:"20px",flex:1,minWidth:"160px" }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:"12px" }}>
        <span style={{ fontSize:"0.75rem",fontWeight:500,color:T.textSecondary }}>{label}</span>
        {Icon_ && (
          <div style={{ width:"34px",height:"34px",borderRadius:"8px",background:`${tint(accent, 8)}`,display:"flex",alignItems:"center",justifyContent:"center" }}>
            <Icon_ size={16} color={accent} />
          </div>
        )}
      </div>
      <div style={{ fontSize:"1.6rem",fontWeight:700,color:T.textPrimary,lineHeight:1,marginBottom:"8px" }}>{fmtMoney(value, { currency, decimals:valueDecimals })}</div>
      <div style={{ display:"flex",alignItems:"center",gap:"6px" }}>
        {trend !== undefined && (
          <span style={{ display:"inline-flex",alignItems:"center",gap:"3px",fontSize:"0.72rem",fontWeight:500,
            color:isPos?T.positive:T.negative,background:isPos?T.positiveBg:T.negativeBg,
            border:`1px solid color-mix(in srgb, ${isPos?T.positive:T.negative} 25%, transparent)`,borderRadius:"4px",padding:"1px 6px" }}>
            {isPos ? <ArrowUpRight size={11}/> : <ArrowDownRight size={11}/>}
            {fmtMoney(Math.abs(trend), { currency, decimals:valueDecimals })}
          </span>
        )}
        {sub && <span style={{ fontSize:"0.72rem",color:T.textMuted }}>{sub}</span>}
        {badge && <span style={{ display:"inline-flex", alignItems:"center", gap:"4px", fontSize:"0.72rem",color:badge.color||T.textSecondary,fontWeight:600,whiteSpace:"nowrap" }}>{badge.text}{badge.icon || null}</span>}
      </div>
    </Card>
  );
}

function BrandingFooter({ text, isDark = false }) {
  return (
    <footer style={{
      width:"100%",
      textAlign:"center",
      fontSize:"0.7rem",
      lineHeight:1.5,
      letterSpacing:"0.01em",
      color:isDark ? "rgba(241,245,249,0.58)" : "rgba(15,23,42,0.52)",
      padding:"8px 0",
      userSelect:"none",
    }}>
      {text}
    </footer>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// LOGIN PAGE
// ═══════════════════════════════════════════════════════════════════════════════
// استيراد الإصدار من ملف package.json
import { version } from '../package.json'; 
function LoginPage() {
  const { signIn, authLoading, signInNotCompleted, authError, gatekeeperError, lockoutNotice, lang, setLang, t, isRTL, font } = useApp();
  // CR-28 item 7: inside WhatsApp / Instagram / Facebook a card replaces the Google button.
  const [continueAnyway, setContinueAnyway] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const appLink = typeof window !== "undefined" ? `${window.location.origin}/` : "";
  const copyAppLink = async () => {
    try {
      await navigator.clipboard.writeText(appLink);
    } catch (_) {
      const area = document.createElement("textarea");
      area.value = appLink;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand("copy"); } catch (__) {}
      area.remove();
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 3000);
  };
  const chromeIntent = typeof window !== "undefined" ? `intent://${window.location.host}/#Intent;scheme=https;package=com.android.chrome;end` : "";
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState("");

  useEffect(() => {
    if (!hasSupabaseConfig || !hasSupabaseClient) {
      console.log("[Supabase] Login page loaded without a working Supabase client.");
    }
  }, []);


  useEffect(() => {
    if (localStorage.getItem(SESSION_EXPIRED_NOTICE_KEY) === "1") {
      setSessionExpiredNotice(true);
      setSessionExpiredMessage(localStorage.getItem(SESSION_EXPIRED_MESSAGE_KEY) || t.sessionExpiredSecurity);
      localStorage.removeItem(SESSION_EXPIRED_NOTICE_KEY);
      localStorage.removeItem(SESSION_EXPIRED_MESSAGE_KEY);
    }
  }, [t.sessionExpiredSecurity]);

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{
      minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",
      background:`linear-gradient(135deg, ${T.bgSidebar} 0%, #1e293b 50%, ${T.bgSidebar} 100%)`,
      fontFamily:font,padding:"20px",position:"relative",overflow:"hidden",
    }}>
      <style>{`
        @keyframes modalIn { from{opacity:0;transform:scale(0.96)} to{opacity:1;transform:scale(1)} }
        @keyframes gridScroll { from{transform:translateY(0)} to{transform:translateY(60px)} }
        @keyframes spin { to{transform:rotate(360deg)} }
        @keyframes fadeUp { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
      `}</style>

      {/* Subtle grid bg */}
      <div style={{ position:"absolute",inset:0,opacity:0.06,
        backgroundImage:`linear-gradient(${T.emerald} 1px,transparent 1px),linear-gradient(90deg,${T.emerald} 1px,transparent 1px)`,
        backgroundSize:"40px 40px",animation:"gridScroll 20s linear infinite" }} />
      <div style={{ position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center" }}>
        <div style={{ width:"600px",height:"600px",background:`radial-gradient(circle,${T.emerald}12 0%,transparent 70%)`,borderRadius:"50%" }} />
      </div>

      {/* Language toggle */}
      <div style={{ position:"absolute",top:"20px",right:"20px",display:"flex",gap:"8px" }}>
        {["en","ar"].map(l => (
          <button key={l} onClick={()=>setLang(l)} style={{
            padding:"6px 14px",borderRadius:"8px",cursor:"pointer",fontSize:"0.8rem",fontWeight:500,border:"none",
            background: lang===l ? T.emerald : "rgba(255,255,255,0.1)",
            color: lang===l ? "#fff" : "rgba(255,255,255,0.6)",
          }}>{l==="en"?"EN":<span lang="ar" style={{ fontFamily:T.fontAr }}>ع</span>}</button>
        ))}
      </div>

      {/* Card */}
      <div style={{ position:"relative",zIndex:1,textAlign:"center",maxWidth:"400px",width:"100%",animation:"fadeUp 0.4s ease both" }}>
        {/* Logo */}
        <div style={{ display:"flex",justifyContent:"center",marginBottom:"24px" }}>
          <img src="/images/investaty-app-icon.svg" alt="Investaty logo" style={{ width:"68px",height:"68px",display:"block",borderRadius:"16px",boxShadow:`0 0 40px ${T.emerald}20` }} />
        </div>
        <h1 style={{ fontSize:"2rem",fontWeight:700,letterSpacing:isRTL?"0.02em":"0.12em",color:"#f8fafc",marginBottom:"6px" }}>
          {t.appName}
        </h1>
        <p style={{ fontSize:"0.85rem",letterSpacing:isRTL?"0.02em":"0.2em",textTransform:isRTL?"none":"uppercase",color:`${T.emerald}cc`,marginBottom:"36px" }}>
          {t.appTagline}
        </p>

        {/* Feature pills */}
        <div style={{ display:"flex",justifyContent:"center",gap:"10px",marginBottom:"28px",flexWrap:"wrap" }}>
          {[{icon:<Shield size={13}/>,label:t.privacyFirst},{icon:<Cloud size={13}/>,label:t.driveSynced}].map(({icon,label})=>(
            <div key={label} style={{ display:"flex",alignItems:"center",gap:"5px",padding:"5px 14px",border:`1px solid rgba(255,255,255,0.15)`,borderRadius:"100px",color:"rgba(255,255,255,0.65)",fontSize:"0.78rem",background:"rgba(255,255,255,0.06)" }}>
              {icon}{label}
            </div>
          ))}
        </div>

        {/* CR-28 item 7: cancelled at Google or an error: a short notice above the button. */}
        {signInNotCompleted && !authLoading && (
          <div role="status" style={{ display:"flex", alignItems:"flex-start", gap:"8px", marginBottom:"12px", padding:"10px 14px", background:"rgba(245,158,11,0.15)", border:"1px solid rgba(245,158,11,0.35)", borderRadius:"8px", color:"rgba(251,191,36,0.95)", fontSize:"0.78rem", textAlign:"start" }}>
            <Info size={15} aria-hidden="true" style={{ flex:"none", marginTop:"1px" }}/>
            <span>{t.signInNotCompleted}</span>
          </div>
        )}

        {IN_APP_BROWSER && !continueAnyway ? (
          <>
            <div style={{ padding:"18px", borderRadius:"14px", background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", textAlign:"start" }}>
              <div style={{ display:"flex", alignItems:"center", gap:"10px", marginBottom:"8px" }}>
                <Globe size={20} color={T.emerald} aria-hidden="true"/>
                <h2 style={{ margin:0, fontSize:"1rem", fontWeight:700, color:"#f8fafc" }}>{t.openInBrowserTitle}</h2>
              </div>
              <p style={{ margin:"0 0 14px", fontSize:"0.82rem", lineHeight:1.6, color:"rgba(255,255,255,0.7)" }}>{t.openInBrowserBody}</p>
              <button type="button" onClick={copyAppLink}
                style={{ width:"100%", height:"44px", borderRadius:"10px", border:"none", background:"#047857", color:"#fff", fontSize:"0.9rem", fontWeight:600, cursor:"pointer", fontFamily:font }}>
                {linkCopied ? t.linkCopied : t.copyLink}
              </button>
              <span role="status" style={{ position:"absolute", width:"1px", height:"1px", overflow:"hidden", clip:"rect(0 0 0 0)", whiteSpace:"nowrap" }}>{linkCopied ? t.linkCopied : ""}</span>
              {IS_ANDROID && (
                <a href={chromeIntent}
                  style={{ display:"flex", alignItems:"center", justifyContent:"center", width:"100%", height:"44px", marginTop:"8px", boxSizing:"border-box", borderRadius:"10px", border:"1px solid rgba(255,255,255,0.6)", color:"#fff", fontSize:"0.9rem", fontWeight:600, textDecoration:"none" }}>
                  {t.openInChrome}
                </a>
              )}
              <p style={{ margin:"12px 0 0", fontSize:"12px", color:"rgba(255,255,255,0.55)" }}>{t.inAppHint}</p>
            </div>
            <button type="button" onClick={() => setContinueAnyway(true)}
              style={{ marginTop:"12px", background:"none", border:"none", color:"rgba(255,255,255,0.6)", fontSize:"0.78rem", textDecoration:"underline", cursor:"pointer", fontFamily:font }}>
              {t.continueAnyway}
            </button>
          </>
        ) : (
        <button type="button" onClick={signIn} disabled={authLoading} aria-busy={authLoading || undefined} style={{
          display:"flex",alignItems:"center",justifyContent:"center",gap:"10px",
          width:"100%",minHeight:"48px",padding:"13px 24px",borderRadius:"10px",border:"none",cursor:authLoading?"not-allowed":"pointer",
          background:authLoading?"rgba(255,255,255,0.06)":"rgba(255,255,255,0.08)",
          color:authLoading?"rgba(255,255,255,0.4)":"#fff",fontSize:"0.95rem",fontWeight:500,
          transition:"all 0.2s",boxShadow:authLoading?"none":"0 0 0 1px rgba(255,255,255,0.12)",
          fontFamily:font,
        }}
          onMouseEnter={e=>{ if(!authLoading) e.currentTarget.style.background="rgba(255,255,255,0.14)"; }}
          onMouseLeave={e=>{ e.currentTarget.style.background=authLoading?"rgba(255,255,255,0.06)":"rgba(255,255,255,0.08)"; }}
        >
          {authLoading
            ? <><div aria-hidden="true" style={{ width:"16px",height:"16px",border:"2px solid rgba(255,255,255,0.2)",borderTopColor:"rgba(255,255,255,0.8)",borderRadius:"50%",animation:"spin 0.8s linear infinite" }}/>{t.goingToGoogle}</>
            : <><GoogleIcon />{t.signIn}</>
          }
        </button>
        )}

        {sessionExpiredNotice && (
          <div style={{ marginTop:"14px",padding:"10px 14px",background:"rgba(245,158,11,0.15)",border:"1px solid rgba(245,158,11,0.35)",borderRadius:"8px",color:"rgba(251,191,36,0.95)",fontSize:"0.76rem" }}>
            ⚠ {sessionExpiredMessage || t.sessionExpiredSecurity}
          </div>
        )}
        {(authError || gatekeeperError || lockoutNotice || !hasSupabaseConfig || !hasSupabaseClient) && (
          <div style={{ marginTop:"14px",padding:"10px 14px",background:"rgba(239,68,68,0.1)",border:"1px solid rgba(239,68,68,0.25)",borderRadius:"8px",color:"rgba(255,100,100,0.9)",fontSize:"0.76rem" }}>
            ⚠ {authError || gatekeeperError || lockoutNotice || ((!hasSupabaseConfig || !hasSupabaseClient) ? t.permissionsVerifyFailed : "")}
          </div>
        )}
        <p style={{ marginTop:"24px",fontSize:"0.72rem",lineHeight:1.7,color:"rgba(255,255,255,0.3)" }}>{t.privacyNote}</p>
      </div>

      <div style={{ position:"absolute",left:"20px",right:"20px",bottom:"10px" }}>
        <BrandingFooter text={`${t.footerBranding} | v${version}`}  isDark />
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" style={{width:18,height:18}} fill="none">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// LOADING SCREEN
// ═══════════════════════════════════════════════════════════════════════════════
// CR-26 item 12: the loading screen counts 0–100 by stages, one by one, and never passes the
// end of a stage that has not really finished (honest number). Stages: account check 0–20,
// reading the portfolio files on Drive 20–40, loading the data 40–100. With the one-time data
// update (migration with its safety backup) there are 4 stages ending at 15 / 30 / 60 / 100.
// Failures keep today's behaviour and message; only the look changed.
const LOADING_PLANS = {
  normal: [{ end:20, secs:1.2 }, { end:40, secs:1.4 }, { end:100, secs:3 }],
  migrate: [{ end:15, secs:1.2 }, { end:30, secs:1.4 }, { end:60, secs:2.6 }, { end:100, secs:5 }],
};
function LoadingScreen({ message, failed = false, onFinished }) {
  const { t, isRTL, theme, usersConfigReady, userSyncDone, loadStage, dbLoading, db } = useApp();
  // Once the data update started, its 4-stage plan stays (also if it then fails).
  const sawMigrateRef = useRef(false);
  if (loadStage === "migrate") sawMigrateRef.current = true;
  const migrate = sawMigrateRef.current;
  const plan = LOADING_PLANS[migrate ? "migrate" : "normal"];
  const done = Boolean(db) && !dbLoading && usersConfigReady && userSyncDone;
  // The real stage: account check, then the Drive stages reported by the loader. A failure
  // is shown on the stage that was running.
  const lastStageRef = useRef(0);
  const liveStage = done ? plan.length - 1
    : !(usersConfigReady && userSyncDone) ? 0
    : loadStage === "migrate" ? 3
    : loadStage === "load" ? 2
    : 1;
  if (loadStage !== "failed" && !failed) lastStageRef.current = liveStage;
  const stage = (failed || loadStage === "failed") ? lastStageRef.current : liveStage;
  const [pct, setPct] = useState(0);
  const stageStartRef = useRef({ stage:-1, at:Date.now() });
  const finishedRef = useRef(false);
  const doneAtRef = useRef(0);
  if (stageStartRef.current.stage !== stage) stageStartRef.current = { stage, at:Date.now() };

  useEffect(() => {
    if (failed) return undefined;
    // A hidden tab runs its timers slowly (or not at all), so the count must never hold the
    // app back: once the data is loaded and the page is hidden, open the app at once.
    // Also never hold it more than 1.5 s after the data is ready (slow or throttled timers).
    if (done && !doneAtRef.current) doneAtRef.current = Date.now();
    const heldTooLong = done && Date.now() - doneAtRef.current > 1500;
    if (done && (heldTooLong || (typeof document !== "undefined" && document.hidden)) && !finishedRef.current) {
      finishedRef.current = true;
      onFinished?.();
      return undefined;
    }
    const start = stage ? plan[stage - 1].end : 0;
    const end = plan[stage].end;
    let target;
    if (done) target = 100;
    else {
      const share = Math.min(1, (Date.now() - stageStartRef.current.at) / 1000 / plan[stage].secs);
      // Inside a stage: up to 90% of its range, and never its end until it is done.
      target = Math.max(start, start + Math.floor((end - 1 - start) * Math.min(0.9, share * 0.9 + 0.05)));
    }
    if (pct >= target) {
      // At 100 the app opens (see the effect below); nothing more to count.
      // Waiting inside a stage: the tick below re-runs this as the allowed share grows.
      return undefined;
    }
    // One by one. A finished stage counts on to its end quickly (about 60 steps a second), so
    // the app is not held back; inside a stage one step every 80 ms.
    const timer = setTimeout(() => setPct((v) => Math.min(100, v + 1)), (pct < start || done) ? 10 : 80);
    return () => clearTimeout(timer);
  });
  // At 100 with the data ready, open the app. This effect depends only on that moment, so a
  // re-render in between can't cancel it (the timer is not cleared by other renders).
  const reached = done && pct >= 100;
  // If the data goes back to loading while this screen stays up (a new load attempt), the
  // screen must be able to open the app again at the next 100.
  useEffect(() => {
    if (done) return;
    finishedRef.current = false;
    doneAtRef.current = 0;
  }, [done]);
  useEffect(() => {
    if (!reached || finishedRef.current) return undefined;
    const timer = setTimeout(() => { finishedRef.current = true; onFinished?.(); }, 150);
    return () => clearTimeout(timer);
  }, [reached]); // eslint-disable-line react-hooks/exhaustive-deps
  // A re-render without a change must still run the effect above, so it ticks on a counter.
  const [, setTick] = useState(0);
  // It keeps ticking after the data is ready too, so the 1.5 s limit is always checked.
  useEffect(() => {
    if (failed) return undefined;
    const id = setInterval(() => { if (!finishedRef.current) setTick((v) => v + 1); }, 160);
    return () => clearInterval(id);
  }, [failed]);
  useEffect(() => {
    const onVisibility = () => setTick((v) => v + 1);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const names = [
    [t.ldStepAccount, t.ldStepAccountNow],
    [t.ldStepRead, t.ldStepReadNow],
    [t.ldStepLoad, t.ldStepLoadNow],
    ...(migrate ? [[t.ldStepMigrate, t.ldStepMigrateNow]] : []),
  ];
  const shown = Math.max(0, Math.min(100, pct));
  const stepLabel = failed ? t.ldFailed : done ? t.ldReady : `${names[stage][1]}…`;
  const barColor = failed ? T.negative : T.positive;
  const note = failed ? message : (migrate && stage === 3 && !done ? t.ldMigrateNote : "");
  return (
    <div dir={isRTL ? "rtl" : "ltr"} style={{ minHeight:"100vh", boxSizing:"border-box", display:"flex", flexDirection:"column", alignItems:"center", background:T.bgApp, color:T.textPrimary, fontFamily:T.fontSans, padding:"20px 20px 24px" }}>
      <div style={{ flex:1, width:"100%", maxWidth:"420px", display:"flex", flexDirection:"column", justifyContent:"center", gap:"20px", padding:"32px 0" }}>
        <span style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:"8px" }}>
          <img src={theme === "dark" ? "/images/investaty-app-icon-dark.svg" : "/images/investaty-app-icon.svg"} alt="" width="32" height="32" style={{ display:"block", flex:"none" }}/>
          <span style={{ fontWeight:700, fontSize:"17px", letterSpacing:"0.04em", color:T.textPrimary }}>INVESTATY</span>
        </span>
        <div style={{ textAlign:"center" }}>
          <div className="n" style={{ fontSize:"44px", fontWeight:700, lineHeight:1.1, color:failed ? T.negative : T.textPrimary }}>{shown}%</div>
          <div aria-live="polite" style={{ fontSize:"15px", fontWeight:600, marginTop:"6px", color:failed ? T.negative : T.textPrimary }}>{stepLabel}</div>
          {!failed && !done && <div style={{ fontSize:"12px", color:T.textSecondary, marginTop:"2px" }}>{fillMessage(t.ldStepOf, { n: stage + 1, total: names.length })}</div>}
        </div>
        <div role="progressbar" aria-label={t.ldProgress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}
          aria-valuetext={`${shown}% · ${failed ? t.ldFailed : done ? t.ldReady : names[stage][1]}`}
          style={{ position:"relative", height:"8px", borderRadius:"999px", background:"var(--track)", overflow:"hidden" }}>
          <div style={{ position:"absolute", top:0, bottom:0, [isRTL ? "right" : "left"]:0, width:`${shown}%`, background:barColor, borderRadius:"999px" }}/>
          {plan.slice(0, -1).map((s) => <span key={s.end} aria-hidden="true" style={{ position:"absolute", top:0, bottom:0, [isRTL ? "right" : "left"]:`${s.end}%`, width:"2px", background:T.bgApp }}/>)}
        </div>
        <ol style={{ listStyle:"none", margin:0, padding:0, display:"flex", flexDirection:"column", gap:"10px" }}>
          {names.map(([label], k) => {
            const isDone = done || k < stage;
            const isFail = failed && k === stage;
            const isNow = !done && !failed && k === stage;
            return (
              <li key={k} style={{ display:"flex", alignItems:"center", gap:"10px", fontSize:"14px", color:isFail ? T.negative : isNow ? T.textPrimary : isDone ? T.textSecondary : T.textMuted }}>
                <span aria-hidden="true" style={{ width:"20px", height:"20px", flex:"none", display:"flex", alignItems:"center", justifyContent:"center" }}>
                  {isDone && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.positive} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5"/></svg>}
                  {isNow && <span className="ldspin" style={{ width:"14px", height:"14px", border:`2px solid ${tint(T.positive, 25)}`, borderTopColor:T.positive, borderRadius:"50%", boxSizing:"border-box" }}/>}
                  {isFail && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.negative} strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>}
                  {!isDone && !isNow && !isFail && <span style={{ width:"10px", height:"10px", border:`2px solid ${T.borderStrong}`, borderRadius:"50%", boxSizing:"border-box" }}/>}
                </span>
                <span style={{ flex:1 }}>{label}</span>
                {isDone && <span style={{ fontSize:"12px", color:T.textSecondary }}>{t.ldDone}</span>}
              </li>
            );
          })}
        </ol>
        {note && (
          <div role="status" style={{ padding:"10px 12px", borderRadius:"10px", fontSize:"13px", lineHeight:1.6, background:failed ? T.negativeBg : T.warningBg, color:failed ? T.negative : T.warning, border:`1px solid ${tint(failed ? T.negative : T.warning, 35)}` }}>{note}</div>
        )}
      </div>
      <BrandingFooter text={t.footerBranding} isDark={theme === "dark"} />
      <style>{`@keyframes ldspin{to{transform:rotate(360deg)}}.ldspin{animation:ldspin .9s linear infinite}@media (prefers-reduced-motion:reduce){.ldspin{animation:none}}`}</style>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// SIDEBAR
// ═══════════════════════════════════════════════════════════════════════════════
// CR-26: the sidebar icons (same paths as the design).
const NAV_ICON_PATHS = {
  dashboard: "M3 3v18h18M8 17v-6M13 17V7M18 17v-4",
  portfolios: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  investments: "M20 12V8H6a2 2 0 0 1 0-4h12v4M4 6v12a2 2 0 0 0 2 2h14v-4M18 12a2 2 0 0 0 0 4h4v-4z",
  transactions: "M7 7h13l-3-3M17 17H4l3 3",
  planningUnit: "M4 4v16M4 8h8M4 16h8M14 6h6v4h-6zM14 14h6v4h-6z",
  statistics: "M21 12A9 9 0 1 1 12 3v9zM15 3.5A9 9 0 0 1 20.5 9H15z",
  users: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6L6 18",
  sync: "M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8M18 2v4h-4M6 22v-4h4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  theme: "M12 20a8 8 0 1 0 0-16z",
  exchange: "M3 9L12 4l9 5H3zM6 12v5M10 12v5M14 12v5M18 12v5M4 20h16", // CR-32: the financial market
  signOut: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11",
};
function NavIcon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex:"none" }}>
      <path d={NAV_ICON_PATHS[name]}/>
      {name === "theme" && <circle cx="12" cy="12" r="8"/>}
    </svg>
  );
}
// CR-26: the sync state the sidebar shows (CR-02 rules: red while a change isn't uploaded).
const SYNC_COLORS = { ok:"#34d399", syncing:"#fbbf24", unsaved:"#fb7185" };
function useSyncCard() {
  const { syncing: savingNow, saveQueued, hasUnsavedChanges, t, rawDb } = useApp();
  const syncing = savingNow || saveQueued;
  const [lastSyncAt, setLastSyncAt] = useState(null);
  const wasSyncing = useRef(false);
  // After a fresh load the data on screen is what Drive holds, so the load time counts as
  // the last sync until the next save.
  const dataLoaded = Boolean(rawDb);
  useEffect(() => { if (dataLoaded) setLastSyncAt((prev) => prev || new Date()); }, [dataLoaded]);
  useEffect(() => {
    if (wasSyncing.current && !syncing && !hasUnsavedChanges) setLastSyncAt(new Date());
    wasSyncing.current = syncing;
  }, [syncing, hasUnsavedChanges]);
  const state = syncing ? "syncing" : (hasUnsavedChanges ? "unsaved" : "ok");
  const time = lastSyncAt ? `${String(lastSyncAt.getHours()).padStart(2, "0")}:${String(lastSyncAt.getMinutes()).padStart(2, "0")}` : "";
  const text = state === "syncing" ? t.syncSavingNow : (state === "unsaved" ? t.syncNotSavedNow : t.syncSavedDrive);
  const sub = state === "syncing" ? t.syncKeepOpen : (state === "unsaved" ? t.syncRetryHint : (time ? fillTemplate(t.syncLastAt, { time }) : t.syncClickToSync));
  return { state, text, sub, color: SYNC_COLORS[state] };
}

function Sidebar({ activeTab, setActiveTab, isOpen, setIsOpen, isMobile, mobileOpen, setMobileOpen }) {
  const { user, signOut, syncing, t, font, lang, setLang, isRTL, currentRole, manualSync, selectedCountry, setSelectedCountry, rawDb, theme, setTheme, hideAmounts, toggleHideAmounts } = useApp();
  const amountsLabel = hideAmounts ? t.showAmounts : t.hideAmounts;
  const canManageUsers = roleCanManageUsers(currentRole);
  const countries = rawDb?.settings?.countries || [];
  const sync = useSyncCard();

  const navItems = [
    { id:"dashboard",    label:t.dashboard },
    { id:"portfolios",   label:t.portfolios },
    { id:"investments",  label:t.investments },
    { id:"transactions", label:t.transactions },
    { id:"planningUnit", label:t.planningUnit, target:"planningDashboard", children:[{ id:"stockAnalysis", label:t.stockAnalysis }] },
    { id:"statistics",   label:t.statistics },
    ...(canManageUsers ? [{ id:"users", label:t.usersPermissions }] : []),
    { id:"settings",     label:t.settings },
  ];

  const expanded = isMobile ? true : isOpen;
  const collapsed = !expanded;
  // Planning: a submenu that opens on hover or keyboard focus (desktop), an arrow on mobile.
  const [planningHover, setPlanningHover] = useState(false);
  // Fix 2.2.1: the open side menu scrolls (overflow-y auto), which also cuts off anything
  // sticking out sideways, so the submenu was hidden. It is now drawn on the page body
  // (a portal), placed next to the Planning item.
  const planningItemRef = useRef(null);
  const planningMenuRef = useRef(null);
  const [planningRect, setPlanningRect] = useState(null);
  // Esc gives the focus back to Planning; that one focus must not open the menu again.
  const skipPlanningReopenRef = useRef(false);
  // Placed before the screen is drawn, so the menu (and Tab into it) is ready at once.
  useLayoutEffect(() => {
    if (!planningHover) return undefined;
    const place = () => {
      const r = planningItemRef.current?.getBoundingClientRect();
      if (r) setPlanningRect({ top:r.top, left:r.left, right:r.right, height:r.height });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [planningHover]);
  // The menu now sits at the end of the page, so Tab is steered by hand to keep the old
  // order: Planning → its pages → the next menu item (Shift+Tab goes back the same way).
  const onPlanningKeyDown = (e) => {
    const button = planningItemRef.current?.querySelector("button");
    const items = Array.from(planningMenuRef.current?.querySelectorAll('[role="menuitem"]') || []);
    if (e.key === "Escape") {
      if (e.target !== button) { skipPlanningReopenRef.current = true; button?.focus(); skipPlanningReopenRef.current = false; }
      setPlanningHover(false);
      return;
    }
    if (e.key !== "Tab" || !planningHover || !items.length) return;
    const at = items.indexOf(e.target);
    if (!e.shiftKey && e.target === button) { e.preventDefault(); items[0].focus(); return; }
    if (e.shiftKey && at === 0) { e.preventDefault(); button?.focus(); return; }
    if (!e.shiftKey && at === items.length - 1) {
      e.preventDefault();
      const all = Array.from(planningItemRef.current?.closest("aside")?.querySelectorAll("button, select, [tabindex]:not([tabindex='-1'])") || []);
      const next = all.find((el) => !planningItemRef.current.contains(el) && (planningItemRef.current.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
      setPlanningHover(false);
      next?.focus();
    }
  };
  const [mobileKidsOpen, setMobileKidsOpen] = useState(() => activeTab === "stockAnalysis");
  const go = (id) => { setActiveTab(id); setPlanningHover(false); if (isMobile) setMobileOpen(false); };
  const doSync = () => { if (!syncing) manualSync(); };
  const initial = (user?.name || user?.email || "?").trim().charAt(0).toUpperCase();

  const iconBtn = { width:"40px", height:"40px", border:"none", borderRadius:"10px", background:"transparent", color:"#cbd5e1", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", flex:"none", padding:0 };
  const navLink = (on) => ({ display:"flex", alignItems:"center", gap:"10px", width:"100%", minHeight:isMobile ? "44px" : "40px", padding:"0 10px", boxSizing:"border-box", borderRadius:"10px", border:"none", fontSize:"14px", fontWeight:600, color:on ? "#6ee7b7" : "#cbd5e1", background:on ? "rgba(16,185,129,.16)" : "transparent", justifyContent:collapsed ? "center" : "flex-start", cursor:"pointer", fontFamily:"inherit", textAlign:"start" });
  const seg = (on) => ({ flex:1, height:"30px", border:"none", borderRadius:"6px", fontSize:"12px", fontWeight:600, cursor:"pointer", background:on ? "rgba(255,255,255,.16)" : "transparent", color:on ? "#fff" : "#94a3b8", fontFamily:"inherit" });
  const segWrap = { display:"flex", gap:"2px", padding:"2px", borderRadius:"8px", background:"rgba(255,255,255,.05)" };
  const smallLabel = { fontSize:"11px", color:"#94a3b8", marginBottom:"4px" };

  const content = (
    <>
      <div style={{ display:"flex", alignItems:"center", gap:"10px", padding:"0 2px 10px", justifyContent:collapsed ? "center" : "flex-start" }}>
        {isMobile ? (
          <button type="button" onClick={() => setMobileOpen(false)} aria-label={t.closeMenu} style={{ ...iconBtn, border:"1px solid #1e293b" }}><NavIcon name="close"/></button>
        ) : (
          <button type="button" onClick={() => setIsOpen((prev) => !prev)} aria-label={collapsed ? t.expandMenu : t.collapseMenu} aria-expanded={expanded} data-app-tooltip={collapsed ? t.expandMenu : undefined} style={{ ...iconBtn, border:"1px solid #1e293b" }}><NavIcon name="menu"/></button>
        )}
        {expanded && (
          <span style={{ display:"flex", alignItems:"center", gap:"8px", minWidth:0 }}>
            <img src="/images/investaty-app-icon-dark.svg" alt="" width="28" height="28" style={{ display:"block", flex:"none" }}/>
            <span style={{ color:"#f1f5f9", fontSize:"15px", fontWeight:700, letterSpacing:"0.06em" }}>INVESTATY</span>
          </span>
        )}
      </div>

      {expanded ? (
        <button type="button" onClick={doSync} style={{ display:"flex", alignItems:"center", gap:"10px", width:"100%", padding:"8px 10px", marginBottom:"8px", borderRadius:"10px", border:"1px solid #1e293b", background:"rgba(255,255,255,.03)", color:"#cbd5e1", cursor:"pointer", textAlign:"start", fontFamily:"inherit" }}>
          <span style={{ width:"8px", height:"8px", borderRadius:"999px", background:sync.color, flex:"none" }}/>
          <span role="status" style={{ flex:1, minWidth:0 }}>
            <span style={{ display:"block", fontSize:"12px", fontWeight:700, color:sync.color }}>{sync.text}</span>
            <span style={{ display:"block", fontSize:"11px", color:"#94a3b8" }}>{sync.sub}</span>
          </span>
          <span style={{ display:"flex", animation:syncing ? "spin 1s linear infinite" : "none" }}><NavIcon name="sync" size={16}/></span>
        </button>
      ) : (
        <button type="button" onClick={doSync} aria-label={sync.text} data-app-tooltip={sync.text} style={{ ...iconBtn, margin:"0 auto 8px", color:sync.color }}>
          <span style={{ display:"flex", animation:syncing ? "spin 1s linear infinite" : "none" }}><NavIcon name="sync"/></span>
        </button>
      )}

      <nav aria-label={t.mainMenu} style={{ display:"flex", flexDirection:"column", gap:"2px" }}>
        {navItems.map(({ id, label, target, children }) => {
          if (children) {
            const kidOn = children.some((c) => c.id === activeTab);
            const on = activeTab === target || kidOn;
            if (isMobile) {
              return (
                <div key={id}>
                  <div style={{ display:"flex", alignItems:"center", gap:"4px" }}>
                    <button type="button" onClick={() => go(target)} aria-current={activeTab === target ? "page" : undefined} style={{ ...navLink(on), flex:1 }}><NavIcon name={id}/><span>{label}</span></button>
                    <button type="button" onClick={() => setMobileKidsOpen((v) => !v)} aria-expanded={mobileKidsOpen} aria-label={fillTemplate(t.pagesIn, { name: label })} style={{ ...iconBtn, width:"44px", height:"44px", fontSize:"14px" }}>{mobileKidsOpen ? "▴" : "▾"}</button>
                  </div>
                  {mobileKidsOpen && (
                    <div style={{ display:"flex", flexDirection:"column", gap:"2px", paddingInlineStart:"28px", margin:"2px 0 4px" }}>
                      {children.map((k) => <button key={k.id} type="button" onClick={() => go(k.id)} aria-current={activeTab === k.id ? "page" : undefined} style={{ ...navLink(activeTab === k.id), minHeight:"40px", fontSize:"13px" }}>{k.label}</button>)}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div key={id} ref={planningItemRef} style={{ position:"relative" }}
                onMouseEnter={() => setPlanningHover(true)} onMouseLeave={() => setPlanningHover(false)}
                onFocus={() => { if (!skipPlanningReopenRef.current) setPlanningHover(true); }}
                onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !planningMenuRef.current?.contains(e.relatedTarget)) setPlanningHover(false); }}
                onKeyDown={onPlanningKeyDown}>
                <button type="button" onClick={() => go(target)} aria-current={activeTab === target ? "page" : undefined} aria-haspopup="true" aria-expanded={planningHover} aria-label={label} style={navLink(on)}>
                  <NavIcon name={id}/>{expanded && <><span style={{ flex:1 }}>{label}</span><span aria-hidden="true" style={{ fontSize:"13px", color:"#94a3b8" }}>{isRTL ? "‹" : "›"}</span></>}
                </button>
                {planningHover && planningRect && createPortal(
                  <div ref={planningMenuRef} dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font }}>
                    {/* An invisible bridge over the 8px gap, so the mouse can reach the menu. */}
                    <div style={{ position:"fixed", top:`${planningRect.top}px`, ...(isRTL ? { right:`${document.documentElement.clientWidth - planningRect.left}px` } : { left:`${planningRect.right}px` }), width:"14px", height:`${Math.max(planningRect.height, 44)}px`, zIndex:299 }}/>
                    <div role="menu" style={{ position:"fixed", top:`${planningRect.top}px`, ...(isRTL ? { right:`${document.documentElement.clientWidth - planningRect.left + 8}px` } : { left:`${planningRect.right + 8}px` }), minWidth:"200px", padding:"8px", borderRadius:"10px", background:"#0f172a", border:"1px solid #334155", boxShadow:"0 8px 24px rgba(0,0,0,.35)", zIndex:300, display:"flex", flexDirection:"column", gap:"2px" }}>
                      {collapsed && <div style={{ padding:"4px 10px 6px", fontSize:"12px", fontWeight:700, color:"#94a3b8" }}>{label}</div>}
                      {children.map((k) => <button key={k.id} type="button" role="menuitem" onClick={() => go(k.id)} aria-current={activeTab === k.id ? "page" : undefined} style={{ ...navLink(activeTab === k.id), justifyContent:"flex-start", fontSize:"13px", whiteSpace:"nowrap" }}>{k.label}</button>)}
                    </div>
                  </div>,
                  document.body
                )}
              </div>
            );
          }
          const on = activeTab === id;
          return (
            <button key={id} type="button" onClick={() => go(id)} aria-current={on ? "page" : undefined} aria-label={label} data-app-tooltip={collapsed ? label : undefined} style={navLink(on)}>
              <NavIcon name={id}/>{expanded && <span>{label}</span>}
            </button>
          );
        })}
      </nav>

      <div style={{ marginTop:"auto", paddingTop:"12px", borderTop:"1px solid #1e293b", display:"flex", flexDirection:"column", gap:"10px" }}>
        {expanded ? (
          <>
            <div>
              <div style={smallLabel}>{t.language}</div>
              <div style={segWrap}>
                <button type="button" onClick={() => setLang("ar")} aria-pressed={lang === "ar"} lang="ar" style={{ ...seg(lang === "ar"), fontFamily:T.fontAr }}>العربية</button>
                <button type="button" onClick={() => setLang("en")} aria-pressed={lang === "en"} lang="en" style={{ ...seg(lang === "en"), fontFamily:T.fontSans }}>English</button>
              </div>
            </div>
            <div>
              <div style={smallLabel}>{t.themeLabel}</div>
              <div style={segWrap}>
                <button type="button" onClick={() => setTheme("light")} aria-pressed={theme !== "dark"} style={seg(theme !== "dark")}>{t.themeLight}</button>
                <button type="button" onClick={() => setTheme("dark")} aria-pressed={theme === "dark"} style={seg(theme === "dark")}>{t.themeDark}</button>
              </div>
            </div>
            <div>
              <div style={smallLabel}>{t.amountsLabel}</div>
              <button type="button" onClick={toggleHideAmounts} aria-pressed={hideAmounts} aria-label={amountsLabel}
                style={{ ...segWrap, width:"100%", minHeight:"34px", alignItems:"center", gap:"8px", padding:"0 10px", border:"none", cursor:"pointer", color:hideAmounts ? "#fff" : "#cbd5e1", background:hideAmounts ? "rgba(255,255,255,.16)" : segWrap.background, fontSize:"12px", fontWeight:600, fontFamily:"inherit" }}>
                {hideAmounts ? <EyeOff size={16}/> : <Eye size={16}/>}<span>{amountsLabel}</span>
              </button>
            </div>
            <label style={{ display:"flex", flexDirection:"column", gap:"4px", fontSize:"11px", color:"#94a3b8" }}>{t.country}
              <select value={selectedCountry?.name || ""} onChange={(e) => setSelectedCountry(e.target.value)} style={{ height:"34px", padding:"0 8px", borderRadius:"8px", border:"1px solid #1e293b", background:"#1e293b", color:"#f1f5f9", fontFamily:"inherit", fontSize:"13px", colorScheme:"dark" }}>
                {countries.map((country) => <option key={country} value={country}>{country}</option>)}
              </select>
            </label>
            <div style={{ display:"flex", alignItems:"center", gap:"10px", paddingTop:"4px", minWidth:0 }}>
              <span style={{ width:"32px", height:"32px", borderRadius:"999px", background:"#334155", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", fontSize:"13px", fontWeight:700, flex:"none", overflow:"hidden" }}>
                {user?.picture ? <img src={user.picture} alt="" style={{ width:"100%", height:"100%", objectFit:"cover" }}/> : initial}
              </span>
              <span style={{ minWidth:0 }}>
                <span style={{ display:"block", fontSize:"13px", fontWeight:600, color:"#f1f5f9", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{user?.name}</span>
                <span style={{ display:"block", fontSize:"11px", color:"#94a3b8", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} dir="ltr">{user?.email}</span>
              </span>
            </div>
            <button type="button" onClick={signOut} style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:"8px", height:"36px", borderRadius:"10px", border:"1px solid rgba(251,113,133,.35)", background:"rgba(251,113,133,.08)", color:"#fda4af", fontSize:"13px", fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>
              <NavIcon name="signOut" size={16}/>{t.signOut}
            </button>
          </>
        ) : (
          <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:"4px" }}>
            <button type="button" onClick={() => setLang(lang === "en" ? "ar" : "en")} aria-label={t.language} data-app-tooltip={t.language} style={iconBtn}><NavIcon name="globe"/></button>
            <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={t.themeLabel} data-app-tooltip={`${t.themeLabel}: ${theme === "dark" ? t.themeDark : t.themeLight}`} style={iconBtn}><NavIcon name="theme"/></button>
            <button type="button" onClick={toggleHideAmounts} aria-pressed={hideAmounts} aria-label={amountsLabel} data-app-tooltip={amountsLabel} style={iconBtn}>{hideAmounts ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
            <span role="img" tabIndex={0} aria-label={`${t.country}: ${selectedCountry?.name || "—"}`} data-app-tooltip={`${t.country}: ${selectedCountry?.name || "—"}`} style={{ ...iconBtn, cursor:"default" }}><NavIcon name="exchange"/></span>
            <span role="img" tabIndex={0} aria-label={user?.name || user?.email || ""} data-app-tooltip={user?.name || user?.email || ""} style={{ width:"32px", height:"32px", borderRadius:"999px", background:"#334155", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", fontSize:"13px", fontWeight:700, overflow:"hidden" }}>
              {user?.picture ? <img src={user.picture} alt="" style={{ width:"100%", height:"100%", objectFit:"cover" }}/> : initial}
            </span>
            <button type="button" onClick={signOut} aria-label={t.signOut} data-app-tooltip={t.signOut} style={{ ...iconBtn, color:"#fda4af" }}><NavIcon name="signOut"/></button>
          </div>
        )}
      </div>
    </>
  );

  const shell = { background:"#0f172a", color:"#e2e8f0", padding:"14px 12px", boxSizing:"border-box", display:"flex", flexDirection:"column", gap:"2px", fontFamily:font };

  if (isMobile) {
    if (!mobileOpen) return null;
    return (
      <div dir={isRTL ? "rtl" : "ltr"} style={{ position:"fixed", inset:0, zIndex:200, display:"flex", alignItems:"stretch" }}
        onKeyDown={(e) => { if (e.key === "Escape") setMobileOpen(false); }}>
        <aside className="side" style={{ ...shell, width:"296px", maxWidth:"85vw", height:"100%", overflowY:"auto", flex:"none" }}>
          {content}
        </aside>
        <button type="button" aria-label={t.closeMenu} onClick={() => setMobileOpen(false)} style={{ flex:1, alignSelf:"stretch", border:"none", background:"rgba(2,6,23,.55)", cursor:"pointer" }}/>
      </div>
    );
  }

  return (
    <aside dir={isRTL ? "rtl" : "ltr"} className={`side${collapsed ? " is-collapsed" : ""}`} style={{
      ...shell,
      position:"fixed",
      [isRTL ? "right" : "left"]:0,
      top:0,
      width:expanded ? "220px" : "72px",
      height:"100vh",
      overflowY:collapsed ? "visible" : "auto",
      zIndex:120,
      transition:"width 0.2s ease",
    }}>
      {content}
    </aside>
  );
}

// CR-26: the mobile header (dark, like the sidebar): menu, page title, theme switch.
function MobileHeader({ title, onOpenMenu }) {
  const { t, theme, setTheme, hideAmounts, toggleHideAmounts } = useApp();
  const amountsLabel = hideAmounts ? t.showAmounts : t.hideAmounts;
  const btn = { width:"44px", height:"44px", border:"none", background:"transparent", color:"#fff", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", padding:0 };
  return (
    <header style={{ position:"sticky", top:"-16px", zIndex:60, margin:"-16px -16px 16px", background:"#0f172a", color:"#fff", padding:"6px 8px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px" }}>
      <button type="button" onClick={onOpenMenu} aria-label={t.openMenu} style={btn}><NavIcon name="menu" size={22}/></button>
      <span style={{ fontSize:"18px", fontWeight:700, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", minWidth:0 }}>{title}</span>
      <span style={{ display:"flex", alignItems:"center", flex:"none" }}>
        <button type="button" onClick={toggleHideAmounts} aria-pressed={hideAmounts} aria-label={amountsLabel} data-icon-tooltip={amountsLabel} style={btn}>{hideAmounts ? <EyeOff size={20}/> : <Eye size={20}/>}</button>
        <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={t.switchTheme} style={btn}><NavIcon name="theme" size={20}/></button>
      </span>
    </header>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// DATA HELPERS (pure functions, no hooks)
// ═══════════════════════════════════════════════════════════════════════════════
const visible = (arr) => (arr||[]).filter(i=>!i.is_hidden);
const inv_of_portfolio = (db, pid) => visible(db.investments).filter(i=>i.portfolioId===pid);
const tx_of_investment = (db, iid) => visible(db.transactions).filter(t=>t.investmentId===iid);
const tx_of_portfolio  = (db, pid) => visible(db.transactions).filter(t=>t.portfolioId===pid);
const curVal = (inv, db) => (parseFloat(inv.quantity)||0) * effectiveCurrentPrice(db, inv);
const costBasis = (inv) => (parseFloat(inv.quantity)||0)*(parseFloat(inv.purchasePrice)||0);
const roi = (inv, db) => { const c=costBasis(inv); return c>0?((curVal(inv, db)-c)/c)*100:0; };

const computePlanPrice = (purchasePrice, mode, rawValue, direction = "down") => {
  const price = Number(purchasePrice) || 0;
  const value = Number(rawValue) || 0;
  if (!Number.isFinite(price) || !Number.isFinite(value)) return 0;
  if (mode === "percentage") {
    return direction === "up" ? price + (price * value) / 100 : price - (price * value) / 100;
  }
  if (mode === "amount") return direction === "up" ? price + value : price - value;
  return value;
};
const normalizeTradingPlan = (plan = {}, purchasePrice = 0) => {
  const supportFrom = { mode:plan?.supportFrom?.mode || "fixed", value:String(plan?.supportFrom?.value ?? "") };
  const supportTo = { mode:plan?.supportTo?.mode || "fixed", value:String(plan?.supportTo?.value ?? "") };
  const stopLoss = { mode:plan?.stopLoss?.mode || "fixed", value:String(plan?.stopLoss?.value ?? "") };
  const resistanceFrom = { mode:plan?.resistanceFrom?.mode || "fixed", value:String(plan?.resistanceFrom?.value ?? "") };
  const resistanceTo = { mode:plan?.resistanceTo?.mode || "fixed", value:String(plan?.resistanceTo?.value ?? "") };
  const dcaLevels = Array.isArray(plan?.dcaLevels) && plan.dcaLevels.length ? plan.dcaLevels : [{ mode:"fixed", value:"", allocation:"", notes:"" }];
  const takeProfitTargets = Array.isArray(plan?.takeProfitTargets) && plan.takeProfitTargets.length ? plan.takeProfitTargets : [{ mode:"fixed", value:"", allocation:"", notes:"" }];
  return {
    supportFrom,
    supportTo,
    stopLoss,
    resistanceFrom,
    resistanceTo,
    // CR-31: a row keeps its own extra fields (sizeUnit, input, pct), so Planning reads its size unit.
    dcaLevels: dcaLevels.map((row) => ({ ...(row || {}), mode:row?.mode || "fixed", value:String(row?.value ?? ""), allocation:String(row?.allocation ?? ""), shares:String(row?.shares ?? ""), executed:Boolean(row?.executed), notes:row?.notes || "" })),
    takeProfitTargets: takeProfitTargets.map((row) => ({ ...(row || {}), mode:row?.mode || "fixed", value:String(row?.value ?? ""), allocation:String(row?.allocation ?? ""), shares:String(row?.shares ?? ""), executed:Boolean(row?.executed), notes:row?.notes || "" })),
    notes: plan?.notes || "",
    purchasePrice: Number(purchasePrice) || 0,
  };
};
const hasTransactionDateValue = (value) => String(value || "").trim().length > 0;
// CR-21: the profit transaction made by a sale is locked: no status action, no edit or
// delete on its own (it changes and goes with the sale).
const isSaleProfitTransaction = (tx) => Boolean(tx?.tradeId);
const getTransactionActionAvailability = (tx) => {
  const hasDepositedDate = hasTransactionDateValue(tx?.depositedAt || tx?.deposited_at);
  const hasCollectedDate = hasTransactionDateValue(tx?.collectedAt || tx?.collected_at);
  // CR-03 (BA): a cancelled transaction (any spelling, with or without dates) offers no
  // Mark-as actions; it comes back only through Edit, by changing its status.
  if (isSaleProfitTransaction(tx) || isCancelledTransaction(tx)) {
    return { hasDepositedDate, hasCollectedDate, canMarkDeposited:false, canMarkCollected:false, actionsComplete:true };
  }
  // CR-03 (merge rule): the status counts by what it means, whatever its spelling, so a
  // row stored as "مودع" with no deposit date is treated as Deposited.
  const statusKey = coreStatusKey(tx?.status);
  const deposited = hasDepositedDate || statusKey === "deposited";
  const collected = hasCollectedDate || statusKey === "collected";
  return {
    hasDepositedDate,
    hasCollectedDate,
    canMarkDeposited: !deposited && !collected,
    canMarkCollected: !collected,
    actionsComplete: collected,
  };
};
// CR-04: "Mark as Scheduled" is only for a deposited transaction that isn't collected yet.
const canMarkTransactionScheduled = (tx) => {
  const { hasDepositedDate, hasCollectedDate } = getTransactionActionAvailability(tx);
  if (isSaleProfitTransaction(tx) || isCancelledTransaction(tx)) return false;
  const statusKey = coreStatusKey(tx?.status);
  const collected = hasCollectedDate || statusKey === "collected";
  const deposited = hasDepositedDate || statusKey === "deposited";
  return deposited && !collected;
};
// CR-03 AC3: a collection date the system fills in is never before the deposit date,
// so with a later deposit date the collection takes that date instead of today.
const collectedDateAfterDeposit = (date, depositedAt) => {
  const deposit = String(depositedAt || "").slice(0, 10);
  return deposit && deposit > date ? deposit : date;
};
const buildCollectedTransactionPatch = (tx, date) => {
  const collectedOn = collectedDateAfterDeposit(date, tx?.depositedAt || tx?.deposited_at);
  const patch = { status:"Collected", collected_at:collectedOn, collectedAt:collectedOn, ...keepShownDueDate(tx) };
  if (!getTransactionActionAvailability(tx).hasDepositedDate) {
    patch.deposited_at = date;
    patch.depositedAt = date;
  }
  return patch;
};
// CR-03: "recorded" is no longer a status, so the word "record" no longer means collected.
const isCollectedTransaction = (tx) => {
  const status = String(tx?.status || "").toLowerCase();
  return status.includes("collect") || Boolean(tx?.collectedAt || tx?.collected_at);
};
const isDepositedTransaction = (tx) => {
  const status = String(tx?.status || "").toLowerCase();
  return status.includes("deposit") || status.includes("مودع") || Boolean(tx?.depositedAt || tx?.deposited_at);
};
const isScheduledTransaction = (tx) => {
  const status = String(tx?.status || "").toLowerCase();
  return status.includes("schedule") || status.includes("مجدول");
};
const txIncome = (txs) => txs.filter(t=>t.type==="income").reduce((s,t)=>s+(parseFloat(t.amount)||0),0);
const txExpense = (txs) => txs.filter(t=>t.type==="expense").reduce((s,t)=>s+(parseFloat(t.amount)||0),0);
const baseCurrencyCode = (db) => db?.settings?.baseCurrency || "USD";
const countryBaseCurrencyCode = (db, countryName) => {
  if (!countryName) return baseCurrencyCode(db);
  const mapped = db?.settings?.countryBaseCurrencies?.[countryName];
  return mapped || baseCurrencyCode(db);
};
const currencyRateFromUSD = (db, currency="USD") => {
  const parsed = Number(db?.settings?.currencyRates?.[currency]);
  if (!Number.isFinite(parsed) || parsed <= 0) return currency === "USD" ? 1 : 0;
  return parsed;
};
const convertCurrency = (db, amount, sourceCurrency="USD", targetCurrency="USD") => {
  const safeAmount = Number(amount) || 0;
  if (sourceCurrency === targetCurrency) return safeAmount;
  const sourceRate = currencyRateFromUSD(db, sourceCurrency);
  const targetRate = currencyRateFromUSD(db, targetCurrency);
  if (!sourceRate || !targetRate) return 0;
  const amountInUsd = safeAmount / sourceRate;
  return amountInUsd * targetRate;
};
const toBaseAmount = (db, amount, sourceCurrency="USD", targetCurrency=baseCurrencyCode(db)) => convertCurrency(db, amount, sourceCurrency, targetCurrency);
// ─── CR-19: currency symbols — every amount goes through fmtMoney ───────────────
// Same symbol in Arabic and English. SAR and EGP are drawn as SVG icons (most fonts
// don't have them yet); any other currency shows its code.
// EGP: Naskh "ج" whose dot is a step pyramid, with two bars on its left. Drawn as fixed
// shapes (no font) from the approved draft; a designer can refine the final strokes.
function EgpSymbolIcon() {
  return (
    <svg viewBox="0 0 200 200" fill="currentColor" role="img" aria-label="EGP" focusable="false"
      style={{ display:"inline-block", width:"0.95em", height:"0.95em", verticalAlign:"-0.12em" }}>
      <path d="M188 42 L184 58 C160 66 132 72 106 72 C86 86 80 114 86 138 C96 168 138 176 186 160 L188 175 C130 196 74 184 62 146 C52 112 60 88 80 70 L66 64 C110 58 150 54 188 42 Z"/>
      <path d="M110 96 h16 v10 h8 v10 h8 v10 h8 v10 h-64 v-10 h8 v-10 h8 v-10 h8 Z"/>
      <rect x="8" y="104" width="44" height="10" rx="5"/>
      <rect x="8" y="126" width="44" height="10" rx="5"/>
    </svg>
  );
}
// SAR: the official Saudi riyal symbol, the two paths of SAMA's own SVG unchanged
// (sama.gov.sa → Currency → Saudi riyal symbol Guidelines → "Symbol in (SVG) Format",
// Saudi_Riyal_Symbol-2.svg). Only the fill follows the text colour.
function SarSymbolIcon() {
  return (
    <svg viewBox="0 0 1124.14 1256.39" fill="currentColor" role="img" aria-label="SAR" focusable="false"
      style={{ display:"inline-block", width:"0.72em", height:"0.8em", verticalAlign:"-0.06em" }}>
      <path d="M699.62,1113.02h0c-20.06,44.48-33.32,92.75-38.4,143.37l424.51-90.24c20.06-44.47,33.31-92.75,38.4-143.37l-424.51,90.24Z"/>
      <path d="M1085.73,895.8c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.33v-135.2l292.27-62.11c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.27V66.13c-50.67,28.45-95.67,66.32-132.25,110.99v403.35l-132.25,28.11V0c-50.67,28.44-95.67,66.32-132.25,110.99v525.69l-295.91,62.88c-20.06,44.47-33.33,92.75-38.42,143.37l334.33-71.05v170.26l-358.3,76.14c-20.06,44.47-33.32,92.75-38.4,143.37l375.04-79.7c30.53-6.35,56.77-24.4,73.83-49.24l68.78-101.97v-.02c7.14-10.55,11.3-23.27,11.3-36.97v-149.98l132.25-28.11v270.4l424.53-90.28Z"/>
    </svg>
  );
}
const CURRENCY_ICONS = { EGP: EgpSymbolIcon, SAR: SarSymbolIcon };
// SAR has no text symbol on purpose: U+FDFC is the Iranian rial sign, so text-only
// places show the code "SAR" (BA decision).
const CURRENCY_TEXT_SYMBOLS = { USD:"$", EUR:"€", GBP:"£", AED:"د.إ" };
// Text-only places (tooltips, chart labels, option lists) can't hold an icon: they get
// the text symbol, or the code for a currency drawn as an icon.
const currencySymbol = (currency="USD") => CURRENCY_TEXT_SYMBOLS[currency] || currency;
const formatMoneyNumber = (v, decimals) => Math.abs(Number(v) || 0).toLocaleString("en-US", { minimumFractionDigits:decimals, maximumFractionDigits:decimals });
// CR-26: the minus sign shown before a negative number (U+2212, not a hyphen).
const MINUS = "\u2212";
// CR-26: percent text, 2 decimals, "+" on request, U+2212 for negatives. Wrapped in
// Unicode isolates so it never flips inside Arabic text (also in tooltips and titles).
const fmtPct = (v, { signed = false, decimals = 2 } = {}) => {
  const n = Number(v) || 0;
  const rounded = Math.abs(n).toFixed(decimals);
  const isZero = Number(rounded) === 0;
  const sign = isZero ? "" : (n < 0 ? MINUS : (signed ? "+" : ""));
  return `\u2066${sign}${Number(rounded).toLocaleString("en-US", { minimumFractionDigits:decimals, maximumFractionDigits:decimals })}%\u2069`;
};
// CR-26 (BA): a unit price shows at least 2 decimals and up to 4 when the stored value has more.
const priceDecimals = (v) => {
  const s = String(v ?? "");
  const frac = s.includes(".") ? s.split(".")[1].replace(/0+$/, "").length : 0;
  return Math.min(4, Math.max(2, frac));
};
const fmtMoneyText = (v, { currency="USD", decimals=2 } = {}) => {
  const n = Number(v) || 0;
  const symbol = currencySymbol(currency);
  const gap = symbol.length > 1 ? "\u00A0" : "";
  return `${n < 0 && formatMoneyNumber(n, decimals) !== formatMoneyNumber(0, decimals) ? MINUS : ""}${symbol}${gap}${formatMoneyNumber(n, decimals)}`;
};
// The one display function: symbol and number together, never split over two lines,
// kept left-to-right inside Arabic text, same colour and size as the number.
// `sign` ("+" / "-") puts an explicit sign inside the amount, so it stays on the right side in Arabic.
// CR-25 / CR-30 part 2: the eye icon (now app-wide). Inside this provider every <Money> shows the
// same fixed "****" (no currency mark), so the length never hints at the size of the amount.
// Add/Edit forms reset it to false, so typed values and in-form sums stay visible.
const MONEY_MASK = "****";
const MoneyMaskContext = createContext(false);
// The key keeps its old name, so a choice made on the Dashboard before CR-30 carries over app-wide.
const HIDE_AMOUNTS_KEY = "investaty_dashboard_hide_amounts_v1";
// Text that is money, a unit price or a quantity, shown as "****" while amounts are hidden.
const useMaskText = () => {
  const masked = useContext(MoneyMaskContext);
  return useCallback((text) => (masked ? MONEY_MASK : text), [masked]);
};
// Saved on this browser per account: { [accountKey]: true } while amounts are hidden.
const readHiddenAmounts = (accountKey) => {
  if (!accountKey) return false;
  try { return Boolean(JSON.parse(localStorage.getItem(HIDE_AMOUNTS_KEY) || "{}")?.[accountKey]); } catch { return false; }
};
const saveHiddenAmounts = (accountKey, hidden) => {
  if (!accountKey) return;
  try {
    const map = JSON.parse(localStorage.getItem(HIDE_AMOUNTS_KEY) || "{}") || {};
    if (hidden) map[accountKey] = true;
    else delete map[accountKey];
    localStorage.setItem(HIDE_AMOUNTS_KEY, JSON.stringify(map));
  } catch { /* storage unavailable: the choice lasts until the page closes */ }
};

// CR-26: light/dark theme, saved on this browser per account: { [accountKey]: "dark" }.
const THEME_KEY = "investaty_theme_v1";
const readTheme = (accountKey) => {
  if (!accountKey) return "light";
  try { return JSON.parse(localStorage.getItem(THEME_KEY) || "{}")?.[accountKey] === "dark" ? "dark" : "light"; } catch { return "light"; }
};
const saveTheme = (accountKey, theme) => {
  if (!accountKey) return;
  try {
    const map = JSON.parse(localStorage.getItem(THEME_KEY) || "{}") || {};
    if (theme === "dark") map[accountKey] = "dark";
    else delete map[accountKey];
    localStorage.setItem(THEME_KEY, JSON.stringify(map));
  } catch { /* storage unavailable: the choice lasts until the page closes */ }
};

function Money({ value, currency = "USD", decimals = 2, sign }) {
  const masked = useContext(MoneyMaskContext);
  if (masked) return <span dir="ltr" style={{ unicodeBidi:"isolate", whiteSpace:"nowrap" }}>{MONEY_MASK}</span>;
  const n = Number(value) || 0;
  const Icon = CURRENCY_ICONS[currency];
  const symbol = Icon ? <Icon/> : currencySymbol(currency);
  const gap = Icon || currencySymbol(currency).length > 1 ? "\u2009" : "";
  // CR-26: "-" from callers and negative values both show as U+2212; a value that rounds to
  // zero shows no sign.
  const roundsToZero = formatMoneyNumber(n, decimals) === formatMoneyNumber(0, decimals);
  const signText = sign === "-" ? MINUS : (sign ?? (n < 0 && !roundsToZero ? MINUS : ""));
  return (
    <span dir="ltr" style={{ unicodeBidi:"isolate", whiteSpace:"nowrap", fontVariantNumeric:"tabular-nums" }}>
      {signText}{symbol}{gap}{formatMoneyNumber(n, decimals)}
    </span>
  );
}
const fmtMoney = (v, { compact=false, currency="USD", decimals=2, sign } = {}) => <Money value={v} currency={currency} decimals={decimals} sign={sign}/>;
// The currency mark alone (icon, or text symbol/code), e.g. on a value/percent toggle.
function CurrencyMark({ currency = "USD" }) {
  const Icon = CURRENCY_ICONS[currency];
  return Icon ? <Icon/> : <span dir="ltr">{currencySymbol(currency)}</span>;
}
// CR-27 part 2: a plain "YYYY-MM-DD" is that calendar day in the user's own time zone
// (new Date("2026-12-01") would be UTC midnight, the day before west of UTC).
const toDateOnly = (value) => {
  if (!value) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  const parsed = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  parsed.setHours(0, 0, 0, 0);
  return parsed;
};

const getTransactionExecutionDate = (tx) => shownDueDate(tx) || tx?.created_at;
// CR-34: the date the due status, the timeline and "Mark as" go by. In an old scheduled
// transaction with no due date its old date stands for it; a deposited or collected one with
// no due date has none (its old date was never a due date), nor has the profit of a sale.
const dueDateForStatus = (tx) => storedDueDate(tx)
  || (!tx?.tradeId && isScheduledTransaction(tx) && !isCancelledTransaction(tx) && !isTransactionDone(tx) ? tx?.date || "" : "");
// "Mark as Deposited / Collected" keeps that shown date as the due date, so the row does not
// lose its due status.
const keepShownDueDate = (tx) => {
  const due = dueDateForStatus(tx);
  return due && !storedDueDate(tx) ? { dueDate:due, due_date:due } : {};
};
const transactionRemainingDays = (tx) => {
  const due = toDateOnly(getTransactionExecutionDate(tx));
  if (!due) return Number.POSITIVE_INFINITY;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((due - today) / 86400000);
};
const isTransactionDone = (tx) => !isCancelledTransaction(tx) && (isDepositedTransaction(tx) || isCollectedTransaction(tx));
const isLateRemainingTransaction = (tx) => !isCancelledTransaction(tx) && !isTransactionDone(tx) && transactionRemainingDays(tx) < 0;
const isSamePriceValue = (left, right) => {
  const leftNum = Number(left);
  const rightNum = Number(right);
  if (Number.isFinite(leftNum) && Number.isFinite(rightNum)) return leftNum === rightNum;
  return String(left ?? "").trim() === String(right ?? "").trim();
};
// CR-07: a scheduled transaction more than this many days past its due date is Defaulted.
const DEFAULTED_AFTER_DAYS = 180; // CR-32 (the Prince), was 90 in CR-07
// The smart status of an income/expense transaction (CR-07). Top level so the
// Transactions page and the transaction window (CR-25) use the same rule.
const transactionSmartStatus = (tx) => {
  // A cancelled transaction has no smart status (not early/late/overdue), whatever its dates.
  if (isCancelledTransaction(tx)) return null;
  const due = toDateOnly(dueDateForStatus(tx));
  if (!due) return null;
  const isCompleted = isDepositedTransaction(tx) || isCollectedTransaction(tx);
  const depositedDate = toDateOnly(tx?.depositedAt || tx?.deposited_at);
  if (isCompleted) {
    const completionDate = depositedDate || toDateOnly(tx?.collectedAt || tx?.collected_at);
    if (!completionDate) return null;
    if (completionDate < due) return "early";
    if (completionDate > due) return "late";
    return "onTime";
  }
  if (!isScheduledTransaction(tx)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (today <= due) return "upcoming";
  // CR-07, CR-32: 1–180 days past due = Overdue, from day 181 = Defaulted.
  // Math.round keeps the day count right across daylight-saving changes.
  const daysPastDue = Math.round((today - due) / 86400000);
  return daysPastDue > DEFAULTED_AFTER_DAYS ? "defaulted" : "overdue";
};
const smartStatusOptionsFor = (t) => [
  { value:"upcoming", label:t.smartStatusUpcoming },
  { value:"overdue", label:t.smartStatusOverdue },
  { value:"defaulted", label:t.smartStatusDefaulted },
  { value:"late", label:t.smartStatusLate },
  { value:"early", label:t.smartStatusEarly },
  { value:"onTime", label:t.smartStatusOnTime },
];
const smartStatusText = (status, t) => smartStatusOptionsFor(t).find((item) => item.value === status)?.label || "—";
// CR-32 part 3 (the Prince's pick): no colour repeats inside one column, except the payments
// (early, on time, late): one green, told apart by their icons. The same colour and icon
// everywhere: the table, the phone cards, the filters, the details window, the cash flow.
// The colours are CSS variables (index.html), so they follow the light / dark theme.
const NEAR_DUE_DAYS = 7;
const STATUS_LOOKS = {
  scheduled: { color:"var(--st-sched)", border:"1px dashed var(--st-sched-bd)", icon:"scheduled" },
  deposited: { color:"var(--pos)", bg:"var(--pos-bg)", icon:"deposited" },
  collected: { color:"var(--st-coll)", bg:"var(--pos)", icon:"collected", text:"var(--pos)" },
  cancelled: { color:"var(--st-cx)", bg:"var(--st-cx-bg)", border:"1px solid var(--st-cx-bd)", strike:true, text:T.textInk2 },
  upcoming:  { color:T.info, bg:T.infoBg },
  near:      { color:"var(--warn)", bg:"var(--warn-bg)" },
  early:     { color:"var(--st-pay)", bg:"var(--st-pay-bg)", icon:"early" },
  onTime:    { color:"var(--st-pay)", bg:"var(--st-pay-bg)", icon:"onTime" },
  late:      { color:"var(--st-pay)", bg:"var(--st-pay-bg)", icon:"late" },
  overdue:   { color:"var(--st-over)", bg:"var(--st-over-bg)" },
  defaulted: { color:"var(--st-def)", bg:"var(--st-def-bg)", bold:true },
};
const STATUS_ICONS = {
  scheduled: <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6"/>,
  deposited: <><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6"/><path d="M6 1.4a4.6 4.6 0 0 1 0 9.2z" fill="currentColor"/></>,
  collected: <><circle cx="6" cy="6" r="5.4" fill="currentColor"/><path d="M3.6 6.1l1.6 1.6 3.2-3.3" fill="none" stroke="var(--chip-bg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></>,
  early: <path d="M7 .6L2.3 7h3.2l-.9 4.4L9.7 5H6.5z" fill="currentColor"/>,
  onTime: <><rect x="1.4" y="2.2" width="9.2" height="8.6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3"/><path d="M1.4 4.9h9.2M4 1v2.2M8 1v2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/><path d="M4.1 7.7l1.3 1.2 2.5-2.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></>,
  late: <><path d="M2.8 1.2h6.4M2.8 10.8h6.4M3.6 1.2C3.6 4 6 4.6 6 6S3.6 8 3.6 10.8M8.4 1.2C8.4 4 6 4.6 6 6s2.4 2 2.4 4.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/><path d="M4.3 10.4c.4-1.4 1.1-1.9 1.7-2.3.6.4 1.3.9 1.7 2.3z" fill="currentColor"/></>,
};
function StatusIcon({ name }) {
  if (!STATUS_ICONS[name]) return null;
  return <svg width="13" height="13" viewBox="0 0 12 12" aria-hidden="true" style={{ flex:"none" }}>{STATUS_ICONS[name]}</svg>;
}
// st: { label, kind } with a kind from STATUS_LOOKS, or { label, color, bg } for a status the
// user added in Settings. Other props (a tooltip, tabIndex, …) go to the chip itself.
function StatusChip({ st, style, ...rest }) {
  const look = STATUS_LOOKS[st.kind] || st;
  return (
    <span {...rest} style={{ display:"inline-flex", alignItems:"center", gap:"5px", minHeight:"24px", boxSizing:"border-box", padding:"2px 9px", borderRadius:"6px", border:look.border || "1px solid transparent",
      fontSize:"12px", fontWeight:look.bold ? 800 : 600, whiteSpace:"nowrap", color:look.color, background:look.bg || "transparent", textDecoration:look.strike ? "line-through" : "none", "--chip-bg":look.bg || "var(--surface)", ...style }}>
      <StatusIcon name={look.icon}/>{st.label}
    </span>
  );
}
// CR-28 item 9 (changes CR-26 ثانيًا item 1): the Status column shows the stored status
// only, with no days; the smart status (CR-07) is back in its own column after it.
const transactionStoredStatus = (tx, t) => {
  if (isCancelledTransaction(tx)) return { label:t.cancelled, kind:"cancelled" };
  if (isCollectedTransaction(tx)) return { label:t.collected, kind:"collected" };
  if (isDepositedTransaction(tx)) return { label:t.deposited, kind:"deposited" };
  if (isScheduledTransaction(tx)) return { label:t.scheduled, kind:"scheduled" };
  const color = statusColor(tx?.status);
  return { label:transactionStatusLabel(tx?.status, t) || "—", color, bg:tint(color, 12) };
};
// The smart status chip, with its days unless short: Upcoming · N days, Overdue · N days (1–180),
// Defaulted · N days (from 181). The payments have no days. No smart status (cancelled) = null.
const transactionSmartCell = (tx, t, short = false) => {
  const smart = transactionSmartStatus(tx);
  if (!smart) return null;
  const label = smartStatusText(smart, t);
  const due = toDateOnly(dueDateForStatus(tx));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = due ? Math.round((due - today) / 86400000) : 0;
  const kind = smart === "upcoming" && diff <= NEAR_DUE_DAYS ? "near" : smart;
  if (short || !["upcoming", "overdue", "defaulted"].includes(smart)) return { label, kind };
  return { label:`${label} · ${diff === 0 ? t.today : t.dayCount(Math.abs(diff))}`, kind };
};
// The days chip of the Dashboard's cash flow, in the same colours. It counts from the due
// date, or from the transaction date when there is none, as before. CR-32 (the Prince): the
// chip is short ("5 days" / "Overdue"), and its tooltip has the date, then the days late.
const cashFlowChip = (tx, t) => {
  const days = transactionRemainingDays(tx);
  if (!Number.isFinite(days)) return { label:"—", color:T.textMuted, bg:T.bgApp };
  if (days < 0) {
    const kind = transactionSmartStatus(tx) === "defaulted" ? "defaulted" : "overdue";
    return { label:kind === "defaulted" ? t.smartStatusDefaulted : t.smartStatusOverdue, kind };
  }
  return { label:days === 0 ? t.today : t.dayShort(days), kind:days <= NEAR_DUE_DAYS ? "near" : "upcoming" };
};
const cashFlowTip = (tx, t) => {
  const due = getTransactionExecutionDate(tx);
  if (!due) return undefined;
  const line = fillTemplate(t.txDueOn, { d:formatDateDisplay(due) });
  const days = transactionRemainingDays(tx);
  return days < 0 ? `${line}\n${cashFlowChip(tx, t).label} · ${t.dayCount(-days)}` : line;
};
// CR-26 item 6.4 (Prince approved; BA final list): the dates behind a status, only from the
// stored due / deposited / collected dates; an empty one is left out. Steps follow the fixed
// lifecycle order Due → Deposited → Collected into cash (or Cancelled), whatever the dates.
const transactionDateSteps = (tx, t) => {
  if (isCancelledTransaction(tx)) {
    const due = tx?.dueDate || tx?.due_date;
    return [...(due ? [{ key:"due", raw:due, text:fillTemplate(t.txDueOn, { d: formatDateDisplay(due) }) }] : []), { key:"cancelled", raw:null, text:t.txCancelledNote }];
  }
  const steps = [];
  const due = dueDateForStatus(tx);
  if (due) steps.push({ key:"due", raw:due, text:fillTemplate(t.txDueOn, { d: formatDateDisplay(due) }) });
  const done = isCollectedTransaction(tx) || isDepositedTransaction(tx);
  if (done) {
    const deposited = tx?.depositedAt || tx?.deposited_at;
    const collected = tx?.collectedAt || tx?.collected_at;
    if (deposited) steps.push({ key:"deposited", raw:deposited, text:fillTemplate(tx?.type === "expense" ? t.txDepositedOn : t.txDepositedCashOn, { d: formatDateDisplay(deposited) }) });
    if (collected && isCollectedTransaction(tx)) steps.push({ key:"collected", raw:collected, text:fillTemplate(tx?.type === "expense" ? t.txPaidOn : t.txCollectedOn, { d: formatDateDisplay(collected) }) });
    // BA: a Deposited row that can still be marked Collected shows that step as not reached.
    // A CR-21 sale-profit row ends at Deposited (no Mark as Collected), so nothing follows.
    if (!isCollectedTransaction(tx) && getTransactionActionAvailability(tx).canMarkCollected) {
      steps.push({ key:"next", raw:null, pending:true, text:tx?.type === "expense" ? t.txNotPaidYet : t.txNotCollectedYet });
    }
  } else if (isScheduledTransaction(tx)) {
    // A scheduled (also overdue / defaulted) row: deposit is the next step (BA final list).
    steps.push({ key:"next", raw:null, pending:true, text:tx?.type === "expense" ? t.txNotDepositedYet : t.txNotDepositedCashYet });
  }
  return steps;
};
const portfolioCurrency = (db, portfolioId) => (visible(db?.portfolios||[]).find(p=>p.id===portfolioId)?.currency || "USD");
const portfolioCurrentPrice = (db, portfolioId) => parseFloat(visible(db?.portfolios||[]).find(p=>p.id===portfolioId)?.current_price) || 0;
const effectiveCurrentPrice = (db, inv) => {
  if (!db || !inv) return parseFloat(inv?.currentPrice) || 0;
  if (inv?.inheritPrice) return portfolioCurrentPrice(db, inv?.portfolioId);
  return parseFloat(inv?.currentPrice) || 0;
};
const isActiveInvestment = (inv) => String(inv?.status || "Active").toLowerCase() === "active";

// A counted noun in the UI language. The forms are "one|other" (English) or
// "one|two|few|other" (Arabic: few is 3 to 10, other is 0 and 11 and up).
function countPhrase(forms, count) {
  const n = Number(count) || 0;
  const parts = String(forms || "{n}").split("|");
  let form;
  if (parts.length >= 4) {
    const mod = n % 100;
    form = n === 1 ? parts[0] : n === 2 ? parts[1] : mod >= 3 && mod <= 10 ? parts[2] : parts[3];
  } else {
    form = n === 1 ? parts[0] : (parts[1] ?? parts[0]);
  }
  return form.split("{n}").join(String(n));
}

// CR-14: the delete message says what will really be deleted, archived items and
// buy / sell records included (the cash account is counted with its portfolio, not apart).
function deleteConfirmMessage(db, t, collection, item) {
  const investments = db?.investments || [];
  const fill = (template, values) => Object.entries(values).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), String(template || ""));
  if (collection === "portfolios") {
    const invIds = new Set(investments.filter((inv) => inv.portfolioId === item.id).map((inv) => inv.id));
    const belongs = (x) => x.portfolioId === item.id || invIds.has(x.investmentId);
    return fill(t.deletePortfolioConfirm, {
      name: item.name || "—",
      investments: countPhrase(t.countInvestments, investments.filter((inv) => inv.portfolioId === item.id && !isCashInvestment(inv)).length),
      transactions: countPhrase(t.countTransactions, (db?.transactions || []).filter(belongs).length),
      trades: countPhrase(t.countTrades, (db?.trades || []).filter(belongs).length),
    });
  }
  return fill(t.deleteInvestmentConfirm, {
    name: item.name || "—",
    transactions: countPhrase(t.countTransactions, (db?.transactions || []).filter((x) => x.investmentId === item.id).length),
    trades: countPhrase(t.countTrades, (db?.trades || []).filter((x) => x.investmentId === item.id).length),
  });
}

// CR-05: income on the portfolio card leaves out cancelled transactions; the year of a
// transaction is the date of its status (same rule as the Dashboard expected-income card).
const isCancelledTransaction = (tx) => {
  const status = String(tx?.status || "").toLowerCase();
  return status.includes("cancel") || status.includes("ملغ");
};
// CR-03 (BA): which core status a stored status text means, whatever its spelling
// ("deposited", "Deposited", "مودع" …). Reads the status text only, never the dates.
// Returns "scheduled" | "deposited" | "collected" | "cancelled", or "" for a custom status.
const coreStatusKey = (status) => {
  const s = String(status || "").trim().toLowerCase();
  if (!s) return "";
  if (s.includes("cancel") || s.includes("ملغ")) return "cancelled";
  if (s.includes("collect") || s.includes("محصل") || s.includes("محصّل")) return "collected";
  if (s.includes("deposit") || s.includes("مودع")) return "deposited";
  if (s.includes("schedule") || s.includes("مجدول")) return "scheduled";
  return "";
};
// The label shown for a status: one name per core status in the UI language; a custom
// status shows as stored. The stored value is never changed.
const transactionStatusLabel = (status, t) => {
  const key = coreStatusKey(status);
  return key ? (t?.[key] || status) : String(status || "");
};
// CR-03 (BA general rule): the one list of status groups every screen uses (table,
// filter, Statistics headers, export). The four core statuses first, with their label
// in the UI language; then each custom status from Settings that doesn't mean a core one,
// once, as written. Any spelling of a core status merges into it.
const statusGroupKey = (status) => coreStatusKey(status) || `custom:${String(status || "").trim().toLowerCase()}`;
// CR-03 (BA): the value stored for a status. Any spelling of a core status ("مودع",
// "deposited") is stored as that core status as the Settings list spells it.
const canonicalStatusValue = (status, settingsList) => {
  const key = coreStatusKey(status);
  if (!key) return status;
  const core = CORE_TX_STATUSES.find((name) => coreStatusKey(name) === key) || status;
  return statusValueFor(settingsList, core);
};
// The form's Status list: core statuses (UI-language labels), then custom ones, merged.
const transactionStatusOptions = (settingsList, t) => transactionStatusGroups(settingsList, t).map((group) => ({
  value: group.custom ? group.label : canonicalStatusValue(CORE_TX_STATUSES.find((name) => coreStatusKey(name) === group.key), settingsList),
  label: group.label,
}));
const transactionStatusGroups = (settingsList, t) => {
  const groups = CORE_TX_STATUSES.map((core) => ({ key: coreStatusKey(core), label: transactionStatusLabel(core, t), custom: false }));
  (Array.isArray(settingsList) ? settingsList : []).forEach((status) => {
    if (!String(status || "").trim() || coreStatusKey(status)) return;
    const key = statusGroupKey(status);
    if (!groups.some((group) => group.key === key)) groups.push({ key, label: String(status).trim(), custom: true });
  });
  return groups;
};
const portfolioIncomeTransactions = (txs) => (txs || []).filter((tx) => tx.type === "income" && !isCancelledTransaction(tx));
// CR-34: the years counted by deposit date (Settings → Income Basis).
const depositYearsOf = (db) => normalizeDepositYears(db?.settings?.incomeDepositYears);

// CR-08 (with CR-21): the three returns of a portfolio. All amounts in the portfolio currency.
//   external capital = what came in from outside: the cost of the active (non-cash)
//                      holdings + the cost of everything sold (any source, "Investment
//                      Return" included) + manual cash deposits (any source) − cash
//                      withdrawn from non-"Investment Return" sources.
//                      Prince decision: "Investment Return" picked by the user on a buy or
//                      a deposit is returns coming from outside, so it is capital. The
//                      "Investment Return" the system puts in cash (sale proceeds, collected
//                      income) is profit and never counts; it only reaches cash through
//                      sells and income, never through a deposit trade, so no flag is needed.
//                      With only opening buys and no cash this is the active principal,
//                      so the numbers are the same as before CR-21.
//   price return     = (value − cost of the active non-cash holdings) ÷ external capital
//   income return    = (realized income [Deposited + Collected, sale gains included]
//                       − sale losses) ÷ external capital
//   total return     = price return + income return
// The cash balance is not part of any return: it is capital not spent yet or a gain
// already counted.
function portfolioReturns(db, portfolioId) {
  const invs = inv_of_portfolio(db, portfolioId);
  const holdings = invs.filter((inv) => isActiveInvestment(inv) && !isCashInvestment(inv));
  const visibleIds = new Set(invs.map((inv) => inv.id));
  const cost = holdings.reduce((sum, inv) => sum + costBasis(inv), 0);
  const value = holdings.reduce((sum, inv) => sum + curVal(inv, db), 0);
  const fundingFrom = (rows, wantInvestmentReturn) => parseFundingRows(rows)
    .filter((row) => isInvestmentReturnSource(row.source) === wantInvestmentReturn)
    .reduce((sum, row) => sum + num(row.amount), 0);
  let external = cost;
  let saleLosses = 0;
  (db?.trades || []).forEach((trade) => {
    if (trade.portfolioId !== portfolioId || !visibleIds.has(trade.investmentId)) return;
    if (trade.kind === TRADE_KINDS.SELL) {
      external += num(trade.costOfSold);
      saleLosses += Math.min(0, num(trade.realized));
    } else if (trade.kind === TRADE_KINDS.DEPOSIT) {
      external += num(trade.amount);
    } else if (trade.kind === TRADE_KINDS.WITHDRAW) {
      external -= fundingFrom(trade.funding, false);
    }
  });
  const realizedIncome = tx_of_portfolio(db, portfolioId)
    .filter(isRealizedIncomeTransaction)
    .reduce((sum, tx) => sum + num(tx.amount), 0);
  const realized = realizedIncome + saleLosses;
  const priceReturn = external > 0 ? ((value - cost) / external) * 100 : 0;
  const incomeReturn = external > 0 ? (realized / external) * 100 : 0;
  return { external, cost, value, realized, priceReturn, incomeReturn, totalReturn: priceReturn + incomeReturn };
}
const investmentValue = (inv, db) => (parseFloat(inv?.quantity) || 0) * effectiveCurrentPrice(db, inv);
const riskColor = (risk) => {
  const r = String(risk||"").toLowerCase();
  if (r.includes("low") || r.includes("منخفض")) return T.positive;
  if (r.includes("high") || r.includes("مرتفع") || r.includes("spec")) return T.negative;
  return T.warning;
};
const statusColor = (status) => {
  const s = String(status||"").toLowerCase();
  if (s.includes("active") || s.includes("record") || s.includes("completed") || s.includes("نشط") || s.includes("مسجل")) return T.positive;
  if (s.includes("pending") || s.includes("schedule") || s.includes("paused") || s.includes("مجدول") || s.includes("معلق")) return T.warning;
  if (s.includes("cancel") || s.includes("early close") || s.includes("closed") || s.includes("ملغ") || s.includes("مغلق")) return T.negative;
  return T.textMuted;
};

function useIsMobile(breakpoint = 1024) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < breakpoint);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < breakpoint);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpoint]);
  return isMobile;
}

// CR-34: words with a dotted line under them; their explanation shows on hover, press and Tab.
function HintText({ tip, children, style }) {
  return <span tabIndex={0} data-app-tooltip={tip} aria-label={`${children}. ${tip}`} style={{ textDecoration:"underline dotted", textUnderlineOffset:"3px", cursor:"help", ...style }}>{children}</span>;
}
// "2023 and 2025", oldest first.
const joinYears = (years, t) => {
  const list = [...years].sort((a, b) => a - b);
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(t.ibYearSep)}${t.ibYearLast}${list[list.length - 1]}`;
};
const MAX_NAMED_YEARS = 3;
const listYears = (years, t) => (years.length <= MAX_NAMED_YEARS ? joinYears(years, t) : [...years].sort((a, b) => a - b).join(t.listSep));
// "by deposit date", only beside years counted that way.
function DepositBasisMark({ years, style }) {
  const { t } = useApp();
  return <HintText tip={fillTemplate(t.ibMarkTip, { y: listYears(years, t) })} style={style}>{t.ibMark}</HintText>;
}
// "Includes income due in 2025": the figure holds income due in years that are not on screen.
function MovedIncomeLine({ years, year, style }) {
  const { t } = useApp();
  if (!years.length) return null;
  const [before, after = ""] = (year ? fillTemplate(t.ibMovedYear, { s: year }) : t.ibMoved).split("{y}");
  return (
    <div style={{ fontSize:"12px", color:T.textMuted, lineHeight:1.6, ...style }}>
      {before}{years.length <= MAX_NAMED_YEARS ? joinYears(years, t) : <HintText tip={listYears(years, t)}>{countPhrase(t.ibOtherYears, years.length)}</HintText>}{after}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// DASHBOARD — KPI + Charts + Portfolio cards
// ═══════════════════════════════════════════════════════════════════════════════
function Dashboard({ onNavigateTransactionsByStatus, onNavigateTransactionsByInvestment, onOpenPortfolios, onViewPortfolioInvestments }) {
  const { db, t, isRTL, font, selectedCountry, user } = useApp();
  // CR-25 / CR-30 part 2: the app-wide "hide amounts" (the eye is in the menu / top bar now).
  const hideAmounts = useContext(MoneyMaskContext);
  const moneyText = (value, options) => (hideAmounts ? MONEY_MASK : fmtMoneyText(value, options));
  const [sourceModal, setSourceModal] = useState(null);
  const [dashboardFundingLegendExpanded, setDashboardFundingLegendExpanded] = useState(false);
  const [hiddenDashboardFundingSources, setHiddenDashboardFundingSources] = useState(() => new Set());
  const [hideLateCashFlow, setHideLateCashFlow] = useState(false);

  const safeDb = useMemo(() => migrateSchema(db || INITIAL_SCHEMA), [db]);
  const portfolios = useMemo(() => visible(safeDb?.portfolios || []), [safeDb]);
  const investments = useMemo(() => visible(safeDb?.investments || []), [safeDb]);
  const transactions = useMemo(() => visible(safeDb?.transactions || []), [safeDb]);
  const baseCurrency = selectedCountry?.baseCurrency || baseCurrencyCode(safeDb);

  const activeInvestments = useMemo(() => investments.filter(isActiveInvestment), [investments]);
  // CR-21 (BA): the principal leaves the cash account out; the portfolio value includes the
  // cash balance. The gain badge compares holdings only (value without cash − principal):
  // value-with-cash − principal would count the profit sitting in cash twice.
  const activeHoldings = activeInvestments.filter((inv) => !isCashInvestment(inv));
  const activePrincipal = activeHoldings
    .reduce((s,i)=>s+toBaseAmount(safeDb, costBasis(i), portfolioCurrency(safeDb, i.portfolioId), baseCurrency),0);
  const totalPortfolioValue = activeInvestments
    .reduce((s,i)=>s+toBaseAmount(safeDb, investmentValue(i, safeDb), portfolioCurrency(safeDb, i.portfolioId), baseCurrency),0);
  const holdingsValue = activeHoldings
    .reduce((s,i)=>s+toBaseAmount(safeDb, investmentValue(i, safeDb), portfolioCurrency(safeDb, i.portfolioId), baseCurrency),0);
  const portfolioDeltaValue = holdingsValue - activePrincipal;
  const portfolioDeltaPct = activePrincipal > 0 ? (portfolioDeltaValue / activePrincipal) * 100 : 0;

  const currentYear = new Date().getFullYear();
  // CR-01: the Total Income card uses the same "realized" rule as the annual realized card.
  const realizedIncomeTransactions = transactions.filter(isRealizedIncomeTransaction);
  // CR-34: every income of the year that is not cancelled, each counted once by the income
  // basis; the realized part of the same rows is what was achieved.
  const depositYears = depositYearsOf(safeDb);
  const currentYearIncomeTransactions = portfolioIncomeTransactions(transactions).filter((tx) => incomeCountYear(tx, depositYears) === currentYear);
  const movedIncomeYears = movedDueYears(currentYearIncomeTransactions, [currentYear], depositYears);
  const annualIncomeTransactions = currentYearIncomeTransactions.filter(isRealizedIncomeTransaction);
  const totalAnnualIncome = annualIncomeTransactions
    .reduce((sum, tx)=>sum + toBaseAmount(safeDb, parseFloat(tx.amount)||0, portfolioCurrency(safeDb, tx.portfolioId), baseCurrency), 0);

  const expectedAnnualIncome = currentYearIncomeTransactions
    .reduce((sum, tx) => sum + toBaseAmount(safeDb, parseFloat(tx.amount) || 0, portfolioCurrency(safeDb, tx.portfolioId), baseCurrency), 0);
  const achievedIncomePct = expectedAnnualIncome > 0 ? (totalAnnualIncome / expectedAnnualIncome) * 100 : 0;
  const expectedVsPrincipalPct = activePrincipal > 0 ? (expectedAnnualIncome / activePrincipal) * 100 : 0;

  const expectedCapitalGains = currentYearIncomeTransactions
    .filter((tx) => {
      const category = String(tx.category || "").toLowerCase();
      return category.includes("capital gain") || category.includes("رأس") || category.includes("رأسمالي");
    })
    .reduce((sum, tx) => sum + toBaseAmount(safeDb, parseFloat(tx.amount) || 0, portfolioCurrency(safeDb, tx.portfolioId), baseCurrency), 0);

  const totalCollectedCount = annualIncomeTransactions
    .filter((tx) => realizedIncomeStatus(tx) === "collected")
    .length;
  const totalDepositedCount = annualIncomeTransactions
    .filter((tx) => realizedIncomeStatus(tx) === "deposited")
    .length;

  const goToTransactionsByStatus = (status) => {
    // CR-26 (BA), CR-34: exactly the rows the card counts, with no date filter over them. The
    // page reads a row that has a collection date as Collected, so the status is picked there
    // only when it would hide none of them.
    const rows = annualIncomeTransactions.filter((tx) => realizedIncomeStatus(tx) === status);
    onNavigateTransactionsByStatus?.({
      ids: rows.map((tx) => String(tx.id)),
      status: status === "collected" || !rows.some(isCollectedTransaction) ? status : "",
      stamp: Date.now(),
    });
  };

  const hour = new Date().getHours();
  const greeting = hour<12?t.goodMorning:hour<18?t.goodAfternoon:t.goodEvening;

  // Chart data: allocation by portfolio type/category
  const allocationByType = {};
  portfolios.forEach((portfolio) => {
    const typeKey = portfolio.type || t.unassignedType;
    const portfolioTotal = inv_of_portfolio(safeDb, portfolio.id)
      .filter(isActiveInvestment)
      .reduce((sum, inv) => sum + toBaseAmount(safeDb, curVal(inv, db), portfolio.currency || "USD", baseCurrency), 0);
    if (portfolioTotal > 0) {
      allocationByType[typeKey] = (allocationByType[typeKey] || 0) + portfolioTotal;
    }
  });

  const allocationData = Object.entries(allocationByType)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  const totalAlloc = allocationData.reduce((s,d)=>s+d.value,0);
  const pieData = allocationData.map(d=>({ ...d, pct:totalAlloc>0?(d.value/totalAlloc)*100:0 }));

  // Upcoming: scheduled transactions sorted by dueDate
  // CR-26 item 3.3: the card shows the first rows; its link opens exactly the rows it picks from.
  const upcomingAll = transactions
    // CR-34 (backlog 34): the Transactions page's rule for Scheduled, however it is spelled.
    .filter((tx)=>isScheduledTransaction(tx) && !isCancelledTransaction(tx) && shownDueDate(tx))
    .filter((tx)=>!hideLateCashFlow || !isLateRemainingTransaction(tx))
    .sort((a,b)=>transactionRemainingDays(a)-transactionRemainingDays(b));

  // Funding source distribution chart + modal dataset
  const fundingDistribution = [...new Set([...(safeDb?.settings?.fundingSources || []), ...investments.flatMap((inv) => (inv.funding || []).map((f) => f.source).filter(Boolean))])]
    .map((source, idx) => {
      const activeInvestments = investments.filter(isActiveInvestment); // CR-10: the app-wide "active" rule
      const items = activeInvestments
        .map((inv) => {
          const amount = (inv.funding || [])
            .filter((f) => f.source === source)
            .reduce((sum, f) => sum + toBaseAmount(safeDb, parseFloat(f.amount) || 0, portfolioCurrency(safeDb, inv.portfolioId), baseCurrency), 0);
          return amount > 0 ? { id: inv.id, name: inv.name, amount, currency: baseCurrency } : null;
        })
        .filter(Boolean);
      const total = items.reduce((sum, item) => sum + item.amount, 0);
      return {
        name: source,
        value: total,
        pct: 0,
        color: T.chart[idx % T.chart.length],
        investments: items,
      };
    })
    .filter((row) => row.value > 0);
  const totalFunding = fundingDistribution.reduce((sum, row) => sum + row.value, 0);
  fundingDistribution.forEach((row) => {
    row.pct = totalFunding ? (row.value / totalFunding) * 100 : 0;
  });
  const dashboardFundingLegendDataKey = fundingDistribution.map((row) => row.name).join("|");
  const activeDashboardFundingDistribution = fundingDistribution.filter((row) => !hiddenDashboardFundingSources.has(row.name));
  const toggleDashboardFundingLegendItem = (name) => {
    setHiddenDashboardFundingSources((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  useEffect(() => {
    setHiddenDashboardFundingSources((prev) => {
      const valid = new Set(fundingDistribution.map((row) => row.name));
      const next = new Set([...prev].filter((name) => valid.has(name)));
      if (next.size === prev.size) return prev;
      return next;
    });
    setDashboardFundingLegendExpanded(false);
  }, [dashboardFundingLegendDataKey]);

  // CR-26: a funding source opens its investments in place (one at a time).
  const [openFundingSource, setOpenFundingSource] = useState("");
  const [showAllFunding, setShowAllFunding] = useState(false);
  const isMobileView = useIsMobile();
  // CR-28 (designer, the Prince): a bigger, comfortable font in row 2; the fixed card is
  // 480px and shows 8 upcoming rows (46px) and 11 funding sources. The phone keeps 5 of each.
  const upcomingLimit = isMobileView ? 5 : 8;
  const fundingLimit = isMobileView ? 5 : 11;
  const upcoming = upcomingAll.slice(0, upcomingLimit);
  const cashInPortfolios = totalPortfolioValue - holdingsValue;
  const totalIncomeValue = realizedIncomeTransactions.reduce((sum, tx)=>sum + toBaseAmount(safeDb, parseFloat(tx.amount)||0, portfolioCurrency(safeDb, tx.portfolioId), baseCurrency), 0);
  const yearText = String(currentYear);
  const card = { background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0 };
  // CR-26 items 3.3–3.5: on a computer the three cards have one fixed height; each list
  // scrolls inside its card and the link / button stays at the bottom. Phones: natural height.
  const fixedCard = isMobileView ? card : { ...card, height:"480px", boxSizing:"border-box", display:"flex", flexDirection:"column" };
  const cardList = isMobileView ? {} : { flex:1, minHeight:0, overflowY:"auto" };
  const kpiLabel = { fontSize:"12px", color:T.textSecondary };
  const kpiValue = { fontSize:"24px", fontWeight:700, color:T.textPrimary, marginTop:"2px" };
  const kpiSub = { fontSize:"12px", color:T.textSecondary, marginTop:"4px" };
  const h2 = { margin:0, fontSize:"16px", fontWeight:600, color:T.textPrimary };
  const sub = { fontSize:"13px", color:T.textSecondary, margin:"2px 0 8px" };
  const linkBtn = (color) => ({ background:"none", border:"none", padding:0, cursor:"pointer", color, fontWeight:600, fontSize:"12px", fontFamily:"inherit" });
  const barRow = { display:"grid", gridTemplateColumns:"minmax(0,1.5fr) minmax(32px,0.8fr) 58px minmax(84px,auto)", gap:"8px", alignItems:"center", padding:"9px 6px", borderTop:`1px solid ${T.border}`, fontSize:"14px", color:T.textPrimary };
  const Bar_ = ({ pct }) => <span style={{ height:"8px", borderRadius:"4px", background:T.track, overflow:"hidden", display:"block" }}><span style={{ display:"block", height:"100%", width:`${Math.max(0, Math.min(100, pct))}%`, borderRadius:"4px", background:T.bar }}/></span>;
  const maxAlloc = Math.max(0, ...pieData.map((d) => d.value));
  const fundingSorted = [...fundingDistribution].sort((a, b) => b.value - a.value);
  const maxFunding = Math.max(0, ...fundingSorted.map((d) => d.value));
  const windows = useWindows();
  const openTransaction = (tx, investmentName) => {
    if (!investmentName) return;
    // CR-33: opens over the Dashboard, so any close comes back here.
    windows.open({ type:"tx", request:{ mode:"view", txId: tx.id } });
  };

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font, color:T.textPrimary }}>
      {/* Page title */}
      <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"space-between", alignItems:"flex-end", gap:"12px" }}>
        <div>
          <div style={{ fontSize:"13px", color:T.textSecondary }}>{greeting}</div>
          <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>
            {!isMobileView && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.dashboard}</h1>}
          </div>
        </div>
      </div>

      {/* KPI row: principal, value, year income, total income */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(220px, 1fr))", gap:"12px", marginTop:"16px" }}>
        <div style={card}>
          <div style={{ ...kpiLabel, display:"flex", alignItems:"center", gap:"4px" }}>
            {t.totalActivePrincipal}
            {/* CR-28: what the amount means, on hover and on keyboard focus. */}
            <span tabIndex={0} role="img" aria-label={t.amountInvestedHint} data-app-tooltip={t.amountInvestedHint}
              style={{ display:"inline-flex", color:T.textMuted, cursor:"help", borderRadius:"50%" }}><Info size={13} aria-hidden="true"/></span>
          </div>
          <div style={kpiValue}>{fmtMoney(activePrincipal, { currency:baseCurrency })}</div>
          <div style={kpiSub}>{activeHoldings.length} {t.activePositions}</div>
        </div>
        <div style={card}>
          <div style={kpiLabel}>{t.totalPortfolioValue}</div>
          <div style={kpiValue}>{fmtMoney(totalPortfolioValue, { currency:baseCurrency })}</div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:"6px", alignItems:"center", marginTop:"4px", fontSize:"12px", color:T.textSecondary }}>
            <span className="n" style={{ fontWeight:700, padding:"1px 6px", borderRadius:"6px", background:portfolioDeltaValue>=0?T.positiveBg:T.negativeBg, color:portfolioDeltaValue>=0?T.positive:T.negative }}>
              {fmtMoney(portfolioDeltaValue, { currency:baseCurrency, sign:portfolioDeltaValue>=0?"+":"-" })} ({fmtPct(portfolioDeltaPct, { signed:true })})
            </span>
            <span>{t.inclCash} {fmtMoney(cashInPortfolios, { currency:baseCurrency })}</span>
          </div>
        </div>
        <div style={card}>
          <div style={kpiLabel}>{fillTemplate(t.incomeOfYear, { year: yearText })}{depositYears.includes(currentYear) && <> · <DepositBasisMark years={[currentYear]}/></>}</div>
          <div style={{ display:"flex", alignItems:"baseline", gap:"6px", flexWrap:"wrap", marginTop:"2px" }}>
            <span style={{ fontSize:"24px", fontWeight:700 }}>{fmtMoney(totalAnnualIncome, { currency:baseCurrency })}</span>
            {/* CR-28: the expected figure is bold in the main text colour. */}
            <span style={{ fontSize:"13px", color:T.textSecondary }}>{t.ofExpected} <span style={{ fontSize:"15px", fontWeight:700, color:T.textPrimary }}>{fmtMoney(expectedAnnualIncome, { currency:baseCurrency })}</span></span>
          </div>
          <div role="meter" aria-label={t.achievedWord} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(achievedIncomePct)} style={{ height:"8px", borderRadius:"4px", background:T.track, marginTop:"8px", overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${Math.min(100, achievedIncomePct)}%`, borderRadius:"4px", background:T.bar }}/>
          </div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:"4px 10px", marginTop:"6px", fontSize:"12px", color:T.textSecondary }}>
            <span data-app-tooltip={t.achievedVsExpectedIncome}><b className="n" style={{ color:T.textPrimary }}>{fmtPct(achievedIncomePct)}</b> {t.achievedWord}</span>
            <button type="button" onClick={() => goToTransactionsByStatus("collected")} style={linkBtn(T.positive)}>{fillTemplate(t.collectedCountLink, { n: totalCollectedCount })}</button>
            <button type="button" onClick={() => goToTransactionsByStatus("deposited")} style={linkBtn(T.positive)}>{fillTemplate(t.depositedCountLink, { n: totalDepositedCount })}</button>
          </div>
          <div style={{ marginTop:"4px", fontSize:"12px", color:T.textSecondary }} data-app-tooltip={t.expectedVsPrincipalIncome}>
            {t.expectedEquals} <span className="n">{fmtPct(expectedVsPrincipalPct)}</span> {t.ofPrincipalShort} · {t.capitalGains} {fmtMoney(expectedCapitalGains, { currency:baseCurrency })}
          </div>
          <MovedIncomeLine years={movedIncomeYears} style={{ marginTop:"6px" }}/>
        </div>
        {/* CR-01: realized income only (deposited or collected), from day one, archived excluded, converted to the country currency. */}
        <div style={card}>
          <div style={kpiLabel}>{t.totalIncome}</div>
          <div style={kpiValue}>{fmtMoney(totalIncomeValue, { currency:baseCurrency })}</div>
          <div style={kpiSub}>{realizedIncomeTransactions.length} {t.payments}</div>
        </div>
      </div>

      {/* Cash flow, asset allocation, funding sources */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(280px, 1fr))", gap:"12px", marginTop:"12px", alignItems:"start" }}>
        <section aria-labelledby="dash-cf" style={fixedCard}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px", marginBottom:"8px" }}>
            <h2 id="dash-cf" style={h2}>{t.upcomingCashFlow}</h2>
            <button type="button" onClick={() => setHideLateCashFlow((v) => !v)} aria-pressed={hideLateCashFlow}
              style={{ height:"30px", padding:"0 10px", borderRadius:"999px", border:`1px solid ${hideLateCashFlow ? T.textPrimary : T.borderStrong}`, background:hideLateCashFlow ? T.textPrimary : T.bgCard, color:hideLateCashFlow ? T.bgCard : T.textInk2, fontSize:"12px", fontWeight:600, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
              {t.hideLate}
            </button>
          </div>
          <div style={cardList}>
          {upcoming.length === 0
            ? <EmptyState text={t.noScheduled} />
            : upcoming.map((tx, i) => {
              const inv = (db.investments||[]).find((x) => x.id === tx.investmentId);
              const investmentName = inv?.name || tx.investmentName || "";
              // CR-28: "<portfolio> - <income type>", cut with "..." and the full text on hover.
              const portfolioName = (db.portfolios || []).find((x) => x.id === tx.portfolioId)?.name || "";
              const subLine = [portfolioName, tx.category].filter(Boolean).join(" - ");
              return (
                <button key={tx.id || i} type="button" className="dash-row" onClick={() => openTransaction(tx, investmentName)}
                  style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"10px", width:"100%", padding:isMobileView ? "7px 6px" : "2px 6px", minHeight:isMobileView ? "48px" : "46px", boxSizing:"border-box", border:"none", borderTop:`1px solid ${T.border}`, background:"transparent", color:"inherit", textAlign:"start", cursor:investmentName ? "pointer" : "default", borderRadius:"6px", fontFamily:"inherit" }}>
                  <span style={{ minWidth:0 }}>
                    <span data-app-tooltip={investmentName || undefined} style={{ display:"block", fontSize:"14px", lineHeight:"20px", fontWeight:600, color:T.textPrimary, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{investmentName || "—"}</span>
                    <span data-app-tooltip={subLine || undefined} style={{ display:"block", fontSize:"13px", lineHeight:"18px", color:T.textSecondary, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{subLine}</span>
                  </span>
                  <span style={{ display:"flex", alignItems:"center", gap:"8px", flex:"none" }}>
                    {/* CR-34 (backlog 35): a scheduled expense is money going out. */}
                    <span style={{ fontSize:"14px", lineHeight:"20px", fontWeight:700, color:tx.type === "expense" ? T.negative : T.positive }}>{fmtMoney(tx.amount, { currency:portfolioCurrency(db, tx.portfolioId), sign:tx.type === "expense" ? "-" : "+" })}</span>
                    {/* CR-32 part 4: hovering shows the date the days are counted from. */}
                    <StatusChip st={cashFlowChip(tx, t)} data-app-tooltip={cashFlowTip(tx, t)} style={{ minHeight:"22px", lineHeight:"18px", padding:"0 8px" }}/>
                  </span>
                </button>
              );
            })}
          </div>
          <button type="button" onClick={() => onNavigateTransactionsByInvestment?.({ ids: upcomingAll.map((tx) => String(tx.id)), sortBy:"remainingTime", sortDirection:"asc", stamp: Date.now() })}
            style={{ ...linkBtn(T.positive), display:"block", marginTop:"8px", fontSize:"13px", flex:"none", textAlign:"start" }}>{fillTemplate(t.allScheduledLinkN, { n: upcomingAll.length })}</button>
        </section>

        <section aria-labelledby="dash-al" style={fixedCard}>
          <h2 id="dash-al" style={h2}>{t.assetAllocation}</h2>
          <div style={sub}>{t.allocBySub} · {fillTemplate(t.typesCount, { n: pieData.length })}</div>
          <div style={cardList}>
          {pieData.length === 0
            ? <EmptyState text={t.noAllocation} />
            : pieData.map((d) => (
              <div key={d.name} style={barRow} data-app-tooltip={`${d.name} · ${moneyText(d.value, { currency:baseCurrency })} · ${fmtPct(d.pct)}`}>
                <span dir="auto" style={{ fontWeight:600, minWidth:0, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{d.name}</span>
                <Bar_ pct={maxAlloc > 0 ? (d.value / maxAlloc) * 100 : 0}/>
                <span className="n" style={{ fontWeight:700, textAlign:"end" }}>{fmtPct(d.pct)}</span>
                <span style={{ fontSize:"13px", color:T.textSecondary, textAlign:"end" }}>{fmtMoney(d.value, { currency:baseCurrency })}</span>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="dash-fs" style={fixedCard}>
          <h2 id="dash-fs" style={h2}>{t.fundingSourcesDistribution}</h2>
          <div style={sub}>{fillTemplate(t.sourcesCount, { n: fundingSorted.length })} · {t.fundingClickSub}</div>
          <div style={cardList}>
          {fundingSorted.length === 0
            ? <EmptyState text={t.noFunding} />
            : (showAllFunding ? fundingSorted : fundingSorted.slice(0, fundingLimit)).map((row) => {
              const open = openFundingSource === row.name;
              return (
                <div key={row.name} style={{ borderTop:`1px solid ${T.border}` }}>
                  <button type="button" className="dash-row" onClick={() => setOpenFundingSource(open ? "" : row.name)} aria-expanded={open}
                    data-app-tooltip={`${row.name} · ${moneyText(row.value, { currency:baseCurrency })} · ${fmtPct(row.pct)}`}
                    style={{ ...barRow, borderTop:"none", width:"100%", border:"none", background:"transparent", cursor:"pointer", textAlign:"start", fontFamily:"inherit", borderRadius:"6px", ...(isMobileView ? {} : { padding:"5px 6px", lineHeight:"20px" }) }}>
                    <span style={{ fontWeight:600, display:"flex", gap:"4px", minWidth:0, alignItems:"baseline" }}><span dir="auto" style={isMobileView ? { minWidth:0, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" } : { minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", textAlign:isRTL ? "right" : "left" }}>{row.name}</span> <span style={{ color:T.textSecondary, fontWeight:400 }}>{open ? "▴" : "▾"}</span></span>
                    <Bar_ pct={maxFunding > 0 ? (row.value / maxFunding) * 100 : 0}/>
                    <span className="n" style={{ fontWeight:700, textAlign:"end" }}>{fmtPct(row.pct)}</span>
                    <span style={{ fontSize:"13px", color:T.textSecondary, textAlign:"end" }}>{fmtMoney(row.value, { currency:baseCurrency })}</span>
                  </button>
                  {open && (
                    <div style={{ margin:"0 6px 8px", padding:"6px 10px", borderRadius:"8px", background:T.surface2, display:"flex", flexDirection:"column", gap:"4px" }}>
                      {row.investments.map((inv) => (
                        <div key={inv.id} style={{ display:"flex", justifyContent:"space-between", gap:"8px", fontSize:"13px", color:T.textInk2 }}>
                          <span style={{ minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{inv.name}</span>
                          <span>{fmtMoney(inv.amount, { currency:inv.currency || baseCurrency })}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {fundingSorted.length > fundingLimit && (
            <button type="button" aria-expanded={showAllFunding} onClick={() => setShowAllFunding((v) => !v)}
              style={{ ...linkBtn(T.positive), display:"block", marginTop:"8px", fontSize:"13px", flex:"none", textAlign:"start" }}>
              {showAllFunding ? t.showLess : fillTemplate(t.showAllSources, { n: fundingSorted.length })}
            </button>
          )}
        </section>
      </div>

      {/* Portfolio cards */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", margin:"24px 0 10px", gap:"8px" }}>
        <h2 style={h2}>{t.portfolioList}</h2>
        {onOpenPortfolios && <button type="button" onClick={onOpenPortfolios} style={{ ...linkBtn(T.positive), fontSize:"13px" }}>{t.allPortfoliosLink}</button>}
      </div>
      {portfolios.length === 0
        ? <EmptyState text={t.noPortfolioData} />
        : (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(260px, 1fr))", gap:"12px" }}>
            {portfolios.map((p,i)=>{
              const pvInvs = inv_of_portfolio(db,p.id);
              const pActiveInvs = pvInvs.filter(isActiveInvestment);
              const pValue = pActiveInvs.reduce((s,inv)=>s+investmentValue(inv, db),0);
              // CR-08: the Dashboard card keeps one indicator, the total return.
              const pRoi   = portfolioReturns(db, p.id).totalReturn;
              // CR-14: the share bar compares amounts in the same (country) currency.
              const pValueInBase = pActiveInvs.reduce((s,inv)=>s+toBaseAmount(safeDb, curVal(inv, db), p.currency || "USD", baseCurrency),0);
              const share = totalAlloc>0 ? Math.min(100,(pValueInBase/totalAlloc)*100) : 0;
              const color  = p.color || T.chart[i%T.chart.length];
              return (
                <button key={p.id} type="button" onClick={() => onViewPortfolioInvestments?.(p)}
                  style={{ ...card, display:"block", width:"100%", textAlign:"start", cursor:onViewPortfolioInvestments ? "pointer" : "default", color:"inherit", fontFamily:"inherit" }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>
                    <div style={{ display:"flex", alignItems:"center", gap:"8px", minWidth:0 }}>
                      <span style={{ width:"10px", height:"10px", borderRadius:"3px", background:color, flex:"none" }}/>
                      <TruncatedName text={p.name} isRTL={isRTL} style={{ fontSize:"16px", fontWeight:700, color:T.textPrimary }}/>
                    </div>
                    {p.type && <span style={{ fontSize:"12px", fontWeight:600, padding:"2px 8px", borderRadius:"6px", background:T.bgApp, color:T.textInk2, whiteSpace:"nowrap" }}>{p.type}</span>}
                  </div>
                  <div style={{ fontSize:"22px", fontWeight:700, marginTop:"10px", color:T.textPrimary }}>{fmtMoney(pValue,{currency:p.currency||"USD"})}</div>
                  <div style={{ fontSize:"12px", color:T.textSecondary }}>{countPhrase(t.countInvestments, pvInvs.filter((inv)=>!isCashInvestment(inv)).length)}</div>
                  <div style={{ display:"flex", alignItems:"center", gap:"8px", marginTop:"10px" }}>
                    <div style={{ flex:1, height:"6px", borderRadius:"4px", background:T.track, overflow:"hidden" }}><div style={{ height:"100%", width:`${share}%`, borderRadius:"4px", background:color }}/></div>
                    <span className="n" style={{ fontSize:"12px", color:T.textSecondary }}>{fmtPct(share)}</span>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", gap:"8px", marginTop:"10px", paddingTop:"10px", borderTop:`1px solid ${T.border}`, fontSize:"12px", color:T.textSecondary }}>
                    <span>{t.dominantRisk} <b style={{ color:T.textInk2 }}>{p.risk || "—"}</b></span>
                    <span>{t.totalReturn} <b className="n" style={{ color:pRoi>=0?T.positive:T.negative }}>{fmtPct(pRoi, { signed:true })}</b></span>
                  </div>
                </button>
              );
            })}
          </div>
        )
      }
    </div>
  );
}

function EmptyState({ text }) {
  return (
    <div style={{ padding:"28px 20px",textAlign:"center",border:`1px dashed ${T.border}`,borderRadius:"10px",color:T.textMuted,fontSize:"0.8rem" }}>
      {text}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// PORTFOLIOS TAB
// ═══════════════════════════════════════════════════════════════════════════════
function PortfoliosTab({ onViewInvestments, onOpenTradingPlans }) {
  const maskText = useMaskText();

  const { db, rawDb, updateDb, addItem, archiveItem, unarchiveItem, hardDeleteItem, patchItem, t, isRTL, font, selectedCountry } = useApp();
  // CR-26: the "⋯" menu, the delete dialog and the archive notice with Undo.
  const [menuFor, setMenuFor] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null);
  const [archiveNotice, setArchiveNotice] = useState(null);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterTarget, setFilterTarget] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [collapsedPortfolios, setCollapsedPortfolios] = useState({});
  useEffect(() => () => {
    setFilterStatus("");
    setSearchOpen(false);
    setSearchTerm("");
    setCollapsedPortfolios({});
  }, []);

  const allPortfolios = db?.portfolios||[];
  const statusOpts = ((db?.settings?.investmentStatuses&&db.settings.investmentStatuses.length)?db.settings.investmentStatuses:["Active","Paused","Closed"]).map((v)=>({ value:v, label:v }));

  useEffect(() => {
    const saved = JSON.parse(localStorage.getItem(PORTFOLIOS_COLLAPSE_STORAGE_KEY) || "{}");
    if (saved && typeof saved === "object") setCollapsedPortfolios(saved);
    const savedUi = JSON.parse(localStorage.getItem(PORTFOLIOS_UI_STORAGE_KEY) || "null");
    if (!savedUi || typeof savedUi !== "object") return;
    setFilterStatus(savedUi.filterStatus || "");
    setSearchTerm(savedUi.searchTerm || "");
    setSearchOpen(Boolean(savedUi.searchOpen || savedUi.searchTerm));
    setFilterTarget(savedUi.filterTarget || "");
  }, []);

  useEffect(() => {
    setCollapsedPortfolios((prev) => {
      const next = { ...prev };
      (allPortfolios || []).forEach((portfolio) => {
        if (!Object.prototype.hasOwnProperty.call(next, portfolio.id)) next[portfolio.id] = true;
      });
      Object.keys(next).forEach((id) => {
        if (!(allPortfolios || []).some((portfolio) => portfolio.id === id)) delete next[id];
      });
      return next;
    });
  }, [allPortfolios]);

  useEffect(() => {
    localStorage.setItem(PORTFOLIOS_COLLAPSE_STORAGE_KEY, JSON.stringify(collapsedPortfolios));
  }, [collapsedPortfolios]);
  useEffect(() => {
    localStorage.setItem(PORTFOLIOS_UI_STORAGE_KEY, JSON.stringify({ filterStatus, filterTarget, searchTerm, searchOpen }));
  }, [filterStatus, filterTarget, searchTerm, searchOpen]);
  const portfolios = allPortfolios.filter((p) => {
    const matchesSearch = !searchTerm.trim() || String(p.name || "").toLowerCase().includes(searchTerm.trim().toLowerCase());
    if (!matchesSearch) return false;
    if (filterTarget && p.target !== filterTarget) return false;
    if (!filterStatus) return !p.is_hidden;
    if (filterStatus === ARCHIVED_FILTER) return Boolean(p.is_hidden);
    return !p.is_hidden && p.status === filterStatus;
  });

  const windows = useWindows();
  const openView = (p) => windows.open({ type:"portfolio", mode:"view", id:p.id, portfolioId:p.id });
  // CR-33: a portfolio saved here but left out by the filters
  useNewRecordCheck((kind, id) => (kind === "portfolios" ? portfolios.some((p) => p.id === id) : undefined));

  // CR-26: filter counts use the same rules as the list, so a count matches what its chip shows.
  const portfolioMatchesBase = (p) => (!searchTerm.trim() || String(p.name || "").toLowerCase().includes(searchTerm.trim().toLowerCase())) && (!filterTarget || p.target === filterTarget);
  const portfolioCountFor = (status) => allPortfolios.filter((p) => {
    if (!portfolioMatchesBase(p)) return false;
    if (!status) return !p.is_hidden;
    if (status === ARCHIVED_FILTER) return Boolean(p.is_hidden);
    return !p.is_hidden && p.status === status;
  }).length;
  const pfOutlineBtn = { height:"36px", padding:"0 14px", border:`1px solid ${T.borderStrong}`, borderRadius:"10px", background:T.bgCard, color:T.textPrimary, fontSize:"13px", fontWeight:600, cursor:"pointer", fontFamily:"inherit" };
  const pfIconBtn = { width:"32px", height:"32px", border:`1px solid ${T.border}`, borderRadius:"8px", background:T.bgCard, color:T.textInk2, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", flex:"none", padding:0 };
  // The "⋯" menu closes on a click outside it or on Esc.
  const pfMenuRef = useRef(null);
  useEffect(() => {
    if (!menuFor) return undefined;
    const onDown = (e) => { if (pfMenuRef.current && !pfMenuRef.current.contains(e.target) && !e.target.closest?.("[aria-haspopup='menu']")) setMenuFor(null); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); openMenuButton()?.focus(); setMenuFor(null); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); };
  }, [menuFor]);
  // CR-26 (BA): archive keeps an exact copy of every item it touches, so Undo puts each one
  // back exactly as it was (an item archived before stays archived). Undo lasts while the
  // notice is open.
  const archivePortfolio = (portfolio) => {
    const source = rawDb || db;
    const invIds = new Set((source?.investments || []).filter((inv) => inv.portfolioId === portfolio.id).map((inv) => inv.id));
    const snapshot = {
      portfolios: (source?.portfolios || []).filter((x) => x.id === portfolio.id),
      investments: (source?.investments || []).filter((x) => x.portfolioId === portfolio.id),
      transactions: (source?.transactions || []).filter((x) => x.portfolioId === portfolio.id || invIds.has(x.investmentId)),
    };
    archiveItem("portfolios", portfolio.id);
    setArchiveNotice({ id: portfolio.id, name: portfolio.name || "—", snapshot, stamp: Date.now() });
  };
  const undoArchive = () => {
    if (!archiveNotice) return;
    const { snapshot } = archiveNotice;
    updateDb((prev) => {
      const next = { ...prev };
      Object.entries(snapshot).forEach(([collection, items]) => {
        const byId = new Map(items.map((item) => [item.id, item]));
        next[collection] = (prev[collection] || []).map((item) => (byId.has(item.id) ? byId.get(item.id) : item));
      });
      return next;
    });
    setArchiveNotice(null);
  };
  useEffect(() => {
    if (!archiveNotice) return undefined;
    const timer = setTimeout(() => setArchiveNotice(null), 10000);
    return () => clearTimeout(timer);
  }, [archiveNotice]);

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font }}>
      <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"space-between", alignItems:"flex-end", gap:"12px" }}>
        <div>
          <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.portfolios}</h1>
          {/* CR-26: the count is the cards shown under the current filters. */}
          <div style={{ fontSize:"13px", color:T.textSecondary }}>{countPhrase(t.countPortfolios, portfolios.length)}</div>
        </div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:"8px" }}>
          <button type="button" onClick={()=>setCollapsedPortfolios(Object.fromEntries(portfolios.map((p)=>[p.id,false])))} style={pfOutlineBtn}>{t.expandAll}</button>
          <button type="button" onClick={()=>setCollapsedPortfolios(Object.fromEntries(portfolios.map((p)=>[p.id,true])))} style={pfOutlineBtn}>{t.collapseAll}</button>
          <button type="button" onClick={() => windows.open({ type:"portfolio", mode:"create" })} style={{ height:"36px", padding:"0 16px", border:"none", borderRadius:"10px", background:T.primary, color:"#fff", fontSize:"13px", fontWeight:700, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"6px", fontFamily:"inherit" }}><Plus size={15}/>{t.addPortfolio}</button>
        </div>
      </div>

      <div style={{ display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center", marginTop:"16px", padding:"10px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px" }}>
        <IconSearchBox value={searchTerm} onChange={setSearchTerm} label={t.searchPortfoliosPlaceholder}/>
        {/* CR-28 (the Prince): search, then targets, then the status buttons. */}
        <select value={filterTarget} onChange={(e)=>setFilterTarget(e.target.value)} aria-label={t.investmentTargets}
          style={{ height:"36px", border:`1px solid ${T.borderStrong}`, borderRadius:"8px", padding:"0 10px", fontSize:"13px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit", maxWidth:"100%" }}>
          <option value="">{t.investmentTargets}</option>
          {(db?.settings?.investmentTargets||[]).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <div className="pf-chips chip-row" style={{ display:"flex", gap:"6px", alignItems:"center", overflowX:"auto", maxWidth:"100%" }}>
          {[{ value:"", label:t.allLabel }, ...statusOpts, { value:ARCHIVED_FILTER, label:t.archivedFilter }].map((opt) => {
            const on = filterStatus === opt.value;
            return (
              <button key={opt.value || "all"} type="button" onClick={() => setFilterStatus(opt.value)} aria-pressed={on}
                style={{ height:"32px", padding:"0 12px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : T.textInk2, fontSize:"13px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", flex:"none", fontFamily:"inherit" }}>
                {opt.label} <span className="n">{portfolioCountFor(opt.value)}</span>
              </button>
            );
          })}
        </div>
        {/* CR-27 part 3: the same button as the other pages (the empty state keeps its own). */}
        <ClearFiltersButton show={Boolean(searchTerm.trim() || filterTarget || filterStatus)} onClick={() => { setSearchTerm(""); setFilterTarget(""); setFilterStatus(""); }}/>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(min(340px, 100%), 1fr))", gap:"12px", marginTop:"16px", alignItems:"start" }}>
        {portfolios.map((p,i) => {
          const invs = inv_of_portfolio(db,p.id);
          // CR-21 (BA): principal without the cash account; total value includes the cash balance.
          const activePrincipal = invs.filter((inv) => isActiveInvestment(inv) && !isCashInvestment(inv)).reduce((sum, inv) => sum + costBasis(inv), 0);
          const totalValue = invs.filter(isActiveInvestment).reduce((sum, inv)=>sum+curVal(inv, db),0);
          const pTx    = tx_of_portfolio(db,p.id);
          // CR-05: no cancelled income. CR-34: the year follows the income basis.
          const pIncomeTx = portfolioIncomeTransactions(pTx);
          const pIncome = txIncome(pIncomeTx);
          const currentYear = new Date().getFullYear();
          const depositYears = depositYearsOf(db);
          const pIncomeCurrentYear = txIncome(pIncomeTx.filter((tx) => incomeCountYear(tx, depositYears) === currentYear));
          const movedYears = movedDueYears(pIncomeTx, [currentYear], depositYears);
          const yearLabel = t.incomeYearLabel.replace("{year}", String(currentYear));
          // CR-08: three returns; the total is the main one.
          const returns = portfolioReturns(db, p.id);
          const pRoi   = returns.totalReturn;
          // CR-26: the amount behind the total return % (price gain + realized income), same parts as portfolioReturns.
          const returnAmountRaw = (returns.value - returns.cost) + returns.realized;
          const returnAmount = Number.isFinite(returnAmountRaw) ? returnAmountRaw : 0;
          const color  = p.color || T.chart[i%T.chart.length];
          const isCollapsed = Boolean(collapsedPortfolios[p.id]);
          const cur = p.currency || "USD";
          const nonCashCount = invs.filter((inv)=>!isCashInvestment(inv)).length;
          const tile = { padding:"10px 12px", borderRadius:"10px", background:T.surface2, border:`1px solid ${T.border}`, minWidth:0 };
          const tileLabel = { display:"block", fontSize:"12px", color:T.textSecondary };
          const menuOpen = menuFor === p.id;
          return (
            <article key={p.id} style={{ position:"relative", color:T.textPrimary, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0 }}>
              <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>
                <button type="button" onClick={()=>setCollapsedPortfolios((prev)=>({ ...prev, [p.id]: !Boolean(prev[p.id]) }))} aria-expanded={!isCollapsed}
                  style={{ flex:1, minWidth:0, display:"flex", alignItems:"center", gap:"8px", padding:0, border:"none", background:"transparent", color:T.textPrimary, cursor:"pointer", textAlign:"start", fontFamily:"inherit" }}>
                  <ChevronDown size={16} style={{ flex:"none", color:T.textSecondary, transform:isCollapsed ? (isRTL ? "rotate(90deg)" : "rotate(-90deg)") : "none", transition:"transform .15s" }}/>
                  <span style={{ width:"10px", height:"10px", borderRadius:"3px", background:color, flex:"none" }}/>
                  {/* CR-25: a long name is cut before the icons, with the full name in a tooltip. */}
                  <TruncatedName text={p.name} isRTL={isRTL} style={{ fontSize:"16px", fontWeight:700, color:T.textPrimary }}/>
                </button>
                <button type="button" onClick={() => windows.open({ type:"investment", mode:"create", portfolioId:p.id, prefill:{ portfolioId:p.id } })} aria-label={t.addInvestmentAction} data-icon-tooltip={t.addInvestmentAction} style={pfIconBtn}><Plus size={16}/></button>
                <button type="button" onClick={() => setMenuFor(menuOpen ? null : p.id)} aria-label={t.moreActions} aria-haspopup="menu" aria-expanded={menuOpen} data-icon-tooltip={t.moreActions} style={pfIconBtn}><MoreVertical size={16} style={{ transform:"rotate(90deg)" }}/></button>
              </div>
              {menuOpen && (
                <div role="menu" ref={pfMenuRef} style={{ position:"absolute", top:"54px", insetInlineEnd:"16px", zIndex:30, width:"210px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px", boxShadow:"0 12px 32px rgba(15,23,42,.18)", padding:"6px" }}>
                  {[
                    { label:t.viewDetails, run:() => openView(p) },
                    { label:t.editInModal, run:() => windows.open({ type:"portfolio", mode:"edit", id:p.id, portfolioId:p.id }) },
                    { label:t.portfolioTradingPlan, run:() => onOpenTradingPlans?.(p) },
                    { label:p.is_hidden ? t.unarchive : t.archivePortfolio, run:() => (p.is_hidden ? unarchiveItem("portfolios", p.id) : archivePortfolio(p)) },
                    { label:t.deleteItem, run:() => setDeleteFor(p), danger:true },
                  ].map((m) => (
                    <button key={m.label} type="button" role="menuitem" className="dash-row" onClick={() => { setMenuFor(null); m.run(); }}
                      style={{ display:"block", width:"100%", textAlign:"start", padding:"9px 10px", border:"none", borderRadius:"8px", background:"transparent", fontSize:"13px", fontWeight:600, color:m.danger ? T.negative : T.textPrimary, cursor:"pointer", fontFamily:"inherit" }}>{m.label}</button>
                  ))}
                </div>
              )}
              <div style={{ display:"flex", flexWrap:"wrap", gap:"6px", alignItems:"center", marginTop:"8px" }}>
                {p.type && <span style={{ fontSize:"12px", fontWeight:600, padding:"2px 8px", borderRadius:"6px", background:T.bgApp, color:T.textInk2 }}>{p.type}</span>}
                {p.risk && <span style={{ display:"inline-flex", alignItems:"center", gap:"5px", fontSize:"12px", fontWeight:600, color:T.textInk2 }}><span style={{ width:"8px", height:"8px", borderRadius:"999px", background:T.info }}/>{p.risk}</span>}
                <span style={{ fontSize:"12px", fontWeight:600, padding:"2px 8px", borderRadius:"6px", background:tint(statusColor(p.status), 12), color:statusColor(p.status) }}>{p.status || "—"}</span>
              </div>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", gap:"8px", marginTop:"12px" }}>
                <span style={{ minWidth:0 }}><span style={tileLabel}>{t.portfolioValueLabel}</span><span style={{ fontSize:"22px", fontWeight:700, color:T.textPrimary }}>{fmtMoney(totalValue,{currency:cur})}</span></span>
                <span style={{ textAlign:"end" }}><span style={tileLabel}>{t.totalReturn}</span><span className="n" style={{ fontSize:"16px", fontWeight:700, color:pRoi>=0?T.positive:T.negative }}>{fmtPct(pRoi, { signed:true })}</span></span>
              </div>
              {!isCollapsed && (
                <>
                  <div style={{ display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", gap:"8px", marginTop:"12px" }}>
                    <button type="button" onClick={() => onViewInvestments?.(p, { status: "Active" })} data-app-tooltip={t.amountInvestedHint} className="dash-row" style={{ ...tile, textAlign:"start", cursor:"pointer", color:"inherit", fontFamily:"inherit" }}>
                      <span style={tileLabel}>{t.activeInvestmentValue} {isRTL ? "←" : "→"}</span>
                      <span style={{ fontSize:"15px", fontWeight:700, color:T.info }}>{fmtMoney(activePrincipal,{currency:cur})}</span>
                    </button>
                    <div style={tile}>
                      <span style={tileLabel}>{t.returnAmountLabel}</span>
                      <span style={{ fontSize:"15px", fontWeight:700, color:returnAmount>=0?T.positive:T.negative }}>{fmtMoney(returnAmount,{currency:cur, sign:returnAmount>0?"+":undefined})}</span>
                    </div>
                    <div style={{ ...tile, gridColumn:"span 2", display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", gap:"8px", fontSize:"13px" }}>
                      <span style={{ display:"flex", justifyContent:"space-between", gap:"6px" }}><span style={{ color:T.textSecondary }}>{t.priceReturn}</span><b className="n" style={{ color:returns.priceReturn>=0?T.positive:T.negative }}>{fmtPct(returns.priceReturn, { signed:true })}</b></span>
                      <span style={{ display:"flex", justifyContent:"space-between", gap:"6px" }}><span style={{ color:T.textSecondary }}>{t.incomeReturn}</span><b className="n" style={{ color:returns.incomeReturn>=0?T.positive:T.negative }}>{fmtPct(returns.incomeReturn, { signed:true })}</b></span>
                    </div>
                    <div style={{ gridColumn:"span 2", display:"grid", gridTemplateColumns:"repeat(3, minmax(0, 1fr))", gap:"8px" }}>
                      <div style={tile}><span style={tileLabel}>{t.positions}</span><span className="n" style={{ fontSize:"15px", fontWeight:700 }}>{nonCashCount}</span></div>
                      <div style={tile}><span style={tileLabel}>{yearLabel}</span><span style={{ fontSize:"15px", fontWeight:700 }}>{fmtMoney(pIncomeCurrentYear,{currency:cur})}</span>{depositYears.includes(currentYear) && <span style={{ display:"block", marginTop:"1px", fontSize:"11px", color:T.textMuted }}><DepositBasisMark years={[currentYear]}/></span>}</div>
                      <div style={tile}><span style={tileLabel}>{t.totalIncome}</span><span style={{ fontSize:"15px", fontWeight:700 }}>{fmtMoney(pIncome,{currency:cur})}</span></div>
                    </div>
                  </div>
                  <MovedIncomeLine years={movedYears} year={currentYear} style={{ marginTop:"6px" }}/>
                  {p.notes && <p style={{ margin:"10px 0 0", fontSize:"13px", color:T.textSecondary }}>{p.notes}</p>}
                </>
              )}
              <button type="button" onClick={()=>onViewInvestments?.(p)} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", width:"100%", marginTop:"12px", padding:"12px 0 0", border:"none", borderTop:`1px solid ${T.border}`, background:"transparent", fontSize:"13px", fontWeight:600, color:T.positive, cursor:"pointer", fontFamily:"inherit" }}>
                <span>{fillTemplate(t.viewInvestmentsCount, { n: nonCashCount })}</span><span aria-hidden="true">{isRTL ? "←" : "→"}</span>
              </button>
            </article>
          );
        })}
      </div>
      {portfolios.length===0 && (
        <div style={{ marginTop:"16px", border:`1px dashed ${T.borderStrong}`, borderRadius:"16px", padding:"28px", textAlign:"center", color:T.textPrimary }}>
          <div style={{ fontSize:"14px", fontWeight:600 }}>{(searchTerm.trim() || filterTarget || filterStatus) ? t.noPortfoliosMatch : t.noPortfolioData}</div>
          {(searchTerm.trim() || filterTarget || filterStatus) && <button type="button" onClick={() => { setSearchTerm(""); setFilterTarget(""); setFilterStatus(""); }} style={{ ...pfOutlineBtn, marginTop:"10px" }}>{t.clearFilters}</button>}
        </div>
      )}

      {deleteFor && (
        <Modal title={t.deletePortfolioTitle} onClose={() => setDeleteFor(null)} maxWidth="480px" closeOnEsc>
          <div style={{ fontSize:"14px", color:T.textPrimary, lineHeight:1.6, whiteSpace:"pre-line" }}>{deleteConfirmMessage(db, t, "portfolios", deleteFor).replace(/\s*(This can't be undone\.|لا يمكن التراجع عن هذا\.)\s*$/, "")}</div>
          <div style={{ fontSize:"13px", color:T.negative, marginTop:"8px", fontWeight:600 }}>{t.deleteCannotUndo}</div>
          <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"flex-end", gap:"8px", marginTop:"16px" }}>
            <Btn variant="secondary" onClick={() => setDeleteFor(null)}>{t.cancel}</Btn>
            {!deleteFor.is_hidden && <Btn variant="secondary" onClick={() => { const target = deleteFor; setDeleteFor(null); archivePortfolio(target); }}>{t.archiveInstead}</Btn>}
            <button type="button" onClick={() => { hardDeleteItem("portfolios", deleteFor.id); setDeleteFor(null); }} style={{ padding:"8px 18px", border:"none", borderRadius:"8px", background:"#b91c1c", color:"#fff", fontSize:"0.85rem", fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>{t.deleteItem}</button>
          </div>
        </Modal>
      )}

      {archiveNotice && (
        <div role="status" style={{ position:"fixed", bottom:"24px", insetInlineStart:"50%", transform:isRTL ? "translateX(50%)" : "translateX(-50%)", zIndex:500, display:"flex", alignItems:"center", gap:"12px", padding:"10px 14px", borderRadius:"12px", background:"#0f172a", color:"#f1f5f9", boxShadow:"0 12px 32px rgba(0,0,0,.3)", fontSize:"13px", maxWidth:"calc(100vw - 32px)" }}>
          <span style={{ minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{fillTemplate(t.portfolioArchivedToast, { name: archiveNotice.name })}</span>
          <button type="button" onClick={undoArchive} style={{ border:"none", background:"transparent", color:"#6ee7b7", fontWeight:700, cursor:"pointer", fontFamily:"inherit", fontSize:"13px" }}>{t.undoAction}</button>
          <button type="button" onClick={() => setArchiveNotice(null)} aria-label={t.closeNotice} style={{ border:"none", background:"transparent", color:"#94a3b8", cursor:"pointer", display:"flex", padding:0 }}><X size={15}/></button>
        </div>
      )}

    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════════
// CR-33: THE WINDOWS — one place for the portfolio, investment and transaction windows
// ═══════════════════════════════════════════════════════════════════════════════
// Every add / view / edit window of a record opens here, over the page that is showing. The
// page stays mounted under it, so closing goes back to the same tab, filters and scroll.
// The open windows are a stack: closing one goes back one step. The top one is shown, the
// one under it shows its top edge only, and older ones are hidden.
const WindowsContext = createContext(null);
const useWindows = () => useContext(WindowsContext);

// A page says whether a new record passes its current filters: true, false, or undefined
// when the page does not list that kind.
function useNewRecordCheck(isListed) {
  const windows = useWindows();
  useEffect(() => { windows.pageCheckRef.current = isListed; });
  useEffect(() => () => { windows.pageCheckRef.current = null; }, [windows]);
}

// A record deleted, or archived while its view is open, closes its window: one step back.
function useRecordGone({ id, record, viewing, onGone }) {
  const openedRef = useRef(null);
  if (openedRef.current?.id !== id) openedRef.current = { id, hidden: Boolean(record?.is_hidden) };
  const gone = Boolean(id) && (!record || (viewing && Boolean(record.is_hidden) && !openedRef.current.hidden));
  useEffect(() => {
    if (gone) onGone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);
  return gone;
}

const PHONE_WINDOW = 760;
const FUNDING_ROW_PHONE = "minmax(0, 1fr) 96px 20px"; // the source's name shows whole
const FUNDING_SELECT_PHONE = { paddingInline:"8px" };
// The bottom buttons of a window: on a phone each one fills its cell of a two-column grid.
const windowBtnStyle = (phone, full = false) => (phone ? { width:"100%", height:"44px", padding:"0 10px", ...(full ? { gridColumn:"1 / -1" } : {}) } : {});

// The reason line, the "why is it off" line, and the bottom buttons.
function WindowFooter({ error, note, children }) {
  const phone = useIsMobile(PHONE_WINDOW);
  const slot = useContext(WindowFooterContext);
  const line = { display:"flex", alignItems:"flex-start", gap:"8px", fontSize:"12.5px", lineHeight:1.6, margin:"12px 0 0" };
  const icon = { flexShrink:0, marginTop:"2px" };
  const content = (
    <>
      {error && <div role="alert" style={{ ...line, color:T.negative }}><AlertCircle size={15} style={icon}/><span>{error}</span></div>}
      {note && <div style={{ ...line, color:T.textMuted }}><Info size={15} style={icon}/><span>{note}</span></div>}
      <div style={phone
        ? { display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", gap:"8px", marginTop:"12px" }
        : { display:"flex", flexWrap:"wrap", alignItems:"center", justifyContent:"flex-end", gap:"10px", marginTop:"12px" }}>
        {children}
      </div>
    </>
  );
  if (!slot) return content;
  return slot.box ? createPortal(content, slot.box) : null;
}

// The outline "add" button of a view window. When it is off, the reason is in `reason`
// (also written above the buttons by WindowFooter, for a phone).
function WindowAddButton({ label, onClick, reason = "", full = false }) {
  const phone = useIsMobile(PHONE_WINDOW);
  // On two lines the text box stays as wide as the button, which leaves the "+" far from the
  // words: the box is cut to its longest line.
  const textRef = useRef(null);
  useLayoutEffect(() => {
    const text = textRef.current;
    if (!text) return undefined;
    const fit = () => {
      text.style.width = "";
      if (!phone) return;
      const range = document.createRange();
      range.selectNodeContents(text);
      const widest = Math.max(0, ...[...range.getClientRects()].map((line) => line.width));
      if (widest) text.style.width = `${Math.ceil(widest) + 1}px`;
    };
    fit();
    document.fonts?.ready?.then(fit);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(text.parentElement);
    return () => observer?.disconnect();
  }, [phone, label]);
  const [hover, setHover] = useState(false);
  const off = Boolean(reason);
  return (
    <button type="button" aria-disabled={off || undefined} data-app-tooltip={off ? reason : undefined}
      onClick={() => { if (!off) onClick(); }} onPointerEnter={(e) => setHover(e.pointerType === "mouse")} onPointerLeave={() => setHover(false)}
      style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", gap:"6px", borderRadius:"8px", padding:"8px 18px", fontSize:"0.85rem", fontWeight:500, fontFamily:"inherit",
        border:`1px solid color-mix(in srgb, ${T.positive} 45%, transparent)`, color:T.positive, background:!off && hover ? `color-mix(in srgb, ${T.positive} 8%, transparent)` : "transparent",
        cursor:off ? "not-allowed" : "pointer", opacity:off ? 0.5 : 1, ...(phone ? { ...windowBtnStyle(phone, full), padding:"0 6px", fontSize:"0.8rem", lineHeight:1.2 } : { marginInlineEnd:"auto" }) }}>
      <Plus size={14} style={{ flexShrink:0 }}/><span ref={textRef}>{label}</span>
    </button>
  );
}

// A portfolio or investment that is already chosen and can't change here.
function LockedField({ value }) {
  const side = useContext(AppContext)?.isRTL ? "right" : "left";
  return (
    <div aria-disabled="true" style={{ display:"flex", alignItems:"center", gap:"8px", padding:"9px 12px", background:T.surface2, border:`1px solid ${T.border}`, borderRadius:"8px", color:T.textInk2, fontSize:"0.9rem", cursor:"not-allowed" }}>
      <span dir="auto" style={{ flex:1, minWidth:0, overflowWrap:"anywhere", textAlign:side }}>{value || "—"}</span>
      <Lock size={13} color={T.textMuted} style={{ flexShrink:0 }}/>
    </div>
  );
}

// "Save" (saves and shows the record) and "Save & Close" in one button. The arrow brings up
// one button with the other choice; picking it runs at once and makes it the main one next
// time. The choice is kept per kind of window in the user's settings.
// onSave(choice) returns true when the record was saved.
function SaveSplitButton({ kind, onSave }) {
  const { db, updateDb, t } = useApp();
  const phone = useIsMobile(PHONE_WINDOW);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const boxRef = useRef(null);
  const arrowRef = useRef(null);
  const otherRef = useRef(null);
  const focusOtherRef = useRef(false);
  const main = db?.settings?.saveChoice?.[kind] === "close" ? "close" : "save";
  const other = main === "close" ? "save" : "close";
  const label = (choice) => (choice === "close" ? t.saveAndClose : t.save);
  const dark = document.documentElement.classList.contains("th-dark");
  const height = phone ? "44px" : "38px";

  useEffect(() => {
    if (!open) return undefined;
    if (focusOtherRef.current) otherRef.current?.focus();
    focusOtherRef.current = false;
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); arrowRef.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); };
  }, [open]);

  const run = (choice) => {
    setOpen(false);
    if (!onSave(choice) || choice === main) return;
    updateDb((prev) => ({ ...prev, settings: { ...prev.settings, saveChoice: { ...prev.settings?.saveChoice, [kind]: choice } } }));
  };
  const base = { height, border:"none", color:"#fff", fontSize:"0.85rem", fontWeight:500, fontFamily:"inherit", cursor:"pointer", display:"inline-flex", alignItems:"center", justifyContent:"center" };
  return (
    <div ref={boxRef} style={{ position:"relative", display:"inline-flex", borderRadius:"8px", boxShadow:"0 1px 3px rgba(4,120,87,.3)", ...(phone ? { width:"100%" } : {}) }}>
      {open && (
        <button ref={otherRef} type="button" onClick={() => run(other)}
          style={{ position:"absolute", bottom:"calc(100% + 8px)", insetInlineStart:0, width:"100%", height, zIndex:20, borderRadius:"8px", fontSize:"14px", fontWeight:500, fontFamily:"inherit", whiteSpace:"nowrap", padding:"0 6px", cursor:"pointer",
            color:T.positive, border:`1px solid color-mix(in srgb, ${T.positive} 55%, transparent)`, background:dark ? T.surface2 : T.bgCard,
            boxShadow:dark ? "0 0 0 4px #131c2e, 0 8px 22px rgba(0,0,0,.6), 0 1px 4px rgba(0,0,0,.5)" : "0 0 0 4px #fff, 0 6px 18px rgba(15,23,42,.22), 0 1px 4px rgba(15,23,42,.14)" }}>
          {label(other)}
        </button>
      )}
      <button type="button" data-save-main="" onClick={() => run(main)} onPointerEnter={(e) => setHover(e.pointerType === "mouse")} onPointerLeave={() => setHover(false)}
        style={{ ...base, flex:1, padding:phone ? "0 8px" : "0 18px", whiteSpace:"nowrap", background:hover ? T.primaryHover : T.primary, borderStartStartRadius:"8px", borderEndStartRadius:"8px" }}>
        {label(main)}
      </button>
      <button ref={arrowRef} type="button" aria-label={t.saveOptions} aria-expanded={open}
        onClick={(e) => { focusOtherRef.current = e.detail === 0; setOpen((value) => !value); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); if (open) otherRef.current?.focus(); else { focusOtherRef.current = true; setOpen(true); } } }}
        style={{ ...base, width:phone ? "44px" : "36px", flex:"none", padding:0, background:open ? T.primaryHover : T.primary, borderInlineStart:"1px solid rgba(255,255,255,.35)", borderStartEndRadius:"8px", borderEndEndRadius:"8px" }}>
        <ChevronDown size={14}/>
      </button>
    </div>
  );
}

// CR-11: a portfolio is active again: offer to re-activate its inactive investments.
function ReactivatePrompt({ reactivation, onClose }) {
  const { updateDb, t } = useApp();
  const [items, setItems] = useState(reactivation.items);
  const apply = () => {
    const chosen = new Set(items.filter((item) => item.checked).map((item) => item.id));
    if (chosen.size) {
      updateDb((prev) => ({
        ...prev,
        investments: (prev.investments || []).map((inv) => (chosen.has(inv.id) ? { ...inv, status: reactivation.status, statusByParent: false } : inv)),
      }));
    }
    onClose();
  };
  return (
    <Modal title={t.reactivateInvestmentsTitle} onClose={onClose} zIndex={400} closeOnEsc>
      <div style={{ fontSize:"0.82rem", color:T.textSecondary, marginBottom:"12px" }}>{t.reactivateInvestmentsIntro}</div>
      <div style={{ display:"grid", gap:"6px", maxHeight:"320px", overflowY:"auto", marginBottom:"14px" }}>
        {items.map((item) => (
          <label key={item.id} style={{ display:"flex", alignItems:"center", gap:"10px", padding:"8px 10px", border:`1px solid ${T.border}`, borderRadius:"8px", cursor:"pointer", fontSize:"0.84rem" }}>
            <input type="checkbox" checked={item.checked} onChange={(e) => {
              const checked = e.target.checked;
              setItems((prev) => prev.map((row) => (row.id === item.id ? { ...row, checked } : row)));
            }}/>
            <span style={{ flex:1, color:T.textPrimary, fontWeight:500 }}>{item.name}</span>
            <Chip color={statusColor(item.status)}>{item.status}</Chip>
          </label>
        ))}
      </div>
      <div style={{ display:"flex", justifyContent:"flex-end", gap:"10px" }}>
        <Btn variant="secondary" onClick={onClose}>{t.skip}</Btn>
        <Btn onClick={apply}>{t.activateSelected}</Btn>
      </div>
    </Modal>
  );
}

const openMenuButton = () => [...document.querySelectorAll('[aria-haspopup="menu"][aria-expanded="true"]')].pop() || null;
const windowOpener = () => {
  const active = document.activeElement;
  return active && active !== document.body && !active.closest('[role="menu"]') ? active : openMenuButton() || active;
};
function WindowHost({ children, onViewTransactions }) {
  const app = useApp();
  const { db, rawDb, t, isRTL, font } = app;
  const [stack, setStack] = useState([]);
  const [labels, setLabels] = useState({});
  const [prompt, setPrompt] = useState(null); // { type:"planLink", link } | { type:"reactivate", reactivation }
  const [toast, setToast] = useState(null);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const pageCheckRef = useRef(null);
  const newRecordsRef = useRef([]);
  const focusBackRef = useRef(null);
  const viewTransactionsRef = useRef(null);
  viewTransactionsRef.current = onViewTransactions;

  const windows = useMemo(() => {
    const close = (key) => {
      const entry = stackRef.current.find((item) => item.key === key);
      if (entry) focusBackRef.current = entry.returnFocus;
      setStack((prev) => prev.filter((item) => item.key !== key));
    };
    return {
      pageCheckRef,
      open: (entry) => {
        const opened = { ...entry, key:newRecordId(), returnFocus:windowOpener() };
        setStack((prev) => [...prev, opened]);
      },
      close,
      update: (key, patch) => setStack((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item))),
      setLabel: (key, label) => setLabels((prev) => (prev[key] === label ? prev : { ...prev, [key]:label })),
      // Transactions added one after the other: the new one takes the place of the window it
      // was added from, so closing goes back once to where the first one was opened.
      replaceOpener: (key) => setStack((prev) => {
        const at = prev.findIndex((item) => item.key === key);
        if (at < 1) return prev;
        const opener = prev[at - 1];
        return prev.filter((item) => item !== opener).map((item) => (item.key === key ? { ...item, returnFocus:opener.returnFocus } : item));
      }),
      noteNew: (kind, id) => { newRecordsRef.current.push({ kind, id }); },
      ask: setPrompt,
      // "Open in the Transactions page": leaves the windows and goes to the page.
      viewTransactions: viewTransactionsRef.current ? (inv) => { newRecordsRef.current = []; focusBackRef.current = null; setStack([]); viewTransactionsRef.current?.(inv); } : null,
    };
  }, []);

  // Back on the page: say so when a record saved here is hidden by the page's filters.
  useEffect(() => {
    if (stack.length || !newRecordsRef.current.length) return;
    const saved = newRecordsRef.current;
    newRecordsRef.current = [];
    const source = rawDb || db;
    const exists = ({ kind, id }) => (source?.[kind] || []).some((item) => item.id === id);
    if (saved.some((record) => exists(record) && pageCheckRef.current?.(record.kind, record.id) === false)) setToast({ stamp:Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack.length]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 10000);
    return () => clearTimeout(timer);
  }, [toast]);
  // The keyboard goes back to the button that opened the closed window.
  useEffect(() => {
    const target = focusBackRef.current;
    focusBackRef.current = null;
    if (!target?.isConnected || target === document.body) return undefined;
    target.focus?.({ preventScroll:true });
    if (document.activeElement === target) return undefined;
    // An element with its own transition is not focusable until the next frame.
    const frame = requestAnimationFrame(() => target.focus?.({ preventScroll:true }));
    return () => cancelAnimationFrame(frame);
  }, [stack]);

  // A record whose portfolio is in another country than the chosen one (a portfolio just
  // added there) is still shown by its window: that window reads all the data.
  const appAllCountries = useMemo(() => ({ ...app, db: rawDb || db }), [app, rawDb, db]);
  const inCountry = useMemo(() => new Set((db?.portfolios || []).map((p) => p.id)), [db?.portfolios]);
  const top = stack.length - 1;
  return (
    <WindowsContext.Provider value={windows}>
      {children}
      <div dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font }}>
        {stack.map((entry, index) => {
          const Window = { portfolio:PortfolioWindow, investment:InvestmentWindow, tx:TransactionWindow, trade:TradeWindow }[entry.type];
          const slot = {
            key:entry.key, hidden:index < top, edge:index === top && index > 0 ? labels[stack[index - 1].key] || "" : "",
            close:() => windows.close(entry.key), setLabel:(label) => windows.setLabel(entry.key, label),
            setPortfolio:(portfolioId) => windows.update(entry.key, { portfolioId }), replaceOpener:() => windows.replaceOpener(entry.key),
          };
          return (
            <AppContext.Provider key={entry.key} value={entry.portfolioId && !inCountry.has(entry.portfolioId) ? appAllCountries : app}>
              <Window entry={entry} slot={slot}/>
            </AppContext.Provider>
          );
        })}
        {prompt?.type === "planLink" && <PlanLinkPrompt link={prompt.link} onClose={() => setPrompt(null)}/>}
        {prompt?.type === "reactivate" && <ReactivatePrompt reactivation={prompt.reactivation} onClose={() => setPrompt(null)}/>}
        {toast && (
          <div role="status" style={{ position:"fixed", bottom:"24px", insetInlineStart:"50%", transform:isRTL ? "translateX(50%)" : "translateX(-50%)", zIndex:500, display:"flex", alignItems:"center", gap:"10px", padding:"10px 14px", borderRadius:"12px", background:"#0f172a", color:"#f1f5f9", boxShadow:"0 12px 32px rgba(0,0,0,.3)", fontSize:"13px", width:"max-content", maxWidth:"calc(100vw - 32px)" }}>
            <CheckCircle2 size={18} color="#34d399" style={{ flexShrink:0 }}/>
            <span style={{ minWidth:0 }}>{t.savedHiddenByFilter}</span>
            <button type="button" onClick={() => setToast(null)} aria-label={t.closeNotice} style={{ border:"none", background:"transparent", color:"#94a3b8", cursor:"pointer", display:"flex", padding:0 }}><X size={15}/></button>
          </div>
        )}
      </div>
    </WindowsContext.Provider>
  );
}

// CR-25: `previous` (text) marks a value a save just changed: the field glows and shows it.
function ReadOnlyField({ label, value, children, previous }) {
  const changed = previous !== undefined && previous !== null;
  return (
    <div style={{ padding:"10px", border:`1px solid ${changed ? T.emerald : T.border}`, borderRadius:"10px", background:changed ? `${T.emerald}14` : T.bgApp, transition:"background 0.4s ease, border-color 0.4s ease" }}>
      <div style={{ fontSize:"0.72rem", color:T.textMuted, marginBottom:"6px", fontWeight:700 }}>{label}</div>
      <div style={{ fontSize:"0.86rem", color:T.textPrimary, wordBreak:"break-word" }}>{children ?? (value || "—")}</div>
      {changed && <div style={{ fontSize:"0.7rem", color:T.textMuted, marginTop:"4px" }}>{previous}</div>}
    </div>
  );
}

// ─── CR-25: the investment window's Transactions tab and the cash statement ───
const LEDGER_COLORS = { all:T.textSecondary, income:T.positive, expense:T.negative, buy:T.info, sell:T.warning, deposit:T.positive, withdraw:T.warning, sale:T.info, profit:T.emerald, collection:T.negative };
// Newest first; the same date: the one added last first.
const newestFirst = (a, b) => String(b.date || "").localeCompare(String(a.date || ""))
  || String(b.created || "").localeCompare(String(a.created || ""))
  || String(b.id || "").localeCompare(String(a.id || ""));
const qtyText = (value) => num(value).toLocaleString("en-US", { maximumFractionDigits: 6 });

// The form fields of an investment (view and edit).
const investmentToForm = (inv) => ({ portfolioId:inv.portfolioId,name:inv.name,quantity:inv.quantity||"",purchasePrice:inv.purchasePrice||"",
  currentPrice:inv.currentPrice||"",inheritPrice:Boolean(inv.inheritPrice),purchaseDate:inv.purchaseDate||"",startDate:inv.startDate||"",endDate:inv.endDate||"",investmentMethod:inv.investmentMethod||"",investmentType:inv.investmentType||"",risk:inv.risk||"",funding:(inv.funding&&inv.funding.length?inv.funding:[{source:inv.source||"",amount:""}]),status:inv.status||"Active",notes:inv.notes||"" });

// What the Details tab shows that a transaction can change, as text (for the after-save note).
const investmentDetailsSnapshot = (db, inv) => {
  if (!inv) return {};
  const funding = parseFundingRows(inv.funding).map((row) => `${row.source || "—"}: ${num(row.amount).toFixed(2)}`).join(" · ");
  if (isCashInvestment(inv)) return { balance: num(inv.quantity).toFixed(2), funding };
  return {
    quantity: qtyText(inv.quantity),
    purchasePrice: num(inv.purchasePrice).toFixed(priceDecimals(num(inv.purchasePrice))),
    currentPrice: (() => { const v = num(inv.inheritPrice ? portfolioCurrentPrice(db, inv.portfolioId) : inv.currentPrice); return v.toFixed(priceDecimals(v)); })(),
    balance: (num(inv.quantity) * num(inv.purchasePrice)).toFixed(2),
    status: String(inv.status || ""),
    funding,
  };
};

// All the transactions of one investment: income/expense (with the automatic sale profit)
// and buy/sell. Archived ones are left out, like on the Transactions page. CR-34: an income or
// expense is dated by its due date.
function buildInvestmentLedger(db, inv) {
  if (!inv) return [];
  const rows = [];
  (db?.transactions || []).forEach((tx) => {
    if (tx.investmentId !== inv.id || tx.is_hidden || (tx.type !== "income" && tx.type !== "expense")) return;
    rows.push({ key:`tx_${tx.id}`, id:tx.id, source:"tx", kind:tx.type, record:tx, date:String(shownDueDate(tx)).slice(0, 10), created:tx.created_at || "",
      amount:num(tx.amount), cancelled:isCancelledTransaction(tx), auto:isSaleProfitTransaction(tx) });
  });
  (db?.trades || []).forEach((trade) => {
    if (trade.investmentId !== inv.id || (trade.kind !== TRADE_KINDS.BUY && trade.kind !== TRADE_KINDS.SELL)) return;
    rows.push({ key:`tr_${trade.id}`, id:trade.id, source:"trade", kind:trade.kind, record:trade, date:String(trade.date || "").slice(0, 10), created:trade.created_at || "",
      amount:num(trade.amount), quantity:num(trade.quantity), price:num(trade.price), realized:num(trade.realized) });
  });
  return rows.sort(newestFirst);
}

// The cash statement: the same movements the cash balance is worked out from (cashEntries),
// with the balance after each one over all movements. Newest first.
function buildCashStatement(db, inv) {
  if (!inv) return [];
  const tradesById = new Map((db?.trades || []).map((x) => [x.id, x]));
  const txById = new Map((db?.transactions || []).map((x) => [x.id, x]));
  const investmentsById = new Map((db?.investments || []).map((x) => [x.id, x]));
  let balance = 0;
  return cashEntries(db, inv.portfolioId, inv.id).map((entry) => {
    balance += entry.delta;
    const trade = tradesById.get(entry.id);
    const record = trade || txById.get(entry.txId ?? entry.id) || null;
    // CR-27: profit = deposited income (+), collection = income withdrawn to the user's account (−).
    const kind = entry.kind || (trade ? (trade.kind === TRADE_KINDS.SELL ? "sale" : trade.kind) : "profit");
    const fromName = kind === "sale" || kind === "profit" || kind === "collection" ? (investmentsById.get(record?.investmentId)?.name || "") : "";
    return { key:entry.id, id:entry.id, kind, record, date:String(entry.date || "").slice(0, 10), created:entry.created_at || "",
      amount:Math.abs(entry.delta), delta:entry.delta, balance:cleanMoney(balance), fromName };
  }).reverse();
}

function QuickFilterChips({ options, value, onChange }) {
  return (
    <div style={{ display:"flex", flexWrap:"wrap", gap:"6px", marginBottom:"10px" }}>
      {options.map((option) => {
        const active = value === option.key;
        const color = LEDGER_COLORS[option.key] || T.textSecondary;
        return (
          <button key={option.key} type="button" onClick={() => onChange(option.key)} aria-pressed={active}
            style={{ display:"inline-flex", alignItems:"center", gap:"6px", padding:"4px 11px", borderRadius:"100px", cursor:"pointer", fontSize:"0.76rem", fontWeight:600,
              border:`1px solid ${active ? color : T.border}`, background:active ? `${tint(color, 9)}` : T.bgCard, color:active ? color : T.textSecondary }}>
            <span style={{ width:"7px", height:"7px", borderRadius:"50%", background:color }}/>
            {option.label}
            <span style={{ fontSize:"0.7rem", color:active ? color : T.textMuted }}>{option.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function TotalsStrip({ items }) {
  return (
    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(150px, 1fr))", gap:"8px", marginBottom:"10px" }}>
      {items.map((item) => (
        <div key={item.label} style={{ padding:"8px 10px", border:`1px solid ${T.border}`, borderRadius:"9px", background:T.bgApp }}>
          <div style={{ fontSize:"0.7rem", color:T.textMuted, marginBottom:"3px" }}>{item.label}</div>
          <div style={{ fontSize:"0.9rem", fontWeight:700, color:item.color || T.textPrimary }}>{item.value}</div>
        </div>
      ))}
    </div>
  );
}

function OpenTransactionsPageLink({ onOpenPage }) {
  const { t } = useApp();
  if (!onOpenPage) return null;
  return (
    <div style={{ marginTop:"10px" }}>
      <button type="button" onClick={onOpenPage} style={{ background:"none", border:"none", padding:0, cursor:"pointer", color:T.info, fontSize:"0.8rem", fontWeight:600, textDecoration:"underline" }}>
        {t.openInTransactionsPage}
      </button>
    </div>
  );
}

// The Transactions tab of a (non-cash) investment window.
function InvestmentLedgerPanel({ rows, currency, filter, onFilterChange, highlightIds = [], onOpenRow, onOpenPage }) {
  const { t, isRTL } = useApp();
  const maskText = useMaskText();
  const counts = { all: rows.length };
  ["income", "expense", "buy", "sell"].forEach((kind) => { counts[kind] = rows.filter((row) => row.kind === kind).length; });
  const shown = filter === "all" ? rows : rows.filter((row) => row.kind === filter);
  const live = rows.filter((row) => !row.cancelled);
  const ofKind = (kind) => live.filter((row) => row.kind === kind);
  const sum = (list, key = "amount") => list.reduce((total, row) => total + num(row[key]), 0);
  const money = (value, sign) => fmtMoney(value, { currency, decimals:2, sign });
  const totals = (() => {
    if (filter === "income") {
      const income = ofKind("income");
      return [
        { label:t.totalLabel, value:money(sum(income)), color:T.positive },
        { label:t.collectedOfIt, value:money(sum(income.filter((row) => isCollectedTransaction(row.record)))) },
        { label:t.depositedOfIt, value:money(sum(income.filter((row) => isDepositedTransaction(row.record) && !isCollectedTransaction(row.record)))) },
      ];
    }
    if (filter === "expense") {
      const expense = ofKind("expense");
      return [{ label:t.totalLabel, value:money(sum(expense)), color:T.negative }, { label:t.countLabel, value:String(expense.length) }];
    }
    if (filter === "buy" || filter === "sell") {
      const list = ofKind(filter);
      const total = sum(list);
      const quantity = sum(list, "quantity");
      return [
        { label:t.totalLabel, value:money(total), color:LEDGER_COLORS[filter] },
        { label:t.quantity, value:maskText(qtyText(quantity)) },
        filter === "buy"
          ? { label:t.avgUnitPrice, value:money(quantity > 0 ? total / quantity : 0) }
          : (() => { const realized = sum(list, "realized"); return { label:t.realizedProfit, value:money(Math.abs(realized), realized < 0 ? "-" : undefined), color:realized < 0 ? T.negative : T.positive }; })(),
      ];
    }
    const net = sum(ofKind("income")) - sum(ofKind("expense"));
    return [
      { label:t.totalBuy, value:money(sum(ofKind("buy"))) },
      { label:t.totalSell, value:money(sum(ofKind("sell"))) },
      { label:t.netIncomeExpense, value:money(Math.abs(net), net < 0 ? "-" : undefined), color:net < 0 ? T.negative : T.positive },
    ];
  })();
  const labelOf = { income:t.income, expense:t.expense, buy:t.buy, sell:t.sell };
  return (
    <div>
      <QuickFilterChips value={filter} onChange={onFilterChange}
        options={[{ key:"all", label:t.allLabel }, ...["income", "expense", "buy", "sell"].map((kind) => ({ key:kind, label:labelOf[kind] }))].map((option) => ({ ...option, count:counts[option.key] }))}/>
      <TotalsStrip items={totals}/>
      {!shown.length ? (
        <div style={{ padding:"18px 10px", textAlign:"center", color:T.textMuted, fontSize:"0.8rem", border:`1px dashed ${T.border}`, borderRadius:"10px" }}>
          {rows.length ? t.noTxOfType : t.noTxYet}
        </div>
      ) : (
        <div style={{ display:"grid", gap:"6px", maxHeight:"46vh", overflowY:"auto", paddingInlineEnd:"2px" }}>
          {shown.map((row) => {
            const color = LEDGER_COLORS[row.kind];
            const highlighted = highlightIds.includes(row.id);
            const detail = row.source === "trade"
              ? maskText(`${qtyText(row.quantity)} × ${fmtMoneyText(row.price, { currency, decimals:priceDecimals(row.price) })}`)
              : [row.record.category, transactionStatusLabel(row.record.status, t)].filter(Boolean).join(" · ");
            return (
              <button key={row.key} type="button" onClick={() => onOpenRow?.(row)}
                style={{ display:"flex", alignItems:"center", gap:"10px", flexWrap:"wrap", width:"100%", padding:"8px 10px", borderRadius:"9px", cursor:"pointer",
                  textAlign:isRTL ? "right" : "left", border:`1px solid ${highlighted ? T.emerald : T.border}`, background:highlighted ? `${T.emerald}14` : T.bgCard,
                  opacity:row.cancelled ? 0.6 : 1, transition:"background 0.4s ease" }}
                onMouseEnter={(e) => { if (!highlighted) e.currentTarget.style.background = T.bgApp; }}
                onMouseLeave={(e) => { if (!highlighted) e.currentTarget.style.background = T.bgCard; }}>
                <span style={{ minWidth:"62px", fontSize:"0.72rem", fontWeight:700, color, padding:"2px 8px", borderRadius:"100px", background:`${tint(color, 9)}`, textAlign:"center" }}>{labelOf[row.kind]}</span>
                <span style={{ fontSize:"0.76rem", color:T.textSecondary, minWidth:"78px" }} dir="ltr">{formatDateDisplay(row.date) || "—"}</span>
                <span style={{ flex:"1 1 140px", minWidth:0, fontSize:"0.78rem", color:T.textPrimary, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                  {detail}
                  {row.auto && <span style={{ marginInlineStart:"6px", fontSize:"0.68rem", color:T.textMuted }}>({t.autoFromSale})</span>}
                </span>
                <span style={{ fontSize:"0.82rem", fontWeight:700, color, textDecoration:row.cancelled ? "line-through" : "none" }}>{fmtMoney(row.amount, { currency, decimals:2 })}</span>
              </button>
            );
          })}
        </div>
      )}
      <OpenTransactionsPageLink onOpenPage={onOpenPage}/>
    </div>
  );
}

// The cash account's balance and its four totals (top of its Details tab).
function CashBalanceSummary({ rows, balance, currency, previous }) {
  const { t } = useApp();
  const tile = (kind, label) => {
    const list = rows.filter((row) => row.kind === kind);
    return { kind, label, total:list.reduce((sum, row) => sum + row.amount, 0), count:list.length };
  };
  const tiles = [tile("deposit", t.deposit), tile("sale", t.saleProceeds), tile("profit", t.depositedProfits), tile("withdraw", t.withdraw), tile("collection", t.profitsWithdrawn)];
  return (
    <div style={{ padding:"14px", border:`1px solid ${previous ? T.emerald : T.border}`, borderRadius:"12px", background:previous ? `${T.emerald}10` : T.bgApp, transition:"background 0.4s ease" }}>
      <div style={{ fontSize:"0.74rem", color:T.textMuted, fontWeight:700 }}>{t.cashBalance}</div>
      <div style={{ fontSize:"1.7rem", fontWeight:700, color:T.textPrimary, margin:"4px 0 2px" }}>{fmtMoney(balance, { currency, decimals:2 })}</div>
      {previous && <div style={{ fontSize:"0.72rem", color:T.textMuted, marginBottom:"6px" }}>{previous}</div>}
      {balance < -MONEY_TOLERANCE && (
        // CR-27: old data rebuilt under the new rule may end below zero. Shown as it is.
        <div role="alert" style={{ display:"flex", alignItems:"flex-start", gap:"8px", marginTop:"8px", padding:"8px 10px", borderRadius:"9px", border:`1px solid ${tint(T.negative, 40)}`, background:T.negativeBg, color:T.negative, fontSize:"0.76rem", fontWeight:600 }}>
          <AlertCircle size={15} style={{ flexShrink:0, marginTop:"1px" }}/>
          <span>{t.cashNegativeWarning}</span>
        </div>
      )}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(130px, 1fr))", gap:"8px", marginTop:"10px" }}>
        {tiles.map((item) => (
          <div key={item.kind} style={{ padding:"8px 10px", borderRadius:"9px", background:T.bgCard, border:`1px solid ${T.border}` }}>
            <div style={{ display:"flex", alignItems:"center", gap:"6px", fontSize:"0.72rem", color:T.textMuted }}>
              <span style={{ width:"7px", height:"7px", borderRadius:"50%", background:LEDGER_COLORS[item.kind] }}/>{item.label}
            </div>
            <div style={{ fontSize:"0.88rem", fontWeight:700, color:LEDGER_COLORS[item.kind], marginTop:"3px" }}>{fmtMoney(item.total, { currency, decimals:2 })}</div>
            <div style={{ fontSize:"0.68rem", color:T.textMuted }}>{countPhrase(t.recordsCount, item.count)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// The cash account's statement tab. Only deposits and withdrawals open for editing: sale
// money and collected profit belong to their investments (tooltip names the investment).
function CashStatementPanel({ rows, currency, filter, onFilterChange, highlightIds = [], onOpenRow, onOpenPage }) {
  const { t } = useApp();
  const labelOf = { deposit:t.deposit, withdraw:t.withdraw, sale:t.saleProceeds, profit:t.depositedProfits, collection:t.profitsWithdrawn };
  const kinds = ["deposit", "withdraw", "sale", "profit", "collection"];
  const shown = filter === "all" ? rows : rows.filter((row) => row.kind === filter);
  const cell = { padding:"7px 8px", borderBottom:`1px solid ${T.border}`, fontSize:"0.78rem", whiteSpace:"nowrap" };
  return (
    <div>
      <QuickFilterChips value={filter} onChange={onFilterChange}
        options={[{ key:"all", label:t.allLabel, count:rows.length }, ...kinds.map((kind) => ({ key:kind, label:labelOf[kind], count:rows.filter((row) => row.kind === kind).length }))]}/>
      {filter !== "all" && <TotalsStrip items={[{ label:t.totalLabel, value:fmtMoney(shown.reduce((sum, row) => sum + row.amount, 0), { currency, decimals:2 }), color:LEDGER_COLORS[filter] }]}/>}
      {!shown.length ? (
        <div style={{ padding:"18px 10px", textAlign:"center", color:T.textMuted, fontSize:"0.8rem", border:`1px dashed ${T.border}`, borderRadius:"10px" }}>
          {rows.length ? t.noTxOfType : t.noTxYet}
        </div>
      ) : (
        <div style={{ maxHeight:"46vh", overflow:"auto", border:`1px solid ${T.border}`, borderRadius:"10px" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead>
              <tr style={{ background:T.bgApp, color:T.textMuted }}>
                {[t.date, t.stmtMovement, t.stmtIn, t.stmtOut, t.stmtBalanceAfter].map((head) => (
                  <th key={head} style={{ ...cell, fontWeight:700, fontSize:"0.72rem", textAlign:"start", position:"sticky", top:0, background:T.bgApp }}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const editable = row.kind === "deposit" || row.kind === "withdraw";
                const highlighted = highlightIds.includes(row.id);
                const color = LEDGER_COLORS[row.kind];
                return (
                  <tr key={row.key} onClick={() => editable && onOpenRow?.({ source:"trade", kind:row.kind, record:row.record, id:row.id })}
                    data-app-tooltip={editable ? undefined : fillMessage(t.autoFromInvestment, { name:row.fromName || "—" })}
                    style={{ cursor:editable ? "pointer" : "default", background:highlighted ? `${T.emerald}14` : "transparent", transition:"background 0.4s ease" }}
                    onMouseEnter={(e) => { if (editable && !highlighted) e.currentTarget.style.background = T.bgApp; }}
                    onMouseLeave={(e) => { if (!highlighted) e.currentTarget.style.background = "transparent"; }}>
                    <td style={{ ...cell, color:T.textSecondary }} dir="ltr">{formatDateDisplay(row.date) || "—"}</td>
                    <td style={cell}>
                      <span style={{ fontWeight:700, color }}>{labelOf[row.kind]}</span>
                      {!editable && <span style={{ marginInlineStart:"6px", fontSize:"0.68rem", color:T.textMuted }}>({fillMessage(t.autoFromInvestment, { name:row.fromName || "—" })})</span>}
                    </td>
                    <td style={{ ...cell, color:T.positive }}>{row.delta > 0 ? fmtMoney(row.amount, { currency, decimals:2 }) : ""}</td>
                    <td style={{ ...cell, color:T.negative }}>{row.delta < 0 ? fmtMoney(row.amount, { currency, decimals:2 }) : ""}</td>
                    <td style={{ ...cell, fontWeight:700, color:T.textPrimary }}>{fmtMoney(row.balance, { currency, decimals:2 })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ marginTop:"6px", fontSize:"0.72rem", color:T.textMuted }}>{t.runningBalanceNote}</div>
      <OpenTransactionsPageLink onOpenPage={onOpenPage}/>
    </div>
  );
}

// "Add transaction" with the type picker opening above the button. Esc closes the menu only.
function AddTransactionMenuButton({ label, options, onChoose, buttonStyle }) {
  const { isRTL } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); };
  }, [open]);
  return (
    <div ref={ref} style={{ position:"relative", ...(buttonStyle?.width ? {} : { marginInlineEnd:"auto" }) }}>
      <Btn menuOpen={open} style={buttonStyle} icon={<Plus size={15}/>} onClick={() => setOpen((value) => !value)}>{label}</Btn>
      {open && (
        <div role="menu" dir={isRTL ? "rtl" : "ltr"} style={{ position:"absolute", bottom:"calc(100% + 6px)", [isRTL ? "right" : "left"]:0, zIndex:13000, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"10px", minWidth:"170px", boxShadow:"0 8px 28px rgba(0,0,0,0.15)", overflow:"hidden" }}>
          {options.map((option) => (
            <button key={option.key} type="button" role="menuitem" aria-disabled={option.disabled || undefined}
              data-app-tooltip={option.disabled ? option.hint : undefined}
              onClick={() => { if (option.disabled) return; setOpen(false); onChoose(option.key); }}
              onMouseEnter={(e) => { if (!option.disabled) e.currentTarget.style.background = T.bgApp; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
              style={{ display:"block", width:"100%", padding:"9px 14px", background:"transparent", border:"none", color:option.disabled ? T.textMuted : option.color, opacity:option.disabled ? 0.55 : 1, fontSize:"0.8rem", fontWeight:600, cursor:option.disabled ? "not-allowed" : "pointer", textAlign:isRTL ? "right" : "left" }}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SplitFundingTags({ funding = [], currency = "USD" }) {
  const normalized = Array.isArray(funding)
    ? funding
    : String(funding || "")
      .split("|")
      .map((part) => {
        const [source, ...amountParts] = part.split(":");
        return { source:source?.trim(), amount:amountParts.join(":").trim() };
      });
  const rows = normalized.filter((item) => String(item?.source || item?.amount || "").trim());
  if (!rows.length) return "—";
  return (
    <div style={{ display:"flex", flexWrap:"wrap", gap:"6px" }}>
      {rows.map((item, idx) => (
        <span key={`${item.source || "split"}-${idx}`} style={{ display:"inline-flex", alignItems:"center", gap:"6px", padding:"5px 9px", borderRadius:"999px", background:"color-mix(in srgb, var(--pos) 12%, transparent)", border:"1px solid color-mix(in srgb, var(--pos) 22%, transparent)", color:T.positive, fontSize:"0.76rem", fontWeight:700 }}>
          <span>{item.source || "—"}</span>
          <span style={{ color:T.textSecondary, fontWeight:600 }}>{item.amount ? fmtMoney(item.amount, { currency }) : "—"}</span>
        </span>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// INVESTMENTS TAB
// ═══════════════════════════════════════════════════════════════════════════════
// ─── CR-33: the portfolio window (add, view, edit) ───────────────────────────
const portfolioToForm = (p) => ({ name:p.name,country:p.country || "",type:p.type,target:p.target||"",current_price:p.current_price??"",risk:p.risk,currency:p.currency,status:p.status||"Active",color:p.color||T.chart[0],notes:p.notes||"" });

// entry: { mode: "create" | "view" | "edit", id }
function PortfolioWindow({ entry, slot }) {
  const { db, tryPatchItem, tryAddItem, t, isRTL, selectedCountry } = useApp();
  const windows = useWindows();
  const maskText = useMaskText();
  const phone = useIsMobile(PHONE_WINDOW);
  const [itemId, setItemId] = useState(entry.id || "");
  const [modalMode, setModalMode] = useState(entry.mode);
  const [editFromView, setEditFromView] = useState(false);
  const record = itemId ? (db?.portfolios || []).find((p) => p.id === itemId) || null : null;
  const [form, setForm] = useState(() => (record ? portfolioToForm(record)
    : { name:"", country:selectedCountry?.name || "", type:"", target:"",current_price:"",risk:"",currency:"USD",status:"Active",color:T.chart[0],notes:"" }));
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  const [formError, setFormError] = useState("");
  const [invalidFields, setInvalidFields] = useState({});
  const f = k => v => setForm(p=>({...p,[k]:v}));
  const statusOpts = ((db?.settings?.investmentStatuses&&db.settings.investmentStatuses.length)?db.settings.investmentStatuses:["Active","Paused","Closed"]).map((v)=>({ value:v, label:v }));
  const gone = useRecordGone({ id:itemId, record, viewing:modalMode === "view", onGone:slot.close });

  const label = modalMode === "create" ? t.addPortfolio : `${modalMode === "edit" ? t.editPortfolioTitle : `${t.view} ${t.portfolio}`} · ${record?.name || ""}`;
  useEffect(() => { slot.setLabel(label); });

  const keepTyped = () => modalMode !== "view" && JSON.stringify(form) !== baseline && !window.confirm(t.discardChangesConfirm);
  const requestClose = () => { if (!keepTyped()) slot.close(); };
  const startEdit = () => {
    const next = portfolioToForm(record);
    setForm(next); setBaseline(JSON.stringify(next));
    setFormError(""); setInvalidFields({}); setEditFromView(true); setModalMode("edit");
  };
  const cancelEdit = () => {
    if (keepTyped()) return;
    if (!editFromView) { slot.close(); return; }
    setFormError(""); setInvalidFields({}); setModalMode("view");
  };

  // Returns true when the portfolio was saved.
  const handleSave = (choice) => {
    const nextInvalid = {
      name: !form.name.trim(),
      type: !form.type,
      risk: !form.risk,
      status: !form.status,
      target: !form.target,
      currency: !form.currency,
      country: !form.country,
    };
    setInvalidFields(nextInvalid);
    if (Object.values(nextInvalid).some(Boolean)) {
      setFormError(t.requiredFieldsError);
      return false;
    }
    const result = record ? tryPatchItem("portfolios", record.id, form) : tryAddItem("portfolios", form);
    if (!result.ok) { setFormError(result.message || t.notSavedPreview); return false; }
    setFormError("");
    if (record) {
      // CR-11: the portfolio is active again: offer to re-activate its inactive investments.
      // Those that were closed with the portfolio are ticked; those closed on their own are not.
      if (!isActiveInvestment(record) && isActiveInvestment(form)) {
        const items = (db?.investments || [])
          .filter((inv) => inv.portfolioId === record.id && !isCashInvestment(inv) && !inv.is_hidden && !isActiveInvestment(inv))
          .map((inv) => ({ id: inv.id, name: inv.name || "—", status: inv.status || "—", checked: Boolean(inv.statusByParent) }));
        if (items.length) windows.ask({ type:"reactivate", reactivation:{ portfolioId: record.id, status: form.status, items } });
      }
    } else {
      // CR-31: a planned portfolio with the same name can be linked to the new one.
      const plannedMatch = findPlannedPortfolioMatch(visible(db?.plannedPortfolios || []), result.item);
      if (plannedMatch) windows.ask({ type:"planLink", link:{ kind:"portfolio", planned:plannedMatch, targetId:result.item.id } });
      windows.noteNew("portfolios", result.item.id);
    }
    if (choice === "close") { slot.close(); return true; }
    if (!record) { slot.setPortfolio(result.item.id); setItemId(result.item.id); }
    setModalMode("view");
    return true;
  };
  const addInvestment = () => windows.open({ type:"investment", mode:"create", portfolioId:record.id, prefill:{ portfolioId:record.id }, lockPortfolio:true });

  if (gone) return null;
  const shown = modalMode === "view" ? portfolioToForm(record) : form;
  const cell = windowBtnStyle(phone);
  return (
    <Modal slot={slot} title={modalMode==="create"?t.addPortfolio:modalMode==="edit"?t.editPortfolioTitle:`${t.view} ${t.portfolio}`} onClose={requestClose} closeOnEsc>
      {modalMode === "view" ? (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))", gap:"10px" }}>
          <ReadOnlyField label={t.name} value={shown.name} />
          <ReadOnlyField label={t.country} value={shown.country} />
          <ReadOnlyField label={t.type} value={shown.type} />
          <ReadOnlyField label={t.investmentTargets} value={shown.target} />
          <ReadOnlyField label={t.currentPrice} value={shown.current_price === "" || shown.current_price == null ? shown.current_price : maskText(String(shown.current_price))} />
          <ReadOnlyField label={t.risk} value={shown.risk} />
          <ReadOnlyField label={t.currency} value={shown.currency} />
          <ReadOnlyField label={t.status} value={shown.status} />
          <ReadOnlyField label={t.color} value={shown.color} />
          <ReadOnlyField label={t.notes} value={shown.notes} />
        </div>
      ) : (
        <>
          <div style={{ display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:"12px" }}>
            <FormField label={t.name} required><Input value={form.name} onChange={e=>{f("name")(e.target.value);setInvalidFields(prev=>({...prev,name:false}));}} invalid={invalidFields.name} isRTL={isRTL} placeholder={t.name}/></FormField>
            <FormField label={t.country} required><Select value={form.country} onChange={e=>{f("country")(e.target.value);setInvalidFields(prev=>({...prev,country:false}));}} invalid={invalidFields.country} options={db?.settings?.countries||[]} placeholder={t.country} isRTL={isRTL}/></FormField>
          </div>
          <div style={{ display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:"12px" }}>
            <FormField label={t.type} required><Select value={form.type} onChange={e=>{f("type")(e.target.value);setInvalidFields(prev=>({...prev,type:false}));}} invalid={invalidFields.type} options={db?.settings?.portfolioTypes||[]} placeholder={t.selectType} isRTL={isRTL}/></FormField>
            <FormField label={t.investmentTargets} required><Select value={form.target} onChange={e=>{f("target")(e.target.value);setInvalidFields(prev=>({...prev,target:false}));}} invalid={invalidFields.target} options={db?.settings?.investmentTargets||[]} placeholder={t.investmentTargets} isRTL={isRTL}/></FormField>
          </div>
          <div style={{ display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:"12px" }}>
            <FormField label={t.currentPrice}><Input type="number" value={form.current_price} onChange={e=>f("current_price")(e.target.value)} isRTL={isRTL} placeholder="0.00"/></FormField>
            <FormField label={t.currency} required><Select value={form.currency} onChange={e=>{f("currency")(e.target.value);setInvalidFields(prev=>({...prev,currency:false}));}} invalid={invalidFields.currency} options={db?.settings?.currencies||[]} placeholder={t.selectCurrency} isRTL={isRTL}/></FormField>
          </div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:"12px" }}>
            <FormField label={t.risk} required><Select value={form.risk} onChange={e=>{f("risk")(e.target.value);setInvalidFields(prev=>({...prev,risk:false}));}} invalid={invalidFields.risk} options={db?.settings?.riskLevels||[]} placeholder={t.selectRisk} isRTL={isRTL}/></FormField>
            <FormField label={t.status} required><Select value={form.status} onChange={e=>{f("status")(e.target.value);setInvalidFields(prev=>({...prev,status:false}));}} invalid={invalidFields.status} options={statusOpts} isRTL={isRTL}/></FormField>
          </div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:"12px" }}>
            <FormField label={t.color}><Input type="color" value={form.color} onChange={e=>f("color")(e.target.value)} isRTL={isRTL}/></FormField>
            <div />
          </div>
          <FormField label={t.notes}><Input value={form.notes} onChange={e=>f("notes")(e.target.value)} isRTL={isRTL} placeholder={`(${t.optional})`}/></FormField>
        </>
      )}
      <WindowFooter error={modalMode === "view" ? "" : formError}>
        {modalMode==="view" && (() => {
          const add = <WindowAddButton key="add" full label={t.addInvestment} onClick={addInvestment}/>;
          return (<>
            {!phone && add}
            <Btn style={cell} onClick={startEdit}>{t.editInModal}</Btn>
            <Btn style={cell} variant="secondary" onClick={slot.close}>{t.returnLabel}</Btn>
            {phone && add}
          </>);
        })()}
        {modalMode==="edit" && (<>
          <SaveSplitButton kind="portfolio" onSave={handleSave}/>
          <Btn style={cell} variant="secondary" onClick={cancelEdit}>{t.cancel}</Btn>
        </>)}
        {modalMode==="create" && (<>
          <Btn style={cell} variant="secondary" onClick={requestClose}>{t.cancel}</Btn>
          <SaveSplitButton kind="portfolio" onSave={handleSave}/>
        </>)}
      </WindowFooter>
    </Modal>
  );
}

// ─── CR-33: the investment window (add, view, edit) ──────────────────────────
// The transaction types that can be added to an investment, with the reason when one is off.
// inWindow: the investment window and the transaction windows also check the cash account.
const transactionTypeOptions = (inv, t, db, inWindow = false) => {
  if (!inv) return [];
  if (!isCashInvestment(inv)) return [
    { key:"income", label:t.income, color:T.positive },
    { key:"expense", label:t.expense, color:T.negative },
    { key:TRADE_KINDS.BUY, label:t.buy, color:T.info },
    // Nothing to sell while the quantity is zero.
    { key:TRADE_KINDS.SELL, label:t.sell, color:T.warning, disabled: !(num(inv.quantity) > 0), hint: t.sellNeedsQuantity },
  ];
  const portfolio = (db?.portfolios || []).find((item) => item.id === inv.portfolioId);
  const archived = Boolean(portfolio?.is_hidden);
  return [
    { key:TRADE_KINDS.DEPOSIT, label:t.deposit, color:T.positive, ...(inWindow ? { disabled: archived || !isPortfolioActiveForCash(portfolio), hint: archived ? t.portfolioArchivedNoCash : t.depositNotActive } : {}) },
    { key:TRADE_KINDS.WITHDRAW, label:t.withdraw, color:T.warning, ...(inWindow ? { disabled: archived || !(num(inv.quantity) > MONEY_TOLERANCE), hint: archived ? t.portfolioArchivedNoCash : t.withdrawNeedsBalance } : {}) },
  ];
};

// Opens the add window of a transaction type for an investment, with the portfolio and the
// investment chosen and locked.
const openAddTransaction = (windows, inv, kind, extra = {}) => {
  if (kind === "income" || kind === "expense") {
    windows.open({ type:"tx", portfolioId:inv.portfolioId, request:{ mode:"create", prefill:{ type:kind, portfolioId:inv.portfolioId, investmentId:inv.id }, lockScope:true }, ...extra });
    return;
  }
  windows.open({ type:"trade", mode:"create", kind, portfolioId:inv.portfolioId, presetPortfolioId:inv.portfolioId, presetInvestmentId:isCashInvestment(inv) ? "" : inv.id, lockScope:true, ...extra });
};

const EMPTY_INVESTMENT = { portfolioId:"",name:"",quantity:"",purchasePrice:"",currentPrice:"",inheritPrice:false,purchaseDate:"",startDate:"",endDate:"",investmentMethod:"",investmentType:"",risk:"",funding:[{source:"",amount:""}],status:"Active",notes:"" };

// entry: { mode: "create" | "view", id, prefill, lockPortfolio }
function InvestmentWindow({ entry, slot }) {
  const { db, tryUpdateDb, tryPatchItem, addItem, patchItem, hardDeleteItem, t, isRTL } = useApp();
  const windows = useWindows();
  const maskText = useMaskText();
  const phone = useIsMobile(PHONE_WINDOW);
  const [itemId, setItemId] = useState(entry.id || "");
  const [modalMode, setModalMode] = useState(entry.mode);
  const portfolios = useMemo(() => visible(db?.portfolios||[]), [db?.portfolios]);
  const investments = db?.investments||[];
  const priceHistory = db?.priceHistory || [];
  // CR-25: the window reads the investment live and has two tabs.
  const viewInv = itemId ? investments.find((inv) => inv.id === itemId) || null : null;
  const editItem = viewInv;
  const [form, setForm] = useState(() => ({ ...EMPTY_INVESTMENT, ...(entry.prefill || {}) }));
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  const [formError, setFormError] = useState("");
  const [invalidFields, setInvalidFields] = useState({});
  const f = k => v => setForm(p=>({...p,[k]:v}));
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyEditingRowId, setHistoryEditingRowId] = useState(null);
  const [historyDraft, setHistoryDraft] = useState({});
  const [historyNotice, setHistoryNotice] = useState("");
  const [viewTab, setViewTab] = useState("details");
  const [viewFilter, setViewFilter] = useState("all");
  const [saveNotice, setSaveNotice] = useState(null); // { before, ids } after a save from this window
  const [saveNoteClosed, setSaveNoteClosed] = useState(false); // ✕ hides the note only

  const statusOpts = ((db?.settings?.investmentStatuses&&db.settings.investmentStatuses.length)?db.settings.investmentStatuses:["Active","Paused","Closed"]).map((v)=>({ value:v, label:v }));
  const methodOpts = (db?.settings?.investmentMethods || []).map((v)=>({ value:v, label:v }));
  const investmentTypeOpts = (db?.settings?.portfolioTypes || []).map((v)=>({ value:v, label:v }));

  const viewIsCash = isCashInvestment(viewInv);
  const viewCurrency = portfolioCurrency(db, viewInv?.portfolioId);
  const viewOpen = modalMode === "view" && Boolean(viewInv);
  const ledgerRows = useMemo(() => (viewOpen && !viewIsCash ? buildInvestmentLedger(db, viewInv) : []), [viewOpen, viewIsCash, db, viewInv]);
  const cashStatement = useMemo(() => (viewOpen && viewIsCash ? buildCashStatement(db, viewInv) : []), [viewOpen, viewIsCash, db, viewInv]);
  const gone = useRecordGone({ id:itemId, record:viewInv, viewing:modalMode === "view", onGone:slot.close });

  const label = modalMode === "create" ? t.addInvestment : `${modalMode === "edit" ? t.editInvestmentTitle : `${t.view} ${t.investment}`} · ${viewInv?.name || ""}`;
  useEffect(() => { slot.setLabel(label); });

  // After a save in a window over this one: note what changed in Details, light up the new
  // rows, and show "All" if the quick filter would hide them. "before" is the data before
  // the save. Several saves before coming back here (transactions added one after the other)
  // make one note, from the first one.
  const coveredSaveRef = useRef(false);
  useEffect(() => { if (!slot.hidden) coveredSaveRef.current = false; }, [slot.hidden]);
  const onRowSaved = (info) => {
    const kind = info.type || info.kind;
    const ids = kind === TRADE_KINDS.SELL ? [info.id, `gain_${info.id}`] : [info.id];
    const more = coveredSaveRef.current;
    coveredSaveRef.current = true;
    const before = investmentDetailsSnapshot(db, viewInv);
    setSaveNoteClosed(false);
    setSaveNotice((prev) => (more && prev ? { before:prev.before, ids:[...prev.ids, ...ids] } : { before, ids }));
    setViewFilter((prev) => (prev === "all" || (!more && prev === kind) ? prev : "all"));
  };
  const onRowSavedRef = useRef(onRowSaved);
  onRowSavedRef.current = onRowSaved;
  const rowSaved = useCallback((info) => onRowSavedRef.current(info), []);

  const viewTypeOptions = transactionTypeOptions(viewInv, t, db, true);
  const chooseViewType = (kind) => openAddTransaction(windows, viewInv, kind, { onSaved:rowSaved });
  // A row opens its own form over this window, with the usual edit rules (the automatic
  // sale profit opens read-only).
  const openLedgerRow = (row) => {
    if (row.source === "tx") {
      windows.open({ type:"tx", portfolioId:viewInv.portfolioId, request:{ mode: row.auto ? "view" : "edit", txId: row.id, lockScope:true }, onSaved:rowSaved });
      return;
    }
    windows.open({ type:"trade", mode:"edit", kind: row.record.kind, tradeId: row.record.id, portfolioId:viewInv.portfolioId, onSaved:rowSaved });
  };
  const onViewTransactions = windows.viewTransactions;
  const openTransactionsPage = () => onViewTransactions(viewInv);
  const viewSnapshot = viewOpen ? investmentDetailsSnapshot(db, viewInv) : {};
  const changedKeys = saveNotice ? Object.keys(saveNotice.before).filter((key) => saveNotice.before[key] !== viewSnapshot[key]) : [];
  // CR-30 part 2: quantity, prices, balance and funding amounts in the change notes are masked too.
  const snapText = (key, v) => (key === "status" ? (v || "—") : maskText(v || "—"));
  const changedPrevious = Object.fromEntries(changedKeys.map((key) => [key, fillMessage(t.previousValue, { value: snapText(key, saveNotice.before[key]) })]));
  const detailLabels = { quantity:t.quantity, purchasePrice:t.avgPurchasePrice || t.purchasePrice, currentPrice:t.currentPrice, balance: viewIsCash ? t.cashBalance : t.balance, status:t.status };
  const saveNoticeText = changedKeys.filter((key) => key !== "funding")
    .map((key) => fillMessage(t.changeFromTo, { field: detailLabels[key], from: snapText(key, saveNotice.before[key]), to: snapText(key, viewSnapshot[key]) }))
    .join(isRTL ? "، " : "; ") || t.savedNoDetailChange;

  const totalInvestmentValue = (Number(form.quantity)||0) * (Number(form.purchasePrice)||0);
  const splitFundingTotal = (form.funding||[]).reduce((sum, row) => sum + (parseFloat(row.amount)||0), 0);
  // CR-21: after creation, quantity / purchase price / split funding / portfolio are read-only.
  const financialsLocked = modalMode === "edit";
  const updateFunding = (idx, key, value) => {
    setForm(prev => ({
      ...prev,
      funding: prev.funding.map((row, i) => i===idx ? { ...row, [key]: value } : row),
    }));
  };

  // ── What the form fills in by itself ──
  const defaultTypeOf = (portfolioId) => {
    const selectedPortfolio = portfolios.find((p) => p.id === portfolioId);
    return selectedPortfolio?.investmentType || selectedPortfolio?.type || "";
  };
  useEffect(() => {
    if (modalMode === "view" || !form.inheritPrice) return;
    const walletPrice = parseFloat(portfolios.find((p)=>p.id===form.portfolioId)?.current_price) || 0;
    setForm((prev) => ({ ...prev, currentPrice: String(walletPrice) }));
  }, [modalMode, form.inheritPrice, form.portfolioId, portfolios]);
  useEffect(() => {
    if (modalMode === "view") return;
    const portfolioDefaultType = defaultTypeOf(form.portfolioId);
    if (!portfolioDefaultType || String(form.investmentType || "").trim()) return;
    setForm((prev) => ({ ...prev, investmentType: portfolioDefaultType }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalMode, form.portfolioId, form.investmentType, portfolios]);

  // Only what the user typed counts as unsaved, not what the form filled in.
  const typedChanges = () => {
    if (modalMode === "view") return false;
    const now = { ...form }, was = JSON.parse(baseline);
    if (now.inheritPrice && was.inheritPrice) now.currentPrice = was.currentPrice;
    if (!was.investmentType && now.investmentType === defaultTypeOf(now.portfolioId)) now.investmentType = was.investmentType;
    return JSON.stringify(now) !== JSON.stringify(was);
  };
  const keepTyped = () => typedChanges() && !window.confirm(t.discardChangesConfirm);
  const closeModal = () => { if (!keepTyped()) slot.close(); };
  const startEdit = () => {
    const next = investmentToForm(viewInv);
    setForm(next); setBaseline(JSON.stringify(next));
    setFormError(""); setInvalidFields({}); setModalMode("edit");
  };
  const cancelEdit = () => {
    if (keepTyped()) return;
    setFormError(""); setInvalidFields({}); setModalMode("view");
  };

  const createPriceHistoryEntry = (investment, nextPurchasePrice, nextCurrentPrice) => {
    addItem("priceHistory", {
      investmentId: investment.id,
      investmentName: investment.name || "—",
      purchasePrice: String(nextPurchasePrice ?? investment.purchasePrice ?? ""),
      currentPrice: String(nextCurrentPrice ?? investment.currentPrice ?? ""),
      timestamp: new Date().toISOString(),
    });
  };

  // Returns true when the investment was saved.
  const handleSave = (choice) => {
    if (focusBadDate()) return false; // CR-32
    const nextInvalid = {
      portfolioId: !form.portfolioId,
      name: !form.name.trim(),
      // CR-21: quantity and purchase price are only typed when the investment is created.
      quantity: !editItem && !String(form.quantity ?? "").trim(),
      purchasePrice: !editItem && !String(form.purchasePrice ?? "").trim(),
      purchaseDate: !form.purchaseDate,
      startDate: !form.startDate,
      risk: !form.risk,
      status: !form.status,
      investmentMethod: !form.investmentMethod,
      investmentType: !form.investmentType,
    };
    if (Object.values(nextInvalid).some(Boolean)) {
      setInvalidFields(nextInvalid);
      setFormError(t.requiredFieldsError);
      return false;
    }
    // CR-12: checked on save, only on the fields this form can change (locked fields
    // are fixed with a buy / sell transaction).
    const isPositive = (value) => parseFloat(value) > 0;
    const hasValue = (value) => String(value ?? "").trim() !== "";
    const ruleErrors = [
      { field:"endDate", bad: Boolean(form.endDate && form.startDate && form.endDate < form.startDate), message:t.endDateBeforeStart },
      { field:"quantity", bad: !editItem && !isPositive(form.quantity), message:t.quantityMustBePositive },
      { field:"purchasePrice", bad: !editItem && !isPositive(form.purchasePrice), message:t.purchasePriceMustBePositive },
      { field:"currentPrice", bad: !form.inheritPrice && hasValue(form.currentPrice) && !isPositive(form.currentPrice), message:t.currentPriceMustBePositive },
      { field:"funding", bad: !editItem && (form.funding || []).some((row) => (hasValue(row.source) || hasValue(row.amount)) && !isPositive(row.amount)), message:t.fundingAmountMustBePositive },
    ].filter((rule) => rule.bad);
    if (ruleErrors.length) {
      setInvalidFields(Object.fromEntries(ruleErrors.map((rule) => [rule.field, true])));
      setFormError(ruleErrors.map((rule) => rule.message).join(" "));
      return false;
    }
    setInvalidFields({});
    if (!editItem && Math.abs(splitFundingTotal - totalInvestmentValue) > 0.01) {
      setInvalidFields({ fundingTotal:true });
      setFormError(t.splitFundingMismatchError);
      return false;
    }
    setFormError("");
    const payload = { ...form, funding:(form.funding||[]).filter(r=>r.source||r.amount), source:undefined };
    if (editItem) {
      // CR-21: quantity, purchase price and split funding come from the buy / sell
      // transactions; they are not saved from this form.
      const { quantity, purchasePrice, funding, ...editable } = payload;
      const currentChanged = !isSamePriceValue(editItem.currentPrice, editable.currentPrice);
      const result = tryPatchItem("investments", editItem.id, editable);
      if (!result.ok) { setFormError(result.message || t.notSavedPreview); return false; }
      if (currentChanged) createPriceHistoryEntry(editItem, editItem.purchasePrice, editable.currentPrice);
      if (choice === "close") slot.close(); else setModalMode("view");
      return true;
    }
    // CR-21: the new investment and its first buy are saved together.
    const createdInvestment = { ...payload, id:newRecordId(), created_at:new Date().toISOString() };
    const firstBuy = { ...openingTradeFor(createdInvestment), id:newRecordId(), opening:false };
    const result = tryUpdateDb((prev) => ({
      ...prev,
      investments:[...(prev.investments || []), createdInvestment],
      trades:[...(prev.trades || []), firstBuy],
    }));
    if (!result.ok) { setFormError(result.message || t.notSavedPreview); return false; }
    const initialCurrentPrice = payload.inheritPrice
      ? String(portfolioCurrentPrice(db, payload.portfolioId))
      : payload.currentPrice;
    createPriceHistoryEntry(createdInvestment, payload.purchasePrice, initialCurrentPrice);
    // CR-31: a planned asset in the same portfolio with the same symbol or name can be linked to the new one.
    const plannedMatch = isCashInvestment(createdInvestment) ? null : findPlannedAssetMatch(visible(db?.plannedAssets || []), createdInvestment);
    if (plannedMatch) windows.ask({ type:"planLink", link:{ kind:"asset", planned:plannedMatch, targetId:createdInvestment.id } });
    windows.noteNew("investments", createdInvestment.id);
    if (choice === "close") { slot.close(); return true; }
    slot.setPortfolio(createdInvestment.portfolioId);
    setItemId(createdInvestment.id); setModalMode("view");
    return true;
  };

  const selectedInvestmentHistory = useMemo(() => {
    if (!editItem?.id) return [];
    return (priceHistory || [])
      .filter((entry) => entry.investmentId === editItem.id)
      .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0));
  }, [priceHistory, editItem]);

  const removeHistoryEntry = (entry) => {
    const entryDate = new Date(entry.timestamp || entry.created_at || "");
    if (Number.isNaN(entryDate.getTime())) return;
    const year = entryDate.getFullYear();
    const countInYear = selectedInvestmentHistory.filter((item) => {
      const itemDate = new Date(item.timestamp || item.created_at || "");
      return !Number.isNaN(itemDate.getTime()) && itemDate.getFullYear() === year;
    }).length;
    if (countInYear <= 1) {
      setHistoryNotice("Cannot delete the last record for this year.");
      return;
    }
    hardDeleteItem("priceHistory", entry.id);
    setHistoryDraft((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
  };

  if (gone) return null;
  const viewForm = viewInv ? investmentToForm(viewInv) : form;
  const cell = windowBtnStyle(phone);
  return (
    <>
      <Modal slot={slot} title={
        modalMode==="create"
          ? t.addInvestment
          : modalMode==="view"
            ? (
              <WindowTitle title={`${t.view} ${t.investment}`} name={viewForm.name || "—"} size="1em"/>
            )
            : t.editInvestmentTitle
      } maxWidth="860px" onClose={closeModal} closeOnEsc>
        {modalMode === "view" ? (
          <>
            <div role="tablist" style={{ display:"flex", gap:"6px", marginBottom:"12px", borderBottom:`1px solid ${T.border}` }}>
              {[{ key:"details", label:t.detailsTab }, { key:"transactions", label: viewIsCash ? t.statementTab : t.transactions, count: viewIsCash ? cashStatement.length : ledgerRows.length }].map((tab) => (
                <button key={tab.key} type="button" role="tab" aria-selected={viewTab === tab.key} onClick={() => setViewTab(tab.key)}
                  style={{ display:"inline-flex", alignItems:"center", gap:"6px", background:"none", border:"none", borderBottom:`2px solid ${viewTab === tab.key ? T.emerald : "transparent"}`, color:viewTab === tab.key ? T.textPrimary : T.textMuted, fontWeight:600, fontSize:"0.85rem", padding:"8px 12px", cursor:"pointer" }}>
                  {tab.label}
                  {tab.count !== undefined && <span style={{ fontSize:"0.7rem", padding:"1px 7px", borderRadius:"100px", background:T.bgApp, border:`1px solid ${T.border}`, color:T.textSecondary }}>{tab.count}</span>}
                </button>
              ))}
            </div>
            {saveNotice && !saveNoteClosed && (
              <div role="status" style={{ display:"flex", alignItems:"flex-start", gap:"8px", marginBottom:"12px", padding:"9px 12px", borderRadius:"10px", border:`1px solid ${T.emerald}55`, background:`${T.emerald}12`, color:T.textPrimary, fontSize:"0.8rem" }}>
                <CheckCircle2 size={15} color={T.emerald} style={{ flexShrink:0, marginTop:"1px" }}/>
                <span style={{ flex:1 }}>{saveNoticeText}</span>
                <button type="button" onClick={() => setSaveNoteClosed(true)} aria-label={t.close} style={{ background:"none", border:"none", cursor:"pointer", color:T.textMuted, display:"flex", padding:0 }}><X size={14}/></button>
              </div>
            )}
            {viewTab === "transactions" ? (
              viewIsCash
                ? <CashStatementPanel rows={cashStatement} currency={viewCurrency} filter={viewFilter} onFilterChange={setViewFilter} highlightIds={saveNotice?.ids} onOpenRow={openLedgerRow} onOpenPage={onViewTransactions ? openTransactionsPage : null}/>
                : <InvestmentLedgerPanel rows={ledgerRows} currency={viewCurrency} filter={viewFilter} onFilterChange={setViewFilter} highlightIds={saveNotice?.ids} onOpenRow={openLedgerRow} onOpenPage={onViewTransactions ? openTransactionsPage : null}/>
            ) : viewIsCash ? (
              <div style={{ display:"grid", gap:"10px" }}>
                <CashBalanceSummary rows={cashStatement} balance={num(viewInv?.quantity)} currency={viewCurrency} previous={changedPrevious.balance}/>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))", gap:"10px" }}>
                  <ReadOnlyField label={t.portfolio} value={portfolios.find((p)=>p.id===viewForm.portfolioId)?.name} />
                  <ReadOnlyField label={t.status}>
                    <span>{viewForm.status || "—"}</span> <span style={{ fontSize:"0.74rem", color:T.textMuted }}>({t.cashStatusFollows})</span>
                  </ReadOnlyField>
                  <ReadOnlyField label={t.splitFunding} previous={changedPrevious.funding}>
                    <SplitFundingTags funding={viewForm.funding || []} currency={viewCurrency} />
                  </ReadOnlyField>
                  <ReadOnlyField label={t.createdAt} value={formatDateTimeDisplay(editItem?.created_at)} />
                </div>
                <div style={{ fontSize:"0.78rem", color:T.textMuted }}>{t.cashLockedNote}</div>
              </div>
            ) : (
              <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))", gap:"10px" }}>
                <ReadOnlyField label={t.portfolio} value={portfolios.find((p)=>p.id===viewForm.portfolioId)?.name} />
                <ReadOnlyField label={t.quantity} value={maskText(viewForm.quantity)} previous={changedPrevious.quantity} />
                <ReadOnlyField label={t.purchasePrice} value={maskText(viewForm.purchasePrice)} previous={changedPrevious.purchasePrice} />
                <ReadOnlyField label={t.currentPrice} value={maskText(viewForm.inheritPrice ? portfolioCurrentPrice(db, viewForm.portfolioId) : viewForm.currentPrice)} previous={changedPrevious.currentPrice} />
                <ReadOnlyField label={t.balance} value={maskText(((Number(viewForm.quantity)||0) * (Number(viewForm.purchasePrice)||0)).toFixed(2))} previous={changedPrevious.balance} />
                <ReadOnlyField label={t.purchaseDate} value={formatDateDisplay(viewForm.purchaseDate)} />
                <ReadOnlyField label={t.startDate} value={formatDateDisplay(viewForm.startDate)} />
                <ReadOnlyField label={t.endDate} value={formatDateDisplay(viewForm.endDate)} />
                <ReadOnlyField label={t.investmentMethod} value={viewForm.investmentMethod} />
                <ReadOnlyField label={t.investmentType} value={viewForm.investmentType} />
                <ReadOnlyField label={t.risk} value={viewForm.risk} />
                <ReadOnlyField label={t.status} value={viewForm.status} previous={changedPrevious.status} />
                <ReadOnlyField label={t.splitFunding} previous={changedPrevious.funding}>
                  <SplitFundingTags funding={viewForm.funding || []} currency={portfolioCurrency(db, viewForm.portfolioId)} />
                </ReadOnlyField>
                <ReadOnlyField label={t.notes} value={viewForm.notes} />
                <ReadOnlyField label={t.createdAt} value={formatDateTimeDisplay(editItem?.created_at)} />
              </div>
            )}
          </>
        ) : (
          <MoneyMaskContext.Provider value={false}>
          <div style={{ padding:"4px 2px" }}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <FormField label={t.name} required><Input value={form.name} onChange={e=>{f("name")(e.target.value);setInvalidFields(prev=>({...prev,name:false}));}} invalid={invalidFields.name} isRTL={isRTL}/></FormField>
              <FormField label={t.portfolio} required>
                {entry.lockPortfolio && modalMode === "create" ? <LockedField value={(db?.portfolios || []).find((p) => p.id === form.portfolioId)?.name}/> : <Select value={form.portfolioId} disabled={financialsLocked} onChange={e=>{f("portfolioId")(e.target.value);setInvalidFields(prev=>({...prev,portfolioId:false}));}} invalid={invalidFields.portfolioId}
                  options={portfolios.map(p=>({value:p.id,label:p.name}))} placeholder={t.selectPortfolio} isRTL={isRTL}/>}
              </FormField>
            </div>
            {financialsLocked && (
              <div style={{ display:"flex", alignItems:"center", gap:"6px", marginBottom:"10px", fontSize:"0.76rem", color:T.textMuted }}>
                <Lock size={12}/> {t.lockedByTrades}
              </div>
            )}
            <div style={{ display:"flex", gap:"12px", alignItems:"flex-end", flexWrap:"wrap" }}>
              <div style={{ flex:"0 1 104px", minWidth:"92px" }}>
                <FormField label={t.quantity} required><Input type="number" value={form.quantity} readOnly={financialsLocked} onChange={e=>{f("quantity")(e.target.value);setInvalidFields(prev=>({...prev,quantity:false}));}} invalid={invalidFields.quantity} isRTL={isRTL} placeholder="0" style={{ maxWidth:"104px", ...(financialsLocked ? { color:T.textSecondary } : {}) }}/></FormField>
              </div>
              <div style={{ flex:"0 1 164px", minWidth:"136px" }}>
                <FormField label={t.purchasePrice} required><Input type="number" value={form.purchasePrice} readOnly={financialsLocked} onChange={e=>{f("purchasePrice")(e.target.value);setInvalidFields(prev=>({...prev,purchasePrice:false}));}} invalid={invalidFields.purchasePrice} isRTL={isRTL} placeholder="0.00" style={{ maxWidth:"164px", ...(financialsLocked ? { color:T.textSecondary } : {}) }}/></FormField>
              </div>
              <div style={{ flex:"0 1 176px", minWidth:"150px" }}>
                <FormField label={t.totalValue}><Input value={totalInvestmentValue.toFixed(2)} isRTL={isRTL} readOnly style={{ maxWidth:"176px", color:T.textSecondary }}/></FormField>
              </div>
              <div style={{ flex:"0 1 320px", minWidth:"252px" }}>
                <FormField label={t.currentPrice}>
                  <div style={{ display:"flex", alignItems:"center", gap:"10px" }}>
                    <Input type="number" value={form.currentPrice} onChange={e=>{f("currentPrice")(e.target.value);setInvalidFields(prev=>({...prev,currentPrice:false}));}} invalid={invalidFields.currentPrice} isRTL={isRTL} placeholder="0.00" disabled={Boolean(form.inheritPrice)} style={{ maxWidth:"186px" }}/>
                    <label style={{ display:"inline-flex", alignItems:"center", gap:"6px", minHeight:"36px", whiteSpace:"nowrap", fontSize:"0.72rem", fontWeight:700, color:T.textMuted }}>
                      <input
                        type="checkbox"
                        checked={Boolean(form.inheritPrice)}
                        onChange={(e)=>{
                          const checked = e.target.checked;
                          const walletPrice = parseFloat(portfolios.find((p)=>p.id===form.portfolioId)?.current_price) || 0;
                          setForm((prev)=>({ ...prev, inheritPrice: checked, currentPrice: checked ? String(walletPrice) : prev.currentPrice }));
                        }}
                        style={{ accentColor:T.info, width:"14px",height:"14px",cursor:"pointer" }}
                      />
                      <span>{t.inheritPrice || "Sync with Wallet"}</span>
                    </label>
                  </div>
                </FormField>
              </div>
            </div>
            {financialsLocked ? (
              <FormField label={t.splitFunding}>
                <SplitFundingTags funding={form.funding || []} currency={portfolioCurrency(db, form.portfolioId)} />
              </FormField>
            ) : (
            <FormField label={t.splitFunding}>
              <div style={{ display:"flex",flexDirection:"column",gap:"8px" }}>
                {form.funding.map((row, idx)=>(
                  <div key={idx} style={{ display:"grid",gridTemplateColumns:phone ? FUNDING_ROW_PHONE : "1fr 120px 24px",gap:"6px",alignItems:"center" }}>
                    <Select style={phone ? FUNDING_SELECT_PHONE : undefined} value={row.source||""} onChange={e=>updateFunding(idx,"source",e.target.value)} options={db?.settings?.fundingSources||[]} placeholder={t.selectSource} isRTL={isRTL}/>
                    <Input type="number" value={row.amount||""} onChange={e=>{updateFunding(idx,"amount",e.target.value);setInvalidFields(prev=>({...prev,funding:false,fundingTotal:false}));}} invalid={invalidFields.fundingTotal || invalidFields.funding && (Boolean(row.source) || String(row.amount ?? "").trim() !== "") && !(parseFloat(row.amount) > 0)} isRTL={isRTL} placeholder="0.00"/>
                    {form.funding.length>1 && <button onClick={()=>setForm(prev=>({ ...prev, funding: prev.funding.filter((_,i)=>i!==idx) }))} style={{ border:"none",background:"none",color:T.negative,cursor:"pointer",display:"flex",padding:0 }}><Trash2 size={12}/></button>}
                  </div>
                ))}
                <Btn size="sm" variant="secondary" onClick={()=>setForm(prev=>({ ...prev, funding:[...prev.funding,{source:"",amount:""}] }))}>{t.addSplit}</Btn>
                <div style={{ padding:"8px", background:T.surface2, borderRadius:"8px", color:T.textSecondary, fontSize:"0.8rem", fontWeight:600 }}>
                  {t.totalSplitAmount}: {splitFundingTotal.toFixed(2)}
                </div>
              </div>
            </FormField>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <FormField label={t.purchaseDate} required><DateField label={t.purchaseDate} value={form.purchaseDate} onChange={(v)=>{f("purchaseDate")(v);setInvalidFields(prev=>({...prev,purchaseDate:false}));}} invalid={invalidFields.purchaseDate}/></FormField>
              <FormField label={t.startDate} required><DateField label={t.startDate} value={form.startDate} onChange={(v)=>{f("startDate")(v);setInvalidFields(prev=>({...prev,startDate:false}));}} invalid={invalidFields.startDate}/></FormField>
              <FormField label={t.endDate}><DateField label={t.endDate} value={form.endDate} onChange={(v)=>{f("endDate")(v);setInvalidFields(prev=>({...prev,endDate:false}));}} invalid={invalidFields.endDate} clearable/></FormField>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <FormField label={t.risk} required><Select value={form.risk} onChange={e=>{f("risk")(e.target.value);setInvalidFields(prev=>({...prev,risk:false}));}} invalid={invalidFields.risk} options={db?.settings?.riskLevels||[]} placeholder={t.selectRisk} isRTL={isRTL}/></FormField>
              <FormField label={t.status} required><Select value={form.status} onChange={e=>{f("status")(e.target.value);setInvalidFields(prev=>({...prev,status:false}));}} invalid={invalidFields.status} options={statusOpts} isRTL={isRTL}/></FormField>
              <FormField label={t.investmentMethod} required><Select value={form.investmentMethod} onChange={e=>{f("investmentMethod")(e.target.value);setInvalidFields(prev=>({...prev,investmentMethod:false}));}} invalid={invalidFields.investmentMethod} options={methodOpts} placeholder={t.selectMethod} isRTL={isRTL}/></FormField>
              <FormField label={t.investmentType} required><Select value={form.investmentType} onChange={e=>{f("investmentType")(e.target.value);setInvalidFields(prev=>({...prev,investmentType:false}));}} invalid={invalidFields.investmentType} options={investmentTypeOpts} placeholder={t.investmentType} isRTL={isRTL}/></FormField>
            </div>
           <FormField label={t.notes}><Input value={form.notes} onChange={e=>f("notes")(e.target.value)} isRTL={isRTL} placeholder={`(${t.optional})`}/></FormField>
          </div>
          </MoneyMaskContext.Provider>
        )}
        <WindowFooter error={modalMode === "view" ? "" : formError}>
          {modalMode==="view" && (<>
            {/* CR-25: one "Add transaction" with the same type picker as the row icon. */}
            <AddTransactionMenuButton label={t.addTransaction} options={viewTypeOptions} onChoose={chooseViewType} buttonStyle={cell}/>
            {!viewIsCash && (<>
            <button
              type="button"
              onClick={()=>setShowHistoryModal(true)}
              style={{ background:T.infoBg, border:`1px solid color-mix(in srgb, ${T.info} 35%, transparent)`, color:T.info, padding:"8px 12px", borderRadius:"8px", fontSize:"0.82rem", fontWeight:600, cursor:"pointer", transition:"background 0.15s ease", ...cell }}
              onMouseEnter={(e)=>{ e.currentTarget.style.background = tint(T.info, 22); }}
              onMouseLeave={(e)=>{ e.currentTarget.style.background = T.infoBg; }}
            >
              {t.viewPriceHistory || "View Price History"}
            </button>
            <Btn style={cell} onClick={startEdit}>{t.editInModal}</Btn>
            </>)}
            <Btn style={cell} variant="secondary" onClick={slot.close}>{t.returnLabel}</Btn>
          </>)}
          {modalMode==="edit" && (<>
            <SaveSplitButton kind="investment" onSave={handleSave}/>
            <Btn style={cell} variant="secondary" onClick={cancelEdit}>{t.cancel}</Btn>
          </>)}
          {modalMode==="create" && (<>
            <Btn style={cell} variant="secondary" onClick={closeModal}>{t.cancel}</Btn>
            <SaveSplitButton kind="investment" onSave={handleSave}/>
          </>)}
        </WindowFooter>
      </Modal>
      {showHistoryModal && editItem && (
        <Modal
          title={(
            <span style={{ display:"inline-flex", alignItems:"baseline", gap:"8px", flexWrap:"wrap" }}>
              <span>{t.priceHistoryLog || "Price History Log"}</span>
              <span style={{ fontSize:"0.84em", color:T.textSecondary, fontWeight:500 }}>
                - {editItem.name}
              </span>
            </span>
          )}
          maxWidth="760px"
          closeOnEsc
          onClose={() => { setShowHistoryModal(false); setHistoryEditingRowId(null); setHistoryDraft({}); setHistoryNotice(""); }}
        >
          {historyNotice && (
            <div style={{ marginBottom:"10px", padding:"10px 12px", borderRadius:"8px", border:"1px solid color-mix(in srgb, var(--warn) 40%, transparent)", background:"color-mix(in srgb, var(--warn) 12%, transparent)", color:T.warning, fontSize:"0.8rem" }}>
              {historyNotice}
            </div>
          )}
          <div style={{ maxHeight:"420px", overflowY:"auto", overflowX:"auto", paddingRight:"2px" }}>
            {selectedInvestmentHistory.length === 0 ? (
              <EmptyState text={t.noRecords} />
            ) : (
              <table style={{ width:"100%", minWidth:"680px", borderCollapse:"collapse", fontSize:"0.8rem" }}>
                <thead>
                  <tr style={{ background:T.bgApp }}>
                    <th style={{ padding:"9px 10px", borderBottom:`1px solid ${T.border}`, color:T.textMuted, textAlign:isRTL ? "right" : "left", whiteSpace:"nowrap" }}>{t.purchasePrice}</th>
                    <th style={{ padding:"9px 10px", borderBottom:`1px solid ${T.border}`, color:T.textMuted, textAlign:isRTL ? "right" : "left", whiteSpace:"nowrap" }}>{t.currentPrice}</th>
                    <th style={{ padding:"9px 10px", borderBottom:`1px solid ${T.border}`, color:T.textMuted, textAlign:isRTL ? "right" : "left", whiteSpace:"nowrap" }}>{t.date}</th>
                    <th style={{ padding:"9px 10px", borderBottom:`1px solid ${T.border}`, color:T.textMuted, textAlign:"right" }}>{t.actions || "Actions"}</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedInvestmentHistory.map((entry, idx) => {
                    const ts = entry.timestamp || entry.created_at || "";
                    const isEditing = historyEditingRowId === entry.id;
                    const rowDraft = historyDraft[entry.id] || {
                      purchasePrice: entry.purchasePrice ?? "",
                      currentPrice: entry.currentPrice ?? "",
                      timestamp: localDateTime(ts), // CR-32: the row's own time, not UTC, so saving does not move it
                    };
                    return (
                      <tr key={entry.id} style={{ background:idx % 2 ? T.bgCard : "transparent" }}>
                        <td style={{ padding:"8px 10px", borderTop:`1px solid ${T.border}` }}>
                          {isEditing ? (
                            <Input type="number" value={rowDraft.purchasePrice} onChange={(e)=>setHistoryDraft((prev)=>({ ...prev, [entry.id]: { ...rowDraft, purchasePrice:e.target.value } }))} isRTL={isRTL} />
                          ) : (
                            <span style={{ color:T.textPrimary, whiteSpace:"nowrap" }}>{maskText(rowDraft.purchasePrice || "0")}</span>
                          )}
                        </td>
                        <td style={{ padding:"8px 10px", borderTop:`1px solid ${T.border}` }}>
                          {isEditing ? (
                            <Input type="number" value={rowDraft.currentPrice} onChange={(e)=>setHistoryDraft((prev)=>({ ...prev, [entry.id]: { ...rowDraft, currentPrice:e.target.value } }))} isRTL={isRTL} />
                          ) : (
                            <span style={{ color:T.textPrimary, whiteSpace:"nowrap" }}>{maskText(rowDraft.currentPrice || "0")}</span>
                          )}
                        </td>
                        <td style={{ padding:"8px 10px", borderTop:`1px solid ${T.border}` }}>
                          {isEditing ? (
                            <div style={{ minWidth:"320px" }}><DateField withTime group="history" label={t.date} value={rowDraft.timestamp} onChange={(v)=>setHistoryDraft((prev)=>({ ...prev, [entry.id]: { ...rowDraft, ...prev[entry.id], timestamp:v } }))}/></div>
                          ) : (
                            <span style={{ color:T.textSecondary, whiteSpace:"nowrap" }}>{ts ? <span dir="ltr">{formatDateTimeDisplay(ts)}</span> : "—"}</span>
                          )}
                        </td>
                        <td style={{ padding:"8px 10px", borderTop:`1px solid ${T.border}`, textAlign:"right" }}>
                          <div style={{ display:"inline-flex", gap:"6px" }}>
                            {!isEditing ? (
                              <button
                                type="button"
                                data-icon-tooltip={t.edit}
                                onClick={() => {
                                  setHistoryNotice("");
                                  setHistoryEditingRowId(entry.id);
                                  setHistoryDraft((prev)=>({ ...prev, [entry.id]: rowDraft }));
                                }}
                                style={{ border:"none", background:"transparent", color:T.info, cursor:"pointer", display:"flex", padding:"4px" }}
                              ><Edit3 size={14}/></button>
                            ) : (
                              <button
                                type="button"
                                data-icon-tooltip={t.save}
                                onClick={() => {
                                  if (focusBadDate("history")) return;
                                  patchItem("priceHistory", entry.id, {
                                    purchasePrice: rowDraft.purchasePrice ?? "",
                                    currentPrice: rowDraft.currentPrice ?? "",
                                    timestamp: rowDraft.timestamp ? new Date(rowDraft.timestamp).toISOString() : entry.timestamp,
                                  });
                                  setHistoryEditingRowId(null);
                                }}
                                style={{ border:"none", background:"transparent", color:T.positive, cursor:"pointer", display:"flex", padding:"4px" }}
                              ><Check size={14}/></button>
                            )}
                            <button type="button" data-icon-tooltip={t.deleteItem} onClick={() => removeHistoryEntry(entry)} style={{ border:"none", background:"transparent", color:T.negative, cursor:"pointer", display:"flex", padding:"4px" }}><Trash2 size={14}/></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          <div style={{ display:"flex", justifyContent:"flex-end", marginTop:"10px" }}>
            <Btn variant="secondary" onClick={() => { setShowHistoryModal(false); setHistoryEditingRowId(null); setHistoryDraft({}); setHistoryNotice(""); }}>{t.close}</Btn>
          </div>
        </Modal>
      )}
    </>
  );
}

function InvestmentsTab({ onViewTransactions, navigationFilter, showPortfolioBack = false, onPortfolioBack }) {
  const maskText = useMaskText();

  const { db, updateDb, addItem, archiveItem, unarchiveItem, hardDeleteItem, patchItem, t, isRTL, font } = useApp();
  const isPhoneTable = useIsMobile(760); // CR-33: a phone has no room for a pinned buttons column
  // CR-21 (Prince decision): the row's add icon opens a type picker, like "New transaction"
  // on the Transactions page. { inv, top, left, alignRight } — fixed position under the icon.
  const [rowTypeMenu, setRowTypeMenu] = useState(null);
  const rowTypeMenuRef = useRef(null);
  useEffect(() => {
    if (!rowTypeMenu) return undefined;
    const close = (e) => { if (rowTypeMenuRef.current && !rowTypeMenuRef.current.contains(e.target) && !rowTypeMenu.anchor?.contains(e.target)) setRowTypeMenu(null); }; // its own button closes it by its click
    const closeNow = () => setRowTypeMenu(null);
    const onKey = (e) => { if (e.key === "Escape") { setRowTypeMenu(null); rowTypeMenu.anchor?.focus?.(); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", closeNow, true);
    window.addEventListener("resize", closeNow);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", closeNow, true);
      window.removeEventListener("resize", closeNow);
    };
  }, [rowTypeMenu]);
  // CR-33: near the bottom of the screen the menu opens above its button, so every choice shows.
  useLayoutEffect(() => {
    const el = rowTypeMenuRef.current;
    if (!rowTypeMenu || !el) return;
    const height = el.offsetHeight, a = rowTypeMenu.anchor.getBoundingClientRect();
    const below = a.bottom + 6, above = a.top - 6 - height;
    const top = below + height <= window.innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, window.innerHeight - 8 - height);
    el.style.top = `${top}px`;
  }, [rowTypeMenu]);
  const openRowTypeMenu = (event, inv) => {
    const anchor = event.currentTarget;
    const rect = anchor.getBoundingClientRect();
    setRowTypeMenu((current) => current?.inv?.id === inv.id ? null : {
      inv, anchor, top: rect.bottom + 6, left: isRTL ? rect.left : rect.right,
    });
  };
  const windows = useWindows();
  const chooseRowType = (inv, kind) => { setRowTypeMenu(null); openAddTransaction(windows, inv, kind); };
  const openView = (inv) => windows.open({ type:"investment", mode:"view", id:inv.id, portfolioId:inv.portfolioId });
  const [expandedRow, setExpandedRow] = useState(null);
  const [collapsedPortfolios, setCollapsedPortfolios] = useState({});
  const portfolios = useMemo(() => visible(db?.portfolios||[]), [db?.portfolios]);
  const investments = db?.investments||[];

  const statusOpts = ((db?.settings?.investmentStatuses&&db.settings.investmentStatuses.length)?db.settings.investmentStatuses:["Active","Paused","Closed"]).map((v)=>({ value:v, label:v }));
  const methodOpts = (db?.settings?.investmentMethods || []).map((v)=>({ value:v, label:v }));
  const [filterStartDate, setFilterStartDate] = useState("");
  const [filterEndDate, setFilterEndDate] = useState("");
  const [filterDateField, setFilterDateField] = useState("start");
  // CR-28: the page opens on "Active" (its default; Clear filters comes back to it).
  const [filterStatus, setFilterStatus] = useState(DEFAULT_INVESTMENT_STATUS);
  const [filterPortfolio, setFilterPortfolio] = useState("");
  const [filterInvestmentMethod, setFilterInvestmentMethod] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  useEffect(() => () => {
    setExpandedRow(null);
    setCollapsedPortfolios({});
    setFilterStartDate("");
    setFilterEndDate("");
    setFilterDateField("start");
    setFilterStatus(DEFAULT_INVESTMENT_STATUS);
    setFilterPortfolio("");
    setFilterInvestmentMethod("");
    setSearchOpen(false);
    setSearchTerm("");
    localStorage.removeItem("investments_filters_v1");
  }, []);

  useEffect(() => {
    const saved = JSON.parse(localStorage.getItem("investments_filters_v1") || "null");
    if (!saved) return;
    setFilterStartDate(saved.filterStartDate || "");
    setFilterEndDate(saved.filterEndDate || "");
    setFilterDateField(saved.filterDateField || "start");
    setFilterStatus(saved.filterStatus ?? DEFAULT_INVESTMENT_STATUS);
    setFilterPortfolio(saved.filterPortfolio || "");
    setFilterInvestmentMethod(saved.filterInvestmentMethod || "");
    setSearchTerm(saved.searchTerm || "");
    setSearchOpen(Boolean(saved.searchTerm));
  }, []);

  useEffect(() => {
    localStorage.setItem("investments_filters_v1", JSON.stringify({ filterStartDate, filterEndDate, filterDateField, filterStatus, filterPortfolio, filterInvestmentMethod, searchTerm }));
  }, [filterStartDate, filterEndDate, filterDateField, filterStatus, filterPortfolio, filterInvestmentMethod, searchTerm]);


  useEffect(() => {
    const saved = JSON.parse(localStorage.getItem(INVESTMENTS_COLLAPSE_STORAGE_KEY) || "{}");
    if (!saved || typeof saved !== "object") return;
    setCollapsedPortfolios(saved);
  }, []);

  useEffect(() => {
    setCollapsedPortfolios((prev) => {
      const next = { ...prev };
      let changed = false;
      (portfolios || []).forEach((portfolio) => {
        if (!Object.prototype.hasOwnProperty.call(next, portfolio.id)) {
          next[portfolio.id] = false;
          changed = true;
        }
      });
      Object.keys(next).forEach((id) => {
        if (!(portfolios || []).some((portfolio) => portfolio.id === id)) {
          delete next[id];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [portfolios]);

  useEffect(() => {
    localStorage.setItem(INVESTMENTS_COLLAPSE_STORAGE_KEY, JSON.stringify(collapsedPortfolios));
  }, [collapsedPortfolios]);

  useEffect(() => {
    if (!navigationFilter?.portfolioId) return;
    setFilterPortfolio((prev) => prev === navigationFilter.portfolioId ? prev : navigationFilter.portfolioId);
    if (navigationFilter?.status) setFilterStatus((prev) => prev === navigationFilter.status ? prev : navigationFilter.status);
  }, [navigationFilter]);
  // CR-27 part 3: any filter away from its default, and clearing them all (the saved
  // filters too). Sorting and the open / closed portfolios stay.
  const investmentsPhone = useIsMobile(760);
  const investmentFiltersOn = Boolean(filterStartDate || filterEndDate || filterDateField !== "start" || filterStatus !== DEFAULT_INVESTMENT_STATUS
    || filterPortfolio || filterInvestmentMethod || searchTerm.trim());
  const clearInvestmentFilters = () => {
    setFilterStartDate(""); setFilterEndDate(""); setFilterDateField("start"); setFilterStatus(DEFAULT_INVESTMENT_STATUS);
    setFilterPortfolio(""); setFilterInvestmentMethod(""); setSearchTerm(""); setSearchOpen(false);
    localStorage.removeItem("investments_filters_v1");
  };
  // CR-28: every filter but the status is the same for all status buttons, so each
  // button's count is exactly the rows it shows (cash rows not counted).
  const matchesInvestmentFilters = (inv, status) => {
    const startRaw = inv.startDate || inv.purchaseDate || "";
    const endRaw = inv.endDate || "";
    const normalizedTitle = (inv.name || "").toLowerCase();
    const targetRaw = filterDateField === "end" ? endRaw : startRaw;
    const targetDate = toDateOnly(targetRaw);
    const fromDate = toDateOnly(filterStartDate);
    const toDate = toDateOnly(filterEndDate);
    const fromMatch = !fromDate || (targetDate && targetDate >= fromDate);
    const toMatch = !toDate || (targetDate && targetDate <= toDate); // CR-27: both days included
    const statusMatch = status === ARCHIVED_FILTER ? Boolean(inv.is_hidden) : (!inv.is_hidden && (!status || inv.status === status));
    const portfolioMatch = !filterPortfolio || inv.portfolioId === filterPortfolio;
    const methodMatch = !filterInvestmentMethod || (inv.investmentMethod || "") === filterInvestmentMethod;
    const searchMatch = !searchTerm.trim() || normalizedTitle.includes(searchTerm.toLowerCase().trim());
    return fromMatch && toMatch && statusMatch && portfolioMatch && methodMatch && searchMatch;
  };
  const filteredInvestments = investments.filter((inv) => matchesInvestmentFilters(inv, filterStatus));
  // CR-33: an investment saved here but left out by the filters
  useNewRecordCheck((kind, id) => (kind === "investments" ? filteredInvestments.some((inv) => inv.id === id) : undefined));
  const investmentStatusCount = (status) => investments.filter((inv) => !isCashInvestment(inv) && matchesInvestmentFilters(inv, status)).length;

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:"24px",gap:"12px",flexWrap:"wrap" }}>
        <div>
          <h2 style={{ margin:0,fontSize:"1.4rem",fontWeight:700,color:T.textPrimary }}>{t.investments}</h2>
          <div style={{ fontSize:"0.8rem",color:T.textMuted,marginTop:"2px" }}>{countPhrase(t.countInvestments, filteredInvestments.filter((inv)=>!isCashInvestment(inv)).length)}</div>
          {showPortfolioBack && (
            <button
              type="button"
              onClick={onPortfolioBack}
              style={{ marginTop:"8px", background:"none", border:`1px solid ${T.border}`, borderRadius:"8px", cursor:"pointer", padding:"6px 10px", display:"inline-flex", alignItems:"center", gap:"6px", color:T.textSecondary, fontSize:"0.78rem", fontWeight:600 }}
            >
              <Undo2 size={14} /> رجوع
            </button>
          )}
        </div>
        <div style={{ display:"flex", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>
          <Btn size="sm" variant="secondary" onClick={()=>setCollapsedPortfolios(Object.fromEntries(portfolios.map((p)=>[p.id,false])))}>{t.expandAll}</Btn>
          <Btn size="sm" variant="secondary" onClick={()=>setCollapsedPortfolios(Object.fromEntries(portfolios.map((p)=>[p.id,true])))}>{t.collapseAll}</Btn>
          <Btn icon={<Plus size={15}/>} onClick={() => windows.open({ type:"investment", mode:"create", portfolioId:filterPortfolio || "", prefill:{ portfolioId:filterPortfolio || "" } })}>{t.addInvestment}</Btn>
        </div>
      </div>


      {/* CR-28: status buttons with counts. CR-29 part 3: the other filters sit in "More filters". */}
      <MoreFiltersBar
        chips={(
          <div role="group" aria-label={t.status} className="chip-row" style={{ display:"flex", gap:"6px", alignItems:"center", overflowX:"auto", maxWidth:"100%" }}>
            {[{ value:"", label:t.allLabel }, ...statusOpts, { value:ARCHIVED_FILTER, label:t.archivedFilter }].map((opt) => {
              const on = filterStatus === opt.value;
              return (
                <button key={opt.value || "all"} type="button" onClick={() => setFilterStatus(opt.value)} aria-pressed={on}
                  style={{ height:"28px", padding:"0 11px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : T.textPrimary, fontSize:"12px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", flex:"none", fontFamily:"inherit" }}>
                  {opt.label} <span className="n">{investmentStatusCount(opt.value)}</span>
                </button>
              );
            })}
          </div>
        )}
        search={<IconSearchBox value={searchTerm} onChange={setSearchTerm} label={t.searchByInvestment}/>}
        fields={[
          {
            key:"portfolio", label:t.portfolio, active:Boolean(filterPortfolio), valueText:portfolios.find((p) => p.id === filterPortfolio)?.name || filterPortfolio, onRemove:() => setFilterPortfolio(""),
            control:<SearchableSingleSelect options={portfolios.map((p)=>({ value:p.id, label:p.name }))} value={filterPortfolio} onChange={setFilterPortfolio} placeholder={t.allLabel} searchPlaceholder={t.allPortfolios} font={font} minWidth="0" variant="lightFilter" isRTL={isRTL}/>,
          },
          {
            key:"method", label:t.investmentMethod, active:Boolean(filterInvestmentMethod), valueText:filterInvestmentMethod, onRemove:() => setFilterInvestmentMethod(""),
            control:<select value={filterInvestmentMethod} onChange={(e)=>setFilterInvestmentMethod(e.target.value)} aria-label={t.investmentMethod} style={panelSelectCss(isRTL, investmentsPhone)}>
              <option value="">{t.allLabel}</option>
              {methodOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>,
          },
          {
            key:"dates", wide:true, label:t.investmentDateRange || t.transactionDateRange, active:Boolean(filterStartDate || filterEndDate), valueText:dateRangeText(filterStartDate, filterEndDate),
            onRemove:() => { setFilterStartDate(""); setFilterEndDate(""); },
            control:<DateRangeFilter startDate={filterStartDate} endDate={filterEndDate} onChange={(start, end) => { setFilterStartDate(start); setFilterEndDate(end); }}/>,
          },
        ]}
        extra={(
          // "Date type" (start by default): not counted, not a chip; the panel's Clear resets it.
          <div role="radiogroup" aria-label={t.dateType} style={{ display:"flex", alignItems:"center", flexWrap:"wrap", gap:"14px", marginTop:"10px" }}>
            <span style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary }}>{t.dateType}</span>
            {[{ value:"start", label:t.startDate }, { value:"end", label:t.endDate }].map((o) => (
              <label key={o.value} style={{ display:"inline-flex", alignItems:"center", gap:"6px", fontSize:"13px", color:T.textPrimary, cursor:"pointer" }}>
                <input type="radio" name="investments-date-field" value={o.value} checked={filterDateField === o.value} onChange={()=>setFilterDateField(o.value)}/>
                {o.label}
              </label>
            ))}
          </div>
        )}
        onClearPanel={() => { setFilterPortfolio(""); setFilterInvestmentMethod(""); setFilterStartDate(""); setFilterEndDate(""); setFilterDateField("start"); }}
        showClear={investmentFiltersOn}
        onClearAll={clearInvestmentFilters}
      />

      {/* Grouped by portfolio */}
      {portfolios.length === 0
        ? <EmptyState text={t.noPortfolioData}/>
        : portfolios.map((p, portfolioIndex) => {
          const portfolioKey = p.id || `portfolio-${portfolioIndex}`;
          const invs = filteredInvestments.filter(i=>i.portfolioId===p.id);
          if (invs.length === 0) return null;
          return (
            // CR-20: each portfolio is one framed block; the whole header row is clickable.
            <div key={portfolioKey} style={{ marginBottom:"12px", border:`1px solid ${T.border}`, borderRadius:"12px", overflow:"hidden", background:T.bgCard }}>
              <button
                type="button"
                onClick={() => setCollapsedPortfolios(prev => ({ ...prev, [p.id]: !prev[p.id] }))}
                data-app-tooltip={p.name}
                aria-expanded={!collapsedPortfolios[p.id]}
                onMouseEnter={e=>{ e.currentTarget.style.background = T.border; }}
                onMouseLeave={e=>{ e.currentTarget.style.background = T.bgApp; }}
                style={{ display:"flex",alignItems:"center",gap:"8px",width:"100%",padding:"12px 14px",background:T.bgApp,border:"none",borderBottom:collapsedPortfolios[p.id] ? "none" : `1px solid ${T.border}`,cursor:"pointer",transition:"background 0.15s",textAlign:isRTL?"right":"left" }}
              >
                <ChevronRight size={14} color={T.textMuted} style={{ transform:collapsedPortfolios[p.id]?"none":"rotate(90deg)",transition:"transform 0.2s" }} />
                <FolderOpen size={14} color={T.textMuted}/>
                <span style={{ fontSize:"0.75rem",fontWeight:600,color:T.textSecondary,textTransform:"uppercase",letterSpacing:"0.08em" }}>{p.name}</span>
                <span style={{ fontSize:"0.7rem",color:T.textMuted }}>· {countPhrase(t.countInvestments, invs.filter((inv)=>!isCashInvestment(inv)).length)}</span>
              </button>
              {!collapsedPortfolios[p.id] && (
              <div style={{ overflow:"hidden" }}>
                <EndColumnScroll isRTL={isRTL}>
                <table style={{ width:"100%",minWidth:"980px",borderCollapse:"collapse",fontSize:"0.85rem" }}>
                  <thead>
                    <tr style={{ background:T.bgApp }}>
                      {[t.name,t.startDate,t.endDate,t.investmentMethod,t.unitPurchasePrice,t.currentUnitPrice,t.principal,t.currentValue,t.priceRoi,t.risk,t.status,""].map((h,i,heads)=>(
                        <th key={i} className={i === heads.length - 1 && !isPhoneTable ? "stuck-end" : undefined} style={{ ...(i === heads.length - 1 && !isPhoneTable ? stuckEnd : {}),padding:"10px 14px",textAlign:isRTL?"right":"left",fontSize:"0.7rem",fontWeight:600,color:T.textMuted,whiteSpace:"nowrap",borderBottom:`1px solid ${T.border}` }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {invs.map(inv=>{
                      const roiVal = roi(inv, db);
                      const cvVal  = curVal(inv, db);
                      const cbVal  = costBasis(inv);
                      const purchasePrice = parseFloat(inv.purchasePrice) || 0;
                      const currentUnitPrice = effectiveCurrentPrice(db, inv);
                      const priceComparisonColor = currentUnitPrice > purchasePrice
                        ? T.positive
                        : currentUnitPrice < purchasePrice
                          ? T.negative
                          : T.textSecondary;
                      const priceComparisonArrow = currentUnitPrice > purchasePrice
                        ? "↑"
                        : currentUnitPrice < purchasePrice
                          ? "↓"
                          : "";
                      const isExpanded = expandedRow === inv.id;
                      const txs = tx_of_investment(db, inv.id);
                      return (
                        <React.Fragment key={inv.id}>
                          <tr key={inv.id}
                            style={{ borderBottom:`1px solid ${T.border}`,cursor:"pointer",transition:"background 0.12s",background:T.bgCard }}
                            onMouseEnter={e=>e.currentTarget.style.background=T.bgApp}
                            onMouseLeave={e=>e.currentTarget.style.background=T.bgCard}
                          >
                            <td style={{ padding:"12px 14px", textAlign:isRTL?"right":"left" }} onClick={()=>setExpandedRow(isExpanded?null:inv.id)}>
                              <div style={{ display:"flex",alignItems:"center",gap:"7px" }}>
                                <ChevronRight size={13} color={T.textMuted} style={{ transform:isExpanded?"rotate(90deg)":"none",transition:"transform 0.2s",flexShrink:0 }}/>
                                <TwoLineName text={inv.name || ""} isRTL={isRTL} style={{ maxWidth:isPhoneTable?"150px":"220px",fontWeight:500,color:T.textPrimary }}/>
                              </div>
                            </td>
                            <td style={{ padding:"12px 14px",color:T.textSecondary,textAlign:isRTL?"right":"left",whiteSpace:"nowrap" }}>{formatDateDisplay(inv.startDate || inv.purchaseDate) || "—"}</td>
                            <td style={{ padding:"12px 14px",color:T.textSecondary,textAlign:isRTL?"right":"left",whiteSpace:"nowrap" }}>{formatDateDisplay(inv.endDate) || "—"}</td>
                            <td style={{ padding:"12px 14px",color:T.textSecondary,textAlign:isRTL?"right":"left" }}>{inv.investmentMethod || "—"}</td>
                            <td style={{ padding:"12px 14px",color:T.textSecondary,textAlign:isRTL?"right":"left" }}>{fmtMoney(purchasePrice,{currency:portfolioCurrency(db, inv.portfolioId), decimals:priceDecimals(purchasePrice)})}</td>
                            <td style={{ padding:"12px 14px",textAlign:isRTL?"right":"left" }}>
                              <span style={{ color:priceComparisonColor }}>
                                {fmtMoney(currentUnitPrice,{currency:portfolioCurrency(db, inv.portfolioId), decimals:priceDecimals(currentUnitPrice)})}
                                {priceComparisonArrow ? ` ${priceComparisonArrow}` : ""}
                              </span>
                            </td>
                            <td style={{ padding:"12px 14px",color:T.textSecondary,textAlign:isRTL?"right":"left" }}>{fmtMoney(cbVal,{currency:portfolioCurrency(db, inv.portfolioId)})}</td>
                            <td style={{ padding:"12px 14px",fontWeight:600,color:T.textPrimary,textAlign:isRTL?"right":"left" }}>{fmtMoney(cvVal,{currency:portfolioCurrency(db, inv.portfolioId)})}</td>
                            <td style={{ padding:"12px 14px",textAlign:isRTL?"right":"left" }}>
                              <span style={{ fontWeight:600,color:roiVal>=0?T.positive:T.negative }}>{fmtPct(roiVal, { signed:true })}</span>
                            </td>
                            <td style={{ padding:"12px 14px" }}>
                              <Chip color={riskColor(inv.risk)}>{inv.risk || "—"}</Chip>
                            </td>
                            <td style={{ padding:"12px 14px" }}>
                              <Chip color={statusColor(inv.status)}>{inv.status}</Chip>
                            </td>
                            <td className={isPhoneTable ? undefined : "stuck-end"} style={{ ...(isPhoneTable ? {} : stuckEnd),padding:"12px 10px",textAlign:"right" }} onClick={e=>e.stopPropagation()}>
                              <div style={{ display:"flex",gap:"4px",justifyContent:"flex-end" }}>
                                <button data-icon-tooltip={t.viewDetails} onClick={()=>openView(inv)} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"6px",display:"flex" }}
                                  onMouseEnter={e=>{e.currentTarget.style.background=T.bgApp; e.currentTarget.style.color=T.info;}} onMouseLeave={e=>{e.currentTarget.style.background="none"; e.currentTarget.style.color=T.textMuted;}}>
                                  <Eye size={13}/>
                                </button>
                                <button data-icon-tooltip={t.addTransactionAction} onClick={(e)=>openRowTypeMenu(e, inv)} aria-haspopup="menu" aria-expanded={rowTypeMenu?.inv?.id === inv.id} style={{ background:"none",border:"none",cursor:"pointer",color:T.emerald,padding:"4px",borderRadius:"6px",display:"flex" }} onMouseEnter={e=>e.currentTarget.style.color=T.positive} onMouseLeave={e=>e.currentTarget.style.color=T.emerald}><Plus size={13}/></button>
                                <button data-icon-tooltip={t.viewTransactions} onClick={()=>onViewTransactions?.(inv)} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"6px",display:"flex" }} onMouseEnter={e=>e.currentTarget.style.color=T.warning} onMouseLeave={e=>e.currentTarget.style.color=T.textMuted}><ListTree size={13}/></button>
                                {!isCashInvestment(inv) && <button data-icon-tooltip={inv.is_hidden ? t.unarchive : t.archiveInvestment} onClick={()=>inv.is_hidden?unarchiveItem("investments",inv.id):archiveItem("investments",inv.id)} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"6px",display:"flex" }} onMouseEnter={e=>e.currentTarget.style.color=T.warning} onMouseLeave={e=>e.currentTarget.style.color=T.textMuted}>{inv.is_hidden?<Eye size={13}/>:<EyeOff size={13}/>}</button>}
                                {!isCashInvestment(inv) && <button data-icon-tooltip={t.deleteItem} onClick={()=>{ if(window.confirm(deleteConfirmMessage(db, t, "investments", inv))) hardDeleteItem("investments",inv.id); }} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"6px",display:"flex" }}
                                  onMouseEnter={e=>e.currentTarget.style.color=T.negative} onMouseLeave={e=>e.currentTarget.style.color=T.textMuted}>
                                  <Trash2 size={13}/>
                                </button>}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr key={inv.id+"_exp"}>
                              <td colSpan={12} style={{ padding:"0",background:"transparent" }}>
                                <InvestmentDetailExpanded inv={inv} txs={txs} db={db}/>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
                </EndColumnScroll>
              </div>
              )}
            </div>
          );
        })
      }

      {rowTypeMenu && (
        <div ref={rowTypeMenuRef} role="menu" dir={isRTL ? "rtl" : "ltr"}
          style={{ position:"fixed", top:rowTypeMenu.top, left:rowTypeMenu.left, transform:isRTL ? "none" : "translateX(-100%)", zIndex:13000, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"10px", minWidth:"170px", boxShadow:"0 8px 28px rgba(0,0,0,0.15)", overflow:"hidden" }}>
          {transactionTypeOptions(rowTypeMenu.inv, t, db).map((option) => (
            <button key={option.key} type="button" role="menuitem" disabled={option.disabled}
              data-app-tooltip={option.disabled ? option.hint : undefined}
              onClick={() => !option.disabled && chooseRowType(rowTypeMenu.inv, option.key)}
              onMouseEnter={(e)=>{ if (!option.disabled) e.currentTarget.style.background=T.bgApp; }} onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}}
              style={{ display:"block", width:"100%", padding:"9px 14px", background:"transparent", border:"none", color:option.disabled ? T.textMuted : option.color, opacity:option.disabled ? 0.55 : 1, fontSize:"0.8rem", fontWeight:600, cursor:option.disabled ? "not-allowed" : "pointer", textAlign:isRTL?"right":"left" }}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


function PlanningUnitDashboard({ onOpenPlan } = {}) {
  const { db, isRTL, font, t } = useApp();
  const investments = visible(db?.investments || []);
  const portfolios = visible(db?.portfolios || []);
  const stockPortfolioIds = useMemo(() => new Set(
    portfolios.filter((p) => {
      const type = String(p?.type || "").toLowerCase();
      return type.includes("stock") || type.includes("etf");
    }).map((p) => p.id)
  ), [portfolios]);

  const planRows = useMemo(() => investments
    // CR-26 (BA): a cash account is never part of the plan numbers.
    .filter((inv) => stockPortfolioIds.has(inv.portfolioId) && inv.tradingPlan && !isCashInvestment(inv))
    .map((inv) => {
      const purchase = Number(inv.purchasePrice) || 0;
      const current = Number(inv.currentPrice) || purchase;
      const qty = Number(inv.quantity) || 0;
      const plan = normalizeTradingPlan(inv.tradingPlan || {}, purchase);
      const supportLow = computePlanPrice(purchase, plan.supportTo?.mode || "percentage", plan.supportTo?.value, "down");
      const supportHigh = computePlanPrice(purchase, plan.supportFrom?.mode || "percentage", plan.supportFrom?.value, "down");
      const resistanceFrom = computePlanPrice(purchase, plan.resistanceFrom?.mode || "percentage", plan.resistanceFrom?.value, "up");
      const stopLoss = computePlanPrice(purchase, plan.stopLoss?.mode || "percentage", plan.stopLoss?.value, "down");
      const nearSupport = supportHigh > 0 && Math.abs(current - supportHigh) / supportHigh <= 0.02;
      const nearTarget = (plan.takeProfitTargets || []).some((t) => {
        const targetPrice = computePlanPrice(purchase, t.mode || "percentage", t.value, "up");
        return targetPrice > 0 && current <= targetPrice && (targetPrice - current) / targetPrice <= 0.02;
      });
      const pendingDca = (plan.dcaLevels || []).filter((d) => !d.executed).filter((d) => current <= computePlanPrice(purchase, d.mode || "percentage", d.value, "down"));
      const pendingTargets = (plan.takeProfitTargets || []).filter((t) => !t.executed).filter((t) => current >= computePlanPrice(purchase, t.mode || "percentage", t.value, "up"));
      const supportAnchor = supportHigh;
      const targetAnchor = (plan.takeProfitTargets || []).reduce((best, t) => {
        const targetPrice = computePlanPrice(purchase, t.mode || "percentage", t.value, "up");
        if (!(targetPrice > 0)) return best;
        const distance = Math.abs((targetPrice - current) / targetPrice);
        if (!best || distance < best.distance) return { price: targetPrice, distance };
        return best;
      }, null);
      const dangerDistance = stopLoss > 0 ? ((stopLoss - current) / stopLoss) * 100 : 0;
      return { inv, purchase, current, qty, plan, nearSupport, nearTarget, pendingDca, pendingTargets, supportLow, supportHigh, resistanceFrom, stopLoss, supportAnchor, targetAnchor, dangerDistance };
    }), [investments, stockPortfolioIds]);

  const totals = useMemo(() => {
    // CR-31: each pending DCA level counts as money by its size unit (an old level is an amount).
    const liquidity = planRows.reduce((sum, row) => sum + row.pendingDca.reduce((acc, d) => acc + dcaAmount(d, computePlanPrice(row.purchase, d.mode || "percentage", d.value, "down"), { quantity: row.qty }), 0), 0);
    // CR-31: money planned for assets not bought yet, in stock / ETF portfolios (real or planned).
    const plannedStockPortfolioIds = new Set(visible(db?.plannedPortfolios || []).filter((p) => planKindForType(p.type) === "price" && /stock|etf/i.test(String(p.type || ""))).map((p) => p.id));
    const plannedNewLiquidity = visible(db?.plannedAssets || [])
      .filter((a) => !a.linkedInvestmentId && (stockPortfolioIds.has(a.portfolioId) || plannedStockPortfolioIds.has(a.plannedPortfolioId)))
      .reduce((sum, a) => sum + (Number(a.plannedAmount) || 0), 0);
    const potentialRoi = planRows.length ? (planRows.reduce((sum, row) => {
      const target = row.pendingTargets[0] || row.plan.takeProfitTargets?.[0];
      const price = target ? computePlanPrice(row.purchase, target.mode || "percentage", target.value, "up") : row.current;
      return sum + ((price - row.purchase) / (row.purchase || 1)) * 100;
    }, 0) / planRows.length) : 0;
    const healthy = planRows.filter((r) => r.current >= r.supportLow && r.supportLow > 0).length;
    const health = planRows.length ? (healthy / planRows.length) * 100 : 0;
    return { liquidity, potentialRoi, health, plannedNewLiquidity };
  }, [planRows, db, stockPortfolioIds]);

  // ── CR-26 view. The numbers above are the old calculation, unchanged (BA item 10.1). ──
  const isMobileHeader = useIsMobile();
  // CR-30 part 2: amounts and prices show "****" while amounts are hidden.
  const maskText = useMaskText();
  const num2 = (v) => maskText(`${(Number(v) || 0) < 0 ? MINUS : ""}${formatMoneyNumber(v, 2)}`);
  const price = (v) => maskText(formatMoneyNumber(v, priceDecimals(v)));
  const header = (
    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-end", gap:"12px", flexWrap:"wrap" }}>
      <div>
        {!isMobileHeader && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.planningUnit}</h1>}
        <div style={{ fontSize:"13px", color:T.textSecondary }}>{planRows.length ? countPhrase(t.puTracking, planRows.length) : t.puNoPlansYet}</div>
      </div>
      <Btn variant="secondary" onClick={() => onOpenPlan?.("")}>{t.stockAnalysis} {isRTL ? "←" : "→"}</Btn>
    </div>
  );

  if (!planRows.length) {
    return (
      <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
        {header}
        <div style={{ marginTop:"16px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"40px 20px", textAlign:"center" }}>
          <div style={{ fontSize:"16px", fontWeight:700 }}>{t.puEmptyTitle}</div>
          <div style={{ fontSize:"13px", color:T.textSecondary, margin:"6px auto 16px", maxWidth:"460px" }}>{t.puEmptyBody}</div>
          <Btn icon={<Plus size={14}/>} onClick={() => onOpenPlan?.("new")}>{t.puNewPlan}</Btn>
        </div>
      </div>
    );
  }

  const watchRows = planRows.filter((r) => r.nearSupport && r.supportAnchor > 0);
  const tpRows = planRows.filter((r) => r.nearTarget && r.targetAnchor?.price > 0);
  const dangerRows = planRows.filter((r) => {
    const nearStopLoss = r.stopLoss > 0 && r.current >= r.stopLoss && ((r.current - r.stopLoss) / r.stopLoss) <= 0.02;
    const nearSupport = r.supportAnchor > 0 && r.current >= r.supportAnchor && ((r.current - r.supportAnchor) / r.supportAnchor) <= 0.02;
    return nearStopLoss || nearSupport;
  });
  const healthyCount = planRows.filter((r) => r.current >= r.supportLow && r.supportLow > 0).length;

  const kpis = [
    { key:"liq", label:t.puLiquidity, value:num2(totals.liquidity), color:T.textPrimary, note:t.puLiquidityNote,
      // CR-31: planned money for assets not bought yet, on its own line, never added to the total.
      extra: totals.plannedNewLiquidity > 0 ? { label:t.puPlannedNewLiquidity, value:num2(totals.plannedNewLiquidity) } : null },
    { key:"roi", label:t.puAvgReturn, value:fmtPct(totals.potentialRoi, { signed:true }), color:totals.potentialRoi >= 0 ? T.positive : T.negative, note:t.puAvgReturnNote },
    { key:"health", label:t.puHealth, value:fmtPct(totals.health), color:T.textPrimary, bar:totals.health, note:fillMessage(t.puHealthNote, { n: healthyCount, total: planRows.length }) },
  ];

  // Each line: the level, the current price and the distance, as the old ZoneRow showed them.
  const zoneLine = (r, levelLabel, level, distance) => (
    <button key={r.inv.id} type="button" className="dash-row" onClick={() => onOpenPlan?.(r.inv.id)}
      aria-label={`${r.inv.name} · ${levelLabel} ${price(level)} · ${t.puNow} ${price(r.current)}`}
      style={{ display:"grid", gridTemplateColumns:"minmax(0, 1fr) auto", gap:"4px 10px", width:"100%", padding:"10px 6px", border:"none", borderTop:`1px solid ${T.border}`, background:"transparent", color:"inherit", textAlign:"start", cursor:"pointer", fontFamily:"inherit", borderRadius:"6px" }}>
      <span dir="auto" style={{ fontWeight:600, minWidth:0, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{r.inv.name}</span>
      <span className="n" style={{ fontWeight:700 }}>{fmtPct(Math.abs(distance))}</span>
      <span style={{ fontSize:"12px", color:T.textSecondary }}>{levelLabel} <span className="n">{price(level)}</span> · {t.puNow} <span className="n">{price(r.current)}</span></span>
      <span style={{ fontSize:"12px", color:T.textSecondary }}>{t.puDistance}</span>
    </button>
  );
  const zones = [
    { key:"support", title:t.watchlistNearSupport, rule:t.puRuleSupport, tone:T.info, toneBg:T.infoBg, empty:t.allClearSupport,
      lines:watchRows.map((r) => zoneLine(r, t.planSupport, r.supportAnchor, ((r.current - r.supportAnchor) / r.supportAnchor) * 100)) },
    { key:"targets", title:t.takeProfitNearTargets, rule:t.puRuleTargets, tone:T.positive, toneBg:T.positiveBg, empty:t.allClearTargets,
      lines:tpRows.map((r) => zoneLine(r, t.puTarget, r.targetAnchor.price, ((r.targetAnchor.price - r.current) / r.targetAnchor.price) * 100)) },
    { key:"danger", title:t.dangerZone, rule:t.puRuleDanger, tone:T.negative, toneBg:T.negativeBg, empty:t.allClearDanger,
      lines:dangerRows.map((r) => (r.stopLoss > 0
        ? zoneLine(r, t.puStopLoss, r.stopLoss, ((r.current - r.stopLoss) / r.stopLoss) * 100)
        : zoneLine(r, t.planSupport, r.supportAnchor, ((r.current - r.supportAnchor) / r.supportAnchor) * 100))) },
  ];

  const dcaRows = planRows.filter((r) => r.pendingDca.length).map((r) => {
    const allLevels = (r.plan.dcaLevels || []).filter((d) => String(d?.value ?? "").trim() !== "");
    return {
      r,
      levels:fillMessage(t.puLevelsOf, { n: r.pendingDca.length, total: allLevels.length }),
      prices:r.pendingDca.map((d) => price(computePlanPrice(r.purchase, d.mode || "percentage", d.value, "down"))).join(" · "),
      amount:r.pendingDca.reduce((acc, d) => acc + dcaAmount(d, computePlanPrice(r.purchase, d.mode || "percentage", d.value, "down"), { quantity: r.qty }), 0),
    };
  });
  const th = { textAlign:"start", padding:"8px 10px", fontSize:"12px", fontWeight:600, color:T.textSecondary, borderBottom:`1px solid ${T.borderStrong}`, whiteSpace:"nowrap" };
  const td = { padding:"8px 10px", borderBottom:`1px solid ${T.border}`, fontSize:"13px" };

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      {header}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap:"12px", marginTop:"16px" }}>
        {kpis.map((k) => (
          <div key={k.key} style={{ background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0 }}>
            <div style={{ fontSize:"13px", color:T.textSecondary }}>{k.label}</div>
            <div className="n" style={{ fontSize:"24px", fontWeight:700, color:k.color, textAlign:isRTL ? "right" : "left" }}>{k.value}</div>
            {k.bar !== undefined && <div style={{ height:"6px", borderRadius:"999px", background:"var(--track)", overflow:"hidden", margin:"6px 0" }}><div style={{ height:"100%", width:`${Math.max(0, Math.min(100, k.bar))}%`, background:"var(--bar)" }}/></div>}
            <div style={{ fontSize:"12px", color:T.textSecondary }}>{k.note}</div>
            {k.extra && (
              <div style={{ display:"flex", justifyContent:"space-between", gap:"8px", marginTop:"8px", paddingTop:"8px", borderTop:`1px dashed ${T.border}`, fontSize:"13px" }}>
                <span style={{ color:T.textSecondary }}>{k.extra.label}</span>
                <span className="n" style={{ fontWeight:700 }}>{k.extra.value}</span>
              </div>
            )}
          </div>
        ))}
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap:"12px", marginTop:"12px", alignItems:"start" }}>
        {zones.map((z) => (
          <section key={z.key} aria-label={z.title} style={{ background:T.bgCard, border:`1px solid ${T.border}`, borderTop:`3px solid ${z.tone}`, borderRadius:"16px", padding:"14px", minWidth:0 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>
              <div style={{ minWidth:0 }}>
                <h2 style={{ margin:0, fontSize:"15px", fontWeight:700, color:T.textPrimary }}>{z.title}</h2>
                <div style={{ fontSize:"12px", color:T.textSecondary }}>{z.rule}</div>
              </div>
              <span className="n" style={{ minWidth:"26px", height:"26px", padding:"0 8px", boxSizing:"border-box", borderRadius:"999px", background:z.toneBg, color:z.tone, fontWeight:700, fontSize:"13px", display:"inline-flex", alignItems:"center", justifyContent:"center" }}>{z.lines.length}</span>
            </div>
            <div style={{ marginTop:"8px" }}>
              {z.lines.length ? z.lines : <div style={{ padding:"14px 6px", fontSize:"13px", color:T.textSecondary, borderTop:`1px solid ${T.border}` }}>✓ {z.empty}</div>}
            </div>
          </section>
        ))}
      </div>

      <section aria-label={t.dcaActionTracker} style={{ marginTop:"12px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0 }}>
        <h2 style={{ margin:0, fontSize:"16px", fontWeight:700, color:T.textPrimary }}>{t.puDcaTitle}</h2>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>{t.puDcaSub}</div>
        {dcaRows.length ? (
          <div style={{ overflowX:"auto", marginTop:"10px" }}>
            <table style={{ width:"100%", borderCollapse:"collapse" }}>
              <thead><tr><th style={th}>{t.stockColumn}</th><th style={th}>{t.puLevels}</th><th style={th}>{t.puLevel}</th><th style={th}>{t.currentPriceShort}</th><th style={{ ...th, textAlign:"end" }}>{t.puPlannedAmount}</th></tr></thead>
              <tbody>
                {dcaRows.map(({ r, levels, prices, amount }) => (
                  <tr key={r.inv.id} className="dash-row" onClick={() => onOpenPlan?.(r.inv.id)} style={{ cursor:"pointer" }}>
                    <td style={td}><button type="button" onClick={(e) => { e.stopPropagation(); onOpenPlan?.(r.inv.id); }} style={{ border:"none", background:"none", padding:0, color:T.textPrimary, fontWeight:600, cursor:"pointer", fontFamily:"inherit", textAlign:isRTL ? "right" : "left" }} dir="auto">{r.inv.name}</button></td>
                    <td style={td}>{levels}</td>
                    <td style={{ ...td, textAlign:isRTL ? "right" : "left" }} className="n">{prices}</td>
                    <td style={{ ...td, textAlign:isRTL ? "right" : "left" }} className="n">{price(r.current)}</td>
                    <td style={{ ...td, textAlign:isRTL ? "left" : "right", fontWeight:600 }} className="n">{num2(amount)}</td>
                  </tr>
                ))}
                <tr style={{ background:T.surface2, fontWeight:700 }}>
                  <td style={td} colSpan={4}>{t.totalLabel}</td>
                  <td style={{ ...td, textAlign:isRTL ? "left" : "right" }} className="n">{num2(totals.liquidity)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : <div style={{ padding:"14px 4px", fontSize:"13px", color:T.textSecondary }}>✓ {t.puDcaNone}</div>}
      </section>
    </div>
  );
}

function hasActiveTradingPlan(plan) {
  if (!plan || typeof plan !== "object" || plan.isActive === false || plan.active === false || plan.status === "inactive") return false;
  const hasZones = ["supportFrom", "supportTo", "resistanceFrom", "resistanceTo", "stopLoss"].some((k) => {
    const val = plan?.[k]?.value;
    return val !== undefined && val !== null && String(val).trim() !== "";
  });
  const hasDca = Array.isArray(plan.dcaLevels) && plan.dcaLevels.some((r) => String(r?.value ?? "").trim() !== "");
  const hasTp = Array.isArray(plan.takeProfitTargets) && plan.takeProfitTargets.some((r) => String(r?.value ?? "").trim() !== "");
  // CR-31: a goal plan (no daily price) has an amount, a return or a maturity date.
  const hasGoal = plan.kind === "goal" && ["plannedAmount", "yearlyReturn", "endDate"].some((k) => String(plan[k] ?? "").trim() !== "");
  return hasZones || hasDca || hasTp || hasGoal;
}

const R_R_WARN = 1.5; // CR-31: the reward-to-risk warning shows below this
// ═══════════════════════════════════════════════════════════════════════════════
// CR-31: TRADING PLAN CENTER (plans on 4 levels, size units, the ruler, term help)
// Screens: the designer's CR31Center / CR31Add boards (UI-UX/revamp/handoff.md, "CR-31").
// The logic of every number and message follows those boards' renderVals().
// ═══════════════════════════════════════════════════════════════════════════════
// The text dictionaries below use X for their words, so the close icon gets its own name.
const X_ICON = X;
const TP_TX = {
  ar: {
    title:"مركز خطط التداول", newPlan:"خطة جديدة", glossary:"دليل المصطلحات", glossarySub:"كل مصطلح في خطط التداول، بمعناه ومثال بالأرقام.", closeGlossary:"إغلاق دليل المصطلحات",
    count:"{n} خطط · {m} منها مخططة", countOne:"خطة واحدة · {m} مخططة", countNone:"لا توجد خطط بعد",
    search:"ابحث باسم الأصل أو المحفظة", allPortfolios:"كل المحافظ", planType:"نوع الخطة",
    chipAll:"الكل", chipPf:"خطط المحافظ", chipAsset:"خطط الأصول", chipPlanned:"المخططة",
    colOn:"الخطة على", colPf:"المحفظة", colMethod:"الطريقة", colCost:"التكلفة", colValue:"القيمة", colRoi:"العائد", colPrice:"السعر", colStatus:"الحالة", colActions:"إجراءات",
    tagPf:"محفظة", tagAsset:"أصل", tagPlanned:"مخطط", all:"الكل", stActive:"نشطة", stInactive:"الأصل غير نشط", stInactiveTip:"الأصل موقوف أو مقفول. الخطة القديمة باقية للاطلاع، ولا يمكن عمل خطة جديدة عليه.", stPlanned:"مخططة",
    coverSub:"{n} من {m} أصول", plannedAssetsSub:"{n} أصول مخططة", plannedAmount:"مبلغ مخطط", youEntered:"أدخلته بنفسك",
    open:"فتح تفاصيل خطة {name}", close:"إغلاق تفاصيل خطة {name}", details:"التفاصيل", edit:"تعديل", del:"حذف", editPlan:"تعديل خطة {name}", delPlan:"حذف خطة {name}",
    view:"عرض", viewPlan:"عرض خطة {name}", viewTitle:"خطة {name}", vtAsset:"خطة أصل · {name}", vtPf:"خطة محفظة · {name}", vtPa:"خطة أصل مخطط · {name}", vtPp:"خطة محفظة مخططة · {name}", vPriceType:"خطة سعرية", vGoalType:"خطة هدف",
    vLevels:"المستويات", vLevel:"المستوى", vValue:"السعر", vValuePf:"من التكلفة", vSize:"الحجم", vState:"الحالة",
    vDone:"نُفّذ", vPending:"لم يُنفّذ", vBuy:"شراء {n}", vSell:"هدف {n}", vQty:"الكمية {n}", vOfQty:"{n}% من الكمية",
    vPerAsset:"{n} لكل أصل", vUnits:"الكمية {n}", vNotes:"ملاحظات", vClose:"إغلاق", vEdit:"تعديل الخطة",
    noRows:"لا توجد خطط بهذا الفلتر.", clearFilters:"امسح الفلاتر", emptyTitle:"لا توجد خطط تداول بعد", emptyBody:"أنشئ خطة لمحفظة أو أصل، أو خطط لأصل لم تشتره بعد.",
    legendPlanned:"مخططة: غير موجودة بعد، ولا تدخل في أي رقم مالي", legendDash:"«—» تعني أنه لا يوجد رقم حقيقي بعد",
    pfLevels:"مستويات الخطة من التكلفة:", pfLevelsNote:"يُحسب لكل أصل سعره من تكلفته هو. النقد غير داخل.",
    ownPlan:"عليه خطة خاصة، فلا تنطبق عليه خطة المحفظة.", openOwn:"افتح خطته", openOwnAria:"افتح خطة {name}",
    lvStop:"وقف", lvSupport:"دعم", lvTargets:"أهداف", lvResistance:"مقاومة", lvTo:"إلى", lvAnd:"و",
    basisCost:"محسوبة من تكلفتك {n}.", basisEntry:"محسوبة من منطقة الدخول المخططة {a}–{b}، حتى تشتري فعلًا.",
    avgCost:"متوسط التكلفة المتوقع", risk:"المخاطرة", rr:"العائد إلى المخاطرة", rrWarn:"أقل من 1.5: الربح المتوقع قليل مقارنة بالخسارة الممكنة.",
    goalNote:"خطة هدف: {w} ليس له سعر سوق يومي، فالخطة بالمبلغ والعائد والاستحقاق.",
    plannedPfNote:"لا تدخل في أي رقم مالي حتى تنشئها.", plannedTag:"مخطط",
    deleteTitle:"حذف خطة {name}؟", deletePlannedPfTitle:"حذف خطة المحفظة المخططة «{name}»؟", deleteBody:"ستُحذف الخطة فقط، ويبقى الأصل وأمواله كما هي.",
    deletePfBody:"ستُحذف خطة المحفظة فقط، وتبقى المحفظة وأصولها كما هي.", deletePlannedAssetBody:"سيُحذف الأصل المخطط وخطته. لا تتأثر أي أموال حقيقية لأنه غير موجود بعد.",
    deletePlannedPfBody:"سيُحذف معها {n} أصول مخططة: {names}. لا تتأثر أي أموال حقيقية لأن المحفظة غير موجودة بعد.", deletePlannedPfBodyNone:"لا تتأثر أي أموال حقيقية لأن المحفظة غير موجودة بعد.",
    deleteOk:"احذف الخطة", cancel:"إلغاء", deleted:"حُذفت خطة {name}.", deletedPf:"حُذفت خطة {name} وأصولها المخططة.", dismiss:"إغلاق التنبيه",
    // ruler
    now:"السعر الحالي", nowMeaning:"آخر سعر للأصل، وتُحسب منه كل المسافات.", cost:"تكلفتك", costPct:"التكلفة", costMeaning:"متوسط السعر الذي اشتريت به، وتُحسب منه النسب.", costPctMeaning:"تكلفة كل أصل، وكل النسب محسوبة منها.",
    entryShort:"الدخول", stopShort:"وقف", supShort:"الدعم", resShort:"المقاومة", dcaN:"الشراء المتدرج {n}", dcaShortN:"شراء {n}", tpN:"هدف البيع {n}", tpShortN:"هدف {n}", entryPrice:"سعر الدخول",
    sep:"، ", distPct:"من تكلفة كل أصل", distNoCur:"لا يوجد سعر حالي", distAt:"عند السعر الحالي تمامًا", distBelow:"أقل من السعر الحالي بـ", distAbove:"أعلى من السعر الحالي بـ",
    exDcaPct:"يزيد المركز {n}%", exDcaAmt:"بمبلغ {n}", exTpSell:"تبيع {n}% من الكمية",
    sumPct:"كل علامة نسبة من تكلفة كل أصل: وقف الخسارة والدعم أقل منها، والمقاومة والأهداف أعلى منها.",
    sumNoCur:"لا يوجد سعر حالي لهذا الأصل، لذلك لا تظهر المسافات. يمكنك كتابته في الخطة.",
    sumNow:"السعر الحالي", sumSameCost:"مساوٍ لتكلفتك", sumAboveCost:"أعلى من تكلفتك بـ", sumBelowCost:"أقل من تكلفتك بـ",
    sumInEntry:"داخل منطقة الدخول", sumAboveEntry:"أعلى من منطقة الدخول بـ", sumBelowEntry:"أقل من منطقة الدخول بـ",
    sumUnderStop:"، ونزل تحت وقف الخسارة", sumFromStop:"، ويبعد عن وقف الخسارة", sumPastTp:"، وتجاوز أول هدف بيع.", sumToTp:"، وأول هدف بيع أعلى منه بـ",
    rulerHint:"مرّر الماوس على أي علامة أو اضغط عليها لمعرفة معناها.", whatIs:"ما معنى {name}؟", example:"مثال",
  },
  en: {
    title:"Trading Plan Center", newPlan:"New plan", glossary:"Terms guide", glossarySub:"Every trading plan term, with its meaning and a worked example.", closeGlossary:"Close the terms guide",
    count:"{n} plans · {m} planned", countOne:"1 plan · {m} planned", countNone:"No plans yet",
    search:"Search by asset or portfolio", allPortfolios:"All portfolios", planType:"Plan type",
    chipAll:"All", chipPf:"Portfolio plans", chipAsset:"Asset plans", chipPlanned:"Planned",
    colOn:"Plan on", colPf:"Portfolio", colMethod:"Method", colCost:"Cost", colValue:"Value", colRoi:"Return", colPrice:"Price", colStatus:"Status", colActions:"Actions",
    tagPf:"Portfolio", tagAsset:"Asset", tagPlanned:"Planned", all:"All", stActive:"Active", stInactive:"Asset not active", stInactiveTip:"The asset is paused or closed. The old plan stays for reference, and no new plan can be made on it.", stPlanned:"Planned",
    coverSub:"{n} of {m} assets", plannedAssetsSub:"{n} planned assets", plannedAmount:"Planned amount", youEntered:"Entered by you",
    open:"Open the {name} plan details", close:"Close the {name} plan details", details:"Details", edit:"Edit", del:"Delete", editPlan:"Edit the {name} plan", delPlan:"Delete the {name} plan",
    view:"View", viewPlan:"View the {name} plan", viewTitle:"{name} plan", vtAsset:"Asset plan · {name}", vtPf:"Portfolio plan · {name}", vtPa:"Planned asset plan · {name}", vtPp:"Planned portfolio plan · {name}", vPriceType:"Price plan", vGoalType:"Goal plan",
    vLevels:"Levels", vLevel:"Level", vValue:"Price", vValuePf:"From the cost", vSize:"Size", vState:"Status",
    vDone:"Executed", vPending:"Not executed", vBuy:"Buy {n}", vSell:"Target {n}", vQty:"Quantity {n}", vOfQty:"{n}% of the quantity",
    vPerAsset:"{n} per asset", vUnits:"{n} units", vNotes:"Notes", vClose:"Close", vEdit:"Edit the plan",
    noRows:"No plans match these filters.", clearFilters:"Clear filters", emptyTitle:"No trading plans yet", emptyBody:"Create a plan for a portfolio or an asset, or plan an asset you have not bought yet.",
    legendPlanned:"Planned: does not exist yet and is not in any money figure", legendDash:"“—” means there is no real figure yet",
    pfLevels:"Plan levels from cost:", pfLevelsNote:"Each asset gets its prices from its own cost. Cash is not included.",
    ownPlan:"It has its own plan, so the portfolio plan does not apply to it.", openOwn:"Open its plan", openOwnAria:"Open the {name} plan",
    lvStop:"Stop", lvSupport:"Support", lvTargets:"Targets", lvResistance:"Resistance", lvTo:"to", lvAnd:"and",
    basisCost:"Calculated from your cost {n}.", basisEntry:"Calculated from the planned entry zone {a}–{b}, until you actually buy.",
    avgCost:"Expected average cost", risk:"Risk", rr:"Reward to risk", rrWarn:"Below 1.5: the expected gain is small compared with the possible loss.",
    goalNote:"Goal plan: a {w} has no daily market price, so the plan uses the amount, the return and the maturity.",
    plannedPfNote:"Not in any money figure until you create it.", plannedTag:"Planned",
    deleteTitle:"Delete the {name} plan?", deletePlannedPfTitle:"Delete the planned portfolio plan “{name}”?", deleteBody:"Only the plan is deleted. The asset and its money stay as they are.",
    deletePfBody:"Only the portfolio plan is deleted. The portfolio and its assets stay as they are.", deletePlannedAssetBody:"The planned asset and its plan are deleted. No real money is affected, because it does not exist yet.",
    deletePlannedPfBody:"Its {n} planned assets are deleted with it: {names}. No real money is affected, because the portfolio does not exist yet.", deletePlannedPfBodyNone:"No real money is affected, because the portfolio does not exist yet.",
    deleteOk:"Delete plan", cancel:"Cancel", deleted:"The {name} plan was deleted.", deletedPf:"The {name} plan and its planned assets were deleted.", dismiss:"Dismiss",
    now:"Current price", nowMeaning:"The asset's latest price. Every distance is measured from it.", cost:"Your cost", costPct:"Cost", costMeaning:"The average price you paid. The percentages are measured from it.", costPctMeaning:"Each asset's cost. Every percentage is measured from it.",
    entryShort:"Entry", stopShort:"Stop", supShort:"Support", resShort:"Resistance", dcaN:"DCA {n}", dcaShortN:"Buy {n}", tpN:"Target {n}", tpShortN:"Target {n}", entryPrice:"Entry price",
    sep:", ", distPct:"from each asset's cost", distNoCur:"No current price", distAt:"Exactly at the current price", distBelow:"Below the current price by", distAbove:"Above the current price by",
    exDcaPct:"adds {n}% to the position", exDcaAmt:"for {n}", exTpSell:"sell {n}% of the quantity",
    sumPct:"Each mark is a percentage of each asset's cost: the stop and support are below it, the resistance and targets above it.",
    sumNoCur:"This asset has no current price, so distances are not shown. You can enter one in the plan.",
    sumNow:"The current price", sumSameCost:"equals your cost", sumAboveCost:"is above your cost by", sumBelowCost:"is below your cost by",
    sumInEntry:"is inside the entry zone", sumAboveEntry:"is above the entry zone by", sumBelowEntry:"is below the entry zone by",
    sumUnderStop:", and it fell below the stop loss", sumFromStop:", it is away from the stop loss by", sumPastTp:", and it passed the first target.", sumToTp:", and the first target is above it by",
    rulerHint:"Hover over or tap any mark to see what it means.", whatIs:"What is {name}?", example:"Example",
  },
};
const tpTx = (isRTL) => TP_TX[isRTL ? "ar" : "en"];

const TP_TERMS = {
  ar: {
    stop:["وقف الخسارة", "Stop Loss", "السعر الذي تبيع عنده إذا نزل الأصل، حتى تتوقف الخسارة عند حد تحدده مسبقًا.", "اشتريت بسعر 100 ووقف الخسارة 90: أقصى خسارة 10%."],
    support:["منطقة الدعم", "Support", "منطقة سعر يتوقف عندها النزول غالبًا، لكثرة المشترين فيها.", "نزل السهم إلى 95–97 ثم ارتفع أكثر من مرة: هذه منطقة دعم."],
    resistance:["منطقة المقاومة", "Resistance", "منطقة سعر يتوقف عندها الصعود غالبًا، لكثرة البائعين فيها.", "وصل السهم إلى 120–125 ثم نزل: هذه منطقة مقاومة."],
    dca:["الشراء المتدرج", "DCA", "الشراء على دفعات كلما نزل السعر إلى مستوى محدد، بدل الشراء مرة واحدة.", "5,000 عند 95 و5,000 عند 90، بدل 10,000 مرة واحدة عند 100."],
    tp:["أهداف البيع", "Take Profit", "أسعار أعلى من تكلفتك، تبيع عند كل منها جزءًا من الكمية لتثبيت الربح.", "تبيع 50% عند 115، والباقي عند 125."],
    entry:["منطقة الدخول", "", "السعر الذي تنوي الشراء عنده لأصل لم تشتره بعد. تُحسب النسب من منتصفها حتى تشتري فعلًا.", "منطقة دخول 27–28: تُحسب النسب من 27.50."],
    rr:["نسبة العائد إلى المخاطرة", "R:R", "الربح حتى أول هدف مقسومًا على الخسارة حتى وقف الخسارة. كلما زادت كانت الصفقة أفضل.", "تكلفة 100، وأول هدف 120، ووقف الخسارة 90: أي 20 ÷ 10 = 2."],
    risk:["المخاطرة في الصفقة", "", "ما قد تخسره إذا نزل السعر إلى وقف الخسارة، بالنسبة وبالمبلغ.", "مركز بقيمة 10,000 ووقف الخسارة أقل من التكلفة بـ 10%: المخاطرة 1,000."],
    avg:["متوسط التكلفة", "", "متوسط السعر الذي اشتريت به كل الكمية بعد تنفيذ الشراء المتدرج.", "100 سهم بسعر 100، و100 سهم بسعر 90: المتوسط 95."],
    maturity:["تاريخ الاستحقاق", "", "اليوم الذي ينتهي فيه الصك أو الوديعة، فتعود أموالك أو تُجدَّد.", "صك من 2027 إلى 2030: الاستحقاق 1/1/2030، ثم تجدده أو تسحبه."],
  },
  en: {
    stop:["Stop loss", "", "The price at which you sell if the asset falls, so the loss stops at a limit you set in advance.", "You bought at 100 and the stop is 90: the most you lose is 10%."],
    support:["Support zone", "", "A price zone where a fall often stops, because many buyers are there.", "The share fell to 95–97 and bounced several times: that is a support zone."],
    resistance:["Resistance zone", "", "A price zone where a rise often stops, because many sellers are there.", "The share reached 120–125 and fell back: that is a resistance zone."],
    dca:["DCA (buying in steps)", "", "Buying in parts each time the price falls to a set level, instead of buying all at once.", "5,000 at 95 and 5,000 at 90, instead of 10,000 at once at 100."],
    tp:["Take-profit targets", "", "Prices above your cost where you sell part of the quantity to lock in the gain.", "Sell 50% at 115 and the rest at 125."],
    entry:["Entry zone", "", "The price at which you plan to buy an asset you do not own yet. Percentages use its middle until you actually buy.", "Entry zone 27–28: percentages use 27.50."],
    rr:["Reward to risk", "R:R", "The gain up to the first target divided by the loss down to the stop. The higher, the better the trade.", "Cost 100, first target 120, stop 90: 20 ÷ 10 = 2."],
    risk:["Risk per trade", "", "What you could lose if the price falls to the stop loss, as a percentage and an amount.", "A 10,000 position with the stop 10% below cost: the risk is 1,000."],
    avg:["Average cost", "", "The average price of the whole quantity after the DCA levels are bought.", "100 shares at 100 and 100 shares at 90: the average is 95."],
    maturity:["Maturity date", "", "The day the bond or deposit ends, and your money comes back or is renewed.", "A bond from 2027 to 2030: it matures on 1/1/2030, then you renew or withdraw."],
  },
};
const tpTerms = (isRTL) => {
  const src = TP_TERMS[isRTL ? "ar" : "en"];
  const out = {};
  Object.keys(src).forEach((id) => { const [name, en, meaning, ex] = src[id]; out[id] = { id, name, en, meaning, ex }; });
  return out;
};
// A tooltip text: the first line (bold in the app tooltip) and the rest; numbers stay left to right.
const tpIso = (v) => `\u2066${v}\u2069`;
const tpName = (v) => `\u2068${v || "—"}\u2069`; // a name in its own direction inside a line
const termTooltip = (term, X) => `${term.name}${term.en ? ` (${tpIso(term.en)})` : ""}\n${term.meaning}\n${X.example}: ${term.ex}`;

// The "؟" next to a term: the app tooltip on hover and on keyboard focus.
function TermHint({ term }) {
  const { isRTL } = useApp();
  const X = tpTx(isRTL);
  if (!term) return null;
  return (
    <button type="button" aria-label={fillMessage(X.whatIs, { name: term.name })} data-app-tooltip={termTooltip(term, X)}
      onClick={(e) => e.stopPropagation()}
      style={{ width:"22px", height:"22px", margin:"-3px 0", padding:0, flex:"none", borderRadius:"999px", border:`1px solid ${T.borderStrong}`, background:T.bgCard, color:T.textMuted, fontSize:"12px", fontWeight:700, lineHeight:1, cursor:"help", display:"inline-flex", alignItems:"center", justifyContent:"center", fontFamily:"inherit", verticalAlign:"middle" }}>
      {isRTL ? "؟" : "?"}
    </button>
  );
}

// A small segmented control (price / %, the size unit). Each option fills its own box.
function SegControl({ label, options, value, onChange, disabled = false, size = 30, wrap = false }) {
  return (
    <div role="radiogroup" aria-label={label}
      style={{ display:"inline-flex", flex:"none", flexWrap:wrap ? "wrap" : "nowrap", maxWidth:wrap ? "100%" : undefined, height:wrap ? "auto" : `${size}px`, padding:"2px", gap:"2px", boxSizing:"border-box", borderRadius:"8px", border:`1px solid ${T.border}`, background:T.bgApp }}>
      {options.map((o) => {
        const on = value === o.key;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} disabled={disabled} aria-label={o.aria || undefined}
            onClick={() => { if (!on) onChange(o.key); }}
            style={{ minWidth:"40px", minHeight:wrap ? `${size - 6}px` : undefined, padding:"0 8px", border:"none", borderRadius:"6px", display:"inline-flex", alignItems:"center", justifyContent:"center",
              fontFamily:"inherit", fontSize:"12px", fontWeight:700, lineHeight:1, whiteSpace:"nowrap",
              background:on ? T.bgCard : "transparent", color:on ? T.textPrimary : T.textMuted, boxShadow:on ? "0 1px 2px rgba(15,23,42,0.14)" : "none",
              cursor:disabled ? "default" : "pointer" }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// The terms guide: a side panel over the page.
function GlossaryPanel({ onClose }) {
  const { isRTL, font } = useApp();
  const X = tpTx(isRTL);
  const terms = tpTerms(isRTL);
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position:"fixed", inset:0, zIndex:400, background:"rgba(2,6,23,0.4)", display:"flex", justifyContent:"flex-start" }}>
      <aside role="dialog" aria-modal="true" aria-labelledby="tp-gloss-title" dir={isRTL ? "rtl" : "ltr"}
        style={{ width:"min(420px, 100%)", height:"100%", overflowY:"auto", background:T.bgCard, color:T.textPrimary, boxShadow:"-8px 0 32px rgba(15,23,42,0.25)", padding:"20px", boxSizing:"border-box", fontFamily:font, marginInlineStart:"auto" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"12px" }}>
          <div>
            <h2 id="tp-gloss-title" style={{ margin:0, fontSize:"20px", fontWeight:700 }}>{X.glossary}</h2>
            <p style={{ margin:"2px 0 0", fontSize:"13px", color:T.textSecondary }}>{X.glossarySub}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={X.closeGlossary}
            style={{ width:"40px", height:"40px", flex:"none", border:`1px solid ${T.border}`, borderRadius:"8px", background:"transparent", color:T.textInk2, cursor:"pointer", display:"inline-flex", alignItems:"center", justifyContent:"center" }}><X_ICON size={18}/></button>
        </div>
        <dl style={{ margin:"16px 0 0", display:"flex", flexDirection:"column", gap:"10px" }}>
          {Object.values(terms).map((g) => (
            <div key={g.id} style={{ border:`1px solid ${T.border}`, borderRadius:"12px", padding:"12px 14px" }}>
              <dt style={{ fontSize:"15px", fontWeight:700 }}>{g.name}{g.en && <> <span className="n" style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary }}>{g.en}</span></>}</dt>
              <dd style={{ margin:"4px 0 0", fontSize:"13px", color:T.textInk2, lineHeight:1.7 }}>{g.meaning}</dd>
              <dd style={{ margin:"6px 0 0", fontSize:"12px", color:T.positive, background:T.positiveBg, borderRadius:"8px", padding:"6px 10px", lineHeight:1.6 }}>{X.example}: {g.ex}</dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  );
}

// ── The price ruler (the boards' ruler()) ───────────────────────────────────────────
// o: { cur, ref, refName, entryLo, entryHi, stop, supLo, supHi, resLo, resHi, dca:[{p,a}], tp:[{p,a}], pct }
// For a % plan every value is a signed % of the cost and ref is 0.
const tpFmt = (n, d = 2) => ((n == null || !Number.isFinite(Number(n))) ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits:d, maximumFractionDigits:d }));
function buildPlanRuler(o, width, X, mt, money) {
  const terms = o.terms;
  const f = tpFmt;
  const pv = (x) => (o.pct ? tpIso(`${x > 0 ? "+" : ""}${f(x)}%`) : mt(f(x)));
  const wide = width >= 600;
  const cur = o.pct ? null : o.cur;
  const dca = (o.dca || []).filter((d) => d.p != null && Number.isFinite(d.p));
  const tp = (o.tp || []).filter((d) => d.p != null && Number.isFinite(d.p));
  const vals = [o.stop, o.supLo, o.supHi, o.resLo, o.resHi, o.ref, o.entryLo, o.entryHi, cur].concat(dca.map((d) => d.p), tp.map((d) => d.p))
    .filter((x) => x != null && Number.isFinite(x));
  if (vals.length < 2) return { show:false };
  const mn = Math.min(...vals), mx = Math.max(...vals), pad = (mx - mn) * 0.06 || 1, lo = mn - pad, hi = mx + pad;
  const Xp = (x) => ((x - lo) / (hi - lo)) * 100;
  const dist = (x) => {
    if (o.pct) return { t:X.distPct, n:"" };
    if (cur == null) return { t:X.distNoCur, n:"" };
    const d = ((x - cur) / cur) * 100;
    if (Math.abs(d) < 0.005) return { t:X.distAt, n:"" };
    return { t:d < 0 ? X.distBelow : X.distAbove, n:`${f(Math.abs(d))}%` };
  };
  const items = [];
  const add = (kind, x, name, short, value, color, meaning, extra) => items.push({ kind, x, name, short, value, color, meaning, ...(extra || {}) });
  if (cur != null) add("now", cur, X.now, X.now, pv(cur), T.textPrimary, X.nowMeaning);
  if (o.stop != null) add("tall", o.stop, terms.stop.name, X.stopShort, pv(o.stop), T.negative, terms.stop.meaning);
  if (o.ref != null) add("tall", o.ref, o.refName || X.cost, o.refName || X.cost, pv(o.ref), T.textInk2, o.pct ? X.costPctMeaning : X.costMeaning);
  if (o.entryLo != null && o.entryHi != null && o.entryHi > o.entryLo) add("zone", (o.entryLo + o.entryHi) / 2, terms.entry.name, X.entryShort, `${pv(o.entryLo)} – ${pv(o.entryHi)}`, T.info, terms.entry.meaning, { a:o.entryLo, b:o.entryHi, bg:T.infoBg, near:cur != null && cur > o.entryHi ? o.entryHi : o.entryLo });
  if (o.supLo != null && o.supHi != null && o.supHi > o.supLo) add("zone", (o.supLo + o.supHi) / 2, terms.support.name, X.supShort, `${pv(o.supLo)} – ${pv(o.supHi)}`, T.warning, terms.support.meaning, { a:o.supLo, b:o.supHi, bg:T.warningBg, near:o.supHi });
  if (o.resLo != null && o.resHi != null && o.resHi > o.resLo) add("zone", (o.resLo + o.resHi) / 2, terms.resistance.name, X.resShort, `${pv(o.resLo)} – ${pv(o.resHi)}`, T.positive, terms.resistance.meaning, { a:o.resLo, b:o.resHi, bg:T.positiveBg, near:o.resLo });
  // CR-31: a zone with a single value (an old plan with one side filled) shows as one mark
  if (o.entryLo != null && o.entryHi === o.entryLo) add("dot", o.entryLo, terms.entry.name, X.entryShort, pv(o.entryLo), T.info, terms.entry.meaning);
  if (o.supLo != null && o.supHi === o.supLo) add("dot", o.supLo, terms.support.name, X.supShort, pv(o.supLo), T.warning, terms.support.meaning);
  if (o.resLo != null && o.resHi === o.resLo) add("dot", o.resLo, terms.resistance.name, X.resShort, pv(o.resLo), T.positive, terms.resistance.meaning);
  dca.forEach((d, i) => add("dot", d.p, fillMessage(X.dcaN, { n:i + 1 }), fillMessage(X.dcaShortN, { n:i + 1 }), pv(d.p), T.info, terms.dca.meaning,
    { extra:d.a == null ? "" : o.pct ? fillMessage(X.exDcaPct, { n:f(d.a, 0) }) : fillMessage(X.exDcaAmt, { n:money(d.a) }) }));
  tp.forEach((d, i) => add("dot", d.p, fillMessage(X.tpN, { n:i + 1 }), fillMessage(X.tpShortN, { n:i + 1 }), pv(d.p), T.positive, terms.tp.meaning,
    { extra:d.a == null ? "" : fillMessage(X.exTpSell, { n:f(d.a, 0) }) }));

  // Labels in lanes above (a1..a3) and below (b1..b3) the track (model ج): each label is
  // (letters × 6.5px + 22px) wide with at least 6px between two labels. It sits centred on its
  // mark first, then nudged sideways (still over its mark), and only then takes a new line.
  const lanes = { a1:[], b1:[], a2:[], b2:[], a3:[], b3:[] }, order = ["a1", "b1", "a2", "b2", "a3", "b3"];
  const W = Math.max(width, 1), GAP = (6 / W) * 100;
  const wOf = (txt) => Math.min(60, ((txt.length * 6.5 + 22) / W) * 100);
  const placed = items.map((it) => {
    const nm = it.short;
    const val = wide && it.kind !== "now" ? it.value : "";
    const txt = nm + (val ? ` ${val}` : "");
    const w = wOf(txt), x = Xp(it.x), clamp = (l) => Math.max(0, Math.min(100 - w, l));
    const cands = [x - w / 2, x - w + 2 * GAP, x - 2 * GAP, x - w * 0.75, x - w * 0.25].map(clamp);
    const free = (ln, left) => lanes[ln].every(([l, r]) => left + w + GAP < l || left > r + GAP);
    let ln = null, left = cands[0];
    for (const L of (it.kind === "now" ? ["a1", "a2", "a3"] : order)) { const c = cands.find((cc) => free(L, cc)); if (c != null) { ln = L; left = c; break; } }
    if (!ln) ln = it.kind === "now" ? "a3" : "b3";
    lanes[ln].push([left, left + w]);
    return { ...it, nm, val, ln, lx:left };
  });
  const deepest = (side) => { const l = ["3", "2", "1"].find((n) => lanes[side + n].length); return l ? Number(l) : 0; };
  const nA = deepest("a"), nB = deepest("b");
  const LH = 18, track = nA * LH + 24, h = track + 12 + nB * LH + 2;
  const labelTop = (ln) => (ln[0] === "a" ? track - 20 - Number(ln[1]) * LH : track + 12 + (Number(ln[1]) - 1) * LH);
  const zones = [], marks = [], labels = [], leaders = [];
  placed.forEach((it) => {
    const x = Xp(it.x), d = it.kind === "zone" ? dist(it.near) : dist(it.x);
    const head = `${it.name} ${tpIso(it.value)}${it.extra ? ` · ${it.extra}` : ""}`;
    const tip = `${head}\n${d.t}${d.n ? ` ${tpIso(d.n)}` : ""}\n${it.meaning}`;
    const aria = `${it.name} ${it.value}${it.extra ? `${X.sep}${it.extra}` : ""}${X.sep}${d.t}${d.n ? ` ${d.n}` : ""}. ${it.meaning}`;
    if (it.kind === "zone") zones.push({ left:Xp(it.a), width:Xp(it.b) - Xp(it.a), top:track - 8, bg:it.bg, bd:it.color, tip, aria });
    else marks.push({ left:x, top:it.kind === "now" ? track - 13 : track - 12, kind:it.kind, color:it.color, tip, aria });
    const lt = labelTop(it.ln);
    labels.push({ left:it.lx, top:lt, txt:it.nm, val:it.val, color:it.color, bold:it.kind === "now" ? 700 : 600 });
    const y1 = it.ln[0] === "a" ? lt + 15 : track + 8, y2 = it.ln[0] === "a" ? track - (it.kind === "now" ? 13 : 8) : lt;
    // The current price right above its ▼ needs no line: the 8px between them stays empty.
    if (y2 - y1 > 2 && !(it.kind === "now" && it.ln === "a1")) leaders.push({ left:x, top:y1, h:y2 - y1 });
  });

  // The one-line summary above the ruler.
  const sum = [];
  const s = (t, n) => sum.push({ t:t && sum.length && t[0] !== "،" && t[0] !== "," ? ` ${t}` : (t || ""), n:n || "" });
  if (o.pct) s(X.sumPct);
  else if (cur == null) s(X.sumNoCur);
  else {
    if (o.ref > 0) {
      const r = ((cur - o.ref) / o.ref) * 100;
      s(X.sumNow); s("", mt(f(cur)));
      s(Math.abs(r) < 0.005 ? X.sumSameCost : (r > 0 ? X.sumAboveCost : X.sumBelowCost));
      if (Math.abs(r) >= 0.005) s("", `${f(Math.abs(r))}%`);
    } else if ((o.entryLo ?? o.entryHi) > 0) {
      const eLo = o.entryLo ?? o.entryHi, eHi = o.entryHi ?? o.entryLo;
      s(X.sumNow); s("", mt(f(cur)));
      if (cur >= eLo && cur <= eHi) s(X.sumInEntry);
      else if (cur > eHi) { s(X.sumAboveEntry); s("", `${f(((cur - eHi) / eHi) * 100)}%`); }
      else { s(X.sumBelowEntry); s("", `${f(((eLo - cur) / eLo) * 100)}%`); }
    }
    if (o.stop != null) {
      if (cur <= o.stop) s(X.sumUnderStop);
      else { s(X.sumFromStop); s("", `${f(((cur - o.stop) / cur) * 100)}%`); }
    }
    const t1 = tp.map((d) => d.p).sort((a, b) => a - b)[0];
    if (t1 != null) {
      if (cur >= t1) s(X.sumPastTp);
      else { s(X.sumToTp); s("", `${f(((t1 - cur) / cur) * 100)}%`); }
    }
  }
  return { show:true, zones, marks, labels, leaders, sum, h, track:track - 2, lo:o.pct ? `${f(lo, 1)}%` : mt(f(lo)), hi:o.pct ? `${f(hi, 1)}%` : mt(f(hi)) };
}

function PlanRuler({ o }) {
  const { isRTL } = useApp();
  const X = tpTx(isRTL);
  const maskText = useMaskText();
  const boxRef = useRef(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    setWidth(el.clientWidth || 600);
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const mt = (v) => maskText(v);
  const money = (v) => maskText(tpFmt(v));
  const R = buildPlanRuler({ ...o, terms:tpTerms(isRTL) }, width, X, mt, money);
  return (
    <div ref={boxRef} style={{ minWidth:0 }}>
      {R.show && (
        <>
          <p style={{ margin:"0 0 4px", fontSize:"13px", color:T.textPrimary, lineHeight:1.7 }}>
            {R.sum.map((p, i) => <React.Fragment key={i}>{p.t}{p.n && <> <span className="n" style={{ fontWeight:700 }}>{p.n}</span></>}</React.Fragment>)}
          </p>
          {/* The ruler reads low → high from left to right in both languages. */}
          <div dir="ltr" style={{ position:"relative", height:`${R.h}px`, margin:"2px 4px 0" }}>
            <div style={{ position:"absolute", left:0, right:0, top:`${R.track}px`, height:"4px", borderRadius:"4px", background:T.borderStrong }}/>
            {R.leaders.map((l, i) => <div key={`l${i}`} aria-hidden="true" style={{ position:"absolute", left:`${l.left}%`, top:`${l.top}px`, height:`${l.h}px`, width:0, borderLeft:`1px dotted ${T.textMuted}` }}/>)}
            {R.zones.map((z, i) => (
              <button key={`z${i}`} type="button" aria-label={z.aria} data-app-tooltip={z.tip}
                style={{ position:"absolute", left:`${z.left}%`, width:`${z.width}%`, top:`${z.top}px`, height:"16px", borderRadius:"4px", boxSizing:"border-box", padding:0, border:`1px solid ${z.bd}`, background:z.bg, cursor:"help" }}/>
            ))}
            {R.marks.map((m, i) => (
              <button key={`m${i}`} type="button" aria-label={m.aria} data-app-tooltip={m.tip}
                style={{ position:"absolute", left:`${m.left}%`, top:`${m.top}px`, width:m.kind === "now" ? "20px" : "24px", height:"24px", transform:"translateX(-50%)", padding:0, border:"none", background:"transparent", cursor:"help" }}>
                {m.kind === "tall" && <span aria-hidden="true" style={{ position:"absolute", left:"50%", top:0, marginLeft:"-1.5px", width:"3px", height:"24px", borderRadius:"2px", background:m.color, boxShadow:`0 0 0 2px ${T.bgCard}` }}/>}
                {m.kind === "dot" && <span aria-hidden="true" style={{ position:"absolute", left:"50%", top:"6px", marginLeft:"-6px", width:"12px", height:"12px", borderRadius:"50%", background:m.color, boxShadow:`0 0 0 2px ${T.bgCard}` }}/>}
                {m.kind === "now" && <span aria-hidden="true" style={{ position:"absolute", left:"50%", top:0, marginLeft:"-7px", width:0, height:0, borderLeft:"7px solid transparent", borderRight:"7px solid transparent", borderTop:`10px solid ${T.textPrimary}` }}/>}
              </button>
            ))}
            {R.labels.map((b, i) => (
              <span key={`b${i}`} aria-hidden="true" dir={isRTL ? "rtl" : "ltr"}
                style={{ position:"absolute", left:`${b.left}%`, top:`${b.top}px`, height:"16px", display:"flex", alignItems:"center", gap:"4px", fontSize:"11px", lineHeight:"16px", color:T.textInk2, whiteSpace:"nowrap", pointerEvents:"none", fontWeight:b.bold }}>
                <i style={{ width:"7px", height:"7px", borderRadius:"2px", display:"inline-block", flex:"none", background:b.color }}/>{b.txt}{b.val && <span className="n">{b.val}</span>}
              </span>
            ))}
          </div>
          <div className="n" dir="ltr" style={{ display:"flex", justifyContent:"space-between", fontSize:"11px", color:T.textSecondary, margin:"2px 4px 0" }}><span>{R.lo}</span><span>{R.hi}</span></div>
          <div style={{ fontSize:"11px", color:T.textSecondary, marginTop:"2px" }}>{X.rulerHint}</div>
        </>
      )}
    </div>
  );
}


// ── Reading a stored plan ──────────────────────────────────────────────────────────
// Stored levels keep the old keys, so the Planning unit keeps reading them:
// supportFrom = the top of the support zone, supportTo = its bottom;
// resistanceFrom = the bottom of the resistance zone, resistanceTo = its top.
// An asset plan saves every level as a price ({ mode:"fixed", value, input, pct } where input
// "pct" only remembers how it was typed). A portfolio plan saves percentages of each asset's
// cost ({ mode:"percentage", value } as before: a positive value is below the cost for the stop,
// the support and the DCA levels, above it for the resistance and the targets).
const tpFilled = (v) => String(v ?? "").trim() !== "";
const tpNum = (v) => (tpFilled(v) && Number.isFinite(Number(v)) ? Number(v) : null);
const tpLevelPrice = (e, ref, dir) => {
  const v = tpNum(e?.value);
  if (v == null) return null;
  if (e.mode === "percentage") return ref > 0 ? ref * (1 + (dir * v) / 100) : null;
  if (e.mode === "amount") return ref > 0 ? ref + dir * v : null; // a portfolio plan: money from each asset's cost
  return v;
};
const tpLevelPct = (e, ref, dir) => {
  const v = tpNum(e?.value);
  if (v == null) return null;
  if (e.mode === "percentage") return dir * v;
  if (e.mode === "amount") return ref > 0 ? ((dir * v) / ref) * 100 : null;
  return ref > 0 ? (v / ref - 1) * 100 : null;
};
const TP_UNIT_IN = { amount:"amt", units:"cnt", percent:"pct" };
const TP_UNIT_OUT = { amt:"amount", cnt:"units", pct:"percent" };
const tpIsGoalPlan = (plan) => plan?.kind === "goal";
const tpHasLevels = (plan) => ["supportFrom", "supportTo", "resistanceFrom", "resistanceTo", "stopLoss"].some((k) => tpFilled(plan?.[k]?.value))
  || (plan?.dcaLevels || []).some((r) => tpFilled(r?.value)) || (plan?.takeProfitTargets || []).some((r) => tpFilled(r?.value));
// The levels of a stored price plan: prices (pct false, from ref) or signed % of the cost (pct true).
function tpReadLevels(plan, ref, pct) {
  const one = (k, dir) => (pct ? tpLevelPct(plan?.[k], ref, dir) : tpLevelPrice(plan?.[k], ref, dir));
  const pair = (a, b) => { const xs = [a, b].filter((x) => x != null); return xs.length ? [Math.min(...xs), Math.max(...xs)] : [null, null]; };
  const [supLo, supHi] = pair(one("supportFrom", -1), one("supportTo", -1));
  const [resLo, resHi] = pair(one("resistanceFrom", 1), one("resistanceTo", 1));
  const rows = (list, dir, defUnit) => (Array.isArray(list) ? list : []).filter((r) => tpFilled(r?.value)).map((r) => ({
    p:pct ? tpLevelPct(r, ref, dir) : tpLevelPrice(r, ref, dir), a:tpNum(r.allocation),
    u:pct ? "pct" : (TP_UNIT_IN[r.sizeUnit] || defUnit), executed:Boolean(r.executed), row:r,
  }));
  return { stop:one("stopLoss", -1), supLo, supHi, resLo, resHi, dca:rows(plan?.dcaLevels, -1, "amt"), tp:rows(plan?.takeProfitTargets, 1, "pct") };
}
// A level's money and units (the boards: amount / count / percent).
function tpSize(row, kind, ctx) {
  const p = row.p, a = row.a, u = row.u;
  if (ctx.pct || p == null || a == null) return { amt:null, units:null, pctQ:ctx.pct ? a : null };
  if (kind === "dca") {
    if (u === "amt") return { amt:a, units:p ? a / p : null };
    if (u === "cnt") return { amt:a * p, units:a };
    if (ctx.planned) { const amt = ctx.base != null ? (ctx.base * a) / 100 : null; return { amt, units:amt != null && p ? amt / p : null }; }
    const units = ctx.Q != null ? (ctx.Q * a) / 100 : null;
    return { amt:units != null ? units * p : null, units };
  }
  const units = u === "cnt" ? a : (ctx.Q != null ? (ctx.Q * a) / 100 : null);
  return { amt:units != null ? units * p : null, units, pctQ:units != null && ctx.Q ? (units / ctx.Q) * 100 : null };
}

// The word for one asset, by the portfolio type (the boards' TYPES).
const tpTypeKey = (type) => {
  const s = String(type || "").toLowerCase();
  if (s.includes("stock")) return "stocks";
  if (s.includes("etf")) return "etf";
  if (s.includes("crypto")) return "crypto";
  if (s.includes("commodit")) return "commodities";
  if (s.includes("bond") || s.includes("sukuk")) return "bonds";
  if (s.includes("deposit")) return "deposits";
  if (s.includes("real estate") || s.includes("property")) return "realestate";
  if (s.includes("private equity")) return "pe";
  return "other";
};
const TP_WORDS = {
  ar: { stocks:["سهم", "السهم", "أسهم"], etf:["وحدة", "الصندوق", "وحدات"], crypto:["عملة", "العملة", "عملات"], commodities:["وحدة", "السلعة", "وحدات"],
    bonds:["صك", "الصك أو السند", "صكوك"], deposits:["وديعة", "الوديعة", "ودائع"], realestate:["عقار", "العقار", "عقارات"], pe:["حصة", "الحصة", "حصص"], other:["أصل", "الأصل", "أصول"] },
  en: { stocks:["share", "the share", "shares"], etf:["unit", "the fund", "units"], crypto:["coin", "the coin", "coins"], commodities:["unit", "the commodity", "units"],
    bonds:["bond", "the bond", "bonds"], deposits:["deposit", "the deposit", "deposits"], realestate:["property", "the property", "properties"], pe:["stake", "the stake", "stakes"], other:["asset", "the asset", "assets"] },
};
const tpWord = (isRTL, type) => { const w = TP_WORDS[isRTL ? "ar" : "en"][tpTypeKey(type)]; return { one:w[0], the:w[1], many:w[2] }; };

const TP_GOAL_TX = {
  ar: { freq:{ monthly:"كل شهر", quarterly:"كل 3 أشهر", semiannual:"كل 6 أشهر", annual:"كل سنة", atMaturity:"مرة واحدة عند الاستحقاق" },
    mat:{ renew:"تجديد", withdrawToCash:"سحب إلى النقد", moveToPortfolio:"نقل إلى محفظة أخرى" },
    amount:"المبلغ", rate:"العائد السنوي المتوقع", from:"من", maturity:"تاريخ الاستحقاق", payout:"يُصرف العائد", atMat:"عند الاستحقاق", profit:"الربح المتوقع حتى الاستحقاق", payments:"{n} دفعة", onePayment:"دفعة واحدة" },
  en: { freq:{ monthly:"Monthly", quarterly:"Every 3 months", semiannual:"Every 6 months", annual:"Yearly", atMaturity:"Once at maturity" },
    mat:{ renew:"Renew", withdrawToCash:"Withdraw to cash", moveToPortfolio:"Move to another portfolio" },
    amount:"Amount", rate:"Expected yearly return", from:"From", maturity:"Maturity date", payout:"Return paid", atMat:"At maturity", profit:"Expected profit to maturity", payments:"{n} payments", onePayment:"One payment" },
};
const TP_FREQ_PER_YEAR = { monthly:12, quarterly:4, semiannual:2, annual:1, atMaturity:0 };
// Years between two dates by calendar months (1 Jan 2026 → 1 Jan 2028 is exactly 2).
const tpYears = (start, end) => {
  const a = new Date(start || ""), b = new Date(end || "");
  if (!Number.isFinite(a.getTime()) || !Number.isFinite(b.getTime()) || b <= a) return null;
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  const days = b.getUTCDate() - a.getUTCDate();
  return (months + days / 30.4375) / 12;
};
// A count with its word: Arabic agreement (1, 2, 3–10, 11+) or English singular / plural.
const tpCount = (isRTL, n, ar, en) => {
  const whole = Math.abs(n - Math.round(n)) < 1e-9;
  const s = whole ? formatMoneyNumber(Math.round(n), 0) : formatMoneyNumber(n, 1);
  if (!isRTL) return `${s} ${n === 1 ? en[0] : en[1]}`;
  if (!whole) return `${s} ${ar[0]}`;
  if (n === 1) return ar[1];
  if (n === 2) return ar[2];
  return `${s} ${n >= 3 && n <= 10 ? ar[3] : ar[0]}`;
};
// Arabic counted noun: 3–10 plural, 11–99 singular accusative ("18 شهرًا"), else singular
// ("100 سهم"). A fraction follows its whole part ("269.35 سهمًا").
const tpArNoun = (n, one, many) => {
  const m = Math.floor(Math.abs(n) + 1e-9) % 100;
  if (m >= 3 && m <= 10) return many;
  if (m >= 11) return /[ةاىء]$/.test(one) ? one : `${one}ًا`;
  return one;
};
const tpUnitWord = (isRTL, type, n) => { const w = tpWord(isRTL, type); return isRTL ? tpArNoun(n, w.one, w.many) : (n === 1 ? w.one : w.many); };
const tpPays = (isRTL, n) => tpCount(isRTL, n, ["دفعة", "دفعة واحدة", "دفعتان", "دفعات"], ["payment", "payments"]);
const tpYearsTxt = (isRTL, n) => tpCount(isRTL, n, ["سنة", "سنة واحدة", "سنتان", "سنوات"], ["year", "years"]);

// ── Plan rows: one row per plan (the boards' center list) ────────────────────────────
function buildTradingPlanRows(db, isRTL) {
  const portfolios = visible(db?.portfolios || []);
  const investments = visible(db?.investments || []).filter((inv) => !isCashInvestment(inv));
  const plannedPortfolios = visible(db?.plannedPortfolios || []);
  const plannedAssets = visible(db?.plannedAssets || []).filter((a) => !a.linkedInvestmentId);
  const pfById = new Map(portfolios.map((p) => [p.id, p]));
  const rows = [];
  portfolios.forEach((p) => {
    if (!hasActiveTradingPlan(p.tradingPlan)) return;
    const assets = investments.filter((inv) => inv.portfolioId === p.id);
    const covered = assets.filter((inv) => !hasActiveTradingPlan(inv.tradingPlan));
    const cost = covered.reduce((s, inv) => s + costBasis(inv), 0);
    const value = covered.reduce((s, inv) => s + curVal(inv, db), 0);
    rows.push({ id:`p:${p.id}`, scope:"pf", planned:false, item:p, plan:p.tradingPlan, pfName:p.name || "—", type:p.type, currency:p.currency || "USD",
      assets, covered, cost:covered.length ? cost : null, value:covered.length ? value : null, roi:cost > 0 ? ((value - cost) / cost) * 100 : null, price:null, method:"—" });
  });
  investments.forEach((inv) => {
    if (!hasActiveTradingPlan(inv.tradingPlan)) return;
    const p = pfById.get(inv.portfolioId);
    rows.push({ id:`a:${inv.id}`, scope:"asset", planned:false, inactive:!isActiveInvestment(inv), item:inv, plan:inv.tradingPlan, name:inv.name || "—", sym:inv.symbol || "", pfName:p?.name || "—", type:p?.type, currency:portfolioCurrency(db, inv.portfolioId),
      cost:costBasis(inv), value:curVal(inv, db), roi:roi(inv, db), price:effectiveCurrentPrice(db, inv), method:inv.investmentMethod || "—",
      ref:Number(inv.purchasePrice) || 0, Q:Number(inv.quantity) || 0, base:costBasis(inv) });
  });
  plannedAssets.forEach((a) => {
    if (!a.portfolioId) return; // a planned portfolio's assets show inside its row
    const p = pfById.get(a.portfolioId);
    if (!p) return;
    const mid = entryMid(a.entryFrom, a.entryTo);
    rows.push({ id:`pa:${a.id}`, scope:"planAsset", planned:true, item:a, plan:a.tradingPlan || {}, name:a.name || "—", sym:a.symbol || "", pfName:p.name || "—", type:p.type, currency:p.currency || "USD",
      cost:null, value:tpNum(a.plannedAmount), roi:null, price:tpNum(a.currentPrice), method:"—", ref:mid || null, entryLo:tpNum(a.entryFrom), entryHi:tpNum(a.entryTo),
      base:tpNum(a.plannedAmount), Q:plannedQuantity(a.plannedAmount, mid, mid ? tpReadLevels(a.tradingPlan, mid, false).dca.map((d) => tpSize(d, "dca", { base:tpNum(a.plannedAmount), planned:true })) : []) || null });
  });
  plannedPortfolios.forEach((pp) => {
    rows.push({ id:`pp:${pp.id}`, scope:"planPf", planned:true, item:pp, plan:pp.tradingPlan || {}, pfName:pp.name || "—", type:pp.type, currency:pp.currency || "USD",
      passets:visible(db?.plannedAssets || []).filter((a) => a.plannedPortfolioId === pp.id), cost:null, value:null, roi:null, price:null, method:"—" });
  });
  return rows;
}

function StockAnalysisTab({ focusId, onFocusDone } = {}) {
  const ctx = useApp();
  const { db, patchItem, hardDeleteItem, isRTL, font } = ctx;
  const X = tpTx(isRTL);
  const G = TP_GOAL_TX[isRTL ? "ar" : "en"];
  const terms = tpTerms(isRTL);
  const maskText = useMaskText();
  const isMobileHeader = useIsMobile();
  const isPhone = useIsMobile(760);
  const rows = useMemo(() => buildTradingPlanRows(db, isRTL), [db, isRTL]);
  const [chip, setChip] = useState("all");
  const [q, setQ] = useState("");
  const [pfFilter, setPfFilter] = useState("");
  const [openId, setOpenId] = useState("");
  const [gloss, setGloss] = useState(false);
  const glossBtnRef = useRef(null);
  const [editor, setEditor] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [viewId, setViewId] = useState("");
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // A Planning unit row opens its plan here; "new" opens the new-plan window.
  useEffect(() => {
    if (!focusId) return;
    if (focusId === "new") setEditor({ mode:"new" });
    else {
      const id = rows.some((r) => r.id === `a:${focusId}`) ? `a:${focusId}` : rows.find((r) => r.id.endsWith(`:${focusId}`))?.id;
      if (id) {
        setOpenId(id);
        setTimeout(() => document.getElementById(`tp-row-${id}`)?.scrollIntoView({ block:"center", behavior:"smooth" }), 80);
      }
    }
    onFocusDone?.();
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  const money = (v) => (v == null ? "—" : maskText(tpFmt(v)));
  const priceTxt = (v) => (v == null || !(v > 0) ? "—" : maskText(tpFmt(v, priceDecimals(v))));
  const signedPct = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? MINUS : ""}${tpFmt(Math.abs(v))}%`);
  const rowName = (r) => (r.scope === "pf" || r.scope === "planPf" ? X.all : r.name);
  const rowLabel = (r) => (r.scope === "pf" || r.scope === "planPf" ? r.pfName : r.name);
  const q2 = q.trim().toLowerCase();
  const matches = (r) => (chip === "all" || (chip === "pf" && (r.scope === "pf" || r.scope === "planPf")) || (chip === "asset" && (r.scope === "asset" || r.scope === "planAsset")) || (chip === "planned" && r.planned))
    && (!pfFilter || r.pfName === pfFilter)
    && (!q2 || `${r.name || ""} ${r.sym || ""} ${r.pfName || ""}`.toLowerCase().includes(q2));
  const shown = rows.filter(matches);
  const chips = [
    ["all", X.chipAll, () => true], ["pf", X.chipPf, (r) => r.scope === "pf" || r.scope === "planPf"],
    ["asset", X.chipAsset, (r) => r.scope === "asset" || r.scope === "planAsset"], ["planned", X.chipPlanned, (r) => r.planned],
  ];
  const pfOptions = Array.from(new Set(rows.map((r) => r.pfName)));
  const plannedCount = rows.filter((r) => r.planned).length;
  const countText = !rows.length ? X.countNone : fillMessage(rows.length === 1 ? X.countOne : X.count, { n:rows.length, m:plannedCount });
  const hasFilters = Boolean(q.trim() || pfFilter || chip !== "all");
  const clearAll = () => { setQ(""); setPfFilter(""); setChip("all"); };

  const runDelete = (r) => {
    if (r.scope === "pf") patchItem("portfolios", r.item.id, { tradingPlan:null });
    else if (r.scope === "asset") patchItem("investments", r.item.id, { tradingPlan:null });
    else if (r.scope === "planAsset") hardDeleteItem("plannedAssets", r.item.id);
    else hardDeleteItem("plannedPortfolios", r.item.id);
    if (openId === r.id) setOpenId("");
    setConfirmDelete(null);
    setToast(fillMessage(r.scope === "planPf" && r.passets.length ? X.deletedPf : X.deleted, { name:rowLabel(r) }));
  };
  const openEdit = (r) => setEditor({ mode:"edit", scope:r.scope, id:r.item.id });

  // ── the open detail of one row ──
  const groupBox = (g) => (
    <div key={g.t} style={{ flex:`1 1 ${isPhone ? 140 : 150}px`, border:`1px solid ${T.border}`, borderRadius:"10px", padding:"8px 10px", background:T.bgCard, minWidth:0 }}>
      <div style={{ display:"flex", alignItems:"center", gap:"6px", fontSize:"12px", color:T.textSecondary }}>
        <span aria-hidden="true" style={{ width:"8px", height:"8px", borderRadius:"2px", background:g.c, flex:"none" }}/>{g.t}{g.term && <TermHint term={g.term}/>}
      </div>
      <div className="n" style={{ fontSize:"13px", fontWeight:700, textAlign:isRTL ? "right" : "left", whiteSpace:"normal" }}>{g.v}</div>
    </div>
  );
  const priceDetail = (r) => {
    const L = tpReadLevels(r.plan, r.ref, false);
    const ctxS = { Q:r.Q, base:r.base, planned:r.scope === "planAsset" };
    const dcaRows = L.dca.map((d) => ({ ...d, ...tpSize(d, "dca", ctxS) }));
    const tpRows = L.tp.map((d) => ({ ...d, ...tpSize(d, "tp", ctxS) }));
    const ref = r.ref;
    const t1 = tpRows.map((d) => d.p).filter((p) => p != null).sort((a, b) => a - b)[0];
    const riskPct = L.stop != null && ref > 0 && ref > L.stop ? ((ref - L.stop) / ref) * 100 : null;
    const riskAmt = riskPct != null && r.base > 0 ? (r.scope === "planAsset" ? (Math.max(0, r.base - dcaRows.reduce((s, d) => s + (d.amt > 0 ? d.amt : 0), 0)) / ref) * (ref - L.stop) : (r.base * riskPct) / 100) : null;
    // expected average cost if every pending DCA level fills (executed ones are already in the cost)
    const pend = dcaRows.filter((d) => !d.executed && d.p != null && d.amt > 0);
    const pAmt = pend.reduce((s, d) => s + d.amt, 0), pU = pend.reduce((s, d) => s + (d.units || 0), 0);
    let avg = null;
    if (pend.length && ref > 0) {
      if (r.scope === "planAsset") { const init = (r.base || 0) - pAmt; const q = (init > 0 ? init / ref : 0) + pU; avg = q ? (r.base || 0) / q : null; }
      else if (r.Q > 0) avg = (r.Q * ref + pAmt) / (r.Q + pU);
    }
    const rr = riskPct != null && t1 != null ? (t1 - ref) / (ref - L.stop) : null;
    const range = (a, b) => (a == null ? "—" : (b == null || b === a ? priceTxt(a) : `${priceTxt(a)} – ${priceTxt(b)}`));
    const groups = [
      ...(r.scope === "planAsset" ? [{ t:terms.entry.name, term:terms.entry, c:T.info, v:range(r.entryLo, r.entryHi) }] : []),
      { t:terms.stop.name, term:terms.stop, c:T.negative, v:priceTxt(L.stop) },
      { t:terms.support.name, term:terms.support, c:T.warning, v:range(L.supLo, L.supHi) },
      { t:terms.resistance.name, term:terms.resistance, c:T.positive, v:range(L.resLo, L.resHi) },
      { t:terms.dca.name, term:terms.dca, c:T.info, v:dcaRows.length ? dcaRows.map((d) => priceTxt(d.p)).join(" · ") : "—" },
      { t:terms.tp.name, term:terms.tp, c:T.positive, v:tpRows.length ? tpRows.map((d) => priceTxt(d.p)).join(" · ") : "—" },
    ];
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"10px" }}>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>
          {r.scope === "planAsset" ? fillMessage(X.basisEntry, { a:priceTxt(r.entryLo), b:priceTxt(r.entryHi) }) : fillMessage(X.basisCost, { n:priceTxt(ref) })}
        </div>
        <PlanRuler o={{ cur:r.price > 0 ? r.price : null, ref:r.scope === "planAsset" ? null : ref, refName:X.cost, entryLo:r.scope === "planAsset" ? r.entryLo : null, entryHi:r.scope === "planAsset" ? r.entryHi : null,
          stop:L.stop, supLo:L.supLo, supHi:L.supHi, resLo:L.resLo, resHi:L.resHi, dca:dcaRows.map((d) => ({ p:d.p, a:d.amt })), tp:tpRows.map((d) => ({ p:d.p, a:d.pctQ })) }}/>
        <div style={{ display:"flex", flexWrap:"wrap", gap:"8px" }}>{groups.map(groupBox)}</div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:"6px 16px", fontSize:"12px", color:T.textInk2, alignItems:"center" }}>
          <span>{X.risk} <TermHint term={terms.risk}/> <span className="n" style={{ fontWeight:700, color:T.negative }}>{riskPct == null ? "—" : `${tpFmt(riskPct)}%`}</span>{riskAmt != null && <> <span className="n" style={{ color:T.textSecondary }}>({maskText(tpFmt(riskAmt))})</span></>}</span>
          <span>{X.avgCost} <TermHint term={terms.avg}/> <span className="n" style={{ fontWeight:700 }}>{avg == null ? "—" : priceTxt(Math.round(avg * 100) / 100)}</span></span>
          <span>{X.rr} <span className="n">R:R</span> <TermHint term={terms.rr}/> <span className="n" style={{ fontWeight:700, color:rr != null && rr < R_R_WARN ? T.warning : T.textPrimary }}>{rr == null || rr <= 0 ? "—" : tpFmt(rr, 1)}</span></span>
          {rr != null && rr > 0 && rr < R_R_WARN && <span style={{ color:T.warning }}>{X.rrWarn}</span>}
        </div>
        {tpFilled(r.plan?.notes) && <div dir="auto" style={{ fontSize:"12px", color:T.textSecondary, whiteSpace:"pre-wrap", textAlign:isRTL ? "right" : "left" }}>{r.plan.notes}</div>}
      </div>
    );
  };
  // CR-32 (QA B7): on a phone the start and maturity boxes share one line only when both
  // dates fit; a long date (never cut, never on two lines) puts each box on its own line.
  const goalDatesRow = isPhone ? { gridColumn:"1 / -1", display:"flex", flexWrap:"wrap", minWidth:0 } : { display:"contents" };
  const goalDateBox = isPhone ? { flex:"1 1 0", minWidth:"min-content" } : { minWidth:0 };
  const goalBoxes = (list, gap, box) => {
    const at = list.findIndex((s) => s.date);
    return <>{list.slice(0, at).map(box)}<div style={{ ...goalDatesRow, gap:`${gap}px` }}>{list.slice(at, at + 2).map(box)}</div>{list.slice(at + 2).map(box)}</>;
  };
  const goalDetail = (r) => {
    const P = r.plan || {};
    const amount = tpNum(P.plannedAmount), rate = tpGoalRatePct(P), yrs = tpYears(P.startDate, P.endDate);
    const per = TP_FREQ_PER_YEAR[P.frequency] ?? 4;
    const pays = yrs == null ? null : (per ? Math.max(1, Math.round(yrs * per)) : 1);
    const profit = amount != null && rate != null && yrs != null ? (amount * rate * yrs) / 100 : null;
    const moveTo = P.atMaturity === "moveToPortfolio" ? visible(db?.portfolios || []).find((p) => p.id === P.moveToPortfolioId)?.name : "";
    const stats = [
      ...((r.scope === "pf" || r.scope === "planPf") && !(amount > 0) ? [] : [{ t:G.amount, v:money(amount) }]),
      { t:G.rate, v:rate == null ? "—" : `${tpFmt(rate)}%` },
      { date:true, t:G.from, v:formatDateDisplay(P.startDate) || "—" },
      { date:true, t:G.maturity, v:formatDateDisplay(P.endDate) || "—", term:terms.maturity },
      { t:G.payout, v:`${G.freq[P.frequency] || "—"}${pays != null ? ` · ${per ? tpPays(isRTL, pays) : G.onePayment}` : ""}` },
      { t:G.atMat, v:`${G.mat[P.atMaturity] || "—"}${moveTo ? ` · ${moveTo}` : ""}` },
      ...((r.scope === "pf" || r.scope === "planPf") && !(amount > 0) ? [] : [{ t:G.profit, v:money(profit) }]),
    ];
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"8px" }}>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>{fillMessage(X.goalNote, { w:tpWord(isRTL, r.type).one })}</div>
        <dl style={{ margin:0, display:"grid", gridTemplateColumns:`repeat(${isPhone ? 2 : 4}, minmax(0, 1fr))`, gap:"8px" }}>
          {goalBoxes(stats, 8, (s) => (
            <div key={s.t} style={{ border:`1px solid ${T.border}`, borderRadius:"10px", padding:"8px 10px", background:T.bgCard, minWidth:0, ...(s.date ? goalDateBox : {}) }}>
              <dt style={{ fontSize:"12px", color:T.textSecondary, display:"flex", alignItems:"center", gap:"4px" }}>{s.t}{s.term && <TermHint term={s.term}/>}</dt>
              <dd className="n" style={{ margin:"2px 0 0", fontSize:"13px", fontWeight:700, textAlign:isRTL ? "right" : "left", whiteSpace:"normal" }}>{s.v}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  };
  const pctLevelsLine = (plan) => {
    // each level as a signed % of the cost, or a signed money distance (CR-31 item 8.4)
    const sp = (e, dir) => {
      const v = tpNum(e?.value);
      if (v == null) return null;
      const s = dir * v;
      const sign = s > 0 ? "+" : s < 0 ? MINUS : "";
      if (e.mode === "amount") return tpIso(`${sign}${maskText(tpFmt(Math.abs(s), Math.abs(s % 1) > 0 ? 2 : 0))}`);
      return tpIso(`${sign}${tpFmt(Math.abs(s), Math.abs(s % 1) > 0 ? 2 : 0)}%`);
    };
    const zone = (a, b, dir) => { const xs = [sp(a, dir), sp(b, dir)].filter(Boolean); return xs.length ? xs.join(` ${X.lvTo} `) : null; };
    const P = plan || {};
    const parts = [];
    const stop = sp(P.stopLoss, -1);
    if (stop) parts.push(`${X.lvStop} ${stop}`);
    const sup = zone(P.supportTo, P.supportFrom, -1);
    if (sup) parts.push(`${X.lvSupport} ${sup}`);
    const res = zone(P.resistanceFrom, P.resistanceTo, 1);
    if (res) parts.push(`${X.lvResistance} ${res}`);
    const tps = (P.takeProfitTargets || []).map((r) => sp(r, 1)).filter(Boolean);
    if (tps.length) parts.push(`${X.lvTargets} ${tps.join(` ${X.lvAnd} `)}`);
    return { text:parts.join(" · ") || "—" };
  };
  const pfDetail = (r) => {
    if (tpIsGoalPlan(r.plan)) return goalDetail(r);
    const { text } = pctLevelsLine(r.plan);
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"12px" }}>
        <div style={{ fontSize:"13px", color:T.textInk2 }}><strong>{X.pfLevels}</strong> <span>{text}</span></div>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>{X.pfLevelsNote}</div>
        <div style={{ display:"grid", gridTemplateColumns:`repeat(${isPhone ? 1 : 2}, minmax(0, 1fr))`, gap:"10px" }}>
          {r.assets.map((inv) => {
            const own = hasActiveTradingPlan(inv.tradingPlan);
            const c = Number(inv.purchasePrice) || 0;
            // this asset's prices, from its own cost (a % or a money distance)
            const LA = tpReadLevels(r.plan, c, false);
            const at = (x) => (x == null || !(c > 0) ? null : Math.round(x * 1e6) / 1e6);
            const ownRow = `a:${inv.id}`;
            return (
              <div key={inv.id} style={{ border:`1px solid ${T.border}`, borderRadius:"12px", padding:"12px", background:T.bgCard, minWidth:0 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", gap:"8px" }}>
                  <span dir="auto" style={{ fontWeight:700, minWidth:0, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{inv.name || "—"} {inv.symbol && <span className="n" style={{ fontSize:"12px", color:T.textSecondary, fontWeight:500 }}>{inv.symbol}</span>}</span>
                  <span style={{ fontSize:"12px", color:T.textSecondary, whiteSpace:"nowrap" }}>{X.colCost} <span className="n">{priceTxt(c)}</span></span>
                </div>
                {own ? (
                  <div style={{ marginTop:"8px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px", flexWrap:"wrap", background:T.infoBg, borderRadius:"8px", padding:"8px 10px", fontSize:"12px", color:T.info }}>
                    <span>{X.ownPlan}</span>
                    <button type="button" onClick={() => { setOpenId(ownRow); setTimeout(() => document.getElementById(`tp-row-${ownRow}`)?.scrollIntoView({ block:"center", behavior:"smooth" }), 80); }}
                      aria-label={fillMessage(X.openOwnAria, { name:inv.name || "—" })}
                      style={{ border:"none", background:"none", color:T.info, fontWeight:700, cursor:"pointer", fontFamily:"inherit", fontSize:"12px", padding:"4px 0" }}>{X.openOwn}</button>
                  </div>
                ) : (
                  <>
                    <PlanRuler o={{ cur:effectiveCurrentPrice(db, inv) || null, ref:c || null, refName:X.cost, stop:at(LA.stop), supLo:at(LA.supLo), supHi:at(LA.supHi), resLo:at(LA.resLo), resHi:at(LA.resHi),
                      dca:LA.dca.map((d) => ({ p:at(d.p), a:null })), tp:LA.tp.map((d) => ({ p:at(d.p), a:d.a })) }}/>
                    <div style={{ display:"flex", flexWrap:"wrap", gap:"4px 14px", fontSize:"12px", color:T.textInk2, marginTop:"6px" }}>
                      <span>{X.lvStop} <span className="n" style={{ fontWeight:700 }}>{priceTxt(at(LA.stop))}</span></span>
                      <span>{X.lvSupport} <span className="n" style={{ fontWeight:700 }}>{LA.supLo == null ? "—" : LA.supHi === LA.supLo ? priceTxt(at(LA.supLo)) : `${priceTxt(at(LA.supLo))} – ${priceTxt(at(LA.supHi))}`}</span></span>
                      <span>{X.lvTargets} <span className="n" style={{ fontWeight:700 }}>{LA.tp.length ? LA.tp.map((d) => priceTxt(at(d.p))).join(" · ") : "—"}</span></span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };
  const plannedPfDetail = (r) => {
    const country = r.item.country ? `${r.item.country} · ` : "";
    const line = tpIsGoalPlan(r.plan) ? null : (tpHasLevels(r.plan) ? pctLevelsLine(r.plan).text : null);
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"8px" }}>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>{X.tagPlanned} · {r.type || "—"} · {country}{r.currency} · {X.plannedPfNote}</div>
        {line && <div style={{ fontSize:"13px", color:T.textInk2 }}><strong>{X.pfLevels}</strong> <span>{line}</span></div>}
        {tpIsGoalPlan(r.plan) && goalDetail(r)}
        {r.passets.length > 0 && (
          <div style={{ display:"flex", flexWrap:"wrap", gap:"8px" }}>
            {r.passets.map((a) => (
              <span key={a.id} style={{ display:"inline-flex", gap:"6px", alignItems:"center", border:`1px dashed ${T.warning}`, borderRadius:"999px", padding:"4px 12px", fontSize:"13px", background:T.bgCard }}>
                <strong dir="auto">{a.name || "—"}</strong>{a.symbol && <span className="n" style={{ fontSize:"12px", color:T.textSecondary }}>{a.symbol}</span>}
                <span style={{ fontSize:"11px", color:T.warning, fontWeight:700 }}>{X.plannedTag}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };
  const detail = (r) => {
    if (r.scope === "pf") return pfDetail(r);
    if (r.scope === "planPf") return plannedPfDetail(r);
    if (tpIsGoalPlan(r.plan)) return goalDetail(r);
    return priceDetail(r);
  };

  // ── the View window (CR-31 model C: read-only, follows the app's hide-amounts eye) ──
  const viewWindow = (r) => {
    const S = TP_STEP_TX[isRTL ? "ar" : "en"];
    const XF = TP_FORM_TX[isRTL ? "ar" : "en"];
    const goal = tpIsGoalPlan(r.plan);
    const pfLike = r.scope === "pf" || r.scope === "planPf";
    const P = r.plan || {};
    const close = () => setViewId("");
    const sep = isRTL ? "، " : ", ";
    const cardSt = { border:`1px solid ${T.border}`, borderRadius:"14px", background:T.bgCard };
    const hp = { fontSize:"12px", color:T.textSecondary, lineHeight:1.6 };
    const chip = (txt, tone) => (
      <span style={{ display:"inline-flex", alignItems:"center", height:"22px", padding:"0 9px", borderRadius:"999px", fontSize:"11px", fontWeight:700, whiteSpace:"nowrap", flex:"none",
        background:tone === "ok" ? T.positiveBg : T.bgApp, color:tone === "ok" ? T.positive : T.textInk2 }}>{txt}</span>
    );
    const stChip = (done) => (
      <span style={{ display:"inline-flex", alignItems:"center", height:"24px", padding:"0 10px", borderRadius:"999px", fontSize:"12px", fontWeight:700, whiteSpace:"nowrap", flex:"none", boxSizing:"border-box",
        background:done ? T.positiveBg : T.bgCard, color:done ? T.positive : T.textInk2, border:done ? "none" : `1px solid ${T.borderStrong}` }}>{done ? `✓ ${X.vDone}` : X.vPending}</span>
    );
    const dotEl = (c) => <span aria-hidden="true" style={{ width:"9px", height:"9px", borderRadius:"3px", flex:"none", display:"inline-block", background:c }}/>;
    const metric = (label, term, value, color, note) => (
      <div style={{ flex:"1 1 0", minWidth:0 }}>
        <dt style={{ fontSize:"12px", color:T.textSecondary, whiteSpace:isPhone ? "normal" : "nowrap", display:"flex", alignItems:"center", gap:"4px" }}>{label}{term && <TermHint term={term}/>}</dt>
        <dd style={{ margin:"2px 0 0" }}>
          <span className={tpIsWords(value) ? undefined : "n"} dir={tpIsWords(value) ? (isRTL ? "rtl" : "ltr") : undefined} style={{ fontSize:"18px", fontWeight:700, color:color || T.textPrimary, whiteSpace:"nowrap" }}>{value}</span>
          {note && <div style={{ fontSize:"11px", color:T.textSecondary, whiteSpace:isPhone ? "normal" : "nowrap" }}>{note}</div>}
        </dd>
      </div>
    );
    const btnBase = { height:"42px", borderRadius:"10px", fontSize:"14px", fontWeight:700, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap", display:"inline-flex", alignItems:"center", justifyContent:"center", gap:"6px" };
    const buttons = (
      <>
        <button type="button" onClick={close} style={{ ...btnBase, padding:"0 16px", border:`1px solid ${T.borderStrong}`, background:T.bgCard, color:T.textPrimary, flex:isPhone ? "1 1 0" : "none" }}>{X.vClose}</button>
        <button type="button" onClick={() => { close(); openEdit(r); }} style={{ ...btnBase, padding:"0 22px", border:"none", background:T.primary, color:"#fff", flex:isPhone ? "2 1 0" : "none" }}><Edit3 size={16}/>{X.vEdit}</button>
      </>
    );
    const footer = (metrics, warnRR) => (
      <div style={{ position:"sticky", bottom:"-20px", margin:"0 -22px -20px", padding:`12px ${isPhone ? 16 : 22}px`, background:T.bgCard, borderTop:`1px solid ${T.border}`, boxShadow:"0 -6px 16px rgba(15,23,42,0.06)", zIndex:3 }}>
        <div style={{ display:"flex", alignItems:"center", gap:isPhone ? "10px" : "24px" }}>
          <dl aria-label={goal ? S.gSumAria : S.sumAria} style={{ margin:0, display:"flex", gap:isPhone ? "10px" : "24px", flex:"1 1 auto", minWidth:0 }}>{metrics}</dl>
          {!isPhone && <div style={{ display:"flex", gap:"8px", flex:"none" }}>{buttons}</div>}
        </div>
        {warnRR && <div role="status" style={{ marginTop:"6px", fontSize:"12px", color:T.warning }}><span className="n">R:R</span> {S.rrWarnV}</div>}
        {isPhone && <div style={{ display:"flex", gap:"8px", marginTop:"10px" }}>{buttons}</div>}
      </div>
    );
    const notesCard = tpFilled(P.notes) && (
      <div style={{ ...cardSt, padding:"10px 14px" }}>
        <div style={{ fontSize:"12px", fontWeight:700, color:T.textSecondary }}>{X.vNotes}</div>
        <p dir="auto" style={{ margin:"2px 0 0", fontSize:"13px", lineHeight:1.7, whiteSpace:"pre-wrap", textAlign:isRTL ? "right" : "left" }}>{P.notes}</p>
      </div>
    );
    const typeChip = chip(goal ? X.vGoalType : X.vPriceType);
    const head = (extra) => (
      <div style={{ display:"flex", flexWrap:"wrap", gap:"6px", alignItems:"center", fontSize:"12px", color:T.textSecondary }}>
        {typeChip}{statusChip(r)}{extra && chip(extra)}
        {/* CR-32 item 8: the line follows the page; only the names have their own direction. */}
        {!pfLike && <span dir={isRTL ? "rtl" : "ltr"}>{r.sym ? <><bdi>{r.sym}</bdi> · </> : null}<bdi>{r.pfName}</bdi>
          {r.scope === "asset" && r.Q > 0 && <> · {fillMessage(S.hold, { q:tpIso(maskText(tpFmt(r.Q, r.Q % 1 ? 2 : 0))), many:tpUnitWord(isRTL, r.type, r.Q), c:tpIso(priceTxt(r.ref)) })}</>}
          {r.scope === "asset" && r.price > 0 && <> · {S.scCur} <span className="n">{priceTxt(r.price)}</span></>}</span>}
      </div>
    );
    const shell = (body, metrics, warnRR) => (
      <Modal title={fillMessage({ asset:X.vtAsset, pf:X.vtPf, planAsset:X.vtPa, planPf:X.vtPp }[r.scope] || X.viewTitle, { name:rowLabel(r) })} onClose={close} maxWidth="820px" closeOnEsc>
        <div style={{ display:"flex", flexDirection:"column", gap:"12px" }}>
          {body}
          {notesCard}
          <div style={{ height:"2px" }}/>
        </div>
        {footer(metrics, warnRR)}
      </Modal>
    );

    // ── a goal plan: the payment path and six facts ──
    if (goal) {
      const amount = tpNum(P.plannedAmount), rate = tpGoalRatePct(P);
      const sched = tpGoalSchedule(P.startDate, P.endDate, P.frequency || "quarterly");
      const pctOnly = pfLike && !(amount > 0); // an old portfolio goal plan, saved before it had an amount
      const profit = !pctOnly && amount != null && rate != null && sched ? (amount * rate * sched.yrs) / 100 : null;
      const got = sched ? sched.dates.filter((d) => d <= new Date()).length : 0;
      const moveTo = P.atMaturity === "moveToPortfolio" ? visible(db?.portfolios || []).find((p) => p.id === P.moveToPortfolioId)?.name : "";
      const rateTxt = rate == null ? "—" : `${tpFmt(rate)}%`;
      const rateNote = rate != null && amount != null && !pctOnly ? fillMessage(S.gRetAmt, { a:tpIso(money((amount * rate) / 100)) }) : "";
      const facts = [
        ...(pctOnly ? [] : [{ k:G.amount, v:money(amount), note:r.scope === "pf" && amount > 0 && Math.abs(amount - visible(db?.investments || []).filter((inv) => inv.portfolioId === r.item?.id && isActiveInvestment(inv) && !isCashInvestment(inv)).reduce((s, inv) => s + (costBasis(inv) || 0), 0)) < 0.005 ? S.pfAmtCost : "" }]),
        { k:G.rate, v:rateTxt, note:rateNote },
        { date:true, k:S.gStart, v:tpDateTxt(P.startDate) },
        { date:true, k:S.gEnd, v:tpDateTxt(P.endDate), term:terms.maturity },
        { k:G.payout, v:S.freq[P.frequency] || "—", note:sched ? tpPays(isRTL, sched.cnt) : "" },
        { k:G.atMat, v:G.mat[P.atMaturity] || "—", note:moveTo || "" },
      ];
      return shell(
        <>
          {head(r.planned ? S.gNotStarted : sched ? fillMessage(S.gGotAria, { n:got, t:sched.cnt }) : null)}
          <GoalPath sched={sched} profit={profit} isRTL={isRTL} money={money} planned={!!r.planned}/>
          <div style={{ display:"grid", gridTemplateColumns:`repeat(${isPhone ? 2 : 3}, minmax(0, 1fr))`, gap:"10px" }}>
            {goalBoxes(facts, 10, (f) => (
              <div key={f.k} style={{ ...cardSt, padding:"10px 12px", minWidth:0, ...(f.date ? goalDateBox : {}) }}>
                <div style={{ fontSize:"12px", color:T.textSecondary, display:"flex", alignItems:"center", gap:"4px" }}>{f.k}{f.term && <TermHint term={f.term}/>}</div>
                <div className={tpIsWords(f.v) ? undefined : "n"} dir={tpIsWords(f.v) ? (isRTL ? "rtl" : "ltr") : undefined} style={{ fontSize:"15px", fontWeight:700, marginTop:"2px", textAlign:isRTL ? "right" : "left", whiteSpace:"normal" }}>{f.v}</div>
                {f.note && <div style={{ fontSize:"11px", color:T.textInk2, marginTop:"2px" }}>{f.note}</div>}
              </div>
            ))}
          </div>
        </>,
        <>
          {metric(pctOnly ? XF.gReturnPct : G.profit, null, pctOnly ? (rate != null && sched ? `${tpFmt(rate * sched.yrs)}%` : "—") : (profit == null ? "—" : money(profit)), T.positive,
            profit != null ? fillMessage(S.gProfitNote, { a:tpIso(money(amount)), r:tpIso(tpFmt(rate)), m:tpIso(tpFmt(sched.months, sched.months % 1 ? 1 : 0)), mw:S.monthW(sched.months) }) : null)}
          {metric(XF.gPays, null, sched ? tpPays(isRTL, sched.cnt) : "—", null, profit != null ? fillMessage(S.gPerPay, { a:tpIso(money(profit / sched.cnt)) }) : null)}
          {!isPhone && metric(S.gEnd, terms.maturity, tpDateTxt(P.endDate), null, sched ? tpAfterStart(S, sched.months) : "")}
        </>
      );
    }

    // ── a price plan: the ruler, then protection / buying / selling ──
    const below = (d) => (d < 0 ? S.belowCost : S.aboveCost);
    const items = { prot:[], buy:[], sell:[] };
    let rulerO, riskPct = null, riskAmt = null, rr = null, avgTxt = "—", rulerNote = "";
    if (pfLike) {
      // a portfolio plan: each level as typed (% or money from each asset's cost); the ruler and the
      // examples use the plan's assets (those without their own plan first)
      const own = (r.assets || []).filter((inv) => Number(inv.purchasePrice) > 0);
      const free = own.filter((inv) => !hasActiveTradingPlan(inv.tradingPlan));
      const ex = r.scope === "planPf" ? [{ name:S.exAsset, cost:100, qty:0 }] : (free.length ? free : own).map((inv) => ({ name:inv.symbol || inv.name || "—", cost:Number(inv.purchasePrice), qty:Number(inv.quantity) || 0 }));
      const exShow = ex.length > 1 ? [ex[0], ex[ex.length - 1]] : ex;
      const c0 = ex[0]?.cost || null;
      const amt = (e) => e?.mode === "amount";
      const tv = (e) => tpNum(e?.value);
      const signed = (e, d) => { const t = tv(e); if (t == null) return null; return amt(e) ? (c0 ? (d * t * 100) / c0 : null) : d * t; };
      const ccy = r.currency || "";
      const mc = (x) => tpIso(`${money(x)} ${ccy}`.trim());
      const valTxt = (e, d) => { const t = tv(e); return t == null ? "—" : amt(e) ? `${mc(t)} ${below(d)}` : `${tpIso(`${tpFmt(t)}%`)} ${below(d)}`; };
      const exTxt = (e, d) => {
        const t = tv(e);
        if (t == null) return "";
        if (!exShow.length) return fillMessage(amt(e) ? S.mPfAmt : S.mPfPct, { v:amt(e) ? mc(t) : tpIso(tpFmt(t)), dir:d < 0 ? S.below : S.above });
        return fillMessage(S.mPfEx, { ex:exShow.map((a) => `${a.name} ${tpIso(money(levelPrice(a.cost, e.mode || "percentage", t, d < 0 ? "down" : "up")))}`).join(sep) });
      };
      const zoneTxt = (a, b, d) => {
        const xs = [a, b].filter((e) => tv(e) != null);
        if (!xs.length) return null;
        if (xs.length === 1) return valTxt(xs[0], d);
        const ts = xs.map(tv).sort((p, q) => p - q);
        return amt(xs[0]) ? `${tpIso(`${money(ts[0])} – ${money(ts[1])} ${ccy}`.trim())} ${below(d)}` : `${tpIso(`${tpFmt(ts[0])}–${tpFmt(ts[1])}%`)} ${below(d)}`;
      };
      const zoneEx = (a, b, d) => {
        const xs = [a, b].filter((e) => tv(e) != null);
        if (xs.length < 2 || !exShow.length) return exTxt(xs[0], d);
        const ex = exShow[0], ps = xs.map((e) => levelPrice(ex.cost, e.mode || "percentage", tv(e), d < 0 ? "down" : "up"));
        return fillMessage(S.mPfZoneEx, { name:ex.name, a:tpIso(money(Math.min(...ps))), b:tpIso(money(Math.max(...ps))) });
      };
      const size = (row, kind) => {
        if (!tpFilled(row?.allocation)) return "";
        const unit = kind === "dca" ? dcaSizeUnit(row, { portfolio:true }) : tpSizeUnit(row);
        const a = tpNum(row.allocation);
        return unit === "amount" ? fillMessage(kind === "dca" ? S.pfDcaAmt : S.pfTpAmt, { a:mc(a) }) : fillMessage(kind === "dca" ? S.pfDcaPct : S.pfTpPct, { a:tpIso(tpFmt(a, Math.abs(a % 1) > 0 ? 2 : 0)) });
      };
      if (tv(P.stopLoss) != null) items.prot.push({ k:"stop", name:terms.stop.name, term:terms.stop, dot:T.negative, v:valTxt(P.stopLoss, -1), hp:exTxt(P.stopLoss, -1) });
      const sz = zoneTxt(P.supportTo, P.supportFrom, -1);
      if (sz) items.prot.push({ k:"sup", name:terms.support.name, term:terms.support, dot:T.warning, v:sz, hp:zoneEx(P.supportFrom, P.supportTo, -1) });
      const rz = zoneTxt(P.resistanceFrom, P.resistanceTo, 1);
      if (rz) items.sell.push({ k:"res", name:terms.resistance.name, term:terms.resistance, dot:T.positive, v:rz, hp:zoneEx(P.resistanceFrom, P.resistanceTo, 1) });
      (P.dcaLevels || []).filter((x) => tpFilled(x?.value)).forEach((x, i) => items.buy.push({ k:`d${i}`, name:fillMessage(S.buyN, { n:i + 1 }), dot:T.info, v:valTxt(x, -1), hp:exTxt(x, -1), size:size(x, "dca"), row:true, done:Boolean(x.executed) }));
      (P.takeProfitTargets || []).filter((x) => tpFilled(x?.value)).forEach((x, i) => items.sell.push({ k:`t${i}`, name:fillMessage(S.tpN, { n:i + 1 }), dot:T.positive, v:valTxt(x, 1), hp:exTxt(x, 1), size:size(x, "tp"), row:true, done:Boolean(x.executed) }));
      const zone = (a, b, d) => { const xs = [signed(a, d), signed(b, d)].filter((x) => x != null).sort((p, q) => p - q); return xs.length ? [xs[0], xs.length > 1 ? xs[1] : null] : [null, null]; };
      const [supLo, supHi] = zone(P.supportTo, P.supportFrom, -1), [resLo, resHi] = zone(P.resistanceFrom, P.resistanceTo, 1);
      const dcaR = (P.dcaLevels || []).filter((x) => tpFilled(x?.value)), tpR = (P.takeProfitTargets || []).filter((x) => tpFilled(x?.value));
      const st = signed(P.stopLoss, -1);
      rulerO = { pct:true, cur:null, ref:0, refName:X.costPct, stop:st, supLo, supHi, resLo, resHi,
        dca:dcaR.map((x) => ({ p:signed(x, -1), a:dcaSizeUnit(x, { portfolio:true }) === "percent" ? tpNum(x.allocation) : null })),
        tp:tpR.map((x) => ({ p:signed(x, 1), a:tpSizeUnit(x) === "percent" ? tpNum(x.allocation) : null })) };
      const t1 = tpR.map((x) => signed(x, 1)).filter((x) => x != null).sort((p, q) => p - q)[0];
      if (st != null) { riskPct = -st; if (t1 != null && -st > 0) rr = t1 / -st; }
      if ([P.stopLoss, P.supportFrom, P.supportTo, P.resistanceFrom, P.resistanceTo, ...dcaR, ...tpR].some((e) => amt(e) && tv(e) != null)) rulerNote = c0 ? fillMessage(S.rulerEx, { name:ex[0].name, c:money(c0) }) : S.rulerNoEx;
      if (r.scope === "planPf") rulerNote = S.rulerPp;
    } else {
      const L = tpReadLevels(P, r.ref, false);
      const ctxS = { Q:r.Q, base:r.base, planned:r.scope === "planAsset" };
      const ref = r.ref;
      const refShort = r.scope === "planAsset" ? XF.refEntry : XF.refCost;
      const typedPct = (e) => e && (e.input === "pct" || e.mode === "percentage");
      const pcOf = (p) => (p == null || !(ref > 0) ? null : ((p - ref) / ref) * 100);
      // the value as typed (a % of the cost or a price), and the other one under it
      const one = (e, p, d) => {
        if (p == null) return { v:"—", hp:"" };
        const pc = pcOf(p);
        if (typedPct(e) && pc != null) return { v:`${tpIso(`${tpFmt(Math.abs(pc))}%`)} ${pc < 0 ? S.belowCost : S.aboveCost}`, hp:fillMessage(XF.helpIsPrice, { p:priceTxt(p) }) };
        return { v:`${S.mPrice} ${tpIso(priceTxt(p))}`, hp:pc == null ? "" : fillMessage(XF.helpPctOf, { pc:tpFmt(Math.abs(pc)), dir:pc >= 0 ? XF.above : XF.below, ref:refShort }) };
      };
      const zoneV = (a, b) => (a == null ? null : b == null || b === a ? tpIso(priceTxt(a)) : tpIso(`${priceTxt(a)} – ${priceTxt(b)}`));
      const zoneHp = (a, b) => { const x = pcOf(a), y = pcOf(b ?? a); if (x == null) return ""; const [p, q] = [Math.abs(x), Math.abs(y)].sort((m, n) => m - n); return fillMessage(S.mZonePct, { a:tpIso(tpFmt(p)), b:tpIso(tpFmt(q)), dir:x >= 0 ? XF.above : XF.below, ref:refShort }); };
      if (r.scope === "planAsset" && r.entryLo != null) items.prot.push({ k:"entry", name:terms.entry.name, term:terms.entry, dot:T.info, v:zoneV(r.entryLo, r.entryHi), hp:r.base != null ? `${S.amount} ${tpIso(money(r.base))}` : "" });
      if (L.stop != null) items.prot.push({ k:"stop", name:terms.stop.name, term:terms.stop, dot:T.negative, ...one(P.stopLoss, L.stop, -1) });
      if (L.supLo != null) items.prot.push({ k:"sup", name:terms.support.name, term:terms.support, dot:T.warning, v:zoneV(L.supLo, L.supHi), hp:zoneHp(L.supLo, L.supHi) });
      if (L.resLo != null) items.sell.push({ k:"res", name:terms.resistance.name, term:terms.resistance, dot:T.positive, v:zoneV(L.resLo, L.resHi), hp:zoneHp(L.resLo, L.resHi) });
      const dcaRows = L.dca.map((d) => ({ ...d, ...tpSize(d, "dca", ctxS) }));
      const tpRows = L.tp.map((d) => ({ ...d, ...tpSize(d, "tp", ctxS) }));
      dcaRows.forEach((d, i) => {
        const sz = d.amt == null ? "" : `${tpIso(money(d.amt))}${d.units != null ? ` · ${fillMessage(X.vQty, { n:tpIso(maskText(tpFmt(d.units, Math.abs(d.units % 1) > 0 ? 2 : 0))) })}` : ""}`;
        items.buy.push({ k:`d${i}`, name:fillMessage(S.buyN, { n:i + 1 }), dot:T.info, ...one(d.row, d.p, -1), size:sz, row:true, done:Boolean(d.executed) });
      });
      tpRows.forEach((d, i) => {
        const headTxt = d.a == null ? "" : d.u === "cnt" ? fillMessage(X.vUnits, { n:tpIso(maskText(tpFmt(d.a, 0))) }) : fillMessage(X.vOfQty, { n:tpFmt(d.a, Math.abs(d.a % 1) > 0 ? 2 : 0) });
        items.sell.push({ k:`t${i}`, name:fillMessage(S.tpN, { n:i + 1 }), dot:T.positive, ...one(d.row, d.p, 1), size:headTxt ? `${headTxt}${d.amt != null ? ` · ${tpIso(money(d.amt))}` : ""}` : "", row:true, done:Boolean(d.executed) });
      });
      rulerO = { cur:r.price > 0 ? r.price : null, ref:r.scope === "planAsset" ? null : ref, refName:X.cost, entryLo:r.scope === "planAsset" ? r.entryLo : null, entryHi:r.scope === "planAsset" ? r.entryHi : null,
        stop:L.stop, supLo:L.supLo, supHi:L.supHi, resLo:L.resLo, resHi:L.resHi, dca:dcaRows.map((d) => ({ p:d.p, a:d.amt })), tp:tpRows.map((d) => ({ p:d.p, a:d.pctQ })) };
      // the same numbers as the row's detail
      const t1 = tpRows.map((d) => d.p).filter((p) => p != null).sort((a, b) => a - b)[0];
      riskPct = L.stop != null && ref > 0 && ref > L.stop ? ((ref - L.stop) / ref) * 100 : null;
      riskAmt = riskPct != null && r.base > 0 ? (r.scope === "planAsset" ? (Math.max(0, r.base - dcaRows.reduce((s, d) => s + (d.amt > 0 ? d.amt : 0), 0)) / ref) * (ref - L.stop) : (r.base * riskPct) / 100) : null;
      const pend = dcaRows.filter((d) => !d.executed && d.p != null && d.amt > 0);
      const pAmt = pend.reduce((s, d) => s + d.amt, 0), pU = pend.reduce((s, d) => s + (d.units || 0), 0);
      let avg = null;
      if (pend.length && ref > 0) {
        if (r.scope === "planAsset") { const init = (r.base || 0) - pAmt; const q = (init > 0 ? init / ref : 0) + pU; avg = q ? (r.base || 0) / q : null; }
        else if (r.Q > 0) avg = (r.Q * ref + pAmt) / (r.Q + pU);
      }
      if (avg != null) avgTxt = priceTxt(Math.round(avg * 100) / 100);
      rr = riskPct != null && t1 != null ? (t1 - ref) / (ref - L.stop) : null;
    }
    const lvAll = [...items.buy, ...items.sell].filter((x) => x.row);
    const nEx = lvAll.filter((x) => x.done);
    const exLine = !lvAll.length ? null : nEx.length ? fillMessage(S.exSome, { a:nEx.length, b:lvAll.length, names:nEx.map((x) => x.name).join(sep) }) : fillMessage(S.exNone, { b:lvAll.length });
    const item = (x) => (
      <div key={x.k} style={{ display:"flex", flexDirection:"column", gap:"2px", padding:"8px 0", borderTop:`1px solid ${T.border}` }}>
        <div style={{ display:"flex", alignItems:"center", gap:"6px", flexWrap:"wrap" }}>
          {dotEl(x.dot)}<span style={{ fontSize:"14px", fontWeight:700 }}>{x.name}</span>{x.term && <TermHint term={x.term}/>}{x.row && stChip(x.done)}
        </div>
        <div style={{ fontSize:"14px", fontWeight:700 }}>{x.v}</div>
        {x.hp && <div style={hp}>{x.hp}</div>}
        {x.size && <div style={{ ...hp, color:T.textInk2 }}>{x.size}</div>}
      </div>
    );
    const section = (n, title, list) => (
      <section style={{ ...cardSt, padding:`${isPhone ? 12 : 14}px 16px`, display:"flex", flexDirection:"column", minWidth:0 }}>
        <h3 style={{ margin:"0 0 4px", fontSize:"15px", fontWeight:700, display:"flex", alignItems:"center", gap:"8px" }}>
          <i className="n" style={{ width:"22px", height:"22px", borderRadius:"999px", display:"inline-flex", alignItems:"center", justifyContent:"center", fontStyle:"normal", fontSize:"12px", background:T.positiveBg, color:T.positive }}>{n}</i>{title}
        </h3>
        {list.length ? list.map(item) : <div style={{ ...hp, paddingTop:"6px" }}>—</div>}
      </section>
    );
    const scopeParts = r.scope === "planAsset"
      ? [S.scNotBought, r.entryLo != null ? `${S.scEntry} ${tpIso(r.entryHi != null && r.entryHi !== r.entryLo ? `${priceTxt(r.entryLo)} – ${priceTxt(r.entryHi)}` : priceTxt(r.entryLo))}` : "",
        r.base != null ? `${S.scAmt} ${tpIso(money(r.base))}` : "", r.Q ? fillMessage(S.scQty, { n:`${tpIso(maskText(tpFmt(r.Q, 2)))} ${tpUnitWord(isRTL, r.type, r.Q)}` }) : "",
        r.price > 0 ? `${S.scCur} ${tpIso(priceTxt(r.price))}` : ""]
      : r.scope === "planPf"
        ? [r.type || "", `${S.scCcy} ${r.currency}`, `${S.scAssets}: ${(r.passets || []).length ? (r.passets || []).map((a) => a.symbol || a.name).join(isRTL ? "، " : ", ") : S.scNoAssets}`]
        : [];
    const scopeLine = scopeParts.filter(Boolean).join(" · ");
    return shell(
      <>
        {head(exLine)}
        {scopeLine && (
          <div style={{ display:"flex", alignItems:"baseline", gap:"8px", fontSize:"13px", color:T.textInk2, flexWrap:"wrap" }}>
            <b style={{ display:"inline-flex", alignItems:"center", gap:"6px", color:T.textPrimary }}>
              <i className="n" style={{ width:"22px", height:"22px", borderRadius:"999px", display:"inline-flex", alignItems:"center", justifyContent:"center", fontStyle:"normal", fontSize:"12px", background:T.positiveBg, color:T.positive }}>1</i>{S.steps[0]}
            </b>
            <span>{scopeLine}</span>
          </div>
        )}
        <div style={{ ...cardSt, padding:"12px 14px" }}>
          {rulerNote && r.scope === "planPf" && <div style={hp}>{rulerNote}</div>}
          <PlanRuler o={rulerO}/>
          {rulerNote && r.scope !== "planPf" && <div style={hp}>{rulerNote}</div>}
        </div>
        <div style={{ display:"grid", gridTemplateColumns:isPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap:"12px", alignItems:"start" }}>
          {section(2, S.steps[1], items.prot)}
          {section(3, S.steps[2], items.buy)}
          {section(4, S.steps[3], items.sell)}
        </div>
      </>,
      <>
        {metric(X.risk, terms.risk, riskPct == null ? "—" : `${tpFmt(riskPct)}%`, riskPct != null ? T.negative : null, riskAmt != null ? tpIso(`${money(riskAmt)} ${r.currency || ""}`.trim()) : (pfLike && riskPct != null ? (r.scope === "planPf" ? S.onEx : XF.perAsset) : ""))}
        {metric(<span className="n">R:R</span>, terms.rr, rr == null || rr <= 0 ? "—" : tpFmt(rr, 1), rr != null && rr > 0 && rr < R_R_WARN ? T.warning : null, "")}
        {metric(X.avgCost, terms.avg, avgTxt, null, pfLike ? XF.fromCost : XF.afterDca)}
      </>,
      rr != null && rr > 0 && rr < R_R_WARN
    );
  };

  const tags = (r) => (
    <>
      <span style={{ fontSize:"11px", fontWeight:700, color:T.textInk2, border:`1px solid ${T.borderStrong}`, borderRadius:"999px", padding:"0 8px", whiteSpace:"nowrap" }}>{r.scope === "pf" || r.scope === "planPf" ? X.tagPf : X.tagAsset}</span>
      {r.planned && <span style={{ fontSize:"11px", fontWeight:700, color:T.warning, border:`1px dashed ${T.warning}`, borderRadius:"999px", padding:"0 8px", whiteSpace:"nowrap" }}>{X.tagPlanned}</span>}
    </>
  );
  const sub = (r) => (r.scope === "pf" ? fillMessage(X.coverSub, { n:r.covered.length, m:r.assets.length }) : r.scope === "planPf" ? fillMessage(X.plannedAssetsSub, { n:r.passets.length }) : "");
  const statusChip = (r) => (r.inactive
    ? <span data-app-tooltip={X.stInactiveTip} tabIndex={0} style={{ fontSize:"12px", fontWeight:700, color:T.textSecondary, background:T.surface2, borderRadius:"999px", padding:"2px 10px", whiteSpace:"nowrap" }}>{X.stInactive}</span>
    : <span style={{ fontSize:"12px", fontWeight:700, color:r.planned ? T.warning : T.positive, background:r.planned ? T.warningBg : T.positiveBg, borderRadius:"999px", padding:"2px 10px", whiteSpace:"nowrap" }}>{r.planned ? X.stPlanned : X.stActive}</span>
  );
  const iconBtn = { width:isPhone ? "44px" : "34px", height:isPhone ? "44px" : "34px", border:"1px solid transparent", borderRadius:"8px", background:"transparent", color:T.textInk2, display:"inline-flex", alignItems:"center", justifyContent:"center", cursor:"pointer", flex:"none" };
  const actions = (r) => (
    <div style={{ display:"flex", gap:"2px", justifyContent:"flex-end" }}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setViewId(r.id); }} aria-label={fillMessage(X.viewPlan, { name:rowLabel(r) })} data-icon-tooltip={X.view} style={iconBtn}><Eye size={16}/></button>
      <button type="button" onClick={(e) => { e.stopPropagation(); openEdit(r); }} aria-label={fillMessage(X.editPlan, { name:rowLabel(r) })} data-icon-tooltip={X.edit} style={iconBtn}><Edit3 size={16}/></button>
      <button type="button" onClick={(e) => { e.stopPropagation(); setConfirmDelete(r); }} aria-label={fillMessage(X.delPlan, { name:rowLabel(r) })} data-icon-tooltip={X.del} style={{ ...iconBtn, color:T.negative }}><Trash2 size={16}/></button>
    </div>
  );
  const roiColor = (v) => (v == null ? T.textSecondary : v >= 0 ? T.positive : T.negative);
  const valueCell = (r) => (
    <>
      <span className="n">{money(r.value)}</span>
      {r.planned && r.value != null && <div style={{ fontSize:"11px", color:T.warning }}>{X.plannedAmount}</div>}
    </>
  );
  const priceCell = (r) => (
    <>
      <span className="n">{priceTxt(r.price)}</span>
      {r.planned && r.price > 0 && <div style={{ fontSize:"11px", color:T.textSecondary }}>{X.youEntered}</div>}
    </>
  );
  const plannedEdge = (r) => (r.planned ? `3px dashed ${T.warning}` : "3px solid transparent");
  const th = { textAlign:"start", padding:"10px 8px", fontSize:"12px", fontWeight:600, color:T.textSecondary, whiteSpace:"nowrap" };
  const td = { padding:"10px 8px", fontSize:"13px", whiteSpace:"nowrap" };
  const toggleBtn = (r, open) => (
    <button type="button" onClick={() => setOpenId(open ? "" : r.id)} aria-expanded={open} aria-label={fillMessage(open ? X.close : X.open, { name:rowLabel(r) })}
      style={{ ...iconBtn, width:"36px", height:"36px", fontSize:"14px" }}>{open ? "▾" : (isRTL ? "◂" : "▸")}</button>
  );

  const list = isPhone ? (
    <div style={{ marginTop:"12px", display:"flex", flexDirection:"column", gap:"10px" }}>
      {shown.map((r) => {
        const open = openId === r.id;
        return (
          <article key={r.id} id={`tp-row-${r.id}`} style={{ background:T.bgCard, border:`1px solid ${T.border}`, borderInlineStart:plannedEdge(r), borderRadius:"14px", overflow:"hidden" }}>
            <div style={{ padding:"12px", display:"flex", flexDirection:"column", gap:"8px" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>
                <div style={{ minWidth:0 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:"6px", flexWrap:"wrap" }}>
                    <span dir="auto" style={{ textAlign:isRTL ? "right" : "left", fontWeight:700, fontSize:"15px", color:r.planned ? T.textInk2 : T.textPrimary }}>{rowName(r)}</span>
                    {r.sym && <span className="n" style={{ fontSize:"12px", color:T.textSecondary }}>{r.sym}</span>}{tags(r)}
                  </div>
                  <div style={{ fontSize:"12px", color:T.textSecondary }}><bdi>{r.pfName}</bdi> · <bdi>{r.method}</bdi>{sub(r) && <> · <bdi>{sub(r)}</bdi></>}</div>
                </div>
                {statusChip(r)}
              </div>
              <dl style={{ margin:0, display:"grid", gridTemplateColumns:"repeat(3, minmax(0, 1fr))", gap:"6px", fontSize:"12px" }}>
                <div><dt style={{ color:T.textSecondary }}>{X.colValue}</dt><dd style={{ margin:0, fontWeight:700 }}>{valueCell(r)}</dd></div>
                <div><dt style={{ color:T.textSecondary }}>{X.colRoi}</dt><dd className="n" style={{ margin:0, fontWeight:700, color:roiColor(r.roi), textAlign:isRTL ? "right" : "left" }}>{signedPct(r.roi)}</dd></div>
                <div><dt style={{ color:T.textSecondary }}>{X.colPrice}</dt><dd style={{ margin:0, fontWeight:700 }}>{priceCell(r)}</dd></div>
              </dl>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                <button type="button" onClick={() => setOpenId(open ? "" : r.id)} aria-expanded={open} aria-label={fillMessage(open ? X.close : X.open, { name:rowLabel(r) })}
                  style={{ height:"44px", border:"none", background:"none", color:T.info, fontSize:"13px", fontWeight:700, cursor:"pointer", padding:0, fontFamily:"inherit" }}>{open ? "▾" : (isRTL ? "◂" : "▸")} {X.details}</button>
                {actions(r)}
              </div>
            </div>
            {open && <div style={{ padding:"12px", background:T.surface2, borderTop:`1px solid ${T.border}` }}>{detail(r)}</div>}
          </article>
        );
      })}
    </div>
  ) : (
    // position:relative keeps the two hidden header words inside this box; without it they
    // stuck out of it and the whole page moved sideways on a tablet (QA B8).
    <EndColumnScroll isRTL={isRTL} style={{ position:"relative", marginTop:"12px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px" }}>
      <table style={{ width:"100%", minWidth:"900px", borderCollapse:"collapse" }}>
        <thead><tr style={{ background:T.surface2 }}>
          <th scope="col" style={{ ...th, width:"44px" }}><span className="sr-only" style={{ position:"absolute", width:"1px", height:"1px", overflow:"hidden", clip:"rect(0 0 0 0)" }}>{X.details}</span></th>
          {[X.colOn, X.colPf, X.colMethod, X.colCost, X.colValue, X.colRoi, X.colPrice, X.colStatus].map((h) => <th key={h} scope="col" style={th}>{h}</th>)}
          <th scope="col" className="stuck-end" style={{ ...th, ...stuckEnd }}><span style={{ position:"absolute", width:"1px", height:"1px", overflow:"hidden", clip:"rect(0 0 0 0)" }}>{X.colActions}</span></th>
        </tr></thead>
        <tbody>
          {shown.map((r) => {
            const open = openId === r.id;
            return (
              <React.Fragment key={r.id}>
                <tr id={`tp-row-${r.id}`} style={{ borderTop:`1px solid ${T.border}`, background:open ? T.surface2 : T.bgCard }}>
                  <td style={{ ...td, padding:"6px 4px", borderInlineStart:plannedEdge(r) }}>{toggleBtn(r, open)}</td>
                  <td style={{ ...td, whiteSpace:"normal", minWidth:"180px" }}>
                    <div style={{ display:"flex", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>
                      <span dir="auto" style={{ textAlign:isRTL ? "right" : "left", fontWeight:700, color:r.planned ? T.textInk2 : T.textPrimary }}>{rowName(r)}</span>
                      {r.sym && <span className="n" style={{ fontSize:"12px", color:T.textSecondary }}>{r.sym}</span>}{tags(r)}
                    </div>
                    {sub(r) && <div style={{ fontSize:"12px", color:T.textSecondary }}>{sub(r)}</div>}
                  </td>
                  <td style={{ ...td, textAlign:isRTL ? "right" : "left" }} dir="auto">{r.pfName}</td>
                  <td style={{ ...td, color:T.textInk2 }}>{r.method}</td>
                  <td style={td}><span className="n">{money(r.cost)}</span></td>
                  <td style={td}>{valueCell(r)}</td>
                  <td style={td}><span className="n" style={{ color:roiColor(r.roi), fontWeight:600 }}>{signedPct(r.roi)}</span></td>
                  <td style={td}>{priceCell(r)}</td>
                  <td style={td}>{statusChip(r)}</td>
                  <td className="stuck-end" style={{ ...td, ...stuckEnd, padding:"6px 8px" }}>{actions(r)}</td>
                </tr>
                {open && (
                  <tr><td colSpan={10} style={{ padding:"4px 16px 16px", background:T.surface2, borderInlineStart:plannedEdge(r) }}>{detail(r)}</td></tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </EndColumnScroll>
  );

  const headerBtn = { height:"40px", padding:"0 12px", border:`1px solid ${T.borderStrong}`, borderRadius:"10px", background:T.bgCard, color:T.textInk2, fontSize:"13px", fontWeight:600, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"6px", fontFamily:"inherit" };
  const delBody = (r) => (r.scope === "planPf"
    ? (r.passets.length ? fillMessage(X.deletePlannedPfBody, { n:r.passets.length, names:r.passets.map((a) => a.name || "—").join(isRTL ? "، " : ", ") }) : X.deletePlannedPfBodyNone)
    : r.scope === "planAsset" ? X.deletePlannedAssetBody : r.scope === "pf" ? X.deletePfBody : X.deleteBody);

  return (
    <div dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"space-between", alignItems:"flex-end", gap:"12px" }}>
        <div>
          {!isMobileHeader && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700 }}>{X.title}</h1>}
          <div style={{ fontSize:"13px", color:T.textSecondary }}>{countText}</div>
        </div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center" }}>
          <button ref={glossBtnRef} type="button" onClick={() => setGloss(true)} style={headerBtn}><BookOpen size={16}/>{X.glossary}</button>
          <Btn icon={<Plus size={15}/>} onClick={() => setEditor({ mode:"new" })}>{X.newPlan}</Btn>
        </div>
      </div>

      {rows.length === 0 ? (
        <div style={{ marginTop:"16px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"40px 20px", textAlign:"center" }}>
          <div style={{ fontSize:"16px", fontWeight:700 }}>{X.emptyTitle}</div>
          <div style={{ fontSize:"13px", color:T.textSecondary, margin:"6px auto 16px", maxWidth:"460px" }}>{X.emptyBody}</div>
          <Btn icon={<Plus size={14}/>} onClick={() => setEditor({ mode:"new" })}>{X.newPlan}</Btn>
        </div>
      ) : (
        <>
          <div style={{ display:"flex", flexWrap:"wrap", alignItems:"center", gap:"8px", marginTop:"16px" }}>
            <div style={{ position:"relative", flex:"1 1 220px", minWidth:0, maxWidth:isPhone ? "none" : "380px" }}>
              <Search size={14} style={{ position:"absolute", insetInlineStart:"10px", top:"50%", transform:"translateY(-50%)", color:T.textMuted }}/>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={X.search} aria-label={X.search}
                style={{ width:"100%", boxSizing:"border-box", height:"40px", paddingInlineStart:"32px", paddingInlineEnd:"10px", border:`1px solid ${T.borderStrong}`, borderRadius:"10px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit", fontSize:isPhone ? "16px" : "14px" }}/>
            </div>
            <div role="group" aria-label={X.planType} style={{ display:"flex", gap:"6px", flexWrap:isPhone ? "nowrap" : "wrap", overflowX:isPhone ? "auto" : "visible", maxWidth:"100%" }}>
              {chips.map(([id, label, fn]) => {
                const on = chip === id;
                return (
                  <button key={id} type="button" aria-pressed={on} onClick={() => setChip(id)}
                    style={{ height:isPhone ? "40px" : "36px", padding:"0 12px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : T.textInk2, fontSize:"13px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", flex:"none", fontFamily:"inherit" }}>
                    {label} <span className="n">{rows.filter(fn).length}</span>
                  </button>
                );
              })}
            </div>
            <select value={pfFilter} onChange={(e) => setPfFilter(e.target.value)} aria-label={X.colPf}
              style={{ height:"40px", border:`1px solid ${T.borderStrong}`, borderRadius:"10px", padding:"0 10px", fontSize:isPhone ? "16px" : "13px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit", flex:isPhone ? "1 1 100%" : "0 0 auto" }}>
              <option value="">{X.allPortfolios}</option>
              {pfOptions.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {shown.length ? list : (
            <div style={{ marginTop:"12px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"32px", textAlign:"center", color:T.textSecondary, fontSize:"13px" }}>
              {X.noRows} {hasFilters && <button type="button" onClick={clearAll} style={{ border:"none", background:"none", color:T.info, fontWeight:700, cursor:"pointer", fontSize:"13px", fontFamily:"inherit" }}>{X.clearFilters}</button>}
            </div>
          )}
          <div style={{ marginTop:"12px", display:"flex", flexWrap:"wrap", gap:"6px 16px", fontSize:"12px", color:T.textSecondary }}>
            <span style={{ display:"inline-flex", alignItems:"center", gap:"6px" }}><span aria-hidden="true" style={{ width:"14px", height:0, borderTop:`3px dashed ${T.warning}` }}/>{X.legendPlanned}</span>
            <span>{X.legendDash}</span>
          </div>
        </>
      )}

      {gloss && <GlossaryPanel onClose={() => { setGloss(false); setTimeout(() => glossBtnRef.current?.focus(), 0); }}/>}
      {confirmDelete && (
        <Modal title={fillMessage(confirmDelete.scope === "planPf" ? X.deletePlannedPfTitle : X.deleteTitle, { name:rowLabel(confirmDelete) })} onClose={() => setConfirmDelete(null)} maxWidth="440px" closeOnEsc>
          <div style={{ fontSize:"14px", color:T.textInk2, lineHeight:1.7 }}>{delBody(confirmDelete)}</div>
          <div style={{ display:"flex", justifyContent:"flex-end", gap:"8px", marginTop:"18px" }}>
            <Btn variant="secondary" onClick={() => setConfirmDelete(null)}>{X.cancel}</Btn>
            <Btn variant="danger" onClick={() => runDelete(confirmDelete)}>{X.deleteOk}</Btn>
          </div>
        </Modal>
      )}
      {toast && (
        <div role="status" style={{ position:"fixed", bottom:"20px", left:"50%", transform:"translateX(-50%)", zIndex:2000, display:"flex", alignItems:"center", gap:"12px", background:T.textPrimary, color:T.bgCard, padding:"10px 16px", borderRadius:"12px", fontSize:"13px", boxShadow:"0 8px 24px rgba(15,23,42,0.3)", maxWidth:"min(460px, calc(100vw - 32px))" }}>
          <span>{toast}</span>
          <button type="button" aria-label={X.dismiss} onClick={() => setToast(null)} style={{ border:"none", background:"none", color:"inherit", cursor:"pointer", display:"flex" }}><X_ICON size={14}/></button>
        </div>
      )}
      {viewId && (() => { const vr = rows.find((x) => x.id === viewId); return vr ? viewWindow(vr) : null; })()}
      {editor && <TradingPlanEditor request={editor} onClose={() => setEditor(null)} onSaved={(msg, rowId) => { setEditor(null); setToast(msg); if (rowId) setOpenId(rowId); }}/>}
    </div>
  );
}


// ── The new / edit plan window (the boards' CR31Add) ─────────────────────────────────
const TP_FORM_TX = {
  ar: {
    newTitle:"خطة جديدة", editTitle:"تعديل الخطة", step1:"الخطوة 1 من 2: على ماذا الخطة؟", step2:"الخطوة 2 من 2: الخطة",
    scopes:{ pf:["محفظة موجودة", "كل أصول المحفظة ما عدا النقد، إلا الأصل الذي له خطة خاصة."], asset:["أصل موجود", "أصل واحد نشط في إحدى محافظك."],
      planAsset:["أصل مخطط", "أصل لم تشتره بعد، في محفظة موجودة."], planPf:["محفظة مخططة", "محفظة ستنشئها لاحقًا، ومعها أصولها المخططة إن أردت."] },
    exists:"موجود", planned:"مخطط", scopeGroup:"نوع الخطة",
    portfolio:"المحفظة", asset:"الأصل", pickPf:"اختر محفظة", pickAsset:"اختر أصلًا", nameOf:"اسم {the}", symOf:"رمز {the}", curPrice:"السعر الحالي (اختياري)", curPriceHint:"أدخله بنفسك لتظهر المسافات على المسطرة.",
    ppName:"اسم المحفظة", ppType:"النوع", ppCountry:"السوق المالية", ppAssets:"الأصول المخططة (اختياري)", ppAdd:"+ أضف أصلًا مخططًا", name:"الاسم", symbol:"الرمز", removeX:"احذف {name}",
    hasPlan:"لهذا الاختيار خطة، وستعدّلها.", symExists:"هذا الرمز موجود عندك في هذه المحفظة: {name}. لا يمكن تخطيطه كأصل جديد.", planExisting:"أنشئ خطة للأصل الموجود", errPickPf:"اختر محفظة.", errPickAsset:"اختر أصلًا.", errName:"اكتب الاسم.", noPortfolios:"لا توجد محافظ بعد. يمكنك تخطيط محفظة جديدة.", noAssets:"لا توجد أصول نشطة بعد.",
    next:"التالي", back:"رجوع", cancel:"إلغاء", save:"احفظ الخطة",
    scopeName:{ pf:"خطة محفظة", asset:"خطة أصل", planAsset:"خطة أصل مخطط", planPf:"خطة محفظة مخططة" },
    allAssets:"كل الأصول", goalPlan:"خطة هدف", pricePlan:"خطة أسعار",
    kindGoal:"لأن {the} ليس له سعر سوق يومي، فالخطة بالمبلغ والعائد والاستحقاق.", kindPct:"بالنسب فقط، لأن أسعار أصول المحفظة مختلفة.", kindPrice:"لأن {the} له سعر سوق يتغير كل يوم.",
    allPct:"كل الأرقام نسب.", curLine:"المبالغ بعملة المحفظة: {cur}",
    sec:{ entry:"منطقة الدخول والمبلغ", stop:"وقف الخسارة", sup:"منطقة الدعم", res:"منطقة المقاومة", dca:"الشراء المتدرج", tp:"أهداف البيع", money:"المبلغ والعائد", dates:"المدة والاستحقاق", notes:"ملاحظات", ruler:"الخطة على المسطرة" },
    errOne:"خطأ واحد", errMany:"{n} أخطاء", errTwo:"خطآن",
    lv:{ one:"مستوى واحد", two:"مستويان", many:"{n} مستويات" }, tg:{ one:"هدف واحد", two:"هدفان", many:"{n} أهداف" },
    noLevels:"لا توجد مستويات بعد", noTargets:"لا توجد أهداف بعد", noNotes:"لا توجد ملاحظات", total:"الإجمالي", sell:"بيع", and:"و", amountWord:"المبلغ",
    price:"السعر", pctOfCost:"النسبة من التكلفة", from:"من", to:"إلى", plannedAmount:"المبلغ المخطط للصفقة",
    mode:{ price:"سعر", pct:"%" }, modeAria:"{label}: سعر أم نسبة", unit:{ amt:"مبلغ", cnt:"عدد", pct:"نسبة" }, unitAria:"وحدة الحجم للمستوى {n}",
    sizeAmt:"المبلغ", sizeCnt:"العدد", sizeUp:"زيادة من المركز", sizeOfPlanned:"نسبة من المبلغ المخطط", sizeOfQty:"نسبة من الكمية",
    helpIsPrice:"أي سعر {p}.", helpPctOf:"{pc}% {dir} {ref}.", above:"أعلى من", below:"أقل من", refCost:"تكلفتك", refEntry:"منتصف منطقة الدخول",
    helpDcaPct:"يزيد مركز كل أصل {a}% إذا نزل السعر إلى هذه النسبة.", helpTpPct:"تبيع {a}% من كل أصل.",
    helpDcaAmt:"أي كمية نحو {u} بسعر المستوى.", helpDcaCnt:"أي مبلغ {amt} بسعر المستوى.", helpDcaOfPlanned:"من المبلغ المخطط، أي {amt} وكمية نحو {u}.", helpDcaOfQty:"من الكمية التي تملكها، أي كمية {u} بمبلغ {amt}.",
    helpTpPctQ:"أي كمية نحو {u}، والمبلغ المتوقع {amt}.", helpTpCnt:"{p}% من الكمية، والمبلغ المتوقع {amt}.",
    addDca:"+ مستوى", addTp:"+ هدف", removeLevel:"احذف المستوى {n}", removeTarget:"احذف الهدف {n}", executed:"نُفّذ",
    refPct:"التكلفة (0%)", refEntryName:"سعر الدخول", refAsset:"تكلفتك ({n})",
    eEntry:"يجب أن تكون نهاية منطقة الدخول أكبر من بدايتها.", eStopSup:"يجب أن يكون وقف الخسارة أقل من بداية الدعم.", eStopRef:"يجب أن يكون وقف الخسارة أقل من {ref}.",
    eSupOrder:"يجب أن تكون نهاية الدعم أكبر من بدايته.", eSupRef:"يجب أن يكون الدعم أقل من {ref}.", eResRef:"يجب أن تكون المقاومة أعلى من {ref}.", eResOrder:"يجب أن تكون نهاية المقاومة أكبر من بدايتها.",
    eDca:"يجب أن يكون بين وقف الخسارة و{ref}.", eTp:"يجب أن يكون الهدف أعلى من {ref}.", eTpPct:"مجموع نسب البيع {n}%، والحد 100%.", eTpUnits:"مجموع كمية البيع {n}، و{have} {q} فقط.",
    haveOwn:"ما تملكه", havePlanned:"ما ستشتريه تقريبًا", eDcaAll:"مجموع الشراء المتدرج {a} أكبر من المبلغ المخطط {b}.",
    eRate:"يجب أن يكون العائد أكبر من صفر وأقل من 100%.", eEnd:"يجب أن يكون تاريخ الاستحقاق بعد تاريخ البداية.", eEmpty:"أضف مستوى واحدًا على الأقل قبل الحفظ.",
    banner:"يوجد {n}، وفُتحت الأقسام التي فيها. صحّحها ثم احفظ.",
    risk:"المخاطرة", rr:"العائد إلى المخاطرة", avg:"متوسط التكلفة", perAsset:"من كل أصل", fromCost:"من التكلفة", afterDca:"بعد الشراء المتدرج",
    rrWarn:"العائد إلى المخاطرة أقل من 1.5: الربح المتوقع قليل مقارنة بالخسارة الممكنة.",
    refLinePct:"كل الأرقام نسبة من تكلفة كل أصل، لأن أسعار الأصول مختلفة.", refLineEntry:"محسوبة من منتصف منطقة الدخول {ref}، أي كمية نحو {q} بالمبلغ المخطط.", refLineAsset:"محسوبة من تكلفتك {ref}، وكميتك {q}.",
    gAmount:"المبلغ المخطط", gRate:"العائد السنوي المتوقع", gStart:"تاريخ البداية", gEnd:"تاريخ الاستحقاق أو الهدف", gFreq:"صرف العائد", gMat:"عند الاستحقاق", gMoveTo:"انقل إلى",
    gProfit:"الربح المتوقع حتى الاستحقاق", gReturnPct:"العائد المتوقع حتى الاستحقاق", gYears:"{n} سنة", gPays:"الدفعات", gPer:"{x} لكل دفعة", gPerPct:"{x}% لكل دفعة", gMatTitle:"الاستحقاق",
    notesLabel:"ملاحظات الخطة",
    saved:"حُفظت {scope} على {target}.",
  },
  en: {
    newTitle:"New plan", editTitle:"Edit plan", step1:"Step 1 of 2: what is the plan on?", step2:"Step 2 of 2: the plan",
    scopes:{ pf:["Existing portfolio", "Every asset in the portfolio except cash, unless the asset has its own plan."], asset:["Existing asset", "One active asset in one of your portfolios."],
      planAsset:["Planned asset", "An asset you have not bought yet, in an existing portfolio."], planPf:["Planned portfolio", "A portfolio you will create later, with its planned assets if you like."] },
    exists:"Existing", planned:"Planned", scopeGroup:"Plan type",
    portfolio:"Portfolio", asset:"Asset", pickPf:"Choose a portfolio", pickAsset:"Choose an asset", nameOf:"Name of {the}", symOf:"Symbol of {the}", curPrice:"Current price (optional)", curPriceHint:"Enter it yourself so the ruler shows distances.",
    ppName:"Portfolio name", ppType:"Type", ppCountry:"Financial Market", ppAssets:"Planned assets (optional)", ppAdd:"+ Add a planned {one}", name:"Name", symbol:"Symbol", removeX:"Remove {name}",
    hasPlan:"This already has a plan, and you will edit it.", symExists:"This symbol is already in this portfolio: {name}. It can't be planned as a new asset.", planExisting:"Make a plan for the existing asset", errPickPf:"Choose a portfolio.", errPickAsset:"Choose an asset.", errName:"Enter the name.", noPortfolios:"No portfolios yet. You can plan a new portfolio.", noAssets:"No active assets yet.",
    next:"Next", back:"Back", cancel:"Cancel", save:"Save plan",
    scopeName:{ pf:"Portfolio plan", asset:"Asset plan", planAsset:"Planned asset plan", planPf:"Planned portfolio plan" },
    allAssets:"All assets", goalPlan:"Goal plan", pricePlan:"Price plan",
    kindGoal:"Because {the} has no daily market price, the plan uses the amount, the return and the maturity.", kindPct:"Percentages only, because the portfolio's assets have different prices.", kindPrice:"Because {the} has a market price that changes every day.",
    allPct:"Every figure is a percentage.", curLine:"Amounts are in the portfolio currency: {cur}",
    sec:{ entry:"Entry zone and amount", stop:"Stop loss", sup:"Support zone", res:"Resistance zone", dca:"DCA", tp:"Take-profit targets", money:"Amount and return", dates:"Term and maturity", notes:"Notes", ruler:"The plan on the ruler" },
    errOne:"1 error", errMany:"{n} errors", errTwo:"2 errors",
    lv:{ one:"1 level", two:"2 levels", many:"{n} levels" }, tg:{ one:"1 target", two:"2 targets", many:"{n} targets" },
    noLevels:"No levels yet", noTargets:"No targets yet", noNotes:"No notes", total:"total", sell:"sell", and:"and", amountWord:"amount",
    price:"Price", pctOfCost:"Percent of cost", from:"From", to:"To", plannedAmount:"Planned amount for the trade",
    mode:{ price:"Price", pct:"%" }, modeAria:"{label}: price or percent", unit:{ amt:"Amount", cnt:"Count", pct:"Percent" }, unitAria:"Size unit for level {n}",
    sizeAmt:"Amount", sizeCnt:"Count", sizeUp:"Increase of position", sizeOfPlanned:"Percent of planned amount", sizeOfQty:"Percent of quantity",
    helpIsPrice:"That is a price of {p}.", helpPctOf:"{pc}% {dir} {ref}.", above:"above", below:"below", refCost:"your cost", refEntry:"the middle of the entry zone",
    helpDcaPct:"Adds {a}% to each asset's position if the price falls to this percentage.", helpTpPct:"Sell {a}% of each asset.",
    helpDcaAmt:"About {u} {many} at the level price.", helpDcaCnt:"An amount of {amt} at the level price.", helpDcaOfPlanned:"Of the planned amount: {amt}, about {u} {many}.", helpDcaOfQty:"Of the quantity you hold: {u} {many} for {amt}.",
    helpTpPctQ:"About {u} {many}, expected amount {amt}.", helpTpCnt:"{p}% of the quantity, expected amount {amt}.",
    addDca:"+ Level", addTp:"+ Target", removeLevel:"Remove level {n}", removeTarget:"Remove target {n}", executed:"Done",
    refPct:"the cost (0%)", refEntryName:"the entry price", refAsset:"your cost ({n})",
    eEntry:"The end of the entry zone must be greater than its start.", eStopSup:"The stop loss must be below the start of the support.", eStopRef:"The stop loss must be below {ref}.",
    eSupOrder:"The end of the support must be greater than its start.", eSupRef:"The support must be below {ref}.", eResRef:"The resistance must be above {ref}.", eResOrder:"The end of the resistance must be greater than its start.",
    eDca:"It must be between the stop loss and {ref}.", eTp:"The target must be above {ref}.", eTpPct:"Sell percentages add up to {n}%; the limit is 100%.", eTpUnits:"You sell {n} {many} in total, but {have} is only {q}.",
    haveOwn:"what you hold", havePlanned:"what you will buy", eDcaAll:"The DCA total {a} is more than the planned amount {b}.",
    eRate:"The return must be above zero and below 100%.", eEnd:"The maturity date must be after the start date.", eEmpty:"Add at least one level before saving.",
    banner:"There are {n}, and their sections were opened. Fix them, then save.",
    risk:"Risk", rr:"Reward to risk", avg:"Average cost", perAsset:"of each asset", fromCost:"from cost", afterDca:"after DCA",
    rrWarn:"Reward to risk is below 1.5: the expected gain is small compared with the possible loss.",
    refLinePct:"Every figure is a percentage of each asset's cost, because the assets have different prices.", refLineEntry:"Calculated from the middle of the entry zone {ref}: about {q} {many} for the planned amount.", refLineAsset:"Calculated from your cost {ref}; you hold {q} {many}.",
    gAmount:"Planned amount", gRate:"Expected yearly return", gStart:"Start date", gEnd:"Maturity or goal date", gFreq:"Return paid", gMat:"At maturity", gMoveTo:"Move to",
    gProfit:"Expected profit to maturity", gReturnPct:"Expected return to maturity", gYears:"{n} years", gPays:"Payments", gPer:"{x} per payment", gPerPct:"{x}% per payment", gMatTitle:"Maturity",
    notesLabel:"Plan notes",
    saved:"{scope} saved for {target}.",
  },
};
const tpR4 = (x) => Math.round(x * 10000) / 10000;
const tpS = (x) => (x == null || !Number.isFinite(x) ? "" : String(tpR4(x)));
const TP_LEVEL_KEYS = [["stop", "stopLoss", -1], ["supLo", "supportTo", -1], ["supHi", "supportFrom", -1], ["resLo", "resistanceFrom", 1], ["resHi", "resistanceTo", 1]];

// A stored plan → the window's values (prices, or signed % for a % plan).
function tpPlanToForm(plan, form, ctx) {
  const P = plan || {};
  if (form === "target") {
    return { amount:tpFilled(P.plannedAmount) ? String(P.plannedAmount) : (ctx.defaultAmount != null ? tpS(ctx.defaultAmount) : ""),
      rate:tpFilled(P.yearlyReturn) ? String(P.yearlyReturn) : "", rm:P.yearlyReturnMode === "amount" ? "amt" : "pct", start:P.startDate || "", end:P.endDate || "", freq:P.frequency || "quarterly",
      mat:P.atMaturity || "renew", moveTo:P.moveToPortfolioId || "", notes:P.notes || "" };
  }
  const pct = form === "pct";
  const L = tpReadLevels(P, pct ? 0 : ctx.ref, pct);
  const v = { stop:tpS(L.stop), supLo:tpS(L.supLo), supHi:tpS(L.supHi), resLo:tpS(L.resLo), resHi:tpS(L.resHi), m:{}, pt:{}, notes:P.notes || "" };
  // an old plan with one side of a zone filled keeps the other side empty
  const both = (a, b) => tpFilled(P[a]?.value) && tpFilled(P[b]?.value);
  if (!both("supportFrom", "supportTo")) v.supHi = "";
  if (!both("resistanceFrom", "resistanceTo")) v.resHi = "";
  const one = (a, b) => (tpFilled(P[a]?.value) ? P[a] : P[b]);
  const bs = both("supportFrom", "supportTo"), br = both("resistanceFrom", "resistanceTo");
  const byKey = { stop:[P.stopLoss, -1], supLo:[bs ? P.supportTo : one("supportTo", "supportFrom"), -1], supHi:[bs ? P.supportFrom : null, -1],
    resLo:[br ? P.resistanceFrom : one("resistanceFrom", "resistanceTo"), 1], resHi:[br ? P.resistanceTo : null, 1] };
  if (pct) {
    // a portfolio plan: each level is typed as a % or as money from each asset's cost, in the level's
    // direction; the form also keeps its signed % (money through the example asset's cost, c0)
    Object.entries(byKey).forEach(([k, [e, dir]]) => {
      if (!e || !tpFilled(e.value)) return;
      const t = tpNum(e.value);
      if (e.mode === "amount") { v.m[k] = "amt"; v.pt[k] = String(e.value); v[k] = ctx.c0 && t != null ? tpS((dir * t * 100) / ctx.c0) : ""; }
      else if (e.mode === "percentage" && t != null) { v.m[k] = "pct"; v.pt[k] = tpS(t); v[k] = tpS(dir * t); }
      else { v.m[k] = "pct"; v.pt[k] = tpNum(v[k]) == null ? "" : tpS(dir * tpNum(v[k])); }
    });
  }
  if (!pct) {
    // the levels typed as % keep showing as %
    Object.entries(byKey).forEach(([k, [e, dir]]) => {
      if (e && (e.input === "pct" || e.mode === "percentage") && tpFilled(e.value)) {
        v.m[k] = "pct";
        const price = tpNum(v[k]);
        v.pt[k] = e.input === "pct" && tpFilled(e.pct) ? String(e.pct) : e.mode === "percentage" ? String(e.value) : (price != null && ctx.ref > 0 ? tpS((dir * (price - ctx.ref) / ctx.ref) * 100) : "");
      }
    });
  }
  const rowOf = (d, defU, dir) => {
    const r = d.row || {};
    const out = { p:tpS(d.p), a:tpFilled(r.allocation) ? String(r.allocation) : "", u:pct ? (r.sizeUnit === "amount" ? "amt" : "pct") : (TP_UNIT_IN[r.sizeUnit] || defU), executed:Boolean(r.executed), notes:r.notes || "" };
    if (pct) {
      const t = tpNum(r.value);
      if (r.mode === "amount") { out.pm = "amt"; out.pt = String(r.value); out.p = ctx.c0 && t != null ? tpS((dir * t * 100) / ctx.c0) : ""; }
      else { out.pm = "pct"; out.pt = d.p == null ? "" : tpS(dir * d.p); }
    }
    if (!pct && (r.input === "pct" || r.mode === "percentage")) {
      out.pm = "pct";
      out.pt = r.input === "pct" && tpFilled(r.pct) ? String(r.pct) : r.mode === "percentage" ? String(r.value) : (d.p != null && ctx.ref > 0 ? tpS((dir * (d.p - ctx.ref) / ctx.ref) * 100) : "");
    }
    return out;
  };
  v.dca = L.dca.map((d) => rowOf(d, "amt", -1));
  v.tp = L.tp.map((d) => rowOf(d, "pct", 1));
  return v;
}
// The window's values → a stored plan.
function tpFormToPlan(v, form, opts = {}) {
  const keepPct = Boolean(opts.keepPct); // an existing asset: % of its cost, as stored before CR-31
  if (form === "target") {
    return { kind:"goal", plannedAmount:v.amount || "", yearlyReturn:v.rate || "", yearlyReturnMode:v.rm === "amt" ? "amount" : "percent", startDate:v.start || "", endDate:v.end || "", frequency:v.freq || "quarterly",
      atMaturity:v.mat || "renew", moveToPortfolioId:v.mat === "moveToPortfolio" ? (v.moveTo || "") : "", notes:v.notes || "", updatedAt:new Date().toISOString() };
  }
  const pct = form === "pct";
  const plan = { kind:"price", notes:v.notes || "", updatedAt:new Date().toISOString() };
  TP_LEVEL_KEYS.forEach(([k, stored, dir]) => {
    const n = tpNum(v[k]);
    if (pct) {
      const amt = (v.m || {})[k] === "amt", t = tpNum((v.pt || {})[k]);
      const val = t != null ? t : (n != null && !amt ? dir * n : null);
      plan[stored] = val == null ? { mode:"percentage", value:"" } : { mode:amt ? "amount" : "percentage", value:String(tpR4(val)) };
      return;
    }
    if (n == null) { plan[stored] = { mode:"fixed", value:"" }; return; }
    const typedPct = (v.m || {})[k] === "pct";
    const pcVal = tpNum((v.pt || {})[k]);
    if (pct) plan[stored] = { mode:"percentage", value:String(tpR4(dir * n)) };
    else if (typedPct && keepPct && pcVal != null) plan[stored] = { mode:"percentage", value:String(tpR4(pcVal)) };
    else plan[stored] = { mode:"fixed", value:String(tpR4(n)), ...(typedPct ? { input:"pct", pct:String((v.pt || {})[k] ?? "") } : {}) };
  });
  const rows = (list, dir, kind) => (list || []).filter((r) => tpNum(r.p) != null || (pct && tpNum(r.pt) != null)).map((r) => {
    const n = tpNum(r.p);
    const unit = pct ? (r.u === "amt" ? "amount" : "percent") : (TP_UNIT_OUT[r.u] || (kind === "dca" ? "amount" : "percent"));
    const pcRow = tpNum(r.pt);
    const base = pct ? { mode:r.pm === "amt" ? "amount" : "percentage", value:String(tpR4(pcRow != null ? pcRow : dir * n)), sizeUnit:unit }
      : (r.pm === "pct" && keepPct && pcRow != null) ? { mode:"percentage", value:String(tpR4(pcRow)), sizeUnit:unit }
      : { mode:"fixed", value:String(tpR4(n)), sizeUnit:unit, ...(r.pm === "pct" ? { input:"pct", pct:String(r.pt ?? "") } : {}) };
    return { ...base, allocation:r.a || "", shares:"", executed:Boolean(r.executed), notes:r.notes || "" };
  });
  plan.dcaLevels = rows(v.dca, -1, "dca");
  plan.takeProfitTargets = rows(v.tp, 1, "tp");
  return plan;
}

// CR-31 model C: the texts of the step window, the payment path and the level lines.
const TP_STEP_TX = {
  ar: {
    steps:["النطاق", "الحماية", "الشراء", "البيع", "المراجعة"], nav:"خطوات الخطة", stepAria:"الخطوة {n}: {t}", stepAriaErr:"الخطوة {n}: {t}، فيها {e}",
    qScope:"على ماذا الخطة؟", qProt:"الحماية: إلى أي حد تتحمل النزول؟", qBuy:"الشراء المتدرج: هل تشتري أكثر إذا نزل السعر؟", qSell:"البيع: أين تأخذ ربحك؟", qReview:"راجع خطتك",
    scopeNote:"في الخطوات التالية، تختار لكل مستوى نسبة % أو مبلغًا. في خطة الأصل المبلغ سعر ثابت، وفي خطة المحفظة مسافة بالمال من تكلفة كل أصل، فالسهم الذي تكلفته 100 مع «5 تحت التكلفة» يقف عند 95.",
    prev:"السابق", next:"التالي", addDca:"+ مستوى شراء", addTp:"+ هدف بيع", prevTo:"السابق: {t}", nextTo:"التالي: {t}", save:"حفظ الخطة", cancel:"إلغاء", arrowBack:"→", arrowNext:"←",
    mPrice:"سعر", mAmt:"مبلغ", modeAria:"{name}: نسبة أم {w}", sizeAria:"{name}: وحدة الحجم", size:"الحجم", sell:"تبيع",
    below:"تحت", above:"فوق", belowCost:"تحت التكلفة", aboveCost:"فوق التكلفة", belowEntry:"تحت سعر الدخول", aboveEntry:"فوق سعر الدخول",
    stop:"وقف الخسارة", sup:"منطقة الدعم", res:"منطقة المقاومة", entry:"منطقة الدخول", amount:"المبلغ المخطط", buyN:"شراء {n}", tpN:"هدف {n}", tpHead:"أهداف البيع",
    from:"من", to:"إلى", typeNum:"اكتب رقمًا", typeBoth:"اكتب الحدين", typeSize:"اكتب الحجم",
    mZonePrice:"أي من {a} إلى {b}", mZonePct:"أي من {a}% إلى {b}% {dir} {ref}", mPfEx:"لكل أصل من تكلفته. مثال: {ex}", mPfZoneEx:"على {name}: {a} – {b}",
    mPfPct:"{v}% {dir} تكلفة كل أصل", mPfAmt:"{v} {dir} تكلفة كل أصل", mPfZonePct:"من {a}% إلى {b}% {dir} تكلفة كل أصل", mPfZoneAmt:"من {a} إلى {b} {dir} تكلفة كل أصل",
    pfDcaPct:"تزيد {a}% على كمية كل أصل", pfDcaAmt:"تشتري بمبلغ {a} لكل أصل", pfTpPct:"تبيع {a}% من كل أصل", pfTpAmt:"تبيع بمبلغ {a} من كل أصل",
    warnZero:"{names}: السعر سيصبح صفرًا أو أقل. صغّر المبلغ أو استخدم النسبة.", and:" و",
    rulerEx:"المسطرة مرسومة على مثال {name} (تكلفته {c})، وكل أصل بتكلفته.", rulerNoEx:"المستويات بالمبلغ لا تظهر على المسطرة، لأن المحفظة ليس فيها أصل بتكلفة بعد.",
    banner:"يوجد {n}، ومكانها مُعلَّم بالأحمر. صحّحها ثم احفظ.", bannerOne:"يوجد خطأ واحد، ومكانه مُعلَّم بالأحمر. صحّحه ثم احفظ.", rrWarn:"أقل من 1.5: الربح قليل مقارنة بالمخاطرة. تنبيه فقط، ويمكنك الحفظ.",
    notes:"ملاحظات لنفسك (اختياري)", sumAria:"ملخص الخطة", exSome:"{a} من {b} نُفّذ: {names}", exNone:"لم يُنفّذ أي مستوى من {b}",
    // the goal plan
    gIntro:"هذا الأصل ليس له سعر يومي، فلا يوجد وقف خسارة ولا دعم ولا مقاومة. تكتب المبلغ والعائد والمدة، ويُحسب الربح تلقائيًا.",
    gIntroPf:"أصول هذه المحفظة ليس لها سعر يومي، فلا يوجد وقف خسارة ولا دعم ولا مقاومة. تكتب المبلغ والعائد والمدة، ويُحسب الربح تلقائيًا.",
    gIntroPp:"ستضم هذه المحفظة أصولًا ليس لها سعر يومي، فلا يوجد وقف خسارة ولا دعم ولا مقاومة. تكتب المبلغ والعائد والمدة، ويُحسب الربح تلقائيًا.",
    hold:"معك {q} {many} بتكلفة {c}", monthW:(n) => tpArNoun(n, "شهر", "أشهر"), rrWarnV:"أقل من 1.5: الربح قليل مقارنة بالمخاطرة.", afterStart:"بعد {d} من البداية",
    durM1:"شهر واحد", durM:"{n} {w}", dur1:"سنة واحدة", dur2:"سنتين", durY:"{n} سنوات", durYMany:"{n} سنة",
    gAmtNeed:"اكتب مبلغ أكبر من صفر.", eEntryBoth:"اكتب بداية منطقة الدخول ونهايتها.", eAmtNeed:"اكتب المبلغ المخطط، أكبر من صفر.", eCurPos:"السعر الحالي يجب أن يكون أكبر من صفر، أو اتركه فارغًا.",
    exAsset:"أصل مثال", onEx:"على أصل مثال", rulerPp:"المحفظة ما زالت فارغة، فالمسطرة على أصل مثال تكلفته 100، وكل أصل سيُحسب من تكلفته عند شرائه.",
    scEntry:"منطقة الدخول", scAmt:"المبلغ", scQty:"نحو {n}", scCur:"السعر الحالي", scNotBought:"لم تشترِه بعد", scCcy:"العملة", scAssets:"الأصول المخططة", scNoAssets:"لا توجد أصول بعد",
    pfAmtFrom:"محسوب من مجموع تكلفة الأصول النشطة: {a}. يمكنك تغييره.", pfAmtChanged:"مجموع تكلفة الأصول النشطة {a}، وقد غيّرته.", pfAmtReset:"أرجِعه إلى التكلفة",
    ppAmtEmpty:"المحفظة ما زالت فارغة، فاكتب المبلغ الذي تنوي وضعه فيها.", pfAmtCost:"مجموع تكلفة الأصول النشطة",
    gPath:"مسار الدفعات", gToday:"اليوم", gStart:"البداية", gEnd:"الاستحقاق", gGot:"وصلت", gNotYet:"لم تصل", gExpected:"دفعة متوقعة", gNotStarted:"لم تبدأ بعد", gNext:"الدفعة القادمة {d} · {a}", gNotOk:"يظهر المسار عندما تكتمل الخانات.",
    gPayAria:"الدفعة {n}، {d}، {s}", gGotAria:"وصلت {n} من {t}",
    gRetSeg:"العائد: نسبة أم مبلغ", gRetPct:"أي {p}% في السنة", gRetAmt:"أي {a} في السنة", gYear:"في السنة",
    eAmt:"اكتب مبلغًا أكبر من صفر.", eRetAmt:"اكتب عائدًا أكبر من صفر.", eRetBig:"العائد أكبر من المبلغ المخطط نفسه.",
    gFreq:"كل كم يُصرف العائد", gMat:"ما يحدث عند الاستحقاق", gSumAria:"ملخص خطة الهدف", gProfitNote:"{a} × {r}% × {m} {mw} ÷ 12", gPerPay:"{a} لكل دفعة",
    freq:{ monthly:"كل شهر", quarterly:"كل 3 أشهر", semiannual:"كل 6 أشهر", annual:"كل سنة", atMaturity:"عند الاستحقاق" },
  },
  en: {
    steps:["Scope", "Protection", "Buying", "Selling", "Review"], nav:"Plan steps", stepAria:"Step {n}: {t}", stepAriaErr:"Step {n}: {t}, {e}",
    qScope:"What is the plan for?", qProt:"Protection: how far down can you take it?", qBuy:"Staged buying: buy more if it falls?", qSell:"Selling: where will you take profit?", qReview:"Review your plan",
    scopeNote:"In the next steps, each level can be a percent % or an amount. In an asset plan the amount is a fixed price; in a portfolio plan it is a money distance from each asset's cost, so a stock costing 100 with \"5 below cost\" stops at 95.",
    prev:"Back", next:"Next", addDca:"+ Buy level", addTp:"+ Sell target", prevTo:"Back: {t}", nextTo:"Next: {t}", save:"Save plan", cancel:"Cancel", arrowBack:"←", arrowNext:"→",
    mPrice:"Price", mAmt:"Amount", modeAria:"{name}: percent or {w}", sizeAria:"{name}: size unit", size:"Size", sell:"Sell",
    below:"below", above:"above", belowCost:"below cost", aboveCost:"above cost", belowEntry:"below the entry price", aboveEntry:"above the entry price",
    stop:"Stop loss", sup:"Support zone", res:"Resistance zone", entry:"Entry zone", amount:"Planned amount", buyN:"Buy {n}", tpN:"Target {n}", tpHead:"Sell targets",
    from:"From", to:"to", typeNum:"Enter a number", typeBoth:"Enter both ends", typeSize:"Enter a size",
    mZonePrice:"From {a} to {b}", mZonePct:"From {a}% to {b}% {dir} {ref}", mPfEx:"For each asset from its cost. Example: {ex}", mPfZoneEx:"On {name}: {a} – {b}",
    mPfPct:"{v}% {dir} each asset's cost", mPfAmt:"{v} {dir} each asset's cost", mPfZonePct:"From {a}% to {b}% {dir} each asset's cost", mPfZoneAmt:"From {a} to {b} {dir} each asset's cost",
    pfDcaPct:"Add {a}% to each asset's quantity", pfDcaAmt:"Buy for {a} per asset", pfTpPct:"Sell {a}% of each asset", pfTpAmt:"Sell for {a} of each asset",
    warnZero:"{names}: the price would be zero or less. Use a smaller amount or a percent.", and:" and ",
    rulerEx:"The ruler is drawn for {name} (cost {c}); each asset uses its own cost.", rulerNoEx:"Amount levels aren't on the ruler, because the portfolio has no asset with a cost yet.",
    banner:"There are {n}, marked in red. Fix them, then save.", bannerOne:"There is 1 error, marked in red. Fix it, then save.", rrWarn:"below 1.5: the profit is small next to the risk. Just a warning; you can still save.",
    notes:"Notes to yourself (optional)", sumAria:"Plan summary", exSome:"{a} of {b} done: {names}", exNone:"0 of {b} done",
    gIntro:"This asset has no daily price, so there is no stop loss, support or resistance. Enter the amount, return and dates; the profit is worked out for you.",
    gIntroPf:"This portfolio's assets have no daily price, so there is no stop loss, support or resistance. Enter the amount, return and dates; the profit is worked out for you.",
    gIntroPp:"This portfolio will hold assets with no daily price, so there is no stop loss, support or resistance. Enter the amount, return and dates; the profit is worked out for you.",
    hold:"you hold {q} {many} at a cost of {c}", monthW:(n) => (n === 1 ? "month" : "months"), rrWarnV:"below 1.5: the profit is small next to the risk.", afterStart:"{d} after the start",
    durM1:"1 month", durM:"{n} {w}", dur1:"1 year", dur2:"2 years", durY:"{n} years", durYMany:"{n} years",
    gAmtNeed:"Enter an amount above zero.", eEntryBoth:"Enter the start and end of the entry zone.", eAmtNeed:"Enter the planned amount, above zero.", eCurPos:"The current price must be above zero, or leave it empty.",
    exAsset:"Example asset", onEx:"on an example asset", rulerPp:"The portfolio is still empty, so the ruler uses an example asset costing 100. Each asset is measured from its own cost once you buy it.",
    scEntry:"Entry zone", scAmt:"Amount", scQty:"about {n}", scCur:"Current price", scNotBought:"not bought yet", scCcy:"Currency", scAssets:"Planned assets", scNoAssets:"no assets yet",
    pfAmtFrom:"From the total cost of the active assets: {a}. You can change it.", pfAmtChanged:"The active assets cost {a} in total, and you changed it.", pfAmtReset:"Reset to cost",
    ppAmtEmpty:"The portfolio is still empty, so enter the amount you plan to put in.", pfAmtCost:"Total cost of the active assets",
    gPath:"Payout timeline", gToday:"Today", gStart:"Start", gEnd:"Maturity", gGot:"Received", gNotYet:"Not yet", gExpected:"Expected payout", gNotStarted:"Not started yet", gNext:"Next payout {d} · {a}", gNotOk:"The timeline shows once the fields are complete.",
    gPayAria:"Payout {n}, {d}, {s}", gGotAria:"Received {n} of {t}",
    gRetSeg:"Return: percent or amount", gRetPct:"That is {p}% a year", gRetAmt:"That is {a} a year", gYear:"a year",
    eAmt:"Enter an amount above zero.", eRetAmt:"Enter a yearly return above zero.", eRetBig:"The return is larger than the planned amount itself.",
    gFreq:"How often the return is paid", gMat:"What happens at maturity", gSumAria:"Target plan summary", gProfitNote:"{a} × {r}% × {m} months ÷ 12", gPerPay:"{a} per payout",
    freq:{ monthly:"Monthly", quarterly:"Every 3 months", semiannual:"Every 6 months", annual:"Yearly", atMaturity:"At maturity" },
  },
};
// A plan's date (text or Date) in the chosen format, "—" when there is none.
const tpDateTxt = (d) => {
  const x = d instanceof Date ? d : new Date(d || "");
  return Number.isFinite(x.getTime()) ? formatDate(x.toISOString()) : "—";
};
const tpIsWords = (v) => typeof v === "string" && /[\u0600-\u06FFA-Za-z]/.test(v);
// "4 years after the start" under a goal plan's maturity (the design)
const tpAfterStart = (S, months) => {
  const m = Math.round(months || 0);
  if (!(m > 0)) return "";
  const d = m % 12 ? fillMessage(m === 1 ? S.durM1 : S.durM, { n:m, w:S.monthW(m) }) : m === 12 ? S.dur1 : m === 24 ? S.dur2 : fillMessage(m / 12 <= 10 ? S.durY : S.durYMany, { n:m / 12 });
  return fillMessage(S.afterStart, { d });
};
const TP_FREQ_MONTHS = { monthly:1, quarterly:3, semiannual:6, annual:12, atMaturity:0 };
// A goal plan's yearly return as a % (it can be typed as a yearly amount; old plans are a %).
const tpGoalRatePct = (P) => {
  const r = tpNum(P?.yearlyReturn);
  if (r == null) return null;
  if (P?.yearlyReturnMode === "amount") { const a = tpNum(P?.plannedAmount); return a > 0 ? (r / a) * 100 : null; }
  return r;
};
// A goal plan's payouts: the count (as approved: years × payouts a year, at least 1) and their dates,
// every N calendar months from the start; the last one is the maturity date.
function tpGoalSchedule(start, end, freq) {
  const a = new Date(start || ""), b = new Date(end || "");
  const yrs = tpYears(start, end);
  if (yrs == null) return null;
  const per = TP_FREQ_PER_YEAR[freq] ?? 4;
  const cnt = per ? Math.max(1, Math.round(yrs * per)) : 1;
  const stepM = TP_FREQ_MONTHS[freq] ?? 3;
  const dates = [];
  for (let i = 1; i <= cnt; i++) {
    const d = i === cnt || !stepM ? b : new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + i * stepM, a.getUTCDate()));
    dates.push(d > b ? b : d);
  }
  return { a, b, yrs, cnt, dates, months:Math.round(yrs * 12 * 10) / 10 };
}
// The payment path of a goal plan (the goal plan's ruler).
function GoalPath({ sched, profit, isRTL, money, planned }) {
  const S = TP_STEP_TX[isRTL ? "ar" : "en"];
  const now = new Date();
  const ok = Boolean(sched);
  const span = ok ? sched.b - sched.a : 1;
  const pos = (d) => `${Math.max(0, Math.min(100, ((d - sched.a) / span) * 100)).toFixed(2)}%`;
  // a planned portfolio is not made yet, so no payout has been received
  const gotOn = (d) => !planned && d <= now;
  const got = ok ? sched.dates.filter(gotOn).length : 0;
  const nextD = ok ? sched.dates.find((d) => d > now) : null;
  const per = ok && profit != null ? profit / sched.cnt : null;
  const shift = isRTL ? "translateX(50%)" : "translateX(-50%)";
  return (
    <div style={{ border:`1px solid ${T.border}`, borderRadius:"14px", background:T.bgCard, padding:"14px 16px 12px" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", gap:"8px", flexWrap:"wrap" }}>
        <div style={{ fontSize:"13px", fontWeight:700 }}>{S.gPath}</div>
        {nextD && <div style={{ fontSize:"12px", color:T.textInk2 }}>{fillMessage(S.gNext, { d:tpDateTxt(nextD), a:per == null ? "—" : tpIso(money(per)) })}</div>}
      </div>
      {ok ? (
        <>
          <div role="img" aria-label={planned ? `${S.gPath} · ${tpPays(isRTL, sched.cnt)}` : fillMessage(S.gGotAria, { n:got, t:sched.cnt })} style={{ position:"relative", height:"54px", margin:"24px 10px 0" }}>
            <div style={{ position:"absolute", insetInline:0, top:"22px", height:"6px", borderRadius:"6px", background:T.border }}/>
            {!planned && <div style={{ position:"absolute", insetInlineStart:0, top:"22px", height:"6px", borderRadius:"6px", width:pos(now), background:T.positive }}/>}
            {sched.dates.map((d, i) => {
              const isGot = gotOn(d);
              return <span key={i} role="img" aria-label={fillMessage(S.gPayAria, { n:i + 1, d:tpDateTxt(d), s:planned ? S.gExpected : isGot ? S.gGot : S.gNotYet })}
                style={{ position:"absolute", insetInlineStart:pos(d), top:"25px", width:"14px", height:"14px", borderRadius:"50%", boxSizing:"border-box", transform:`${shift} translateY(-50%)`,
                  background:isGot ? T.positive : T.bgCard, border:`2.5px solid ${isGot ? T.positive : T.borderStrong}` }}/>;
            })}
            {now > sched.a && now < sched.b && (
              <>
                <div style={{ position:"absolute", insetInlineStart:pos(now), top:"4px", bottom:"6px", borderInlineStart:`2.5px solid ${T.textPrimary}` }}/>
                <div style={{ position:"absolute", insetInlineStart:pos(now), top:"-12px", transform:shift, background:T.textPrimary, color:T.bgCard, fontSize:"10px", fontWeight:700, padding:"1px 6px", borderRadius:"5px", whiteSpace:"nowrap" }}>{S.gToday}</div>
              </>
            )}
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", flexWrap:"wrap", gap:"2px 14px", fontSize:"11px", color:T.textSecondary }}>
            <span>{S.gStart} <b style={{ color:T.textInk2, fontWeight:600 }}>{tpDateTxt(sched.a)}</b></span>
            <span>{S.gEnd} <b style={{ color:T.textInk2, fontWeight:600 }}>{tpDateTxt(sched.b)}</b></span>
          </div>
          <div style={{ display:"flex", gap:"14px", marginTop:"6px", fontSize:"11px", color:T.textSecondary }}>
            {!planned && <span style={{ display:"inline-flex", alignItems:"center", gap:"4px" }}><span style={{ width:"12px", height:"12px", borderRadius:"50%", background:T.positive }}/>{S.gGot}</span>}
            <span style={{ display:"inline-flex", alignItems:"center", gap:"4px" }}><span style={{ width:"12px", height:"12px", borderRadius:"50%", boxSizing:"border-box", border:`2.5px solid ${T.borderStrong}` }}/>{planned ? S.gExpected : S.gNotYet}</span>
          </div>
        </>
      ) : <div style={{ fontSize:"12px", color:T.textSecondary, marginTop:"8px" }}>{S.gNotOk}</div>}
    </div>
  );
}

function TradingPlanEditor({ request, onClose, onSaved }) {
  const { db, addItem, patchItem, hardDeleteItem, isRTL, font, selectedCountry } = useApp();
  const X = TP_FORM_TX[isRTL ? "ar" : "en"];
  const XC = tpTx(isRTL);
  const G = TP_GOAL_TX[isRTL ? "ar" : "en"];
  const S = TP_STEP_TX[isRTL ? "ar" : "en"];
  const TM = tpTerms(isRTL);
  const maskText = useMaskText();
  const isPhone = useIsMobile(760);
  const editing = request?.mode === "edit";
  const portfolios = visible(db?.portfolios || []);
  const allInvestments = visible(db?.investments || []).filter((inv) => !isCashInvestment(inv));
  const pickableAssets = allInvestments.filter((inv) => isActiveInvestment(inv) || (editing && request.scope === "asset" && inv.id === request.id));
  const settings = db?.settings || {};
  const countries = (settings.countries || []).length ? settings.countries : [selectedCountry?.name].filter(Boolean);
  const types = (settings.portfolioTypes || []).length ? settings.portfolioTypes : ["Stocks"];
  const countryCurrency = (c) => settings.countryBaseCurrencies?.[c] || settings.baseCurrency || "USD";

  // ── step 1 state, filled from the item when editing ──
  const init = useMemo(() => {
    const s = { scope:request?.scope || "pf", pfId:"", assetId:"", paPf:"", paName:"", paSym:"", paCur:"", paLo:"", paHi:"", paAmt:"", ppName:"", ppType:types[0] || "", ppCountry:selectedCountry?.name || countries[0] || "", ppAssets:[] };
    if (!editing) { s.pfId = portfolios[0]?.id || ""; s.paPf = portfolios[0]?.id || ""; s.assetId = pickableAssets[0]?.id || ""; return s; }
    if (request.scope === "pf") s.pfId = request.id;
    if (request.scope === "asset") s.assetId = request.id;
    if (request.scope === "planAsset") {
      const a = (db?.plannedAssets || []).find((x) => x.id === request.id) || {};
      Object.assign(s, { paPf:a.portfolioId || "", paName:a.name || "", paSym:a.symbol || "", paCur:tpFilled(a.currentPrice) ? String(a.currentPrice) : "", paLo:tpFilled(a.entryFrom) ? String(a.entryFrom) : "", paHi:tpFilled(a.entryTo) ? String(a.entryTo) : "", paAmt:tpFilled(a.plannedAmount) ? String(a.plannedAmount) : "" });
    }
    if (request.scope === "planPf") {
      const pp = (db?.plannedPortfolios || []).find((x) => x.id === request.id) || {};
      Object.assign(s, { ppName:pp.name || "", ppType:pp.type || types[0] || "", ppCountry:pp.country || countries[0] || "",
        ppAssets:visible(db?.plannedAssets || []).filter((a) => a.plannedPortfolioId === pp.id).map((a) => ({ id:a.id, n:a.name || "", s:a.symbol || "" })) });
    }
    return s;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [s1, setS1] = useState(init);
  const [step, setStep] = useState(editing ? 2 : 1);
  const [s1Err, setS1Err] = useState({});
  const [tried, setTried] = useState(false);
  const [v, setV] = useState(null);
  const [vKey, setVKey] = useState("");
  const rootRef = useRef(null);
  const set1 = (patch) => { setS1((prev) => ({ ...prev, ...patch })); setS1Err({}); };

  // ── what the chosen scope is ──
  const pfOf = (id) => portfolios.find((p) => p.id === id);
  const k = useMemo(() => {
    const sc = s1.scope;
    if (sc === "pf") {
      const pf = pfOf(s1.pfId);
      const plan = pf?.tradingPlan;
      const form = tpIsGoalPlan(plan) ? "target" : (tpHasLevels(plan) ? "pct" : (planKindForType(pf?.type) === "price" ? "pct" : "target"));
      // the assets a portfolio plan is shown on (example prices, the zero-price warning): its active
      // assets with a cost, those without their own plan first
      const own = allInvestments.filter((inv) => inv.portfolioId === pf?.id && isActiveInvestment(inv) && Number(inv.purchasePrice) > 0);
      const free = own.filter((inv) => !hasActiveTradingPlan(inv.tradingPlan));
      const ex = (free.length ? free : own).map((inv) => ({ id:inv.id, name:inv.symbol || inv.name || "—", cost:Number(inv.purchasePrice), qty:Number(inv.quantity) || 0 }));
      // a goal plan's planned amount starts at the cost of the portfolio's active assets, cash left out (CR-26)
      const defAmt = allInvestments.filter((inv) => inv.portfolioId === pf?.id && isActiveInvestment(inv) && !isCashInvestment(inv)).reduce((s, inv) => s + (costBasis(inv) || 0), 0);
      return { form, noAmount:true, defAmt:defAmt > 0 ? defAmt : null, type:pf?.type, cur:pf?.currency || "USD", pf, plan, targetName:pf?.name || "—", ex };
    }
    if (sc === "planPf") {
      const pp = editing ? (db?.plannedPortfolios || []).find((x) => x.id === request.id) : null;
      const plan = pp?.tradingPlan;
      const form = tpIsGoalPlan(plan) ? "target" : (tpHasLevels(plan) ? "pct" : (planKindForType(s1.ppType) === "price" ? "pct" : "target"));
      return { form, noAmount:true, defAmt:null, type:s1.ppType, cur:countryCurrency(s1.ppCountry), plan, targetName:s1.ppName || "—", ex:[] };
    }
    if (sc === "asset") {
      const asset = allInvestments.find((x) => x.id === s1.assetId);
      const pf = pfOf(asset?.portfolioId);
      const plan = asset?.tradingPlan;
      const form = tpIsGoalPlan(plan) ? "target" : (tpHasLevels(plan) ? "price" : (planKindForType(pf?.type) === "price" ? "price" : "target"));
      return { form, asset, type:pf?.type, cur:portfolioCurrency(db, asset?.portfolioId), pf, plan, targetName:asset?.name || "—", ex:[] };
    }
    const pf = pfOf(s1.paPf);
    const pa = editing ? (db?.plannedAssets || []).find((x) => x.id === request.id) : null;
    const plan = pa?.tradingPlan;
    const form = tpIsGoalPlan(plan) ? "target" : (planKindForType(pf?.type) === "price" ? "price" : "target");
    return { form, entry:form === "price", plannedAsset:true, type:pf?.type, cur:pf?.currency || "USD", pf, plan, pa, targetName:s1.paName || "—", ex:[] };
  }, [s1, db]); // eslint-disable-line react-hooks/exhaustive-deps
  const isPct = k.form === "pct", isPrice = k.form === "price", isTarget = k.form === "target";
  const key = [s1.scope, s1.pfId, s1.assetId, s1.paPf, s1.ppType, k.form].join("|");
  const exA = k.ex?.length ? k.ex : (s1.scope === "planPf" && isPct ? [{ name:S.exAsset, cost:100, qty:0 }] : []);
  const c0 = exA[0]?.cost || null; // the example asset's cost: a money level of a portfolio plan as a % on the ruler

  // the values: loaded once per scope / target
  const startValues = () => {
    let ref = null, defaultAmount = null;
    if (s1.scope === "asset" && k.asset) { ref = Number(k.asset.purchasePrice) || 0; defaultAmount = costBasis(k.asset); }
    if (k.plannedAsset) ref = entryMid(k.pa?.entryFrom, k.pa?.entryTo) || 0;
    const vals = tpPlanToForm(k.plan, k.form, { ref, c0, defaultAmount:k.noAmount ? (k.form === "target" ? k.defAmt : null) : (k.plannedAsset ? tpNum(k.pa?.plannedAmount) : defaultAmount) });
    if (k.plannedAsset) Object.assign(vals, { entryLo:tpFilled(k.pa?.entryFrom) ? String(k.pa.entryFrom) : "", entryHi:tpFilled(k.pa?.entryTo) ? String(k.pa.entryTo) : "", amount:tpFilled(k.pa?.plannedAmount) ? String(k.pa.plannedAmount) : (vals.amount || "") });
    return vals;
  };
  useEffect(() => {
    if (step >= 2 && vKey !== key) { setV(startValues()); setVKey(key); setTried(false); }
  }, [step, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const vals0 = v && vKey === key ? v : (step >= 2 ? startValues() : {});
  // a planned asset with a price plan: the entry zone and the amount are typed in step 1
  const paSwap = tpNum(s1.paLo) != null && tpNum(s1.paHi) != null && tpNum(s1.paLo) > tpNum(s1.paHi);
  const vals = k.plannedAsset && k.entry ? { ...vals0, entryLo:paSwap ? s1.paHi : s1.paLo, entryHi:paSwap ? s1.paLo : s1.paHi, amount:s1.paAmt } : vals0;
  const setVals = (patch) => setV({ ...vals, ...patch });
  // a new step starts at the top of the window
  useEffect(() => { const box = rootRef.current?.parentElement; if (box?.scrollTo) box.scrollTo({ top:0 }); }, [step]);

  // ── step 1 checks ──
  const check1 = () => {
    const e = {};
    if (s1.scope === "pf" && !s1.pfId) e.pf = X.errPickPf;
    if (s1.scope === "asset" && !s1.assetId) e.asset = X.errPickAsset;
    if (s1.scope === "planAsset") {
      if (!s1.paPf) e.paPf = X.errPickPf;
      if (!s1.paName.trim()) e.paName = X.errName;
      const sym = s1.paSym.trim().toLowerCase();
      const owned = sym && s1.paPf ? allInvestments.find((inv) => inv.portfolioId === s1.paPf && String(inv.symbol || "").trim().toLowerCase() === sym) : null;
      if (owned) { e.paSym = fillMessage(X.symExists, { name:owned.name || owned.symbol }); if (isActiveInvestment(owned)) e.ownedId = owned.id; }
      if (k.entry) {
        const lo = tpNum(s1.paLo), hi = tpNum(s1.paHi), amt = tpNum(s1.paAmt);
        if (lo == null || hi == null) e.paEntry = S.eEntryBoth;
        if (!(amt > 0)) e.paAmt = S.eAmtNeed;
        if (String(s1.paCur || "").trim() !== "" && !(tpNum(s1.paCur) > 0)) e.paCur = S.eCurPos;
      }
    }
    if (s1.scope === "planPf" && !s1.ppName.trim()) e.ppName = X.errName;
    setS1Err(e);
    return !Object.keys(e).length;
  };
  // any step opens; leaving the scope step checks it first
  const goStep = (n) => { if (n === step) return; if (step === 1 && n > 1 && !check1()) return; setStep(n); };

  // ── numbers, rules and helpers ──
  const num = tpNum;
  const fmt = tpFmt;
  const r2 = (x) => Math.round(x * 100) / 100;
  const fq = (x) => (x == null || !Number.isFinite(x) ? "—" : fmt(r2(x), r2(x) % 1 === 0 ? 0 : 2));
  const mt = (x) => maskText(x);
  const money = (x) => mt(fmt(x));
  const g = (x) => num(vals[x]);
  const mOf = (fkey) => (vals.m || {})[fkey] || (isPct ? "pct" : "price");
  const ptOf = (fkey) => (vals.pt || {})[fkey];
  const errs = {}, warns = {};
  const addErr = (f, m) => { if (!errs[f]) errs[f] = m; };
  let ref = null, low = null, high = null, base = null, Q = null;
  if (isPrice) {
    if (k.entry) {
      const a = g("entryLo"), b = g("entryHi");
      ref = a != null && b != null ? (a + b) / 2 : (a ?? b);
      low = a ?? b; high = b ?? a; base = g("amount"); Q = base && ref ? base / ref : null;
      if (a != null && b != null && a > b) addErr("entryHi", X.eEntry);
    } else if (k.asset) {
      ref = Number(k.asset.purchasePrice) || null; low = ref; high = ref; Q = Number(k.asset.quantity) || 0; base = ref != null ? ref * Q : null;
    }
  }
  if (isPct) { ref = 0; low = 0; high = 0; }
  const refName = isPct ? X.refPct : (k.entry ? X.refEntryName : fillMessage(X.refAsset, { n:mt(fmt(ref)) }));
  const sizeCtx = { pct:isPct, Q, base, planned:Boolean(k.entry) };
  // a portfolio plan's size in money per asset, as a % of the example asset's position (for the average)
  const exPos = exA[0] && exA[0].qty > 0 ? exA[0].cost * exA[0].qty : null;
  const dcaList = (vals.dca || []).map((d) => {
    const u = isPct ? (d.u === "amt" ? "amt" : "pct") : (d.u || "amt");
    const row = { p:num(d.p), a:num(d.a), u };
    return { ...row, ...tpSize(row, "dca", sizeCtx), pctA:isPct ? (u === "pct" ? row.a : (row.a != null && exPos ? (row.a / exPos) * 100 : null)) : null };
  });
  // a planned asset: the DCA levels are part of the planned amount (the Prince, CR-31 item 8.3)
  if (isPrice && k.entry && base && ref) { Q = plannedQuantity(base, ref, dcaList); sizeCtx.Q = Q; }
  const tpList = (vals.tp || []).map((d) => {
    const u = isPct ? (d.u === "amt" ? "amt" : "pct") : (d.u || "pct");
    const row = { p:num(d.p), a:num(d.a), u };
    const sz = tpSize(row, "tp", sizeCtx);
    return { ...row, ...sz, pctQ:isPct ? (u === "pct" ? row.a : null) : sz.pctQ };
  });
  // a zone's two ends, in either order: the lower and the higher value
  const zone = (a, b) => {
    const x = g(a), y = g(b);
    if (x == null && y == null) return { lo:null, hi:null, loKey:a, hiKey:b };
    if (x == null || y == null) return { lo:x ?? y, hi:x ?? y, loKey:x != null ? a : b, hiKey:x != null ? a : b };
    return x <= y ? { lo:x, hi:y, loKey:a, hiKey:b } : { lo:y, hi:x, loKey:b, hiKey:a };
  };
  const sup = zone("supLo", "supHi"), resZ = zone("resLo", "resHi");
  if (!isTarget) {
    const st = g("stop");
    if (st != null && sup.lo != null && st >= sup.lo) addErr("stop", X.eStopSup);
    if (st != null && low != null && st >= low) addErr("stop", fillMessage(X.eStopRef, { ref:refName }));
    if (sup.hi != null && low != null && sup.hi >= low) addErr(sup.hiKey, fillMessage(X.eSupRef, { ref:refName }));
    if (resZ.lo != null && high != null && resZ.lo <= high) addErr(resZ.loKey, fillMessage(X.eResRef, { ref:refName }));
    dcaList.forEach((d, i) => { if (d.p != null && ((st != null && d.p <= st) || (low != null && d.p >= low))) addErr(`dca${i}`, fillMessage(X.eDca, { ref:refName })); });
    tpList.forEach((d, i) => { if (d.p != null && high != null && d.p <= high) addErr(`tp${i}`, fillMessage(X.eTp, { ref:refName })); });
    if (isPct) {
      const sell = tpList.filter((d) => d.u === "pct").reduce((a, d) => a + (d.a || 0), 0);
      if (sell > 100 + 1e-9) addErr("tpAll", fillMessage(X.eTpPct, { n:fmt(sell, 0) }));
    } else {
      const su = tpList.reduce((a, d) => a + (d.units || 0), 0);
      const pctSum = tpList.filter((d) => d.u === "pct").reduce((a, d) => a + (d.a || 0), 0);
      if (pctSum > 100 + 1e-9) addErr("tpAll", fillMessage(X.eTpPct, { n:fmt(pctSum, 0) }));
      else if (Q != null && su > Q + 1e-9) addErr("tpAll", fillMessage(X.eTpUnits, { n:fq(su), many:tpUnitWord(isRTL, k.type, su), have:k.entry ? X.havePlanned : X.haveOwn, q:fq(Q) }));
    }
    const dcaSum = dcaList.reduce((a, d) => a + (d.amt || 0), 0);
    if (k.entry && base != null && dcaSum > base + 0.005) addErr("dcaAll", fillMessage(X.eDcaAll, { a:money(dcaSum), b:money(base) }));
    // a money level of a portfolio plan with no example cost has no % yet: it still counts as filled
    const typedAmt = (fk) => isPct && mOf(fk) === "amt" && num(ptOf(fk)) != null;
    const anyLevel = ["stop", "supLo", "supHi", "resLo", "resHi"].some((x) => g(x) != null || typedAmt(x))
      || (vals.dca || []).some((d, i) => dcaList[i].p != null || (isPct && d.pm === "amt" && num(d.pt) != null))
      || (vals.tp || []).some((d, i) => tpList[i].p != null || (isPct && d.pm === "amt" && num(d.pt) != null));
    if (!anyLevel && !k.plannedAsset) addErr("empty", X.eEmpty);
    // a portfolio plan: a level that leaves an asset at zero or below (item 8.4)
    if (isPct && exA.length) {
      const zeroOf = (m, t, d) => (t == null ? [] : exA.filter((a) => (m === "amt" ? a.cost + d * t : a.cost * (1 + (d * t) / 100)) <= 0).map((a) => a.name));
      const warnOf = (fk, names) => { if (names.length) warns[fk] = fillMessage(S.warnZero, { names:names.join(S.and) }); };
      warnOf("stop", zeroOf(mOf("stop"), num(ptOf("stop")), -1));
      warnOf("supLo", [...new Set([...zeroOf(mOf("supLo"), num(ptOf("supLo")), -1), ...zeroOf(mOf("supLo"), num(ptOf("supHi")), -1)])]);
      (vals.dca || []).forEach((d, i) => warnOf(`dca${i}`, zeroOf(d.pm || "pct", num(d.pt), -1)));
    }
  } else {
    const amt = g("amount"), rate = g("rate"), rm = vals.rm || "pct";
    if (amt != null && amt <= 0) addErr("amount", S.eAmt);
    if (amt == null) addErr("amount", S.gAmtNeed);
    if (rate != null) {
      if (rm === "pct" && (rate <= 0 || rate > 100)) addErr("rate", X.eRate);
      if (rm === "amt" && rate <= 0) addErr("rate", S.eRetAmt);
      else if (rm === "amt" && amt != null && amt > 0 && rate > amt) addErr("rate", S.eRetBig);
    }
    if (vals.start && vals.end && vals.end <= vals.start) addErr("end", X.eEnd);
  }
  const amtEmpty = isTarget && g("amount") == null;
  const shownErrs = Object.keys(errs).filter((x) => (x !== "empty" && !(x === "amount" && amtEmpty)) || tried);
  const errCount = Object.keys(errs).length;

  // ── a level's % / price (asset) or % / amount (portfolio) choice ──
  const canMode = isPrice && ref != null && ref > 0;
  const refShort = k.entry ? X.refEntry : X.refCost;
  const pctOf = (price, d) => (price == null || !ref ? null : (d * (price - ref)) / ref * 100);
  const fromPct = (pc, d) => ref * (1 + (d * pc) / 100);
  const modeHelp = (price, d, m) => {
    if (price == null || !canMode) return "";
    if (m === "pct") return fillMessage(X.helpIsPrice, { p:mt(fmt(price)) });
    const pc = ((price - ref) / ref) * 100;
    return fillMessage(X.helpPctOf, { pc:fmt(Math.abs(pc)), dir:pc >= 0 ? X.above : X.below, ref:refShort });
  };
  const modeWord = isPct ? S.mAmt : S.mPrice;
  const modeOpts = (name) => [{ key:"pct", label:"%" }, { key:isPct ? "amt" : "price", label:modeWord }]
    .map((o) => ({ ...o, aria:`${name}: ${o.key === "pct" ? (isRTL ? "نسبة" : "percent") : modeWord}` }));
  // a portfolio plan's typed value → the signed % the checks and the ruler use
  const pfSigned = (m, t, d) => (t == null ? "" : m === "amt" ? (c0 ? tpS((d * t * 100) / c0) : "") : tpS(d * t));
  const pfConvert = (from, to, t) => (t == null || !c0 ? t : from === "pct" && to === "amt" ? (c0 * t) / 100 : from === "amt" && to === "pct" ? (t / c0) * 100 : t);
  // switch the mode of one or more fields (a zone switches both ends)
  const switchMode = (keys, dir, nm) => {
    const m = { ...(vals.m || {}) }, pt = { ...(vals.pt || {}) }, patch = {};
    keys.forEach((fk) => {
      const old = mOf(fk);
      m[fk] = nm;
      if (isPct) {
        const t = pfConvert(old, nm, num(pt[fk]));
        pt[fk] = t == null ? (pt[fk] ?? "") : tpS(t);
        patch[fk] = pfSigned(nm, num(pt[fk]), dir);
      } else {
        const price = num(vals[fk]);
        pt[fk] = nm === "pct" && price != null ? tpS(pctOf(price, dir)) : undefined;
      }
    });
    setVals({ ...patch, m, pt });
  };
  // what the field shows, and what typing in it does
  const shownOf = (fk, dir) => {
    if (isPct) return ptOf(fk) ?? "";
    if (canMode && mOf(fk) === "pct") { const price = num(vals[fk]); return ptOf(fk) ?? (price == null ? "" : tpS(pctOf(price, dir))); }
    return vals[fk] ?? "";
  };
  const typeIn = (fk, dir, raw) => {
    if (isPct) { setVals({ [fk]:pfSigned(mOf(fk), num(raw), dir), pt:{ ...(vals.pt || {}), [fk]:raw } }); return; }
    if (canMode && mOf(fk) === "pct") { const pc = num(raw); setVals({ [fk]:pc == null ? "" : tpS(fromPct(pc, dir)), pt:{ ...(vals.pt || {}), [fk]:raw } }); return; }
    setVals({ [fk]:raw });
  };
  const sfxOf = (m) => (m === "pct" ? "%" : isPct ? k.cur : "");
  const dirWord = (d) => (isPct ? (d < 0 ? S.belowCost : S.aboveCost) : k.entry ? (d < 0 ? S.belowEntry : S.aboveEntry) : (d < 0 ? S.belowCost : S.aboveCost));
  const fieldLabel = (name, m, d) => (m === "pct" ? `${name}: % ${dirWord(d)}` : isPct ? `${name}: ${S.mAmt} ${dirWord(d)}` : `${name}: ${S.mPrice}`);
  const pfPriceAt = (cost, m, t, d) => (m === "amt" ? cost + d * t : cost * (1 + (d * t) / 100));
  const exShow = exA.length > 1 ? [exA[0], exA[exA.length - 1]] : exA;
  const sep = isRTL ? "، " : ", ";
  // the line under a single level: what the number means
  const meaningOne = (fk, d) => {
    const m = mOf(fk);
    if (isPct) {
      const t = num(ptOf(fk));
      if (t == null) return S.typeNum;
      if (exShow.length) return fillMessage(S.mPfEx, { ex:exShow.map((a) => `${a.name} ${tpIso(mt(fmt(pfPriceAt(a.cost, m, t, d))))}`).join(sep) });
      return fillMessage(m === "amt" ? S.mPfAmt : S.mPfPct, { v:tpIso(m === "amt" ? mt(fmt(t)) : fmt(t)), dir:d < 0 ? S.below : S.above });
    }
    const price = num(vals[fk]);
    if (price == null) return S.typeNum;
    return modeHelp(price, d, m === "pct" ? "pct" : "price");
  };
  const meaningZone = (a, b, d) => {
    const m = mOf(a);
    if (isPct) {
      const ta = num(ptOf(a)), tb = num(ptOf(b));
      if (ta == null || tb == null) return S.typeBoth;
      if (exShow.length) { const ex = exShow[0], pa = pfPriceAt(ex.cost, m, ta, d), pb = pfPriceAt(ex.cost, m, tb, d); return fillMessage(S.mPfZoneEx, { name:ex.name, a:tpIso(mt(fmt(Math.min(pa, pb)))), b:tpIso(mt(fmt(Math.max(pa, pb)))) }); }
      const [x, y] = [ta, tb].sort((p, q) => p - q);
      return fillMessage(m === "amt" ? S.mPfZoneAmt : S.mPfZonePct, { a:tpIso(m === "amt" ? mt(fmt(x)) : fmt(x)), b:tpIso(m === "amt" ? mt(fmt(y)) : fmt(y)), dir:d < 0 ? S.below : S.above });
    }
    const pa = num(vals[a]), pb = num(vals[b]);
    if (pa == null || pb == null) return S.typeBoth;
    if (!canMode) return "";
    if (m === "pct") return fillMessage(S.mZonePrice, { a:tpIso(mt(fmt(Math.min(pa, pb)))), b:tpIso(mt(fmt(Math.max(pa, pb)))) });
    const [x, y] = [Math.abs(pctOf(pa, d)), Math.abs(pctOf(pb, d))].sort((p, q) => p - q);
    const up = Math.min(pa, pb) >= ref;
    return fillMessage(S.mZonePct, { a:tpIso(fmt(x)), b:tpIso(fmt(y)), dir:up ? X.above : X.below, ref:refShort });
  };

  // ── small parts of the window ──
  const inputStyle = (bad) => ({ width:"100%", boxSizing:"border-box", height:isPhone ? "44px" : "38px", padding:"0 10px", border:`1px solid ${bad ? T.negative : T.borderStrong}`, borderRadius:"10px", background:T.bgInput, color:T.textPrimary, fontFamily:"inherit", fontSize:isPhone ? "16px" : "14px" });
  const hpStyle = { fontSize:"12px", color:T.textSecondary, lineHeight:1.6 };
  const errLine = (id, m) => m && <div id={id} role="alert" style={{ fontSize:"12px", color:T.negative, lineHeight:1.5 }}>{m}</div>;
  const warnLine = (m) => m && <div role="status" style={{ fontSize:"12px", color:T.warning, background:T.warningBg, borderRadius:"8px", padding:"4px 8px", lineHeight:1.5 }}>{m}</div>;
  // a number field: digits left to right, the unit at the end of the line (left in Arabic, right in English)
  const numField = ({ id, value, onChange, suffix, bad, label, errId, grow = "1 1 0", minW = "84px" }) => (
    <div style={{ position:"relative", flex:grow, minWidth:minW }}>
      <input id={id} type="number" inputMode="decimal" step="any" value={value} onChange={onChange} aria-label={label} aria-invalid={bad || undefined} aria-describedby={bad && errId ? errId : undefined}
        style={{ ...inputStyle(bad), direction:"ltr", textAlign:isRTL ? "right" : "left", fontFamily:"'Inter', sans-serif",
          [isRTL ? "paddingLeft" : "paddingRight"]:suffix ? `${Math.max(28, String(suffix).length * 8 + 16)}px` : "10px" }}/>
      {suffix && <span aria-hidden="true" style={{ position:"absolute", [isRTL ? "left" : "right"]:"10px", top:"50%", transform:"translateY(-50%)", fontSize:"12px", color:T.textSecondary, pointerEvents:"none" }}>{suffix}</span>}
    </div>
  );
  const dotEl = (c) => <span aria-hidden="true" style={{ width:"9px", height:"9px", borderRadius:"3px", flex:"none", display:"inline-block", background:c }}/>;
  const nameW = isRTL ? "128px" : "156px";
  const nameCell = (name, term, dot, w) => (
    <div style={{ display:"flex", alignItems:"center", gap:"6px", width:isPhone ? "auto" : (w || nameW), flex:isPhone ? "1 1 auto" : "none", minWidth:0 }}>
      {dotEl(dot)}<span style={{ fontSize:"14px", fontWeight:700, whiteSpace:"nowrap" }}>{name}</span>{term && <TermHint term={term}/>}
    </div>
  );
  // one level on one line: name, % or price / amount, the field(s); then what it means
  const levelLine = ({ keys, name, term, dot, dir }) => {
    const zoneLv = keys.length === 2;
    const m = mOf(keys[0]);
    const err = keys.map((x) => shownErrs.includes(x) && errs[x]).find(Boolean);
    const warn = keys.map((x) => warns[x]).find(Boolean);
    const errId = `tpe-${keys[0]}`;
    const showSeg = isPct || canMode;
    const seg = showSeg && <SegControl label={fillMessage(S.modeAria, { name, w:modeWord })} options={modeOpts(name)} value={m === "price" ? "price" : m} onChange={(nm) => switchMode(keys, dir, nm)} size={isPhone ? 36 : 32}/>;
    const fields = zoneLv ? (
      <>
        <label htmlFor={`tpf-${keys[0]}`} style={{ fontSize:"12px", color:T.textSecondary, flex:"none" }}>{S.from}</label>
        {numField({ id:`tpf-${keys[0]}`, value:shownOf(keys[0], dir), onChange:(e) => typeIn(keys[0], dir, e.target.value), suffix:sfxOf(m), bad:Boolean(err), label:`${name} ${S.from}`, errId })}
        <label htmlFor={`tpf-${keys[1]}`} style={{ fontSize:"12px", color:T.textSecondary, flex:"none" }}>{S.to}</label>
        {numField({ id:`tpf-${keys[1]}`, value:shownOf(keys[1], dir), onChange:(e) => typeIn(keys[1], dir, e.target.value), suffix:sfxOf(m), bad:Boolean(err), label:`${name} ${S.to}`, errId })}
      </>
    ) : numField({ id:`tpf-${keys[0]}`, value:shownOf(keys[0], dir), onChange:(e) => typeIn(keys[0], dir, e.target.value), suffix:sfxOf(m), bad:Boolean(err), label:fieldLabel(name, m, dir), errId });
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"6px" }}>
        {isPhone ? (
          <>
            <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>{nameCell(name, term, dot)}{seg}</div>
            <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>{fields}</div>
          </>
        ) : <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>{nameCell(name, term, dot)}{seg}{fields}</div>}
        <div style={hpStyle}>{zoneLv ? meaningZone(keys[0], keys[1], dir) : meaningOne(keys[0], dir)}</div>
        {errLine(errId, err)}
        {warnLine(warn)}
      </div>
    );
  };
  // a buy level or a sell target on one line (two on a phone)
  const rowLine = (kind, i) => {
    const list = kind === "dca" ? dcaList : tpList;
    const raws = vals[kind] || [];
    const d = list[i], raw = raws[i] || {};
    const dir = kind === "dca" ? -1 : 1;
    const n = i + 1;
    const name = fillMessage(kind === "dca" ? S.buyN : S.tpN, { n });
    const setRow = (patch) => { const x = raws.slice(); x[i] = { ...x[i], ...patch }; setVals({ [kind]:x }); };
    const pm = isPct ? (raw.pm || "pct") : (canMode ? (raw.pm || "price") : "price");
    const showSeg = isPct || canMode;
    const shown = isPct ? (raw.pt ?? "") : pm === "pct" ? (raw.pt ?? (d.p == null ? "" : tpS(pctOf(d.p, dir)))) : (raw.p ?? "");
    const onP = (e) => {
      const t = e.target.value;
      if (isPct) setRow({ p:pfSigned(pm, num(t), dir), pt:t });
      else if (pm === "pct") { const pc = num(t); setRow({ p:pc == null ? "" : tpS(fromPct(pc, dir)), pt:t }); }
      else setRow({ p:t });
    };
    const onMode = (nm) => {
      if (isPct) { const t = pfConvert(pm, nm, num(raw.pt)); const pt = t == null ? (raw.pt ?? "") : tpS(t); setRow({ pm:nm, pt, p:pfSigned(nm, num(pt), dir) }); }
      else setRow({ pm:nm, pt:nm === "pct" && d.p != null ? tpS(pctOf(d.p, dir)) : undefined });
    };
    const units = isPct ? ["pct", "amt"] : (kind === "dca" ? ["amt", "cnt", "pct"] : ["pct", "cnt"]);
    const uLabel = { amt:X.unit.amt, cnt:X.unit.cnt, pct:X.unit.pct };
    const sizeSfx = d.u === "pct" ? "%" : d.u === "cnt" ? tpUnitWord(isRTL, k.type, d.a ?? 5) : k.cur;
    // what the price means, and what the size means
    let pHelp = S.typeNum;
    if (isPct) {
      const t = num(raw.pt);
      if (t != null) pHelp = exShow.length ? fillMessage(S.mPfEx, { ex:exShow.map((a) => `${a.name} ${tpIso(mt(fmt(pfPriceAt(a.cost, pm, t, dir))))}`).join(sep) })
        : fillMessage(pm === "amt" ? S.mPfAmt : S.mPfPct, { v:tpIso(pm === "amt" ? mt(fmt(t)) : fmt(t)), dir:dir < 0 ? S.below : S.above });
    } else if (d.p != null) pHelp = modeHelp(d.p, dir, pm === "pct" ? "pct" : "price") || "";
    let sHelp = S.typeSize;
    if (d.a != null) {
      if (isPct) sHelp = fillMessage(kind === "dca" ? (d.u === "amt" ? S.pfDcaAmt : S.pfDcaPct) : (d.u === "amt" ? S.pfTpAmt : S.pfTpPct), { a:tpIso(d.u === "amt" ? `${money(d.a)} ${k.cur}` : fq(d.a)) });
      else if (d.p != null) {
        if (kind === "dca") sHelp = d.u === "amt" ? fillMessage(X.helpDcaAmt, { u:fq(d.units), many:tpUnitWord(isRTL, k.type, d.units) })
          : d.u === "cnt" ? fillMessage(X.helpDcaCnt, { amt:money(d.amt) })
          : (k.entry ? fillMessage(X.helpDcaOfPlanned, { amt:money(d.amt), u:fq(d.units), many:tpUnitWord(isRTL, k.type, d.units) }) : fillMessage(X.helpDcaOfQty, { u:fq(d.units), many:tpUnitWord(isRTL, k.type, d.units), amt:money(d.amt) }));
        else sHelp = d.u === "pct" ? fillMessage(X.helpTpPctQ, { u:fq(d.units), many:tpUnitWord(isRTL, k.type, d.units), amt:money(d.amt) }) : fillMessage(X.helpTpCnt, { p:fq(d.pctQ), amt:money(d.amt) });
      } else sHelp = "";
    }
    const err = shownErrs.includes(`${kind}${i}`) && errs[`${kind}${i}`];
    const warn = warns[`${kind}${i}`];
    const eid = `tp-${kind}-e-${i}`;
    const delLabel = fillMessage(kind === "dca" ? X.removeLevel : X.removeTarget, { n });
    const del = (
      <button type="button" onClick={() => setVals({ [kind]:raws.filter((_, j) => j !== i) })} aria-label={delLabel} data-icon-tooltip={delLabel}
        style={{ width:"34px", height:"34px", flex:"none", border:"none", borderRadius:"8px", background:"transparent", color:T.negative, cursor:"pointer", display:"inline-flex", alignItems:"center", justifyContent:"center" }}><Trash2 size={16}/></button>
    );
    const exec = !k.plannedAsset && (editing || raw.executed) && (
      <label style={{ display:"inline-flex", alignItems:"center", gap:"4px", fontSize:"12px", color:T.textSecondary, cursor:"pointer", flex:"none" }}>
        <input type="checkbox" checked={Boolean(raw.executed)} onChange={(e) => setRow({ executed:e.target.checked })}/>{X.executed}
      </label>
    );
    return (
      <div key={i} style={{ display:"flex", flexDirection:"column", gap:"6px", padding:"10px 0", borderTop:`1px solid ${T.border}` }}>
        <div style={{ display:"flex", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>
          {nameCell(name, null, kind === "dca" ? T.info : T.positive, "64px")}
          {isPhone && exec}{isPhone && del}
          {showSeg && <SegControl label={fillMessage(S.modeAria, { name, w:modeWord })} options={modeOpts(name)} value={pm} onChange={onMode} size={isPhone ? 36 : 32}/>}
          {numField({ id:`tp-${kind}-p-${i}`, value:shown, onChange:onP, suffix:sfxOf(pm), bad:Boolean(err), label:fieldLabel(name, pm, dir), errId:eid, grow:isPhone ? "1 1 100%" : "1 1 0" })}
          <SegControl label={fillMessage(S.sizeAria, { name })} options={units.map((u) => ({ key:u, label:uLabel[u] }))} value={d.u} onChange={(u) => setRow({ u })} size={isPhone ? 36 : 32}/>
          {numField({ id:`tp-${kind}-a-${i}`, value:raw.a ?? "", onChange:(e) => setRow({ a:e.target.value }), suffix:sizeSfx, label:`${name}: ${kind === "dca" ? S.size : S.sell}`, minW:"104px" })}
          {!isPhone && exec}{!isPhone && del}
        </div>
        <div style={hpStyle}>{[pHelp, sHelp].filter(Boolean).map((s, j, a) => (j < a.length - 1 ? s.replace(/\.\s*$/, "") : s)).join(" · ")}</div>
        {errLine(eid, err)}
        {warnLine(warn)}
      </div>
    );
  };
  const addBtn = (label, onClick) => (
    <div><button type="button" onClick={onClick} style={{ height:"34px", padding:"0 12px", border:`1px dashed ${T.borderStrong}`, borderRadius:"10px", background:"transparent", color:T.info, fontSize:"13px", fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{label}</button></div>
  );
  const groupErr = (key) => shownErrs.includes(key) && <div role="alert" style={{ fontSize:"12px", color:T.negative, background:T.negativeBg, borderRadius:"8px", padding:"6px 10px" }}>{errs[key]}</div>;

  // ── the summary ──
  const st = g("stop");
  const tp1 = tpList.filter((d) => d.p != null).map((d) => d.p).sort((a, b) => a - b)[0];
  let riskPct = null, riskAmt = null, rr = null, avgTxt = "—";
  if (!isTarget && st != null && ref != null && (isPct || ref > 0)) {
    riskPct = isPct ? -st : ((ref - st) / ref) * 100;
    if (!isPct && base != null) {
      // a planned asset: the money at risk is the first buy only, (planned amount - DCA) at the entry
      if (k.entry) { const dAll = dcaList.reduce((s, d) => s + (d.amt > 0 ? d.amt : 0), 0); riskAmt = (Math.max(0, base - dAll) / ref) * (ref - st); }
      else riskAmt = (base * riskPct) / 100;
    }
    const down = isPct ? -st : ref - st;
    if (tp1 != null && down > 0) rr = (isPct ? tp1 : tp1 - ref) / down;
  }
  // The expected average cost if every pending DCA level fills (BA): executed levels are already in
  // the quantity and the cost. It does not depend on the stop loss; with no pending level it is "—".
  const dcaPending = dcaList.filter((d, i) => !(vals.dca || [])[i]?.executed && d.p != null);
  if (!isTarget && ref != null && dcaPending.length) {
    if (isPct) {
      const rowsP = dcaPending.filter((d) => d.pctA != null);
      const dsum = rowsP.reduce((a, d) => a + (d.pctA || 0), 0);
      const sh = rowsP.reduce((a, d) => a + (d.pctA ? d.pctA / (1 + d.p / 100) : 0), 0);
      if (dsum > 0) { const avg = ((100 + dsum) / (100 + sh) - 1) * 100; avgTxt = tpIso(`${avg >= 0 ? "+" : ""}${fmt(avg)}%`); }
    } else if (ref > 0) {
      const dAmt = dcaPending.reduce((a, d) => a + (d.amt || 0), 0), dU = dcaPending.reduce((a, d) => a + (d.units || 0), 0);
      let avg = null;
      if (k.entry && base) { const initAmt = base - dAmt; const sh = (initAmt > 0 ? initAmt / ref : 0) + dU; avg = sh ? base / sh : null; }
      else if (!k.entry && Q) avg = (Q * ref + dAmt) / (Q + dU);
      if (avg != null && dAmt > 0) avgTxt = mt(fmt(avg));
    }
  }
  const warnRR = rr != null && rr > 0 && rr < R_R_WARN;
  const refLine = isTarget || isPct ? ""
    : (k.entry ? (ref ? fillMessage(X.refLineEntry, { ref:mt(fmt(ref)), q:fq(Q), many:tpUnitWord(isRTL, k.type, Q) }) : "") : (ref ? fillMessage(X.refLineAsset, { ref:mt(fmt(ref)), q:fq(Q), many:tpUnitWord(isRTL, k.type, Q) }) : ""));

  // ── the goal plan ──
  const gRm = vals.rm || "pct";
  const gAmt = g("amount"), gRateIn = g("rate");
  const gRate = gRm === "amt" ? (gAmt > 0 && gRateIn != null ? (gRateIn / gAmt) * 100 : null) : gRateIn;
  const sched = isTarget ? tpGoalSchedule(vals.start, vals.end, vals.freq || "quarterly") : null;
  const gProfit = isTarget && gAmt != null && gRate != null && sched ? (gAmt * gRate * sched.yrs) / 100 : null;

  // ── saving ──
  const scopeName = X.scopeName[s1.scope];
  const targetText = s1.scope === "pf" ? `${tpName(k.targetName)} · ${X.allAssets}`
    : s1.scope === "planPf" ? `${tpName(s1.ppName)} · ${tpName(s1.ppType)} · ${tpName(k.cur)}`
    : s1.scope === "asset" ? `${tpName(k.asset?.name)}${k.asset?.symbol ? ` ${tpName(k.asset.symbol)}` : ""} · ${tpName(k.pf?.name)}`
      + (Number(k.asset?.quantity) > 0 ? ` · ${fillMessage(S.hold, { q:tpIso(mt(fmt(Number(k.asset.quantity), Number(k.asset.quantity) % 1 ? 2 : 0))), many:tpUnitWord(isRTL, k.type, Number(k.asset.quantity)), c:tpIso(fmt(Number(k.asset.purchasePrice) || 0)) })}` : "")
      + (effectiveCurrentPrice(db, k.asset) > 0 ? ` · ${S.scCur} ${tpIso(fmt(effectiveCurrentPrice(db, k.asset)))}` : "")
    : `${tpName(s1.paName)}${s1.paSym ? ` ${tpName(s1.paSym)}` : ""} · ${tpName(k.pf?.name)}`;
  // a zone typed high → low is saved low → high
  const ordered = () => {
    const out = { ...vals, m:{ ...(vals.m || {}) }, pt:{ ...(vals.pt || {}) } };
    [["supLo", "supHi", -1], ["resLo", "resHi", 1]].forEach(([a, b, d]) => {
      const key2 = (fk) => (isPct ? (num(out.pt[fk]) == null ? null : (mOf(fk) === "amt" && !c0 ? d * num(out.pt[fk]) : num(out[fk]))) : num(out[fk]));
      const x = key2(a), y = key2(b);
      if (x != null && y != null && x > y) {
        [out[a], out[b]] = [out[b], out[a]];
        [out.m[a], out.m[b]] = [out.m[b], out.m[a]];
        [out.pt[a], out.pt[b]] = [out.pt[b], out.pt[a]];
      }
    });
    return out;
  };
  const firstBadStep = () => {
    const at = (keys) => keys.some((x) => errs[x]);
    if (at(["entryLo", "entryHi", "amount", "stop", "supLo", "supHi"])) return 2;
    if (at(["dcaAll", ...dcaList.map((_, i) => `dca${i}`)])) return 3;
    if (at(["resLo", "resHi", "tpAll", ...tpList.map((_, i) => `tp${i}`)])) return 4;
    return null;
  };
  const save = () => {
    if (focusBadDate()) return; // CR-32
    if (errCount) { setTried(true); const bad = isTarget ? null : firstBadStep(); if (bad) setStep(bad); return; }
    const plan = tpFormToPlan(ordered(), k.form, { keepPct:s1.scope === "asset" });
    let rowId = "";
    if (s1.scope === "pf") { patchItem("portfolios", s1.pfId, { tradingPlan:plan }); rowId = `p:${s1.pfId}`; }
    else if (s1.scope === "asset") { patchItem("investments", s1.assetId, { tradingPlan:plan }); rowId = `a:${s1.assetId}`; }
    else if (s1.scope === "planAsset") {
      const item = { portfolioId:s1.paPf, plannedPortfolioId:"", name:s1.paName.trim(), symbol:s1.paSym.trim(), currentPrice:s1.paCur || "",
        entryFrom:isPrice ? (vals.entryLo || "") : "", entryTo:isPrice ? (vals.entryHi || "") : "", plannedAmount:vals.amount || "", tradingPlan:plan };
      if (editing) { patchItem("plannedAssets", request.id, item); rowId = `pa:${request.id}`; }
      else { const added = addItem("plannedAssets", item); rowId = `pa:${added?.id}`; }
    } else {
      const meta = { name:s1.ppName.trim(), type:s1.ppType, country:s1.ppCountry, currency:countryCurrency(s1.ppCountry), tradingPlan:plan };
      let ppId = request?.id;
      if (editing) patchItem("plannedPortfolios", ppId, meta);
      else ppId = addItem("plannedPortfolios", meta)?.id;
      const before = editing ? visible(db?.plannedAssets || []).filter((a) => a.plannedPortfolioId === ppId) : [];
      const keep = s1.ppAssets.filter((a) => a.n.trim() || a.s.trim());
      before.filter((b) => !keep.some((a) => a.id === b.id)).forEach((b) => hardDeleteItem("plannedAssets", b.id));
      keep.forEach((a) => {
        if (a.id) patchItem("plannedAssets", a.id, { name:a.n.trim(), symbol:a.s.trim() });
        else addItem("plannedAssets", { plannedPortfolioId:ppId, portfolioId:"", name:a.n.trim(), symbol:a.s.trim() });
      });
      rowId = `pp:${ppId}`;
    }
    onSaved?.(fillMessage(X.saved, { scope:scopeName, target:targetText }), rowId);
  };

  // ── step 1: the scope ──
  const scopeCards = ["pf", "asset", "planAsset", "planPf"].map((id) => {
    const [title, line] = X.scopes[id];
    const planned = id === "planAsset" || id === "planPf";
    const on = s1.scope === id;
    const locked = editing && request.scope !== id;
    return (
      <button key={id} type="button" role="radio" aria-checked={on} disabled={locked} onClick={() => set1({ scope:id })}
        style={{ textAlign:"start", padding:"12px 14px", borderRadius:"12px", border:`1.5px ${planned ? "dashed" : "solid"} ${on ? T.positive : (planned ? T.borderStrong : T.border)}`, background:on ? T.positiveBg : T.bgCard, color:T.textPrimary, cursor:locked ? "not-allowed" : "pointer", opacity:locked ? 0.5 : 1, fontFamily:"inherit", display:"flex", flexDirection:"column", gap:"4px", minWidth:0 }}>
        <span style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px" }}>
          <span style={{ fontWeight:700, fontSize:"15px" }}>{title}</span>
          <span style={{ fontSize:"11px", fontWeight:700, color:planned ? T.warning : T.textSecondary, border:`1px ${planned ? "dashed" : "solid"} ${planned ? T.warning : T.borderStrong}`, borderRadius:"999px", padding:"0 8px", whiteSpace:"nowrap" }}>{planned ? X.planned : X.exists}</span>
        </span>
        <span style={hpStyle}>{line}</span>
      </button>
    );
  });
  const selectStyle = (bad) => ({ ...inputStyle(bad), padding:"0 8px" });
  const field1 = (label, control, err, hint) => (
    <div style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0, flex:"1 1 200px" }}>
      <span style={{ fontSize:"12px", fontWeight:700, color:T.textInk2 }}>{label}</span>
      {control}
      {err && <span role="alert" style={{ fontSize:"12px", color:T.negative }}>{err}</span>}
      {hint && <span style={{ fontSize:"12px", color:T.textSecondary }}>{hint}</span>}
    </div>
  );
  const lockSel = editing;
  const paW = tpWord(isRTL, pfOf(s1.paPf)?.type);
  const ppW = tpWord(isRTL, s1.ppType);
  const qHead = (txt, icon) => <h3 style={{ margin:0, fontSize:"16px", fontWeight:700, display:"flex", gap:"8px", alignItems:"center" }}>{icon}{txt}</h3>;
  const step1View = (
    <div style={{ display:"flex", flexDirection:"column", gap:"14px" }}>
      {qHead(S.qScope)}
      <div role="radiogroup" aria-label={X.scopeGroup} style={{ display:"grid", gridTemplateColumns:`repeat(${isPhone ? 1 : 2}, minmax(0, 1fr))`, gap:"10px" }}>{scopeCards}</div>
      {s1.scope === "pf" && (portfolios.length ? <div style={{ display:"flex" }}>{field1(X.portfolio,
        <select aria-label={X.portfolio} value={s1.pfId} disabled={lockSel} onChange={(e) => set1({ pfId:e.target.value })} style={selectStyle(Boolean(s1Err.pf))}>
          <option value="">{X.pickPf}</option>
          {portfolios.map((p) => <option key={p.id} value={p.id}>{p.name}{p.type ? ` · ${p.type}` : ""}</option>)}
        </select>, s1Err.pf, !editing && hasActiveTradingPlan(pfOf(s1.pfId)?.tradingPlan) ? X.hasPlan : "")}</div> : <div style={{ fontSize:"13px", color:T.textSecondary }}>{X.noPortfolios}</div>)}
      {s1.scope === "asset" && (pickableAssets.length ? <div style={{ display:"flex" }}>{field1(X.asset,
        <select aria-label={X.asset} value={s1.assetId} disabled={lockSel} onChange={(e) => set1({ assetId:e.target.value })} style={selectStyle(Boolean(s1Err.asset))}>
          <option value="">{X.pickAsset}</option>
          {pickableAssets.map((a) => <option key={a.id} value={a.id}>{a.name || "—"}{a.symbol ? ` (${a.symbol})` : ""} · {pfOf(a.portfolioId)?.name || "—"}</option>)}
        </select>, s1Err.asset, !editing && hasActiveTradingPlan(allInvestments.find((a) => a.id === s1.assetId)?.tradingPlan) ? X.hasPlan : "")}</div> : <div style={{ fontSize:"13px", color:T.textSecondary }}>{X.noAssets}</div>)}
      {s1.scope === "planAsset" && (
        <div style={{ display:"flex", flexWrap:"wrap", gap:"12px" }}>
          {field1(X.portfolio, <select aria-label={X.portfolio} value={s1.paPf} onChange={(e) => set1({ paPf:e.target.value })} style={selectStyle(Boolean(s1Err.paPf))}>
            <option value="">{X.pickPf}</option>{portfolios.map((p) => <option key={p.id} value={p.id}>{p.name}{p.type ? ` · ${p.type}` : ""}</option>)}
          </select>, s1Err.paPf)}
          {field1(fillMessage(X.nameOf, { the:paW.the }), <input dir="auto" aria-label={fillMessage(X.nameOf, { the:paW.the })} value={s1.paName} onChange={(e) => set1({ paName:e.target.value })} style={{ ...inputStyle(Boolean(s1Err.paName)), textAlign:isRTL ? "right" : "left" }}/>, s1Err.paName)}
          {field1(fillMessage(X.symOf, { the:paW.the }), <>
            <input dir="ltr" aria-label={fillMessage(X.symOf, { the:paW.the })} value={s1.paSym} onChange={(e) => set1({ paSym:e.target.value })} style={inputStyle(Boolean(s1Err.paSym))}/>
            {s1Err.ownedId && <div><Btn size="sm" variant="secondary" onClick={() => set1({ scope:"asset", assetId:s1Err.ownedId })}>{X.planExisting}</Btn></div>}
          </>, s1Err.paSym)}
          {k.entry && (() => {
            const eEntry = s1Err.paEntry || (shownErrs.includes("entryHi") ? errs.entryHi : "");
            const eAmt = s1Err.paAmt || (shownErrs.includes("amount") ? errs.amount : "");
            return (
              <>
                {field1(`${S.entry} ${S.from}`, <input id="tpf-entryLo" type="number" inputMode="decimal" step="any" aria-label={`${S.entry} ${S.from}`} value={s1.paLo} onChange={(e) => set1({ paLo:e.target.value })} style={inputStyle(Boolean(eEntry))}/>)}
                {field1(`${S.entry} ${S.to}`, <input id="tpf-entryHi" type="number" inputMode="decimal" step="any" aria-label={`${S.entry} ${S.to}`} value={s1.paHi} onChange={(e) => set1({ paHi:e.target.value })} style={inputStyle(Boolean(eEntry))}/>, eEntry)}
                {field1(S.amount, numField({ id:"tpf-amount", value:s1.paAmt, onChange:(e) => set1({ paAmt:e.target.value }), suffix:k.cur, bad:Boolean(eAmt), label:S.amount, grow:"1 1 auto" }), eAmt)}
              </>
            );
          })()}
          {field1(X.curPrice, <input type="number" inputMode="decimal" step="any" aria-label={X.curPrice} value={s1.paCur} onChange={(e) => set1({ paCur:e.target.value })} style={inputStyle(Boolean(s1Err.paCur))}/>, s1Err.paCur, X.curPriceHint)}
          {k.entry && refLine && <div style={{ ...hpStyle, flexBasis:"100%" }}>{refLine}</div>}
        </div>
      )}
      {s1.scope === "planPf" && (
        <div style={{ display:"flex", flexDirection:"column", gap:"12px" }}>
          <div style={{ display:"flex", flexWrap:"wrap", gap:"12px" }}>
            {field1(X.ppName, <input dir="auto" aria-label={X.ppName} value={s1.ppName} onChange={(e) => set1({ ppName:e.target.value })} style={{ ...inputStyle(Boolean(s1Err.ppName)), textAlign:isRTL ? "right" : "left" }}/>, s1Err.ppName)}
            {field1(X.ppType, <select aria-label={X.ppType} value={s1.ppType} onChange={(e) => set1({ ppType:e.target.value })} style={selectStyle(false)}>{types.map((ty) => <option key={ty} value={ty}>{ty}</option>)}</select>)}
            {field1(X.ppCountry, <select aria-label={X.ppCountry} value={s1.ppCountry} onChange={(e) => set1({ ppCountry:e.target.value })} style={selectStyle(false)}>{countries.map((c) => <option key={c} value={c}>{c} · {countryCurrency(c)}</option>)}</select>)}
          </div>
          <div>
            <div style={{ fontSize:"12px", fontWeight:700, color:T.textInk2, marginBottom:"6px" }}>{X.ppAssets}</div>
            <div style={{ display:"flex", flexDirection:"column", gap:"8px" }}>
              {s1.ppAssets.map((a, i) => (
                <div key={a.id || `n${i}`} style={{ display:"flex", gap:"8px", alignItems:"center" }}>
                  <input dir="auto" aria-label={`${X.name} ${i + 1}`} placeholder={X.name} value={a.n} onChange={(e) => { const x = s1.ppAssets.slice(); x[i] = { ...x[i], n:e.target.value }; set1({ ppAssets:x }); }} style={{ ...inputStyle(false), flex:"2 1 0", textAlign:isRTL ? "right" : "left" }}/>
                  <input dir="ltr" aria-label={`${X.symbol} ${i + 1}`} placeholder={X.symbol} value={a.s} onChange={(e) => { const x = s1.ppAssets.slice(); x[i] = { ...x[i], s:e.target.value }; set1({ ppAssets:x }); }} style={{ ...inputStyle(false), flex:"1 1 0" }}/>
                  <button type="button" onClick={() => set1({ ppAssets:s1.ppAssets.filter((_, j) => j !== i) })} aria-label={fillMessage(X.removeX, { name:a.n || `${ppW.one} ${i + 1}` })}
                    style={{ width:"40px", height:"40px", flex:"none", border:"none", borderRadius:"8px", background:"transparent", color:T.negative, cursor:"pointer", display:"inline-flex", alignItems:"center", justifyContent:"center" }}><Trash2 size={15}/></button>
                </div>
              ))}
              {addBtn(fillMessage(X.ppAdd, { one:ppW.one }), () => set1({ ppAssets:[...s1.ppAssets, { n:"", s:"" }] }))}
            </div>
          </div>
        </div>
      )}
      <p style={{ ...hpStyle, margin:0 }}>{S.scopeNote}</p>
    </div>
  );

  // ── the ruler ──
  const anyAmt = isPct && (["stop", "supLo", "supHi", "resLo", "resHi"].some((x) => mOf(x) === "amt" && num(ptOf(x)) != null)
    || [...(vals.dca || []), ...(vals.tp || [])].some((d) => d.pm === "amt" && num(d.pt) != null));
  const rulerNote = s1.scope === "planPf" && isPct ? S.rulerPp : !anyAmt ? "" : c0 ? fillMessage(S.rulerEx, { name:exA[0].name, c:mt(fmt(c0)) }) : S.rulerNoEx;
  const rulerO = isTarget ? null : {
    pct:isPct, cur:isPct ? null : (k.entry ? (num(s1.paCur) || null) : (k.asset ? (effectiveCurrentPrice(db, k.asset) || null) : null)),
    ref:k.entry ? null : (isPct ? 0 : ref), refName:isPct ? XC.costPct : XC.cost, entryLo:k.entry ? num(vals.entryLo) : null, entryHi:k.entry ? num(vals.entryHi) : null,
    stop:g("stop"), supLo:sup.lo, supHi:sup.hi === sup.lo ? null : sup.hi, resLo:resZ.lo, resHi:resZ.hi === resZ.lo ? null : resZ.hi,
    dca:dcaList.map((d) => ({ p:d.p, a:isPct ? (d.u === "pct" ? d.a : null) : d.amt })), tp:tpList.map((d) => ({ p:d.p, a:d.pctQ })),
  };
  const rulerBox = (
    <div style={{ border:`1px solid ${T.border}`, borderRadius:"14px", background:T.surface2, padding:"10px 12px" }}>
      {rulerNote && s1.scope === "planPf" && <div style={hpStyle}>{rulerNote}</div>}
      <PlanRuler o={rulerO}/>
      {rulerNote && s1.scope !== "planPf" && <div style={hpStyle}>{rulerNote}</div>}
    </div>
  );
  const SHIELD = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true" style={{ color:T.negative, flex:"none" }}><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z"/></svg>;
  const UP = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color:T.positive, flex:"none" }}><path d="M3 17l6-6 4 4 8-8M15 7h6v6"/></svg>;
  const textareaEl = (
    <div style={{ border:`1px solid ${T.border}`, borderRadius:"14px", padding:"10px 12px" }}>
      <label htmlFor="tp-notes" style={{ fontSize:"12px", fontWeight:700, color:T.textSecondary }}>{S.notes}</label>
      <textarea id="tp-notes" dir="auto" value={vals.notes || ""} onChange={(e) => setVals({ notes:e.target.value })} rows={2}
        style={{ ...inputStyle(false), display:"block", height:"auto", marginTop:"4px", padding:"8px 10px", resize:"vertical", lineHeight:1.6, fontSize:"13px", textAlign:isRTL ? "right" : "left" }}/>
    </div>
  );

  // ── steps 2 to 5 ──
  const stepBody = (
    <>
      {step >= 2 && step <= 4 && rulerBox}
      {step === 2 && (
        <>
          {qHead(S.qProt, SHIELD)}
          {levelLine({ keys:["stop"], name:S.stop, term:TM.stop, dot:T.negative, dir:-1 })}
          {levelLine({ keys:["supLo", "supHi"], name:S.sup, term:TM.support, dot:T.warning, dir:-1 })}
        </>
      )}
      {step === 3 && (
        <>
          <h3 style={{ margin:0, fontSize:"16px", fontWeight:700 }}>{S.qBuy} <TermHint term={TM.dca}/></h3>
          <div>{dcaList.map((_, i) => rowLine("dca", i))}</div>
          {groupErr("dcaAll")}
          {addBtn(S.addDca, () => setVals({ dca:[...(vals.dca || []), { p:"", a:"", u:isPct ? "pct" : "amt", pm:isPct ? "pct" : (canMode ? "pct" : "price"), pt:"" }] }))}
        </>
      )}
      {step === 4 && (
        <>
          {qHead(S.qSell, UP)}
          {levelLine({ keys:["resLo", "resHi"], name:S.res, term:TM.resistance, dot:T.positive, dir:1 })}
          <div style={{ fontSize:"12px", fontWeight:700, color:T.textSecondary, marginTop:"4px", display:"flex", alignItems:"center", gap:"6px" }}>{S.tpHead}<TermHint term={TM.tp}/></div>
          <div>{tpList.map((_, i) => rowLine("tp", i))}</div>
          {groupErr("tpAll")}
          {addBtn(S.addTp, () => setVals({ tp:[...(vals.tp || []), { p:"", a:"", u:"pct", pm:isPct ? "pct" : (canMode ? "pct" : "price"), pt:"" }] }))}
        </>
      )}
      {step === 5 && (
        <>
          {qHead(S.qReview)}
          <div style={{ border:`1px solid ${T.border}`, borderRadius:"14px", padding:"12px 14px" }}>
            {rulerNote && s1.scope === "planPf" && <div style={hpStyle}>{rulerNote}</div>}
            <PlanRuler o={rulerO}/>
            {rulerNote && s1.scope !== "planPf" && <div style={hpStyle}>{rulerNote}</div>}
          </div>
          {refLine && <div style={hpStyle}>{refLine}</div>}
          {textareaEl}
          {groupErr("empty")}
        </>
      )}
    </>
  );

  // ── the step bar ──
  const stepKeys = {
    1:["entryLo", "entryHi", "amount"],
    2:["stop", "supLo", "supHi"],
    3:["dcaAll", ...dcaList.map((_, i) => `dca${i}`)],
    4:["resLo", "resHi", "tpAll", ...tpList.map((_, i) => `tp${i}`)],
    5:["empty"],
  };
  const stepErrN = (n) => (stepKeys[n] || []).filter((x) => shownErrs.includes(x)).length;
  const errTxt = (n) => (n === 1 ? X.errOne : n === 2 ? X.errTwo : fillMessage(X.errMany, { n }));
  const stepBar = (
    <nav aria-label={S.nav} style={{ margin:"-20px -22px 0", padding:isPhone ? "12px 8px 10px" : "14px 22px 12px", borderBottom:`1px solid ${T.border}`, background:T.surface2 }}>
      <ol style={{ listStyle:"none", margin:0, padding:0, display:"grid", gridTemplateColumns:"repeat(5, minmax(0, 1fr))" }}>
        {S.steps.map((t, i) => {
          const n = i + 1, e = stepErrN(n), cur = step === n, done = n < step && !e, bad = e > 0 && !cur;
          const prevDone = i > 0 && i < step && !stepErrN(i);
          const circle = cur ? { background:T.textPrimary, border:`2px solid ${T.textPrimary}`, color:T.bgCard, boxShadow:`0 0 0 4px ${T.border}` }
            : bad ? { background:T.negativeBg, border:`2px solid ${T.negative}`, color:T.negative }
            : done ? { background:T.positive, border:`2px solid ${T.positive}`, color:"#fff" }
            : { background:T.bgCard, border:`2px solid ${T.borderStrong}`, color:T.textSecondary };
          return (
            <li key={n} style={{ position:"relative", display:"flex", justifyContent:"center" }}>
              {i > 0 && <span aria-hidden="true" style={{ position:"absolute", top:"17px", insetInlineEnd:"calc(50% + 22px)", insetInlineStart:"calc(-50% + 22px)", height:"3px", borderRadius:"3px", background:prevDone ? T.positive : T.borderStrong }}/>}
              <button type="button" data-step={n} aria-current={cur ? "step" : undefined} aria-label={e ? fillMessage(S.stepAriaErr, { n, t, e:errTxt(e) }) : fillMessage(S.stepAria, { n, t })} onClick={() => goStep(n)}
                style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:"5px", border:"none", background:"none", cursor:"pointer", padding:"0 2px", position:"relative", minWidth:"44px", fontFamily:"inherit",
                  color:cur ? T.textPrimary : done ? T.textInk2 : T.textSecondary, fontSize:isPhone ? "11px" : "13px", fontWeight:cur ? 700 : 600 }}>
                <i className="n" style={{ width:"36px", height:"36px", boxSizing:"border-box", borderRadius:"999px", display:"inline-flex", alignItems:"center", justifyContent:"center", fontStyle:"normal", fontSize:"15px", fontWeight:700, ...circle }}>{done ? "✓" : n}</i>
                <span>{t}</span>
                {bad && <span className="n" style={{ position:"absolute", top:"-4px", insetInlineEnd:"calc(50% - 26px)", fontSize:"11px", fontWeight:700, color:"#fff", background:T.negative, borderRadius:"999px", minWidth:"18px", height:"18px", padding:"0 5px", display:"inline-flex", alignItems:"center", justifyContent:"center", boxSizing:"border-box" }}>{e}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );

  // ── the sticky footer: the summary, then back / next / save ──
  const metric = (label, term, value, color, note) => (
    <div style={{ flex:"1 1 0", minWidth:0 }}>
      <dt style={{ fontSize:"12px", color:T.textSecondary, whiteSpace:isPhone ? "normal" : "nowrap", display:"flex", alignItems:"center", gap:"4px" }}>{label}{term && <TermHint term={term}/>}</dt>
      <dd style={{ margin:"2px 0 0" }}>
        <span className={tpIsWords(value) ? undefined : "n"} dir={tpIsWords(value) ? (isRTL ? "rtl" : "ltr") : undefined} style={{ fontSize:"18px", fontWeight:700, color:color || T.textPrimary, whiteSpace:"nowrap" }}>{value}</span>
        {note && <div style={{ fontSize:"11px", color:T.textSecondary, whiteSpace:isPhone ? "normal" : "nowrap" }}>{note}</div>}
      </dd>
    </div>
  );
  const btnBase = { height:"44px", borderRadius:"10px", fontSize:"14px", fontWeight:700, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" };
  const backBtn = (label, onClick) => <button type="button" data-step="back" onClick={onClick} style={{ ...btnBase, padding:"0 16px", border:`1.5px solid ${T.textPrimary}`, background:T.bgCard, color:T.textPrimary, flex:isPhone ? "1 1 0" : "none" }}>{label}</button>;
  const nextBtn = (label, onClick) => <button type="button" data-step="next" onClick={onClick} style={{ ...btnBase, padding:"0 20px", border:"none", background:T.textPrimary, color:T.bgCard, flex:isPhone ? "2 1 0" : "none" }}>{label}</button>;
  const saveBtn = <button type="button" onClick={save} style={{ ...btnBase, padding:"0 22px", border:"none", background:T.primary, color:"#fff", flex:isPhone ? "2 1 0" : "none" }}>{S.save}</button>;
  const word = (n) => S.steps[n - 1];
  const backLabel = isPhone ? `${S.arrowBack} ${S.prev}` : `${S.arrowBack} ${fillMessage(S.prevTo, { t:word(step - 1) })}`;
  // a plan opened from its row skips the scope step; going back from the goal window returns to it
  const goalBack = editing && (s1.scope === "pf" || s1.scope === "asset");
  const buttons = isTarget && step >= 2 ? (
    <>{goalBack ? backBtn(S.cancel, onClose) : backBtn(isPhone ? `${S.arrowBack} ${S.prev}` : `${S.arrowBack} ${fillMessage(S.prevTo, { t:word(1) })}`, () => setStep(1))}{saveBtn}</>
  ) : (
    <>
      {step > 1 && backBtn(backLabel, () => setStep(step - 1))}
      {step < 5 && nextBtn(isTarget ? `${S.next} ${S.arrowNext}` : `${fillMessage(S.nextTo, { t:word(step + 1) })} ${S.arrowNext}`, () => goStep(step + 1))}
      {step === 5 && saveBtn}
    </>
  );
  const nErr = shownErrs.length;
  const metrics = step === 1 ? null : isTarget ? (
    <dl aria-label={S.gSumAria} style={{ margin:0, display:"flex", gap:isPhone ? "10px" : "24px", flex:"1 1 auto", minWidth:0 }}>
      {metric(X.gProfit, null, gProfit == null ? "—" : money(gProfit), T.positive,
        gProfit != null ? <span dir={isRTL ? "rtl" : "ltr"} style={{ unicodeBidi:"isolate", whiteSpace:"normal", display:"block" }}>{fillMessage(S.gProfitNote, { a:tpIso(money(gAmt)), r:tpIso(fmt(gRate)), m:tpIso(fq(sched.months)), mw:S.monthW(sched.months) })}</span> : null)}
      {metric(X.gPays, null, sched ? tpPays(isRTL, sched.cnt) : "—", null, gProfit != null && sched ? fillMessage(S.gPerPay, { a:tpIso(money(gProfit / sched.cnt)) }) : null)}
      {!isPhone && metric(X.gMatTitle, TM.maturity, sched ? tpDateTxt(sched.b) : "—", null, sched ? tpAfterStart(S, sched.months) : "")}
    </dl>
  ) : (
    <dl aria-label={S.sumAria} style={{ margin:0, display:"flex", gap:isPhone ? "10px" : "24px", flex:"1 1 auto", minWidth:0 }}>
      {metric(X.risk, TM.risk, riskPct == null ? "—" : `${fmt(riskPct)}%`, riskPct != null ? T.negative : null, riskAmt != null ? tpIso(`${money(riskAmt)} ${k.cur || ""}`.trim()) : (isPct && riskPct != null ? (s1.scope === "planPf" ? S.onEx : X.perAsset) : ""))}
      {metric(<span className="n">R:R</span>, TM.rr, rr == null || rr <= 0 ? "—" : fmt(rr, 1), warnRR ? T.warning : null, "")}
      {metric(X.avg, TM.avg, avgTxt, null, isPct ? X.fromCost : X.afterDca)}
    </dl>
  );
  const footer = (
    <div style={{ position:"sticky", bottom:"-20px", margin:"0 -22px -20px", padding:`12px ${isPhone ? 16 : 22}px`, background:T.bgCard, borderTop:`1px solid ${T.border}`, boxShadow:"0 -6px 16px rgba(15,23,42,0.06)", zIndex:3 }}>
      <div style={{ display:"flex", alignItems:"center", gap:isPhone ? "10px" : "24px" }}>
        {metrics || <div style={{ flex:"1 1 auto" }}/>}
        {!isPhone && <div style={{ display:"flex", gap:"8px", alignItems:"center", flex:"none" }}>{buttons}</div>}
      </div>
      {!isTarget && step > 1 && warnRR && <div role="status" style={{ marginTop:"6px", fontSize:"12px", color:T.warning }}><span className="n">R:R</span> {S.rrWarn}</div>}
      {step > 1 && nErr > 0 && <div role="alert" style={{ marginTop:"6px", fontSize:"12px", fontWeight:600, color:T.negative }}>{nErr === 1 ? S.bannerOne : fillMessage(S.banner, { n:errTxt(nErr) })}</div>}
      {isPhone && <div style={{ display:"flex", gap:"8px", marginTop:"10px" }}>{buttons}</div>}
    </div>
  );

  // ── the goal plan: one window, no steps ──
  const gField = (fkey, label, type = "number", suffix = "") => {
    const err = shownErrs.includes(fkey) && errs[fkey];
    return (
      <div style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0 }}>
        <label htmlFor={`tpf-${fkey}`} style={{ fontSize:"12px", fontWeight:700, color:T.textInk2 }}>{label}</label>
        {type === "number" ? numField({ id:`tpf-${fkey}`, value:vals[fkey] ?? "", onChange:(e) => setVals({ [fkey]:e.target.value }), suffix, bad:Boolean(err), label, errId:`tpe-${fkey}`, grow:"0 0 auto" })
          : <DateField id={`tpf-${fkey}`} label={label} value={vals[fkey] ?? ""} onChange={(v) => setVals({ [fkey]:v })} invalid={Boolean(err)} describedBy={err ? `tpe-${fkey}` : undefined}/>}
        {errLine(`tpe-${fkey}`, err)}
      </div>
    );
  };
  const retErr = shownErrs.includes("rate") && errs.rate;
  const retMeans = retErr || gRateIn == null ? "" : gRm === "amt" ? (gRate == null ? "" : fillMessage(S.gRetPct, { p:tpIso(fq(gRate)) }))
    : (gAmt != null ? fillMessage(S.gRetAmt, { a:tpIso(`${money((gAmt * gRateIn) / 100)} ${k.cur}`) }) : "");
  const segRow = (label, options, value, onChange) => (
    <div style={{ display:"flex", flexDirection:"column", gap:"6px" }}>
      <div style={{ fontSize:"12px", fontWeight:700, color:T.textInk2 }}>{label}</div>
      <div style={{ display:"flex", flexWrap:"wrap" }}><SegControl label={label} options={options} value={value} onChange={onChange} size={isPhone ? 40 : 34} wrap/></div>
    </div>
  );
  const goalView = (
    <div style={{ display:"flex", flexDirection:"column", gap:"14px" }}>
      <p style={{ margin:0, fontSize:"12px", color:T.textInk2, lineHeight:1.7 }}>{k.noAmount ? (k.pf ? S.gIntroPf : S.gIntroPp) : S.gIntro}</p>
      {!(k.noAmount && !(gAmt > 0)) && <GoalPath sched={sched} profit={gProfit} isRTL={isRTL} money={money} planned={s1.scope === "planPf" || s1.scope === "planAsset"}/>}
      <div style={{ display:"grid", gridTemplateColumns:isPhone ? "1fr" : "1fr 1fr", gap:"12px" }}>
        <div style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0 }}>
          {gField("amount", X.gAmount, "number", k.cur)}
          {k.noAmount && (k.pf && k.defAmt != null ? (
            Math.abs((gAmt ?? -1) - k.defAmt) < 0.005
              ? <div style={hpStyle}>{fillMessage(S.pfAmtFrom, { a:tpIso(money(k.defAmt)) })}</div>
              : <div style={{ ...hpStyle, display:"flex", flexWrap:"wrap", gap:"6px", alignItems:"baseline" }}>
                  <span>{fillMessage(S.pfAmtChanged, { a:tpIso(money(k.defAmt)) })}</span>
                  <button type="button" onClick={() => setVals({ amount:tpS(k.defAmt) })} style={{ border:"none", background:"none", padding:0, color:T.primary, fontWeight:700, fontSize:"inherit", cursor:"pointer", textDecoration:"underline", fontFamily:"inherit" }}>{S.pfAmtReset}</button>
                </div>
          ) : (!(gAmt > 0) && <div style={hpStyle}>{S.ppAmtEmpty}</div>))}
        </div>
        <div style={{ display:"flex", flexDirection:"column", gap:"4px", minWidth:0 }}>
          <label htmlFor="tpf-rate" style={{ fontSize:"12px", fontWeight:700, color:T.textInk2 }}>{X.gRate}</label>
          <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>
            {numField({ id:"tpf-rate", value:vals.rate ?? "", onChange:(e) => setVals({ rate:e.target.value }), suffix:gRm === "amt" ? k.cur : "%", bad:Boolean(retErr), label:X.gRate, errId:"tpe-rate" })}
            <SegControl label={S.gRetSeg} options={[{ key:"pct", label:"%" }, { key:"amt", label:S.mAmt }]} value={gRm} size={isPhone ? 40 : 34}
              onChange={(nm) => { const r = gRateIn; const conv = r == null || !(gAmt > 0) ? (vals.rate ?? "") : tpS(nm === "amt" ? (gAmt * r) / 100 : (r / gAmt) * 100); setVals({ rm:nm, rate:conv }); }}/>
          </div>
          {retMeans && <div style={hpStyle}>{retMeans}</div>}
          {errLine("tpe-rate", retErr)}
        </div>
        {gField("start", X.gStart, "date")}
        {gField("end", X.gEnd, "date")}
      </div>
      {segRow(S.gFreq, GOAL_FREQUENCIES.map((f) => ({ key:f, label:S.freq[f] })), vals.freq || "quarterly", (f) => setVals({ freq:f }))}
      {segRow(S.gMat, GOAL_AT_MATURITY.map((m) => ({ key:m, label:G.mat[m] })), vals.mat || "renew", (m) => setVals({ mat:m }))}
      {vals.mat === "moveToPortfolio" && <div style={{ display:"flex" }}>{field1(X.gMoveTo, <select aria-label={X.gMoveTo} value={vals.moveTo || ""} onChange={(e) => setVals({ moveTo:e.target.value })} style={selectStyle(false)}>
        <option value="">{X.pickPf}</option>{portfolios.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>)}</div>}
      {textareaEl}
      {groupErr("empty")}
    </div>
  );

  const headLine = step >= 2 && (
    <p style={{ margin:0, fontSize:"12px", color:T.textSecondary, lineHeight:1.6 }}>
      <strong style={{ color:T.textInk2 }}>{scopeName}</strong> · <span>{targetText}</span> · {isTarget ? X.goalPlan : X.pricePlan}
    </p>
  );
  return (
    <MoneyMaskContext.Provider value={false}>
      <Modal title={editing ? X.editTitle : X.newTitle} onClose={onClose} maxWidth="820px">
        <div ref={rootRef} dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font, color:T.textPrimary }}>
          {!isTarget && stepBar}
          <div style={{ display:"flex", flexDirection:"column", gap:"14px", paddingTop:isTarget ? 0 : "14px", paddingBottom:"14px" }}>
            {headLine}
            {step === 1 ? step1View : isTarget ? goalView : stepBody}
          </div>
          {footer}
        </div>
      </Modal>
    </MoneyMaskContext.Provider>
  );
}

// CR-31: the question shown when a real asset / portfolio is added with the name or symbol of a planned one.
// link: { kind:"asset"|"portfolio", planned, targetId }
const TP_LINK_TX = {
  ar: { title:"ربط الخطة المخططة", yes:"اربط الخطة", no:"لا، أبقها مخططة",
    asset:"لديك خطة مخططة للأصل {name} في هذه المحفظة. هل تربطها بالأصل الذي أضفته؟",
    assetNote:"إذا ربطتها، تصبح خطة هذا الأصل، وتُحسب النسب من تكلفته الحقيقية بدل سعر الدخول المخطط.",
    portfolio:"لديك محفظة مخططة باسم {name}. هل تربطها بالمحفظة التي أضفتها؟",
    portfolioNote:"إذا ربطتها، تصبح خطتها خطة هذه المحفظة، وتنتقل أصولها المخططة ({n}) إليها كأصول مخططة." },
  en: { title:"Link the planned plan", yes:"Link the plan", no:"No, keep it planned",
    asset:"You have a planned plan for {name} in this portfolio. Link it to the asset you added?",
    assetNote:"If you link it, it becomes this asset's plan, and percentages are worked out from its real cost instead of the planned entry price.",
    portfolio:"You have a planned portfolio named {name}. Link it to the portfolio you added?",
    portfolioNote:"If you link it, its plan becomes this portfolio's plan, and its planned assets ({n}) move into it as planned assets." },
};
// The levels keep their prices; a % typed from the planned entry is dropped so it is worked out from the real cost.
const tpDropEntryPct = (plan) => {
  if (!plan || typeof plan !== "object") return plan;
  const clean = (e) => {
    if (!e || typeof e !== "object") return e;
    const { input, pct, ...rest } = e;
    return input === "pct" && tpFilled(pct) ? { ...rest, mode:"percentage", value:String(pct) } : rest;
  };
  const out = { ...plan };
  ["stopLoss", "supportFrom", "supportTo", "resistanceFrom", "resistanceTo"].forEach((k) => { if (out[k]) out[k] = clean(out[k]); });
  ["dcaLevels", "takeProfitTargets"].forEach((k) => { if (Array.isArray(out[k])) out[k] = out[k].map(clean); });
  return out;
};
function PlanLinkPrompt({ link, onClose }) {
  const { db, patchItem, hardDeleteItem, isRTL } = useApp();
  const X = TP_LINK_TX[isRTL ? "ar" : "en"];
  if (!link?.planned) return null;
  const pl = link.planned;
  const kids = link.kind === "portfolio" ? visible(db?.plannedAssets || []).filter((a) => a.plannedPortfolioId === pl.id) : [];
  const name = `${pl.name || "—"}${link.kind === "asset" && pl.symbol ? ` (${pl.symbol})` : ""}`;
  const doLink = () => {
    if (link.kind === "asset") {
      if (pl.tradingPlan) patchItem("investments", link.targetId, { tradingPlan:{ ...tpDropEntryPct(pl.tradingPlan), updatedAt:new Date().toISOString() } });
      hardDeleteItem("plannedAssets", pl.id);
    } else {
      if (pl.tradingPlan) patchItem("portfolios", link.targetId, { tradingPlan:{ ...pl.tradingPlan, updatedAt:new Date().toISOString() } });
      // move its planned assets first: deleting the planned portfolio deletes what is still inside it
      kids.forEach((a) => patchItem("plannedAssets", a.id, { portfolioId:link.targetId, plannedPortfolioId:"" }));
      hardDeleteItem("plannedPortfolios", pl.id);
    }
    onClose();
  };
  return (
    <Modal title={X.title} onClose={onClose} maxWidth="480px" zIndex={400} closeOnEsc>
      <div dir={isRTL ? "rtl" : "ltr"} style={{ display:"flex", flexDirection:"column", gap:"10px" }}>
        <div style={{ fontSize:"14px", color:T.textPrimary, lineHeight:1.7 }}>{fillMessage(link.kind === "asset" ? X.asset : X.portfolio, { name:tpIso(name) })}</div>
        <div style={{ fontSize:"12px", color:T.textSecondary, lineHeight:1.7 }}>{fillMessage(link.kind === "asset" ? X.assetNote : X.portfolioNote, { n:kids.length })}</div>
        <div style={{ display:"flex", justifyContent:"flex-end", gap:"8px", flexWrap:"wrap", marginTop:"6px" }}>
          <Btn variant="secondary" onClick={onClose}>{X.no}</Btn>
          <Btn onClick={doLink}>{X.yes}</Btn>
        </div>
      </div>
    </Modal>
  );
}

// A section of the plan window that folds (aria-expanded / aria-controls on its head button).
function TpSection({ id, title, term, dot, open, onToggle, errCount, errLabel, summary, isRTL, children }) {
  const bodyId = `tp-sec-${id}`;
  return (
    <section style={{ border:`1px solid ${errCount ? T.negative : T.border}`, borderRadius:"12px", background:T.bgCard }}>
      <div style={{ display:"flex", alignItems:"center", gap:"8px", padding:"0 12px" }}>
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={bodyId}
          style={{ flex:1, minWidth:0, minHeight:"48px", display:"flex", alignItems:"center", gap:"8px", border:"none", background:"transparent", color:T.textPrimary, cursor:"pointer", fontFamily:"inherit", textAlign:"start", padding:0 }}>
          <span aria-hidden="true" style={{ width:"8px", height:"8px", borderRadius:"50%", background:dot, flex:"none" }}/>
          <span style={{ fontSize:"14px", fontWeight:700, flex:"none" }}>{title}</span>
          {errCount > 0 && <span style={{ fontSize:"11px", fontWeight:700, color:"#fff", background:T.negative, borderRadius:"999px", padding:"1px 8px", whiteSpace:"nowrap", flex:"none" }}>{errLabel}</span>}
          {!open && summary && <span style={{ fontSize:"12px", color:T.textSecondary, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", flex:"1 1 auto" }}>{summary}</span>}
        </button>
        {term && <TermHint term={term}/>}
        <span aria-hidden="true" style={{ color:T.textSecondary, fontSize:"12px", flex:"none" }}>{open ? "▾" : (isRTL ? "◂" : "▸")}</span>
      </div>
      <div id={bodyId} hidden={!open} style={{ padding:"0 12px 12px", display:open ? "flex" : "none", flexDirection:"column", gap:"10px" }}>{open && children}</div>
    </section>
  );
}

// Expanded row detail: funding breakdown + transaction ledger
function InvestmentDetailExpanded({ inv, txs, db }) {
  const { t, isRTL } = useApp();
  const income  = txIncome(txs);
  const expense = txExpense(txs);
  const currency = portfolioCurrency(db, inv.portfolioId);
  const ledger = isCashInvestment(inv) ? buildCashStatement(db, inv) : buildInvestmentLedger(db, inv);
  const ledgerLabels = { income:t.income, expense:t.expense, buy:t.buy, sell:t.sell, deposit:t.deposit, withdraw:t.withdraw, sale:t.saleProceeds, profit:t.depositedProfits, collection:t.profitsWithdrawn };
  return (
    <div style={{ padding:"16px 20px", background:"rgba(248,250,252,0.75)", borderTop:"1px solid color-mix(in srgb, var(--muted) 22%, transparent)" }}>
      <div className="invest-exp-grid" style={{ width:"100%", display:"grid", gridTemplateColumns:"repeat(3, minmax(0, 1fr))", gap:"14px", alignItems:"start" }}>
        {/* Metrics */}
        <div>
          <div style={{ fontSize:"0.68rem",fontWeight:600,color:T.textMuted,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:"8px",display:"flex",alignItems:"center",gap:"5px" }}>
            <BookOpen size={11}/>{t.fundingBreakdown}
          </div>
          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:"8px" }}>
            {[
              { label:t.principal,    val:fmtMoney(costBasis(inv),{currency}) },
              { label:t.currentValue, val:fmtMoney(curVal(inv, db),{currency}) },
              { label:t.totalIncome,  val:fmtMoney(income,{currency}),  color:T.positive },
              { label:t.expensesLabel, val:fmtMoney(expense,{currency}), color:T.negative },
            ].map(m=>(
              <div key={m.label} style={{ padding:"9px 10px",background:T.bgCard,border:`1px solid ${T.border}`,borderRadius:"8px" }}>
                <div style={{ fontSize:"0.62rem",color:T.textMuted,marginBottom:"3px" }}>{m.label}</div>
                <div style={{ fontSize:"0.82rem",fontWeight:600,color:m.color||T.textPrimary }}>{m.val}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Recent transactions */}
        <div>
          <div style={{ fontSize:"0.68rem",fontWeight:600,color:T.textMuted,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:"8px",display:"flex",alignItems:"center",gap:"5px" }}>
            <DollarSign size={11}/>{t.transactionLedger}
          </div>
          {/* CR-25: every type (income, expense, buy, sell; the cash movements for cash), newest first. */}
          {ledger.length===0
            ? <EmptyState text={t.noRecords}/>
            : (
              <div style={{ maxHeight:"160px",overflowY:"auto",borderRadius:"8px",border:`1px solid ${T.border}` }}>
                {ledger.slice(0,6).map((row,i)=>(
                  <div key={row.key} style={{ display:"flex",justifyContent:"space-between",alignItems:"center",gap:"8px",padding:"7px 10px",borderBottom:i<Math.min(ledger.length,6)-1?`1px solid ${T.border}`:"none",fontSize:"0.74rem",opacity:row.cancelled?0.6:1 }}>
                    <div style={{ display:"flex",alignItems:"center",gap:"6px",minWidth:0 }}>
                      <span style={{ fontSize:"0.64rem",fontWeight:700,color:LEDGER_COLORS[row.kind],padding:"1px 7px",borderRadius:"100px",background:`${tint(LEDGER_COLORS[row.kind], 9)}`,whiteSpace:"nowrap" }}>{ledgerLabels[row.kind]}</span>
                      {row.record?.category && row.source === "tx" && <span style={{ fontWeight:500,color:T.textPrimary,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap" }}>{row.record.category}</span>}
                      <span style={{ color:T.textMuted,fontSize:"0.66rem",whiteSpace:"nowrap" }} dir="ltr">{formatDateDisplay(row.date)}</span>
                    </div>
                    <span style={{ fontWeight:600,color:LEDGER_COLORS[row.kind], whiteSpace:"nowrap", textDecoration:row.cancelled?"line-through":"none" }}>
                      {fmtMoney(row.amount,{currency})}
                    </span>
                  </div>
                ))}
              </div>
            )
          }
        </div>

        {/* Funding sources */}
        <div>
          <div style={{ fontSize:"0.68rem",fontWeight:600,color:T.textMuted,textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:"8px" }}>
            {t.source}
          </div>
          {(inv.funding||[]).length === 0 ? (
            <EmptyState text={t.noRecords} />
          ) : (
            <div style={{ border:`1px solid ${T.border}`, borderRadius:"8px", overflow:"hidden" }}>
              {(inv.funding||[]).map((item, idx) => (
                <div key={idx} style={{ display:"flex",justifyContent:"space-between",gap:"8px",padding:"8px 10px",fontSize:"0.74rem",borderBottom:idx<(inv.funding||[]).length-1?`1px solid ${T.border}`:"none" }}>
                  <span style={{ color:T.textPrimary, fontWeight:500 }}>{item.source || "—"}</span>
                  <span style={{ color:T.textSecondary, whiteSpace:"nowrap" }}>{item.amount ? fmtMoney(item.amount,{currency}) : "—"}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════════
// TRANSACTIONS TAB
// ═══════════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════════
// CR-21 — BUY / SELL / DEPOSIT / WITHDRAW
// ═══════════════════════════════════════════════════════════════════════════════
const fillTemplate = (template, values) =>
  Object.entries(values || {}).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), String(template || ""));
const newRecordId = () => `${Date.now()}_${Math.random().toString(36).slice(2)}`;
const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;
const isPortfolioActiveForCash = (portfolio) => {
  const status = String(portfolio?.status || "Active").toLowerCase();
  return !["paused", "closed", "cancelled", "canceled"].some((s) => status.includes(s));
};

// Splits `target` over the available rows in proportion to what each source holds.
function proportionalFunding(available, target) {
  const rows = (available || []).filter((row) => num(row.amount) > 0);
  const total = rows.reduce((sum, row) => sum + num(row.amount), 0);
  if (!rows.length || total <= 0 || !(target > 0)) return rows.map((row) => ({ source: row.source, amount: "" }));
  // Taking out everything (within the money tolerance): each source gives exactly what it
  // holds, so no source is left a fraction below zero by rounding.
  if (Math.abs(target - total) <= MONEY_TOLERANCE) return rows.map((row) => ({ source: row.source, amount: String(cleanMoney(num(row.amount))) }));
  let used = 0;
  return rows.map((row, idx) => {
    const share = idx === rows.length - 1 ? roundMoney(target - used) : roundMoney((num(row.amount) / total) * target);
    const amount = Math.min(share, cleanMoney(num(row.amount))); // never more than the source holds
    used += amount;
    return { source: row.source, amount: String(amount) };
  });
}

// The add / edit form of TradeWindow. CR-25: lockScope keeps the preset portfolio and
// investment (opened from an investment). typedRef: tells the window about unsaved input.
function TradeForm({ kind, trade = null, presetPortfolioId = "", presetInvestmentId = "", onCancel, onSaved, lockScope = false, typedRef }) {
  const { db, tryUpdateDb, t, isRTL } = useApp();
  const phone = useIsMobile(PHONE_WINDOW);
  const isCashKind = kind === TRADE_KINDS.DEPOSIT || kind === TRADE_KINDS.WITHDRAW;
  const isOutflow = kind === TRADE_KINDS.SELL || kind === TRADE_KINDS.WITHDRAW;
  const allInvestments = db?.investments || [];
  const portfolios = visible(db?.portfolios || []);
  const [form, setForm] = useState(() => ({
    portfolioId: trade?.portfolioId || presetPortfolioId || "",
    investmentId: trade?.investmentId || presetInvestmentId || "",
    date: trade?.date || todayIso(),
    mode: "qp",
    quantity: trade?.quantity ?? "",
    price: isCashKind ? "1" : (trade?.price ?? ""),
    amount: trade?.amount ?? "",
    funding: trade ? parseFundingRows(trade.funding) : [{ source: "", amount: "" }],
    keepPrice: Boolean(trade?.keepPrice),
    notes: trade?.notes || "",
  }));
  const [fundingTouched, setFundingTouched] = useState(Boolean(trade));
  const [error, setError] = useState("");
  const baselineRef = useRef(null);
  if (baselineRef.current === null) baselineRef.current = JSON.stringify(form);
  // Funding filled in by the app (not typed) does not count as unsaved input.
  typedRef.current = () => fundingTouched !== Boolean(trade)
    || JSON.stringify({ ...form, funding: null }) !== JSON.stringify({ ...JSON.parse(baselineRef.current), funding: null });
  const [invalid, setInvalid] = useState({}); // CR-33: the wrong fields have a red frame
  const set = (key) => (value) => { setInvalid((prev) => ({ ...prev, [key]:false })); setForm((prev) => ({ ...prev, [key]: value })); };
  // Shows the reason and marks the fields; nothing was saved.
  const refuse = (message, fields = {}) => { setError(message); setInvalid(fields); return false; };

  const portfolio = (db?.portfolios || []).find((p) => p.id === form.portfolioId) || null;
  const cashInv = isCashKind ? cashInvestmentOf(allInvestments, form.portfolioId) : null;
  const investmentId = isCashKind ? (cashInv?.id || "") : form.investmentId;
  const investment = allInvestments.find((inv) => inv.id === investmentId) || null;
  const currency = portfolioCurrency(db, form.portfolioId);
  const investmentOptions = visible(allInvestments).filter((inv) => inv.portfolioId === form.portfolioId && !isCashInvestment(inv));

  // Numbers typed in the form.
  const price = isCashKind ? 1 : num(form.price);
  const quantity = isCashKind ? num(form.amount) : (form.mode === "qp" ? num(form.quantity) : (price > 0 ? num(form.amount) / price : 0));
  const amount = isCashKind ? num(form.amount) : (form.mode === "qp" ? num(form.quantity) * price : num(form.amount));

  // What the investment / cash holds before this trade (the trade being edited left out).
  const otherTrades = useMemo(() => (db?.trades || []).filter((x) => x.investmentId === investmentId && x.id !== trade?.id), [db?.trades, investmentId, trade?.id]);
  const before = useMemo(() => replayInvestmentTrades(otherTrades.filter((x) => String(x.date || "") <= String(form.date || ""))), [otherTrades, form.date]);
  const cashBefore = useMemo(() => {
    if (!isCashKind || !cashInv) return null;
    const withoutThis = { ...db, trades: (db?.trades || []).filter((x) => x.id !== trade?.id) };
    return replayCash(cashEntries(withoutThis, form.portfolioId, cashInv.id).filter((entry) => String(entry.date || "") <= String(form.date || "")));
  }, [isCashKind, cashInv, db, trade?.id, form.portfolioId, form.date]);

  const saleCost = kind === TRADE_KINDS.SELL ? quantity * before.avgPrice : 0;
  const available = kind === TRADE_KINDS.SELL ? before.funding : (kind === TRADE_KINDS.WITHDRAW ? (cashBefore?.funding || []) : []);
  const availableTotal = available.reduce((sum, row) => sum + num(row.amount), 0);
  // Assumption (sent to the BA): an investment with no recorded funding has nothing to deduct.
  const needsFunding = !(kind === TRADE_KINDS.SELL && availableTotal <= MONEY_TOLERANCE);
  const fundingTarget = kind === TRADE_KINDS.SELL ? saleCost : amount;

  useEffect(() => {
    if (!isOutflow || fundingTouched) return;
    setForm((prev) => ({ ...prev, funding: proportionalFunding(available, fundingTarget) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOutflow, fundingTouched, fundingTarget, JSON.stringify(available)]);

  const sourceOptions = isOutflow
    ? available.map((row) => ({ value: row.source, label: `${row.source || "—"} (${t.fundingAvailable}: ${fmtMoneyText(num(row.amount), { currency })})` }))
    : (db?.settings?.fundingSources || []).map((s) => ({ value: s, label: s }));
  const fundingRows = form.funding || [];
  const fundingSum = fundingRows.reduce((sum, row) => sum + num(row.amount), 0);
  const updateRow = (idx, key, value) => {
    setFundingTouched(true);
    setInvalid((prev) => ({ ...prev, funding:false }));
    setForm((prev) => ({ ...prev, funding: prev.funding.map((row, i) => (i === idx ? { ...row, [key]: value } : row)) }));
  };

  // Returns true when the transaction was saved.
  const handleSave = (choice) => {
    setError(""); setInvalid({});
    if (focusBadDate()) return false; // CR-32
    if (!form.portfolioId || !investmentId || !form.date) return refuse(t.requiredFieldsError, { portfolioId:!form.portfolioId, investmentId:!investmentId, date:!form.date });
    const amountField = isCashKind || form.mode === "ap" ? "amount" : "quantity";
    if (!(quantity > 0) || !(price > 0) || !(amount > 0)) return refuse(t.positiveNumberRequired, { price: !isCashKind && !(price > 0), [amountField]: !(num(form[amountField]) > 0) });
    if (isCashKind) {
      if (portfolio?.is_hidden) return refuse(t.portfolioArchivedNoCash);
      if (kind === TRADE_KINDS.DEPOSIT && !isPortfolioActiveForCash(portfolio)) return refuse(t.depositNotActive);
    }
    // CR-34: more than what is there on the trade's date is said first, before the funding
    // split (which can't add up anyway). Same limits as the trade rules in lib/trades.js.
    const cashBalance = num(cashBefore?.balance);
    if (kind === TRADE_KINDS.SELL && cleanMoney(quantity) - before.quantity > 1e-9) {
      const held = Math.max(0, cleanMoney(before.quantity)).toLocaleString("en-US", { maximumFractionDigits: 9 });
      return refuse(fillTemplate(t.notEnoughQuantity, { n: `\u2066${held}\u2069` }), { [amountField]:true });
    }
    if (kind === TRADE_KINDS.WITHDRAW && amount - cashBalance > MONEY_TOLERANCE) {
      // The amount with the currency sign, like the balance box above.
      const [textBefore, textAfter] = t.notEnoughBalance.split("{n}");
      return refuse(<>{textBefore}{fmtMoney(Math.max(0, cashBalance), { currency })}{textAfter}</>, { amount:true });
    }
    const rows = fundingRows.filter((row) => String(row.source || "").trim() || String(row.amount || "").trim());
    if (rows.some((row) => !String(row.source || "").trim())) return refuse(t.fundingRowSourceRequired, { funding:"source" });
    if (needsFunding) {
      const total = rows.reduce((sum, row) => sum + num(row.amount), 0);
      if (Math.abs(total - fundingTarget) > MONEY_TOLERANCE) {
        const template = kind === TRADE_KINDS.SELL ? t.fundingMustEqualCost : t.fundingMustEqualAmount;
        return refuse(fillTemplate(template, { amount: fundingTarget.toFixed(2) }), { funding:"amount" });
      }
    }
    // A deduction a rounding step above what its source holds (within the tolerance) takes
    // exactly what the source holds; a withdrawal of the whole balance likewise.
    const heldBy = new Map(available.map((row) => [row.source, num(row.amount)]));
    const savedRows = rows.map((row) => {
      const held = heldBy.get(row.source);
      const value = num(row.amount);
      const clamped = isOutflow && held !== undefined && value > held && value - held <= MONEY_TOLERANCE ? held : value;
      return { source: row.source, amount: String(cleanMoney(clamped)) };
    });
    const savedAmount = kind === TRADE_KINDS.WITHDRAW && amount > cashBalance && amount - cashBalance <= MONEY_TOLERANCE ? cashBalance : amount;
    const savedQuantity = isCashKind ? savedAmount : quantity;
    const record = {
      ...(trade || {}),
      id: trade?.id || newRecordId(),
      portfolioId: form.portfolioId,
      investmentId,
      kind,
      date: form.date,
      quantity: String(cleanMoney(savedQuantity)),
      price: String(price),
      amount: String(cleanMoney(savedAmount)),
      funding: needsFunding ? savedRows : [],
      keepPrice: !isCashKind && Boolean(form.keepPrice),
      notes: form.notes || "",
      created_at: trade?.created_at || new Date().toISOString(),
    };
    const timestamp = new Date().toISOString();
    const historyId = newRecordId();
    const result = tryUpdateDb((prev) => {
      const trades = trade ? (prev.trades || []).map((x) => (x.id === trade.id ? record : x)) : [...(prev.trades || []), record];
      const next = { ...prev, trades };
      if (record.keepPrice) {
        // "Don't affect the current price": the current price becomes the new average.
        const replay = replayInvestmentTrades(trades.filter((x) => x.investmentId === investmentId));
        const target = (prev.investments || []).find((inv) => inv.id === investmentId);
        next.investments = (prev.investments || []).map((inv) => (inv.id === investmentId ? { ...inv, currentPrice: String(replay.avgPrice), inheritPrice: false } : inv));
        next.priceHistory = [...(prev.priceHistory || []), {
          id: historyId, created_at: timestamp, timestamp, investmentId,
          investmentName: target?.name || "—", purchasePrice: String(replay.avgPrice), currentPrice: String(replay.avgPrice),
        }];
      }
      return next;
    });
    // CR-33: refused (more than the quantity, the balance or a source holds, or no editing
    // while a backup is previewed): the window stays open with what was typed and the reason.
    if (!result.ok) return refuse(result.message || t.notSavedPreview, result.code ? { [/unding/.test(result.code) ? "funding" : amountField]: /unding/.test(result.code) ? "amount" : true } : {});
    onSaved({ id: record.id, isNew: !trade, kind, portfolioId: record.portfolioId }, choice);
    return true;
  };

  const infoBox = (label, value) => (
    <div style={{ padding:"8px 12px", border:`1px solid ${T.border}`, borderRadius:"10px", background:T.bgApp, fontSize:"0.8rem" }}>
      <div style={{ color:T.textMuted, fontSize:"0.72rem" }}>{label}</div>
      <div style={{ color:T.textPrimary, fontWeight:700 }}>{value}</div>
    </div>
  );

  return (
    <MoneyMaskContext.Provider value={false}>
      {trade || lockScope ? (
        <>
          <FormField label={t.portfolio} required><LockedField value={portfolio?.name}/></FormField>
          <FormField label={t.investment} required><LockedField value={investment?.name}/></FormField>
        </>
      ) : isCashKind ? (
        <FormField label={t.investment}><Input value={cashInv?.name || "—"} isRTL={isRTL} readOnly/></FormField>
      ) : (
        <>
          <FormField label={t.portfolio} required>
            <Select value={form.portfolioId} invalid={invalid.portfolioId} onChange={(e) => { setInvalid({}); setForm((prev) => ({ ...prev, portfolioId: e.target.value, investmentId: "" })); }}
              options={portfolios.map((p) => ({ value: p.id, label: p.name }))} placeholder={t.selectPortfolio} isRTL={isRTL}/>
          </FormField>
          <FormField label={t.investment} required>
            <Select value={form.investmentId} invalid={invalid.investmentId} onChange={(e) => set("investmentId")(e.target.value)}
              options={investmentOptions.map((inv) => ({ value: inv.id, label: inv.name }))} placeholder={t.selectInvestment} isRTL={isRTL}/>
          </FormField>
        </>
      )}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"10px", marginBottom:"14px" }}>
        {isCashKind
          ? infoBox(t.cashBalance, fmtMoney(cashBefore?.balance || 0, { currency }))
          : infoBox(t.holdingQuantity, (investmentId ? before.quantity : 0).toLocaleString("en-US", { maximumFractionDigits: 6 }))}
        {!isCashKind && infoBox(t.avgPurchasePrice || "Average purchase price", fmtMoney(investmentId ? before.avgPrice : 0, { currency }))}
      </div>
      <FormField label={t.date} required><DateField label={t.date} value={form.date} onChange={(v) => set("date")(v)} invalid={invalid.date}/></FormField>
      {isCashKind ? (
        <FormField label={t.amount} required><Input type="number" value={form.amount} invalid={invalid.amount} onChange={(e) => set("amount")(e.target.value)} isRTL={isRTL} placeholder="0.00" style={{ maxWidth:"220px" }}/></FormField>
      ) : (
        <>
          <FormField label={t.enterBy}>
            <Select value={form.mode} onChange={(e) => {
              const mode = e.target.value;
              setForm((prev) => mode === "ap"
                ? { ...prev, mode, amount: prev.amount || (num(prev.quantity) * num(prev.price) ? String(num(prev.quantity) * num(prev.price)) : "") }
                : { ...prev, mode, quantity: prev.quantity || (num(prev.price) > 0 && num(prev.amount) ? String(num(prev.amount) / num(prev.price)) : "") });
            }} options={[{ value:"qp", label:t.byQuantityPrice }, { value:"ap", label:t.byAmountPrice }]} isRTL={isRTL}/>
          </FormField>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:"10px" }}>
            <FormField label={t.quantity} required>
              {form.mode === "qp"
                ? <Input type="number" value={form.quantity} invalid={invalid.quantity} onChange={(e) => set("quantity")(e.target.value)} isRTL={isRTL}/>
                : <Input value={quantity ? String(Number(quantity.toFixed(6))) : ""} isRTL={isRTL} readOnly style={{ color:T.textSecondary }}/>}
            </FormField>
            <FormField label={t.price} required><Input type="number" value={form.price} invalid={invalid.price} onChange={(e) => set("price")(e.target.value)} isRTL={isRTL}/></FormField>
            <FormField label={t.totalAmount} required>
              {form.mode === "ap"
                ? <Input type="number" value={form.amount} invalid={invalid.amount} onChange={(e) => set("amount")(e.target.value)} isRTL={isRTL}/>
                : <Input value={amount ? amount.toFixed(2) : ""} isRTL={isRTL} readOnly style={{ color:T.textSecondary }}/>}
            </FormField>
          </div>
        </>
      )}
      {kind === TRADE_KINDS.SELL && (
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"10px", marginBottom:"14px" }}>
          {infoBox(t.saleCost, fmtMoney(saleCost, { currency }))}
          {infoBox(t.realizedResult, fmtMoney(amount - saleCost, { currency }))}
        </div>
      )}
      {needsFunding && (
        <FormField label={isOutflow ? (kind === TRADE_KINDS.SELL ? t.deductFunding : t.withdraw) : t.splitFunding}>
          <div style={{ display:"grid", gap:"8px" }}>
            {fundingRows.map((row, idx) => { const held = isOutflow ? available.find((x) => x.source === row.source) : null; return (
              <div key={idx} style={{ display:"grid", gridTemplateColumns:phone ? FUNDING_ROW_PHONE : "1fr 140px 32px", gap:`4px ${phone ? 6 : 8}px`, alignItems:"center" }}>
                <Select closedText={held ? row.source || "—" : ""} style={phone ? FUNDING_SELECT_PHONE : undefined} value={row.source} invalid={invalid.funding === "source" && !String(row.source || "").trim()} onChange={(e) => updateRow(idx, "source", e.target.value)} options={sourceOptions} placeholder={t.selectFundingSource || "—"} isRTL={isRTL}/>
                <Input type="number" value={row.amount} invalid={invalid.funding === "amount"} onChange={(e) => updateRow(idx, "amount", e.target.value)} isRTL={isRTL} placeholder="0.00"/>
                <button type="button" onClick={() => { setFundingTouched(true); setForm((prev) => ({ ...prev, funding: prev.funding.filter((_, i) => i !== idx) })); }}
                  style={{ background:"none", border:"none", cursor:"pointer", color:T.textMuted, display:"flex" }}><X size={14}/></button>
                {held && <div data-available style={{ gridColumn:"1 / -1", fontSize:"12px", fontWeight:500, fontVariantNumeric:"tabular-nums", color:T.textMuted }}>{t.fundingAvailableLine}: {fmtMoney(num(held.amount), { currency })}</div>}
              </div>
            ); })}
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px" }}>
              <Btn size="sm" variant="secondary" icon={<Plus size={13}/>} onClick={() => { setFundingTouched(true); setForm((prev) => ({ ...prev, funding: [...(prev.funding || []), { source:"", amount:"" }] })); }}>{t.addFundingSource || "+"}</Btn>
              <span style={{ fontSize:"0.78rem", color: Math.abs(fundingSum - fundingTarget) > MONEY_TOLERANCE ? T.negative : T.textMuted }}>
                {fundingSum.toFixed(2)} / {fundingTarget.toFixed(2)}
              </span>
            </div>
          </div>
        </FormField>
      )}
      {!isCashKind && (
        <label style={{ display:"flex", alignItems:"flex-start", gap:"8px", fontSize:"0.8rem", color:T.textSecondary, marginBottom:"14px", cursor:"pointer" }}>
          <input type="checkbox" checked={Boolean(form.keepPrice)} onChange={(e) => set("keepPrice")(e.target.checked)} style={{ marginTop:"2px" }}/>
          <span>{t.keepPriceLabel}</span>
        </label>
      )}
      <FormField label={t.notes}><Input value={form.notes} onChange={(e) => set("notes")(e.target.value)} isRTL={isRTL} placeholder={`(${t.optional})`}/></FormField>
      <WindowFooter error={error}>
        <Btn style={windowBtnStyle(phone)} variant="secondary" onClick={onCancel}>{t.cancel}</Btn>
        <SaveSplitButton kind="transaction" onSave={handleSave}/>
      </WindowFooter>
    </MoneyMaskContext.Provider>
  );
}

// CR-33: the window of a buy, sell, deposit or withdrawal: add, edit, and a view with all
// its data. entry: { mode: "create" | "edit" | "view", kind, tradeId, presetPortfolioId,
// presetInvestmentId, lockScope, inARow, onSaved }
function TradeWindow({ entry, slot }) {
  const { db, t } = useApp();
  const windows = useWindows();
  const phone = useIsMobile(PHONE_WINDOW);
  const [tradeId, setTradeId] = useState(entry.tradeId || "");
  const [mode, setMode] = useState(entry.mode);
  const [editFromView, setEditFromView] = useState(false);
  const typedRef = useRef(null); // the form says here whether it has unsaved input
  const trade = tradeId ? (db?.trades || []).find((x) => x.id === tradeId) || null : null;
  const kind = trade?.kind || entry.kind;
  const investment = (db?.investments || []).find((inv) => inv.id === trade?.investmentId) || null;
  const gone = useRecordGone({ id:tradeId, record:trade, viewing:mode === "view", onGone:slot.close });

  const title = mode === "view" ? t.viewTradeTitle[kind] : mode === "edit" ? t.editTradeTitle[kind]
    : { buy: t.buy, sell: t.sell, deposit: t.deposit, withdraw: t.withdraw }[kind];
  const label = [title, investment?.name].filter(Boolean).join(" · ");
  useEffect(() => { slot.setLabel(label); });

  const keepTyped = () => mode !== "view" && Boolean(typedRef.current?.()) && !window.confirm(t.discardChangesConfirm);
  const requestClose = () => { if (!keepTyped()) slot.close(); };
  const cancelForm = () => {
    if (keepTyped()) return;
    if (mode === "edit" && editFromView) setMode("view"); else slot.close();
  };
  const saved = (info, choice) => {
    entry.onSaved?.(info);
    if (info.isNew) windows.noteNew("trades", info.id);
    if (choice === "close") { slot.close(); return; }
    if (info.isNew) {
      setTradeId(info.id); slot.setPortfolio(info.portfolioId);
      if (entry.inARow) slot.replaceOpener();
    }
    setMode("view");
  };
  if (gone) return null;
  const addOption = mode === "view" ? transactionTypeOptions(investment, t, db, true).find((option) => option.key === kind) : null;
  const offReason = addOption?.disabled ? addOption.hint : "";
  const cell = windowBtnStyle(phone);
  const add = addOption && <WindowAddButton full label={t.addNewTransaction} reason={offReason}
    onClick={() => openAddTransaction(windows, investment, kind, { inARow:true, onSaved:entry.onSaved })}/>;
  return (
    <Modal slot={slot} onClose={requestClose} closeOnEsc title={mode === "create" ? title : (
      <WindowTitle title={title} name={investment?.name}/>
    )}>
      {mode === "view" ? (
        <>
          <TradeDetails trade={trade} investment={investment}/>
          <WindowFooter note={offReason}>
            {!phone && add}
            <Btn style={cell} onClick={() => { setEditFromView(true); setMode("edit"); }}>{t.editInModal}</Btn>
            <Btn style={cell} variant="secondary" onClick={slot.close}>{t.returnLabel}</Btn>
            {phone && add}
          </WindowFooter>
        </>
      ) : (
        <TradeForm kind={kind} trade={mode === "edit" ? trade : null} presetPortfolioId={entry.presetPortfolioId} presetInvestmentId={entry.presetInvestmentId}
          lockScope={Boolean(entry.lockScope)} typedRef={typedRef} onCancel={cancelForm} onSaved={saved}/>
      )}
    </Modal>
  );
}

// All the data of one buy, sell, deposit or withdrawal.
function TradeDetails({ trade, investment }) {
  const { db, t } = useApp();
  const maskText = useMaskText();
  const phone = useIsMobile(PHONE_WINDOW);
  const currency = portfolioCurrency(db, trade.portfolioId);
  const isCashKind = trade.kind === TRADE_KINDS.DEPOSIT || trade.kind === TRADE_KINDS.WITHDRAW;
  const incoming = trade.kind === TRADE_KINDS.BUY || trade.kind === TRADE_KINDS.DEPOSIT;
  const funding = parseFundingRows(trade.funding);
  const full = { gridColumn:"1 / -1" };
  return (
    <div style={{ display:"grid", gridTemplateColumns:phone ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap:"10px" }}>
      <ReadOnlyField label={t.portfolio} value={(db?.portfolios || []).find((p) => p.id === trade.portfolioId)?.name}/>
      <ReadOnlyField label={t.investment} value={investment?.name}/>
      <ReadOnlyField label={t.tradeKind}>
        <Chip color={incoming ? T.info : T.warning}>{{ buy:t.buy, sell:t.sell, deposit:t.deposit, withdraw:t.withdraw }[trade.kind]}</Chip>
        {trade.opening && <span style={{ marginInlineStart:"6px", fontSize:"0.74rem", color:T.textMuted }}>{t.openingTrade}</span>}
      </ReadOnlyField>
      <ReadOnlyField label={t.date} value={formatDateDisplay(trade.date)}/>
      {!isCashKind && <ReadOnlyField label={t.quantity} value={maskText(qtyText(trade.quantity))}/>}
      {!isCashKind && <ReadOnlyField label={t.price} value={fmtMoney(num(trade.price), { currency, decimals:priceDecimals(trade.price) })}/>}
      <div style={full}><ReadOnlyField label={t.totalAmount} value={fmtMoney(num(trade.amount), { currency })}/></div>
      {!isCashKind && trade.keepPrice && (
        <div style={{ ...full, display:"flex", alignItems:"flex-start", gap:"8px", fontSize:"12.5px", lineHeight:1.6, color:T.textInk2 }}>
          <CheckSquare size={15} color={T.positive} style={{ flexShrink:0, marginTop:"2px" }}/><span>{t.keepPriceLabel}</span>
        </div>
      )}
      {trade.kind === TRADE_KINDS.SELL && (
        <div style={full}><ReadOnlyField label={t.tradeResult}><span style={{ fontWeight:600, color:num(trade.realized) >= 0 ? T.positive : T.negative }}>{fmtMoney(num(trade.realized), { currency })}</span></ReadOnlyField></div>
      )}
      {funding.length > 0 && <div style={full}><ReadOnlyField label={t.splitFunding}><SplitFundingTags funding={funding} currency={currency}/></ReadOnlyField></div>}
      <ReadOnlyField label={t.notes} value={trade.notes}/>
      <ReadOnlyField label={t.createdAt} value={formatDateTimeDisplay(trade.created_at)}/>
    </div>
  );
}

// A stored date shown as YYYY-MM-DD (a date-time is cut to its date; anything else as is).
// Top level so both the Transactions table and the Buy & Sell tab can use it.
// CR-25 (QA), CR-32: a stored date-time as the date in the chosen format, then HH:mm (local
// time). A plain date stays a date; anything unreadable is shown as it is.
// A stored moment as "YYYY-MM-DDTHH:mm" on the user's clock, for a date and time field.
const localDateTime = (value) => {
  const date = new Date(value || NaN);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const formatDateTimeDisplay = (value) => {
  if (!value) return "";
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatDate(raw);
  const local = localDateTime(raw);
  return local ? formatDateWithTime(local.slice(0, 10), local.slice(11)) : raw;
};
const formatDateDisplay = (value) => formatDate(value);
// CR-32: a login is stored in UTC. A text without its zone would be read as local time.
const loginMoment = (value) => (/T\d{2}:\d{2}[\d:.]*$/.test(String(value)) ? `${value}Z` : value);

// The Buy & Sell rows the tab shows, newest first, after its filters. The Excel export
// uses the same function, so sheet 2 matches the tab (CR-13, BA decision).
// CR-22: the columns the Transactions page can sort by. The sort is NOT saved (AC8, Prince):
// every visit opens on the default (Remaining Time / newest trades first).
const TX_SORT_KEYS = ["dueDate", "depositedAt", "collectedAt", "remainingTime"];
// Drop the sort an earlier build of CR-22 had saved.
try { localStorage.removeItem("transactions_sort_v1"); } catch (_) {}
// CR-28 item 8: "kinds" can hold several types (none = all); "search" matches the investment name.
const EMPTY_TRADE_FILTERS = { portfolioId:"", investmentId:"", kinds:[], search:"", startDate:"", endDate:"" };
const tradeFiltersOn = (filters) => Object.keys(EMPTY_TRADE_FILTERS).some((key) => (Array.isArray(filters?.[key]) ? filters[key].length : filters?.[key]));
// CR-22: dateSort "" keeps the default (newest first); "asc" / "desc" come from the Date
// header. Rows without a date always go last.
function filterTradesForPanel(db, portfolios, filters = EMPTY_TRADE_FILTERS, dateSort = "") {
  const portfolioIds = new Set((portfolios || []).map((p) => p.id));
  const from = toDateOnly(filters.startDate);
  const to = toDateOnly(filters.endDate);
  return (db?.trades || [])
    .filter((x) => portfolioIds.has(x.portfolioId))
    .filter((x) => !filters.portfolioId || x.portfolioId === filters.portfolioId)
    .filter((x) => !filters.investmentId || x.investmentId === filters.investmentId)
    .filter((x) => !(filters.kinds || []).length || filters.kinds.includes(x.kind))
    .filter((x) => {
      const query = String(filters.search || "").trim().toLowerCase();
      if (!query) return true;
      const name = (db?.investments || []).find((inv) => inv.id === x.investmentId)?.name || "";
      return name.toLowerCase().includes(query);
    })
    .filter((x) => {
      const date = toDateOnly(x.date);
      return (!from || (date && date >= from)) && (!to || (date && date <= to));
    })
    .sort((a, b) => {
      if (dateSort === "asc" || dateSort === "desc") {
        const left = String(a.date || "");
        const right = String(b.date || "");
        if (!left !== !right) return left ? -1 : 1;
        const byDate = dateSort === "asc" ? left.localeCompare(right) : right.localeCompare(left);
        if (byDate) return byDate;
      }
      return String(b.date || "").localeCompare(String(a.date || "")) || String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
}

// The "Buy & Sell" tab of the Transactions page (CR-21). Deposits and withdrawals of
// cash are listed here too, so the history stays complete. Its filters live in
// TransactionsTab so the export can follow them.
function TradesPanel({ onViewTrade, onEditTrade, filters = EMPTY_TRADE_FILTERS, onFiltersChange, dateSort = "", onDateSortChange }) {
  const isPhoneTable = useIsMobile(760);
  const { db, tryUpdateDb, t, isRTL, font, selectedCountry } = useApp();
  const maskText = useMaskText();
  const setFilter = (key) => (value) => onFiltersChange?.({ ...filters, [key]: value });
  const filterPortfolio = filters.portfolioId;
  const filterInvestment = filters.investmentId;
  const filterStartDate = filters.startDate;
  const filterEndDate = filters.endDate;
  const setFilterInvestment = setFilter("investmentId");
  const [notice, setNotice] = useState("");
  const portfolios = visible(db?.portfolios || []);
  const portfolioIds = new Set(portfolios.map((p) => p.id));
  const investments = db?.investments || [];
  const headerCurrency = selectedCountry?.baseCurrency || baseCurrencyCode(db);
  const kindLabel = (kind) => ({ buy: t.buy, sell: t.sell, deposit: t.deposit, withdraw: t.withdraw }[kind] || kind);
  const kindColor = (kind) => (kind === "buy" || kind === "deposit" ? T.info : T.warning);

  const rows = filterTradesForPanel(db, portfolios, filters, dateSort);
  // CR-22 (Prince): the first click sorts newest first, the next one flips.
  const toggleDateSort = () => onDateSortChange?.(dateSort === "desc" ? "asc" : "desc");

  // CR-23: one collapsible group per investment (cash deposits/withdrawals under the cash
  // account), groups A to Z by investment name; inside a group the rows keep the order
  // above (newest first, or the Date header sort). All groups start collapsed, and the
  // pages count groups, so a group never splits across two pages.
  const tradeGroups = (() => {
    const byInvestment = new Map();
    rows.forEach((x) => {
      if (!byInvestment.has(x.investmentId)) byInvestment.set(x.investmentId, []);
      byInvestment.get(x.investmentId).push(x);
    });
    return [...byInvestment.entries()].map(([id, list]) => ({
      id,
      name: investments.find((inv) => inv.id === id)?.name || "—",
      portfolioName: portfolios.find((p) => p.id === list[0]?.portfolioId)?.name || "—",
      rows: list,
    })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  })();
  const [expandedGroups, setExpandedGroups] = useState({});
  const toggleGroup = (id) => setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  const GROUPS_ALL = "all";
  const [groupPageSize, setGroupPageSize] = useState(20);
  const [groupPage, setGroupPage] = useState(1);
  const groupsPerPage = groupPageSize === GROUPS_ALL ? Math.max(tradeGroups.length, 1) : groupPageSize;
  const groupPages = Math.max(1, Math.ceil(tradeGroups.length / groupsPerPage));
  const safeGroupPage = Math.min(Math.max(groupPage, 1), groupPages);
  const pageGroups = tradeGroups.slice((safeGroupPage - 1) * groupsPerPage, safeGroupPage * groupsPerPage);
  const filtersKey = JSON.stringify(filters);
  useEffect(() => { setGroupPage(1); }, [filtersKey, dateSort, groupPageSize]);

  const toHeader = (x, value) => toBaseAmount(db, num(value), portfolioCurrency(db, x.portfolioId), headerCurrency);
  const totalBuys = rows.filter((x) => x.kind === "buy").reduce((sum, x) => sum + toHeader(x, x.amount), 0);
  const totalSells = rows.filter((x) => x.kind === "sell").reduce((sum, x) => sum + toHeader(x, x.amount), 0);
  const netRealized = rows.filter((x) => x.kind === "sell").reduce((sum, x) => sum + toHeader(x, x.realized), 0);

  const investmentFilterOptions = visible(investments).filter((inv) => portfolioIds.has(inv.portfolioId) && (!filterPortfolio || inv.portfolioId === filterPortfolio));

  const deleteTrade = (trade) => {
    setNotice("");
    const sameInvestment = (db?.trades || []).filter((x) => x.investmentId === trade.investmentId);
    const inv = investments.find((i) => i.id === trade.investmentId);
    if (trade.kind === "buy" && !isCashInvestment(inv) && sameInvestment.filter((x) => x.kind === "buy").length <= 1) {
      setNotice(t.lastTradeNoDelete);
      return;
    }
    if (!window.confirm(fillTemplate(t.deleteTradeConfirm, { kind: kindLabel(trade.kind) }))) return;
    const result = tryUpdateDb((prev) => ({ ...prev, trades: (prev.trades || []).filter((x) => x.id !== trade.id) }));
    if (!result.ok && result.message) setNotice(result.message);
  };

  const summaryBox = (label, value, color) => (
    <div style={{ padding:"8px 16px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"8px", fontSize:"0.82rem", fontWeight:500 }}>
      <span style={{ color:T.textMuted, marginInlineEnd:"6px" }}>{label}:</span>
      <span style={{ color }}>{fmtMoney(value, { currency: headerCurrency })}</span>
    </div>
  );
  const cell = { padding:"11px 14px", textAlign:isRTL ? "right" : "left", color:T.textSecondary, whiteSpace:"nowrap" };
  const rowBtnSize = useIsMobile(PHONE_WINDOW) ? "36px" : "30px";
  const rowBtn = (color) => ({ width:rowBtnSize, height:rowBtnSize, padding:0, borderRadius:"8px", display:"inline-flex", alignItems:"center", justifyContent:"center", background:"none", border:"none", cursor:"pointer", color });

  return (
    <div style={{ fontFamily:font }}>
      <div style={{ display:"flex", gap:"12px", alignItems:"center", marginBottom:"12px", flexWrap:"wrap" }}>
        {summaryBox(t.totalBuys, totalBuys, T.info)}
        {summaryBox(t.totalSells, totalSells, T.warning)}
        {summaryBox(t.netRealized, netRealized, netRealized >= 0 ? T.positive : T.negative)}
      </div>
      <MoreFiltersBar
        chips={<MultiChipRow label={t.tradeKindGroup} picks={filters.kinds || []} onChange={(kinds) => onFiltersChange?.({ ...filters, kinds })}
          options={Object.assign(["buy", "sell", "deposit", "withdraw"].map((kind) => ({ value:kind, label:kindLabel(kind), color:kindColor(kind),
            count:filterTradesForPanel(db, portfolios, { ...filters, kinds:[kind] }).length })),
            { allLabel:t.allLabel, allCount:filterTradesForPanel(db, portfolios, { ...filters, kinds:[] }).length })}/>}
        search={<IconSearchBox value={filters.search || ""} onChange={(search) => onFiltersChange?.({ ...filters, search })} label={t.searchByInvestment}/>}
        fields={[
          {
            key:"portfolio", label:t.portfolio, active:Boolean(filterPortfolio), valueText:portfolios.find((p) => p.id === filterPortfolio)?.name || filterPortfolio,
            onRemove:() => onFiltersChange?.({ ...filters, portfolioId:"", investmentId:"" }),
            control:<SearchableSingleSelect options={portfolios.map((p) => ({ value:p.id, label:p.name }))} value={filterPortfolio}
              onChange={(value) => onFiltersChange?.({ ...filters, portfolioId: value, investmentId: "" })} placeholder={t.allLabel} searchPlaceholder={t.allPortfolios}
              font={font} minWidth="0" variant="lightFilter" isRTL={isRTL}/>,
          },
          {
            key:"investment", label:t.investment, active:Boolean(filterInvestment), valueText:visible(investments).find((inv) => inv.id === filterInvestment)?.name || filterInvestment,
            onRemove:() => setFilterInvestment(""),
            control:<SearchableSingleSelect options={investmentFilterOptions.map((inv) => ({ value:inv.id, label:inv.name }))} value={filterInvestment}
              onChange={setFilterInvestment} placeholder={t.allLabel} searchPlaceholder={t.filterByInvestment}
              font={font} minWidth="0" variant="lightFilter" isRTL={isRTL}/>,
          },
          {
            key:"dates", wide:true, label:t.transactionDateRange, active:Boolean(filterStartDate || filterEndDate), valueText:dateRangeText(filterStartDate, filterEndDate),
            onRemove:() => onFiltersChange?.({ ...filters, startDate:"", endDate:"" }),
            control:<DateRangeFilter startDate={filterStartDate} endDate={filterEndDate}
              onChange={(start, end) => onFiltersChange?.({ ...filters, startDate: start, endDate: end })}/>,
          },
        ]}
        onClearPanel={() => onFiltersChange?.({ ...filters, portfolioId:"", investmentId:"", startDate:"", endDate:"" })}
        showClear={tradeFiltersOn(filters)}
        // CR-27 part 3: also clears the investment chip from a link; the date sort stays.
        onClearAll={() => onFiltersChange?.({ ...EMPTY_TRADE_FILTERS })}
      />
      {notice && <div style={{ color:T.negative, fontSize:"0.8rem", marginBottom:"10px" }}>{notice}</div>}
      {tradeGroups.length > 0 && (
        <div style={{ display:"flex", gap:"8px", justifyContent:"flex-end", marginBottom:"10px" }}>
          <Btn size="sm" variant="secondary" onClick={() => setExpandedGroups(Object.fromEntries(tradeGroups.map((group) => [group.id, true])))}>{t.expandAll}</Btn>
          <Btn size="sm" variant="secondary" onClick={() => setExpandedGroups({})}>{t.collapseAll}</Btn>
        </div>
      )}
      <Card style={{ position:"relative" }}>
        {rows.length === 0
          ? <div style={{ padding:"32px" }}><EmptyState text={t.noTrades}/></div>
          : (
            // The Prince: the buttons stay in view like the other tables; a phone scrolls to them.
            <EndColumnScroll isRTL={isRTL} style={UNDER_CARD_FRAME}>
              <table style={{ width:"100%", minWidth:"900px", borderCollapse:"collapse", fontSize:"0.85rem" }}>
                <thead>
                  <tr style={{ background:T.bgApp }}>
                    {[t.date, t.portfolio, t.investment, t.tradeKind, t.quantity, t.price, t.totalAmount, t.realizedResult, t.status, ""].map((label, i, heads) => (
                      <th key={i} className={i === heads.length - 1 && !isPhoneTable ? "stuck-end" : undefined} style={{ ...(i === heads.length - 1 && !isPhoneTable ? stuckEnd : {}), padding:"10px 14px", textAlign:isRTL ? "right" : "left", fontSize:"0.7rem", fontWeight:600, color:T.textMuted, borderBottom:`1px solid ${T.border}`, whiteSpace:"nowrap" }}>
                        {i === 0 ? (
                          // CR-22: the Date header sorts (first click newest first, then flips).
                          <button type="button" onClick={toggleDateSort} aria-sort={dateSort ? (dateSort === "asc" ? "ascending" : "descending") : undefined}
                            onMouseEnter={(e) => { e.currentTarget.style.color = T.textPrimary; e.currentTarget.style.textDecoration = "underline"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.color = "inherit"; e.currentTarget.style.textDecoration = "none"; }}
                            style={{ background:"none", border:"none", padding:0, color:"inherit", font:"inherit", fontWeight:600, cursor:"pointer" }}>
                            {label}{dateSort === "asc" ? " ↑" : dateSort === "desc" ? " ↓" : ""}
                          </button>
                        ) : label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageGroups.map((group) => {
                    const open = Boolean(expandedGroups[group.id]);
                    return (
                      <React.Fragment key={group.id || "none"}>
                        <tr>
                          <td colSpan={10} style={{ padding:0, borderBottom:`1px solid ${T.border}` }}>
                            {/* CR-23: group header, styled like the CR-20 portfolio headers; the whole row toggles. */}
                            <button type="button" onClick={() => toggleGroup(group.id)} aria-expanded={open} data-app-tooltip={group.name}
                              onMouseEnter={(e) => { e.currentTarget.style.background = T.border; }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = T.bgApp; }}
                              style={{ display:"flex", alignItems:"center", gap:"8px", width:"100%", padding:"12px 14px", background:T.bgApp, border:"none", cursor:"pointer", transition:"background 0.15s", textAlign:isRTL ? "right" : "left", fontFamily:font }}>
                              <ChevronRight size={14} color={T.textMuted} style={{ transform:open ? "rotate(90deg)" : "none", transition:"transform 0.2s", flexShrink:0 }} />
                              <span style={{ fontSize:"0.75rem", fontWeight:600, color:T.textSecondary, textTransform:"uppercase", letterSpacing:"0.08em" }}>{group.name}</span>
                              <span style={{ fontSize:"0.7rem", color:T.textMuted }}>· {group.portfolioName}</span>
                              <span style={{ fontSize:"0.7rem", color:T.textMuted }}>· {fillTemplate(t.tradeCountText, { count: group.rows.length })}</span>
                            </button>
                          </td>
                        </tr>
                        {open && group.rows.map((x) => {
                    const currency = portfolioCurrency(db, x.portfolioId);
                    const inv = investments.find((item) => item.id === x.investmentId);
                    const realized = num(x.realized);
                    return (
                      <tr key={x.id} style={{ borderBottom:`1px solid ${T.border}`, background:T.bgCard }}>
                        <td style={cell}>{formatDateDisplay(x.date) || "—"}</td>
                        <td style={cell}>{portfolios.find((p) => p.id === x.portfolioId)?.name || "—"}</td>
                        <td style={{ ...cell, color:T.textPrimary, fontWeight:500 }}><TwoLineName text={inv?.name || "—"} isRTL={isRTL} style={{ maxWidth:isPhoneTable ? "150px" : "220px", whiteSpace:"normal" }}/></td>
                        <td style={cell}>
                          <Chip color={kindColor(x.kind)}>{kindLabel(x.kind)}</Chip>
                          {x.opening && <span style={{ marginInlineStart:"6px", fontSize:"0.7rem", color:T.textMuted }}>{t.openingTrade}</span>}
                        </td>
                        <td style={cell}>{maskText(num(x.quantity).toLocaleString("en-US", { maximumFractionDigits: 6 }))}</td>
                        <td style={cell}>{fmtMoney(num(x.price), { currency, decimals:priceDecimals(x.price) })}</td>
                        <td style={{ ...cell, fontWeight:600, color:T.textPrimary }}>{fmtMoney(num(x.amount), { currency })}</td>
                        <td style={{ ...cell, fontWeight:600, color: x.kind !== "sell" ? T.textMuted : (realized >= 0 ? T.positive : T.negative) }}>
                          {x.kind === "sell" ? fmtMoney(realized, { currency }) : "—"}
                        </td>
                        <td style={cell}>
                          {/* CR-26 (BA): a trade is "Executed"; the tooltip has its execution date only. */}
                          <span tabIndex={0} data-app-tooltip={x.date ? fillTemplate(t.txExecutedOn, { d: formatDateDisplay(x.date) }) : undefined}
                            style={{ display:"inline-flex", alignItems:"center", minHeight:"24px", padding:"2px 10px", borderRadius:"6px", fontSize:"12px", fontWeight:600, whiteSpace:"nowrap", color:T.textInk2, background:T.bgApp, cursor:"default" }}>{t.txExecuted}</span>
                        </td>
                        <td className={isPhoneTable ? undefined : "stuck-end"} style={{ ...(isPhoneTable ? {} : stuckEnd), padding:"11px 10px" }}>
                          <div style={{ display:"flex", gap:"2px", justifyContent:"flex-end" }}>
                            <button type="button" className="dash-row" data-icon-tooltip={t.view} aria-label={t.view} onClick={() => onViewTrade?.(x)} style={rowBtn(T.textInk2)}><Eye size={16}/></button>
                            <button type="button" className="dash-row" data-icon-tooltip={t.editTrade} aria-label={t.editTrade} onClick={() => onEditTrade?.(x)} style={rowBtn(T.textMuted)}><Edit3 size={16}/></button>
                            <button type="button" className="dash-row" data-icon-tooltip={t.deleteItem} aria-label={t.deleteItem} onClick={() => deleteTrade(x)} style={rowBtn(T.negative)}><Trash2 size={16}/></button>
                          </div>
                        </td>
                      </tr>
                    );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </EndColumnScroll>
          )}
        {tradeGroups.length > 0 && (
          // CR-23: pages count investment groups, not rows.
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"12px", flexWrap:"wrap", padding:"14px 16px", borderTop:`1px solid ${T.border}` }}>
            <div style={{ display:"flex", alignItems:"center", gap:"10px", flexWrap:"wrap" }}>
              <label style={{ fontSize:"0.8rem", color:T.textMuted }}>{t.groupsPerPage}</label>
              <select value={groupPageSize} onChange={(e) => setGroupPageSize(e.target.value === GROUPS_ALL ? GROUPS_ALL : Number(e.target.value))}
                style={{ border:`1px solid ${T.border}`, borderRadius:"8px", padding:"6px 8px", fontSize:"0.8rem", background:T.bgCard, color:T.textPrimary }}>
                {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                <option value={GROUPS_ALL}>{t.allRecords}</option>
              </select>
              <span style={{ fontSize:"0.8rem", color:T.textMuted }}>{t.pageLabel} {safeGroupPage} / {groupPages}</span>
            </div>
            <div style={{ display:"flex", alignItems:"center", gap:"8px" }}>
              {[
                { label:t.previous, disabled:safeGroupPage <= 1, go:() => setGroupPage(Math.max(1, safeGroupPage - 1)) },
                { label:t.next, disabled:safeGroupPage >= groupPages, go:() => setGroupPage(Math.min(groupPages, safeGroupPage + 1)) },
              ].map((nav) => (
                <button key={nav.label} type="button" onClick={nav.go} disabled={nav.disabled}
                  style={{ border:`1px solid ${T.border}`, borderRadius:"8px", padding:"6px 10px", fontSize:"0.8rem", background:T.bgCard, color:T.textPrimary, cursor:nav.disabled ? "not-allowed" : "pointer", opacity:nav.disabled ? 0.5 : 1 }}>
                  {nav.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <CardFrame/>
      </Card>
    </div>
  );
}

// CR-25: the Income / Expense window on its own, so the same form and rules open from the
// Transactions page and from inside the investment window (as a second window), without
// leaving the page. It reads the transaction live from the data, so a change made anywhere
// (an action, a Sync) shows at once.
// entry.request: { mode: "view" | "edit" | "create", txId?, prefill?, formPatch?, needDueDate?, lockScope? }
// CR-33: entry.inARow = added from another transaction's window; entry.onSaved reports each save.
function TransactionWindow({ entry, slot }) {
  const { db, patchItem, tryPatchItem, tryAddItem, t, isRTL } = useApp();
  const windows = useWindows();
  const phone = useIsMobile(PHONE_WINDOW);
  const { request, onSaved } = entry;
  const [txId, setTxId] = useState(request.txId || "");
  const [editFromView, setEditFromView] = useState(false);
  const statuses = db?.settings?.transactionStatuses;
  // CR-34: one date, the due date. An old transaction with none opens with its old date in it.
  const EMPTY = { portfolioId:"",investmentId:"",category:"",amount:"",dueDate:"",depositedAt:"",collectedAt:"",type:"income",status:statusValueFor(statuses, "Scheduled"),notes:"" };
  const txToForm = (tx) => ({ portfolioId:tx.portfolioId||"",investmentId:tx.investmentId||"",category:tx.category||"",
    amount:tx.amount||"",dueDate:shownDueDate(tx),depositedAt:tx.depositedAt||tx.deposited_at||"",collectedAt:tx.collectedAt||tx.collected_at||"",type:tx.type||"income",status:canonicalStatusValue(tx.status||statusValueFor(statuses, "Scheduled"), statuses),notes:tx.notes||"" });
  const editItem = txId ? ((db?.transactions || []).find((tx) => String(tx.id) === String(txId)) || null) : null;
  const [modalMode, setModalMode] = useState(request.mode);
  const [form, setForm] = useState(() => (editItem ? { ...txToForm(editItem), ...(request.formPatch || {}) } : { ...EMPTY, ...(request.prefill || {}) }));
  const [formError, setFormError] = useState(request.needDueDate ? t.dueDateRequiredForScheduled : "");
  const [invalidFields, setInvalidFields] = useState(request.needDueDate ? { dueDate:true } : {});
  const [modalActionsOpen, setModalActionsOpen] = useState(false);
  const baselineRef = useRef(JSON.stringify(form));
  const f = k => v => setForm(p=>({...p,[k]:v}));
  const scopeLocked = Boolean(request.lockScope);
  const portfolios = visible(db?.portfolios||[]);
  const allInvestments = visible(db?.investments||[]);
  const investmentsForPortfolio = form.portfolioId ? allInvestments.filter(i=>i.portfolioId===form.portfolioId) : [];
  const typeOpts = [{value:"income",label:t.income},{value:"expense",label:t.expense}];
  const statusOpts = transactionStatusOptions(statuses, t);
  const normalizedStatus = String(form.status || "").toLowerCase();
  const showDepositedAt = normalizedStatus.includes("deposit");
  const showCollectedAt = normalizedStatus.includes("collect");
  const modalTransactionActions = getTransactionActionAvailability(editItem);
  // CR-33: Esc closes the open "Actions" menu only; the window stays open and the focus goes
  // back to the "Actions" button.
  const actionsBoxRef = useRef(null);
  const actionsMenuShown = modalActionsOpen && modalMode === "view" && !modalTransactionActions.actionsComplete;
  useEffect(() => {
    if (!actionsMenuShown) return undefined;
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setModalActionsOpen(false); actionsBoxRef.current?.querySelector("button")?.focus(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [actionsMenuShown]);

  const gone = useRecordGone({ id:txId, record:editItem, viewing:modalMode === "view", onGone:slot.close });
  const investmentName = (db?.investments || []).find((inv) => inv.id === (editItem?.investmentId || form.investmentId))?.name || "";
  const title = modalMode === "create" ? t.addTransaction : modalMode === "edit" ? t.editTransactionTitle : t.viewTransactionTitle;
  const label = [title, modalMode === "create" ? "" : investmentName].filter(Boolean).join(" · ");
  useEffect(() => { slot.setLabel(label); });

  const keepTyped = () => modalMode !== "view" && JSON.stringify(form) !== baselineRef.current && !window.confirm(t.discardChangesConfirm);
  const requestClose = () => { if (!keepTyped()) slot.close(); };
  const clearErrors = () => { setFormError(""); setInvalidFields({}); };
  const startEdit = () => {
    const next = txToForm(editItem);
    baselineRef.current = JSON.stringify(next);
    setForm(next); clearErrors(); setEditFromView(true); setModalMode("edit");
  };
  const cancelEdit = () => {
    if (keepTyped()) return;
    if (!editFromView) { slot.close(); return; }
    clearErrors(); setModalMode("view");
  };

  // CR-03: picking Deposited / Collected fills its date with today if it's empty.
  const handleStatusChange = (nextStatus) => {
    const next = String(nextStatus || "").toLowerCase();
    setForm((prev) => {
      const updated = { ...prev, status: nextStatus };
      if (next.includes("deposit") && !prev.depositedAt) updated.depositedAt = todayIso();
      if (next.includes("collect") && !prev.collectedAt) updated.collectedAt = collectedDateAfterDeposit(todayIso(), updated.depositedAt);
      return updated;
    });
    setInvalidFields((prev) => ({ ...prev, depositedAt:false, collectedAt:false }));
  };

  const markTransactionDeposited = (tx = editItem) => {
    if (!tx?.id || !getTransactionActionAvailability(tx).canMarkDeposited) return;
    const todayDate = todayIso();
    patchItem("transactions", tx.id, { status:"Deposited", deposited_at:todayDate, depositedAt:todayDate, ...keepShownDueDate(tx) });
    setModalActionsOpen(false);
    onSaved?.({ id: tx.id, isNew: false, type: tx.type });
  };
  const markTransactionCollected = (tx = editItem) => {
    if (!tx?.id || !getTransactionActionAvailability(tx).canMarkCollected) return;
    patchItem("transactions", tx.id, buildCollectedTransactionPatch(tx, todayIso()));
    setModalActionsOpen(false);
    onSaved?.({ id: tx.id, isNew: false, type: tx.type });
  };

  // Returns true when the transaction was saved.
  const handleSave = (choice) => {
    if (focusBadDate()) return false; // CR-32
    const savingStatus = String(form.status || "").toLowerCase();
    // CR-12: the amount must be greater than zero (income or expense comes from the type).
    const amountNotPositive = String(form.amount ?? "").trim() !== "" && !(parseFloat(form.amount) > 0);
    const missing = {
      portfolioId: !form.portfolioId,
      investmentId: !form.investmentId,
      category: !form.category,
      amount: !String(form.amount ?? "").trim(),
      // CR-34: the due date is required in every status.
      dueDate: !form.dueDate,
      // CR-03: the date of the chosen status is required.
      depositedAt: savingStatus.includes("deposit") && !form.depositedAt,
      collectedAt: savingStatus.includes("collect") && !form.collectedAt,
    };
    // CR-12 (with CR-03 AC3): an entered collected date can't be before the deposited
    // date; the same day is fine. Old records show as they are but must be fixed to save.
    const collectedDay = String(form.collectedAt || "").slice(0, 10);
    const depositedDay = String(form.depositedAt || "").slice(0, 10);
    const collectedBeforeDeposit = Boolean(collectedDay && depositedDay && collectedDay < depositedDay);
    const nextInvalid = {
      ...missing,
      amount: missing.amount || amountNotPositive,
      collectedAt: missing.collectedAt || collectedBeforeDeposit,
    };
    setInvalidFields(nextInvalid);
    if (Object.values(missing).some(Boolean)) {
      setFormError(t.requiredFieldsError);
      return false;
    }
    if (amountNotPositive) {
      setFormError(t.amountMustBePositive);
      return false;
    }
    if (collectedBeforeDeposit) {
      // The Collected form has no Deposited At field, so the message names the deposit date.
      setFormError(String(t.collectedBeforeDeposited || "").split("{date}").join(formatDateDisplay(depositedDay)));
      return false;
    }
    setFormError("");
    if (!form.investmentId) {
      setFormError(t.investmentRequiredForTransaction);
      return false;
    }
    const selectedInvestment = allInvestments.find((inv) => inv.id === form.investmentId);
    if (selectedInvestment && form.dueDate) {
      const start = selectedInvestment.startDate || selectedInvestment.purchaseDate || "";
      const end = selectedInvestment.endDate || "";
      if ((start && form.dueDate < start) || (end && form.dueDate > end)) {
        setInvalidFields({ dueDate:true });
        setFormError(t.dueDateOutOfRange);
        return false;
      }
    }
    // CR-03: a collected transaction with no deposit date takes the collection date.
    const depositedAt = form.depositedAt || (savingStatus.includes("collect") ? form.collectedAt : "") || "";
    const payload = {
      ...form,
      status: canonicalStatusValue(form.status, statuses),
      // CR-34: a new transaction stores the same day in both; an old one keeps its old date.
      date: editItem?.date || form.dueDate,
      due_date: form.dueDate,
      depositedAt,
      deposited_at: depositedAt,
      collectedAt: form.collectedAt || "",
      collected_at: form.collectedAt || "",
    };

    // CR-21: a change that would take the cash below zero is refused here, with the reason;
    // CR-33: so is a new one, and the window stays open with what was typed.
    const result = editItem ? tryPatchItem("transactions", editItem.id, payload) : tryAddItem("transactions", payload);
    if (!result.ok) {
      if (result.code) setInvalidFields({ amount:true });
      setFormError(result.message || t.notSavedPreview);
      return false;
    }
    const savedId = editItem ? editItem.id : result.item.id;
    clearErrors();
    onSaved?.({ id: savedId, isNew: !editItem, type: payload.type });
    if (!editItem) windows.noteNew("transactions", savedId);
    if (choice === "close") { slot.close(); return true; }
    if (!editItem) {
      setTxId(savedId); slot.setPortfolio(payload.portfolioId);
      if (entry.inARow) slot.replaceOpener();
    }
    setModalMode("view");
    return true;
  };

  if (gone) return null;
  const shown = editItem ? txToForm(editItem) : form;
  const isAutoProfit = isSaleProfitTransaction(editItem);
  const cell = windowBtnStyle(phone);
  const ownLine = phone ? { gridColumn:"1 / -1" } : undefined;
  const lineField = { minHeight:phone ? "50px" : "46px" }; // two fields side by side are the same height in both languages
  // Same type, portfolio and investment; the type can still change between income and expense.
  const addButton = modalMode === "view" && !isAutoProfit && (
    <WindowAddButton label={t.addNewTransaction} onClick={() => openAddTransaction(windows, { id:editItem.investmentId, portfolioId:editItem.portfolioId }, editItem.type, { inARow:true, onSaved })}/>
  );
  return (
    <Modal slot={slot} onClose={requestClose} closeOnEsc title={modalMode === "create" ? title : (
      <WindowTitle title={title} name={investmentName}/>
    )}>
        {modalMode === "view" ? (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))", gap:"10px" }}>
            <ReadOnlyField label={t.transactionType} value={shown.type === "expense" ? t.expense : shown.type === "income" ? t.income : shown.type} />
            <ReadOnlyField label={t.status} value={shown.status ? <StatusChip st={transactionStoredStatus(shown, t)}/> : ""} />
            <ReadOnlyField
              label={t.smartStatusLabel}
              value={(() => {
                const smartCell = transactionSmartCell(editItem || shown, t, true);
                return smartCell ? <StatusChip st={smartCell}/> : "—";
              })()}
            />
            <ReadOnlyField label={t.amount} value={fmtMoney(Number(shown.amount || 0), { currency:portfolioCurrency(db, shown.portfolioId) })} />
            <ReadOnlyField label={t.portfolio} value={(db?.portfolios || []).find((p)=>p.id===shown.portfolioId)?.name} />
            <ReadOnlyField label={isAutoProfit ? t.saleDate : t.dueDate} value={formatDateDisplay(shown.dueDate) || "—"} />
            <ReadOnlyField label={t.depositedDate} value={formatDateDisplay(shown.depositedAt || editItem?.deposited_at) || "—"} />
            <ReadOnlyField label={t.collectedDate} value={formatDateDisplay(shown.collectedAt || editItem?.collected_at) || "—"} />
            <ReadOnlyField label={t.notes} value={shown.notes} />
            {transactionDateSteps(editItem || shown, t).length > 0 && <div style={{ gridColumn:"1 / -1", padding:"10px 12px", border:`1px solid ${T.border}`, borderRadius:"10px", background:T.bgApp }}>
              <div style={{ fontSize:"0.75rem", fontWeight:700, color:T.textSecondary, marginBottom:"8px" }}>{t.transactionTimeline}</div>
              <div style={{ display:"grid", gap:"8px" }}>
                {/* CR-26 item 6.4: one step per stored date, oldest first; a scheduled row shows the next step as not reached yet. */}
                {transactionDateSteps(editItem || shown, t).map((stage) => (
                  <div key={stage.key} style={{ display:"flex", alignItems:"center", gap:"10px", fontSize:"0.8rem" }}>
                    <span aria-hidden="true" style={{ width:"10px", height:"10px", borderRadius:"999px", flex:"none", border:`2px solid ${stage.pending ? T.borderStrong : T.positive}`, background:stage.pending ? "transparent" : T.positive }}/>
                    <span style={{ color:stage.pending ? T.textSecondary : T.textPrimary, fontWeight:stage.pending ? 500 : 600 }}>{stage.text}</span>
                  </div>
                ))}
              </div>
            </div>}
          </div>
        ) : (
          <MoneyMaskContext.Provider value={false}>
        {/* CR-34 (the Prince): two fields a line. On the phone the portfolio, the investment and the dates keep their own line. */}
        <div style={{ display:"grid", gridTemplateColumns:phone ? "minmax(0, 1.6fr) minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", columnGap:"12px" }}>
          <div style={ownLine}><FormField label={t.portfolio} required>
            {scopeLocked ? <LockedField value={(db?.portfolios || []).find((p) => p.id === form.portfolioId)?.name}/> : <Select wrapText style={lineField} value={form.portfolioId} onChange={e=>{f("portfolioId")(e.target.value);f("investmentId")("");setInvalidFields(prev=>({...prev,portfolioId:false,investmentId:false}));}} invalid={invalidFields.portfolioId}
              options={portfolios.map(p=>({value:p.id,label:p.name}))} placeholder={t.selectPortfolio} isRTL={isRTL}/>}
          </FormField></div>
          <div style={ownLine}><FormField label={t.investment} required>
            {scopeLocked ? <LockedField value={investmentName}/> : <Select wrapText style={lineField} value={form.investmentId} onChange={e=>{f("investmentId")(e.target.value);setInvalidFields(prev=>({...prev,investmentId:false}));}} invalid={invalidFields.investmentId}
              options={[{value:"",label:t.selectInvestment},...investmentsForPortfolio.map(i=>({value:i.id,label:i.name}))]}
              isRTL={isRTL}/>}
          </FormField></div>
          <FormField label={t.category} required>
            <Select wrapText style={lineField} value={form.category} onChange={e=>{f("category")(e.target.value);setInvalidFields(prev=>({...prev,category:false}));}} invalid={invalidFields.category}
              options={db?.settings?.transactionCategories||[]} placeholder={t.selectCategory} isRTL={isRTL}/>
          </FormField>
          <FormField label={t.transactionType}><Select style={lineField} value={form.type} onChange={e=>f("type")(e.target.value)} options={typeOpts} isRTL={isRTL}/></FormField>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", columnGap:"12px" }}>
          <FormField label={t.amount} required><Input type="number" value={form.amount} onChange={e=>{f("amount")(e.target.value);setInvalidFields(prev=>({...prev,amount:false}));}} invalid={invalidFields.amount} isRTL={isRTL} placeholder="0.00" style={lineField}/></FormField>
          <FormField label={t.status}><Select style={lineField} value={form.status} onChange={e=>handleStatusChange(e.target.value)} options={statusOpts} isRTL={isRTL}/></FormField>
          <div style={showDepositedAt || showCollectedAt ? ownLine : { gridColumn:"1 / -1" }}><FormField label={t.dueDate} required><DateField label={t.dueDate} value={form.dueDate} onChange={(v)=>{f("dueDate")(v);setInvalidFields(prev=>({...prev,dueDate:false}));}} invalid={invalidFields.dueDate}/></FormField></div>
          {showDepositedAt && <div style={ownLine}><FormField label={t.depositedDate} required><DateField label={t.depositedDate} value={form.depositedAt} onChange={(v)=>{f("depositedAt")(v);setInvalidFields(prev=>({...prev,depositedAt:false}));}} invalid={invalidFields.depositedAt}/></FormField></div>}
          {showCollectedAt && <div style={ownLine}><FormField label={t.collectedDate} required><DateField label={t.collectedDate} value={form.collectedAt} onChange={(v)=>{f("collectedAt")(v);setInvalidFields(prev=>({...prev,collectedAt:false}));}} invalid={invalidFields.collectedAt}/></FormField></div>}
        </div>
        <FormField label={t.notes}><Input value={form.notes} onChange={e=>f("notes")(e.target.value)} isRTL={isRTL} placeholder={`(${t.optional})`}/></FormField>
          </MoneyMaskContext.Provider>
        )}
        <WindowFooter error={modalMode === "view" ? "" : formError}>
          {modalMode==="view" && (<>
            {!phone && addButton}
            <div ref={actionsBoxRef} style={{ position:"relative" }}>
              <Btn style={cell} disabled={modalTransactionActions.actionsComplete} onClick={() => setModalActionsOpen((open) => !open)}>{t.actions || "Actions"}</Btn>
              {actionsMenuShown && (
                <div style={{ position:"absolute", right:0, bottom:"calc(100% + 6px)", zIndex:13000, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"10px", minWidth:"180px", boxShadow:"0 8px 28px rgba(0,0,0,0.15)", overflow:"hidden" }}>
                  {modalTransactionActions.canMarkDeposited && <button type="button" onClick={() => markTransactionDeposited(editItem)} onMouseEnter={(e)=>{e.currentTarget.style.background=T.bgApp;}} onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}} style={{ display:"block", width:"100%", padding:"9px 14px", background:"transparent", border:"none", color:T.info, fontSize:"0.78rem", fontWeight:600, cursor:"pointer", textAlign:isRTL?"right":"left" }}>{t.markDeposited || "Mark as Deposited"}</button>}
                  {modalTransactionActions.canMarkCollected && <button type="button" onClick={() => markTransactionCollected(editItem)} onMouseEnter={(e)=>{e.currentTarget.style.background=T.bgApp;}} onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}} style={{ display:"block", width:"100%", padding:"9px 14px", background:"transparent", border:"none", color:T.positive, fontSize:"0.78rem", fontWeight:600, cursor:"pointer", textAlign:isRTL?"right":"left" }}>{t.markCollected || "Mark as Collected"}</button>}
                </div>
              )}
            </div>
            {!isAutoProfit && <Btn style={cell} onClick={startEdit}>{t.editInModal}</Btn>}
            {phone && addButton}
            <Btn style={cell} variant="secondary" onClick={slot.close}>{t.returnLabel}</Btn>
          </>)}
          {modalMode==="edit" && (<>
            <SaveSplitButton kind="transaction" onSave={handleSave}/>
            <Btn style={cell} variant="secondary" onClick={cancelEdit}>{t.cancel}</Btn>
          </>)}
          {modalMode==="create" && (<>
            <Btn style={cell} variant="secondary" onClick={requestClose}>{t.cancel}</Btn>
            <SaveSplitButton kind="transaction" onSave={handleSave}/>
          </>)}
        </WindowFooter>
    </Modal>
  );
}

function TransactionsTab({ navigationFilter, onSmartBack, showSmartBack }) {

  const { db, addItem, archiveItem, hardDeleteItem, patchItem, tryUpdateDb, t, isRTL, font, selectedCountry } = useApp();
  const windows = useWindows();
  const openTxForm = (request) => windows.open({ type:"tx", request });
  const [filterPortfolio, setFilterPortfolio] = useState("");
  // CR-28 item 8: several statuses can be picked (none = All). filterStatus is the one
  // pick when there is exactly one (the date-range rule of CR-27 part 2 and the links use it).
  const [statusPicks, setStatusPicks] = useState([]);
  const [txSearch, setTxSearch] = useState("");
  const filterStatus = statusPicks.length === 1 ? statusPicks[0] : "";
  const setFilterStatus = (value) => setStatusPicks(value ? [value] : []);
  // CR-26 (BA): a Dashboard count link opens exactly the rows it counts (by id); a chip clears it.
  const [filterIds, setFilterIds] = useState(null);
  // CR-26 item 1.8 / 6.4: on a phone each transaction is a card with its dates and "Details".
  const isMobileList = useIsMobile(760);
  const [filterInvestment, setFilterInvestment] = useState("");
  const [filterInvestmentMethod, setFilterInvestmentMethod] = useState("");
  const [filterSmartStatus, setFilterSmartStatus] = useState("");
  const [filterStartDate, setFilterStartDate] = useState("");
  const [filterEndDate, setFilterEndDate] = useState("");
  const [openMenu, setOpenMenu] = useState(null);
  const PAGE_SIZE_ALL = "all";
  const [pageSize, setPageSize] = useState(50);
  const [currentPage, setCurrentPage] = useState(1);
  const [goToPageInput, setGoToPageInput] = useState("1");
  const appliedNavigationRef = useRef("");
  // CR-22 AC8: every visit starts by Remaining Time; header clicks last for the visit only.
  const [sortConfig, setSortConfig] = useState({ key:"remainingTime", direction:"asc" });


  const onPortfolioFilterChange = (nextPortfolioId) => {
    setFilterPortfolio(nextPortfolioId);
    setFilterInvestment("");
  };

  useEffect(() => () => {
    setFilterPortfolio("");
    setFilterStatus("");
    setFilterInvestment("");
    setFilterInvestmentMethod("");
    setFilterSmartStatus("");
    setFilterStartDate("");
    setFilterEndDate("");
    setOpenMenu(null);
  }, []);

  const portfolios = visible(db?.portfolios||[]);
  const allInvestments = visible(db?.investments||[]);
  const investmentMethodOpts = (db?.settings?.investmentMethods || []).map((method) => ({ value:method, label:method }));
  const investmentMethodById = new Map(allInvestments.map((inv) => [inv.id, inv.investmentMethod || ""]));
  const investmentsForFilter = filterPortfolio
    ? allInvestments.filter((inv) => inv.portfolioId === filterPortfolio)
    : allInvestments;
  const smartStatusOptions = smartStatusOptionsFor(t).map((o) => ({ ...o, chip:{ label:o.label, kind:o.value } }));
  const smartStatusLabel = (status) => smartStatusText(status, t);
  const getTransactionsSmartStatus = transactionSmartStatus;
  const allTx = db?.transactions||[];
  const filteredIdSet = filterIds ? new Set(filterIds) : null;
  // CR-28 item 8 (BA): statuses are OR (CR-03 kept: cancelled only under Cancelled,
  // archived only under Archive).
  const matchesOneStatus = (tx, value) => {
    if (value === ARCHIVED_FILTER) return Boolean(tx.is_hidden);
    if (tx.is_hidden) return false;
    if (value === "cancelled") return isCancelledTransaction(tx);
    if (value === "scheduled") return isScheduledTransaction(tx) && !isCancelledTransaction(tx);
    if (value === "deposited") return isDepositedTransaction(tx) && !isCollectedTransaction(tx) && !isCancelledTransaction(tx);
    if (value === "collected") return isCollectedTransaction(tx) && !isCancelledTransaction(tx);
    if (value.startsWith(CUSTOM_STATUS_FILTER)) return sameStatus(tx.status, value.slice(CUSTOM_STATUS_FILTER.length));
    return tx.status === value;
  };
  const txSearchText = txSearch.trim().toLowerCase();
  const matchesIncomeFilters = (tx, picks) => {
    const soleStatus = picks.length === 1 ? picks[0] : "";
    if (filteredIdSet && !filteredIdSet.has(String(tx.id))) return false;
    if (txSearchText && !String(allInvestments.find((inv) => inv.id === tx.investmentId)?.name || "").toLowerCase().includes(txSearchText)) return false;
    const portfolioMatch = !filterPortfolio || tx.portfolioId===filterPortfolio;
    const statusMatch = picks.length ? picks.some((value) => matchesOneStatus(tx, value)) : !tx.is_hidden;
    const investmentMatch = !filterInvestment || tx.investmentId===filterInvestment;
    const methodMatch = !filterInvestmentMethod || (investmentMethodById.get(tx.investmentId) || "") === filterInvestmentMethod;
    const smartStatus = getTransactionsSmartStatus(tx);
    const smartStatusMatch = !filterSmartStatus || smartStatus === filterSmartStatus;
    // CR-27: Collected or Deposited alone filters by its own date; otherwise the date in the
    // Due Date column (CR-34).
    const contextDateValue = soleStatus === "collected"
      ? (tx.collectedAt || tx.collected_at)
      : soleStatus === "deposited"
        ? (tx.depositedAt || tx.deposited_at)
        : (shownDueDate(tx) || tx.created_at);
    const parsedTxDate = toDateOnly(contextDateValue);
    const parsedStartDate = toDateOnly(filterStartDate);
    const parsedEndDate = toDateOnly(filterEndDate);
    const startMatch = !parsedStartDate || (parsedTxDate && parsedTxDate >= parsedStartDate);
    // CR-27 part 2: the range includes both days.
    const endMatch = !parsedEndDate || (parsedTxDate && parsedTxDate <= parsedEndDate);
    return portfolioMatch && statusMatch && investmentMatch && methodMatch && smartStatusMatch && startMatch && endMatch;
  };
  const filtered = allTx.filter((tx) => matchesIncomeFilters(tx, statusPicks));
  const incomeChipCount = (value) => allTx.filter((tx) => matchesIncomeFilters(tx, value ? [value] : [])).length;
  // CR-28 item 8: the smart status list is single-select, AND with the buttons. It sits
  // just before the date range (on the phone: under the buttons, full width), green when set.
  const smartStatusSelect = (
    <SearchableSingleSelect
      options={smartStatusOptions}
      value={filterSmartStatus}
      onChange={setFilterSmartStatus}
      placeholder={t.smartStatusAll}
      searchPlaceholder={t.smartStatusSearchPlaceholder}
      font={font}
      minWidth={isMobileList ? "100%" : "220px"}
      variant="lightFilter"
      isRTL={isRTL}
      markWhenSet
    />
  );
  const getRemainingSortValue = (tx) => {
    if (isLateRemainingTransaction(tx)) return Number.NEGATIVE_INFINITY;
    if (isTransactionDone(tx)) return Number.POSITIVE_INFINITY;
    return transactionRemainingDays(tx);
  };
  // CR-22: null when the row has no such date; those rows go last in both directions.
  const getSortValue = (tx, key) => {
    if (key === "depositedAt") return toDateOnly(tx.depositedAt || tx.deposited_at)?.getTime() ?? null;
    if (key === "collectedAt") return toDateOnly(tx.collectedAt || tx.collected_at)?.getTime() ?? null;
    return toDateOnly(shownDueDate(tx))?.getTime() ?? null;
  };
  const newestDueFirst = (a, b) => new Date(shownDueDate(b)||b.created_at||0)-new Date(shownDueDate(a)||a.created_at||0);
  const sorted = [...filtered].sort((a,b)=>{
    if (sortConfig.key === "remainingTime") {
      const direction = sortConfig.direction === "asc" ? 1 : -1;
      const left = getRemainingSortValue(a);
      const right = getRemainingSortValue(b);
      if (left !== right) return (left > right ? 1 : -1) * direction;
      return newestDueFirst(a, b);
    }
    const direction = sortConfig.direction === "asc" ? 1 : -1;
    const left = getSortValue(a, sortConfig.key);
    const right = getSortValue(b, sortConfig.key);
    if (left === null || right === null) {
      if (left === null && right !== null) return 1;
      if (right === null && left !== null) return -1;
      return newestDueFirst(a, b);
    }
    if (left === right) return newestDueFirst(a, b);
    return (left > right ? 1 : -1) * direction;
  });
  // CR-22 (Prince): the first date (Due Date since CR-34) starts newest first; the other columns start ascending (oldest
  // first). Clicking the same column again flips the direction.
  const toggleSort = (key) => {
    setSortConfig((prev) => prev.key === key
      ? { key, direction:prev.direction === "asc" ? "desc" : "asc" }
      : { key, direction:key === "dueDate" ? "desc" : "asc" });
  };
  const sortIndicator = (key) => sortConfig.key === key ? (sortConfig.direction === "asc" ? " ↑" : " ↓") : "";
  const totalRecords = sorted.length;
  const resolvedPageSize = pageSize === PAGE_SIZE_ALL ? Math.max(totalRecords, 1) : Number(pageSize) || 50;
  const totalPages = Math.max(1, Math.ceil(totalRecords / resolvedPageSize));
  const safePage = Math.min(Math.max(currentPage, 1), totalPages);
  const paginatedTransactions = pageSize === PAGE_SIZE_ALL
    ? sorted
    : sorted.slice((safePage - 1) * resolvedPageSize, safePage * resolvedPageSize);


  // CR-13: a real .xlsx with two sheets (income & expenses, buy & sell). Amounts are
  // numbers, dates are dates, the header is bold and frozen with a filter, columns fit
  // the content, a totals block follows the CR-06 rule, and Arabic sheets run right-to-left.
  const SMART_STATUS_EXPORT = { early:"Early", onTime:"On Time", late:"Late", upcoming:"Upcoming", overdue:"Overdue", defaulted:"Defaulted" };
  const handleExportToExcel = () => {
    // BA: sheet 2 follows the Buy & Sell tab's filters, like sheet 1 follows its tab.
    const trades = filterTradesForPanel(db, portfolios, tradeFilters, tradeDateSort);
    if (!sorted.length && !trades.length) return;
    const nameOfPortfolio = (id) => portfolios.find((p) => p.id === id)?.name || "";
    const nameOfInvestment = (id) => allInvestments.find((inv) => inv.id === id)?.name || "";
    const convertedHeader = `${t.amount} (${headerCurrency})`;
    const incomeSheet = {
      name: t.incomeExpensesTab,
      rtl: isRTL,
      columns: [
        { header:t.dueDate, type:"date" },
        { header:t.category, type:"text" },
        { header:t.portfolio, type:"text" },
        { header:t.investment, type:"text" },
        { header:t.amount, type:"number" },
        { header:t.currencyColumn, type:"text" },
        { header:convertedHeader, type:"number" },
        { header:t.transactionType, type:"text" },
        { header:t.status, type:"text" },
        { header:t.smartStatusColumn, type:"text" },
        { header:t.depositedDate, type:"date" },
        { header:t.collectedDate, type:"date" },
        { header:t.notes, type:"text" },
      ],
      rows: sorted.map((tx) => {
        const currency = portfolioCurrency(db, tx.portfolioId);
        const amount = parseFloat(tx.amount) || 0;
        return [
          shownDueDate(tx),
          tx.category || "",
          nameOfPortfolio(tx.portfolioId),
          nameOfInvestment(tx.investmentId),
          amount,
          currency,
          toBaseAmount(db, amount, currency, headerCurrency),
          tx.type === "income" ? t.income : (tx.type === "expense" ? t.expense : (tx.type || "")),
          transactionStatusLabel(tx.status, t),
          SMART_STATUS_EXPORT[getTransactionsSmartStatus(tx)] || "",
          tx.depositedAt || tx.deposited_at || "",
          tx.collectedAt || tx.collected_at || "",
          tx.notes || "",
        ];
      }),
      // Same totals as the page header (CR-06): converted, without cancelled.
      totals: [
        [t.totalIncome, "", "", "", null, headerCurrency, totalInc],
        [t.totalExpenses || "Expenses", "", "", "", null, headerCurrency, totalExp],
      ],
    };
    const kindLabel = (kind) => ({ buy:t.buy, sell:t.sell, deposit:t.deposit, withdraw:t.withdraw }[kind] || kind);
    const tradesSheet = {
      name: t.buySellTab,
      rtl: isRTL,
      columns: [
        { header:t.date, type:"date" },
        { header:t.portfolio, type:"text" },
        { header:t.investment, type:"text" },
        { header:t.tradeKind, type:"text" },
        { header:t.quantity, type:"number" },
        { header:t.price, type:"number" },
        { header:t.totalAmount, type:"number" },
        { header:t.realizedResult, type:"number" },
        { header:t.currencyColumn, type:"text" },
      ],
      rows: trades.map((x) => [
        x.date || "",
        nameOfPortfolio(x.portfolioId),
        nameOfInvestment(x.investmentId),
        kindLabel(x.kind),
        num(x.quantity),
        num(x.price),
        num(x.amount),
        x.kind === "sell" ? num(x.realized) : null,
        portfolioCurrency(db, x.portfolioId),
      ]),
      totals: [],
    };
    downloadXlsx({ sheets:[incomeSheet, tradesSheet] }, `transactions_export_${todayIso()}.xlsx`);
  };

  const openView = (tx) => openTxForm({ mode:"view", txId: tx.id });

  const headerCurrency = selectedCountry?.baseCurrency || baseCurrencyCode(db);
  // CR-06: totals follow the filters, leave out cancelled transactions and convert each
  // amount from its portfolio currency to the selected country's currency first.
  const totalsBase = filtered.filter((tx) => !isCancelledTransaction(tx));
  const sumInHeaderCurrency = (txs) => txs.reduce((sum, tx) => sum + toBaseAmount(db, parseFloat(tx.amount) || 0, portfolioCurrency(db, tx.portfolioId), headerCurrency), 0);
  const totalInc = sumInHeaderCurrency(totalsBase.filter((tx) => tx.type === "income"));
  const totalExp = sumInHeaderCurrency(totalsBase.filter((tx) => tx.type === "expense"));


  // CR-03 (BA): the four core statuses, then any extra status from Settings, then Archived.
  const statusFilterOptions = [
    ...transactionStatusGroups(db?.settings?.transactionStatuses, t).map((group) => ({
      value: group.custom ? `${CUSTOM_STATUS_FILTER}${group.label}` : group.key,
      label: group.label,
      color: STATUS_LOOKS[group.key]?.text || STATUS_LOOKS[group.key]?.color,
      icon: STATUS_LOOKS[group.key]?.icon,
    })),
    { value:ARCHIVED_FILTER, label:t.archivedFilter, color:T.textMuted },
  ];
  useEffect(() => {
    if (!navigationFilter || typeof navigationFilter !== "object") return;

    const navigationKey = navigationFilter.stamp
      ? String(navigationFilter.stamp)
      : `${navigationFilter.portfolioId || ""}:${navigationFilter.investmentId || ""}:${navigationFilter.status || ""}`;
    if (appliedNavigationRef.current === navigationKey) return;

    appliedNavigationRef.current = navigationKey;
    const normalizedStatus = ["collected", "deposited", "scheduled", ARCHIVED_FILTER].includes(navigationFilter.status)
      ? navigationFilter.status
      : "";

    setFilterIds(Array.isArray(navigationFilter.ids) ? navigationFilter.ids.map(String) : null);
    if (Array.isArray(navigationFilter.ids)) setActiveTxTab("income");
    setFilterPortfolio(navigationFilter.portfolioId ? String(navigationFilter.portfolioId) : "");
    if (navigationFilter.investmentId) {
      setFilterInvestment(String(navigationFilter.investmentId));
    } else if (navigationFilter.investmentName) {
      const matchByName = allInvestments.find((inv) => inv.name === String(navigationFilter.investmentName));
      setFilterInvestment(matchByName?.id || "");
    } else {
      setFilterInvestment("");
    }
    // CR-25: an investment link (not one transaction) filters the Buy & Sell tab too, and
    // opens the tab that has records (Income & Expenses when both or none have).
    if (navigationFilter.investmentId) {
      const linkedId = String(navigationFilter.investmentId);
      setTradeFilters({ ...EMPTY_TRADE_FILTERS, portfolioId: navigationFilter.portfolioId ? String(navigationFilter.portfolioId) : "", investmentId: linkedId });
      const hasIncome = allTx.some((tx) => String(tx.investmentId) === linkedId && !tx.is_hidden);
      const hasTrades = (db?.trades || []).some((x) => String(x.investmentId) === linkedId);
      setActiveTxTab(!hasIncome && hasTrades ? "trades" : "income");
    }
    setFilterStatus(normalizedStatus);
    setFilterStartDate(navigationFilter.startDate ? String(navigationFilter.startDate) : "");
    setFilterEndDate(navigationFilter.endDate ? String(navigationFilter.endDate) : "");
    if (TX_SORT_KEYS.includes(navigationFilter.sortBy)) {
      setSortConfig({ key:navigationFilter.sortBy, direction:navigationFilter.sortDirection === "desc" ? "desc" : "asc" });
    }
  }, [navigationFilter, allInvestments, allTx]);

  useEffect(() => {
    if (!filterInvestment) return;
    const stillValid = investmentsForFilter.some((inv) => inv.id === filterInvestment);
    if (!stillValid) setFilterInvestment("");
  }, [filterPortfolio, filterInvestment, investmentsForFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterPortfolio, statusPicks, txSearch, filterInvestment, filterInvestmentMethod, filterSmartStatus, filterStartDate, filterEndDate, pageSize, sortConfig, filterIds]);

  useEffect(() => {
    setGoToPageInput(String(safePage));
  }, [safePage]);

  // ─── CR-04: Mark as Scheduled really puts the transaction back to Scheduled ───
  // Only for a deposited transaction that isn't collected yet. After a confirmation the
  // status becomes Scheduled and the deposit date is cleared; the due date stays. With no
  // due date, the form opens so the user enters one before saving.
  const markTransactionScheduled = (tx) => {
    const txId = tx?.id;
    if (!txId || !canMarkTransactionScheduled(tx)) return;
    if (!window.confirm(t.markScheduledConfirm)) return;
    const scheduledLabel = statusValueFor(db?.settings?.transactionStatuses, "Scheduled");
    if (!hasTransactionDateValue(storedDueDate(tx))) {
      // CR-34: the old date is already in the field, for the user to confirm.
      openTxForm({ mode:"edit", txId, formPatch:{ status:scheduledLabel, depositedAt:"", collectedAt:"" }, needDueDate:!shownDueDate(tx) });
      return;
    }
    patchItem("transactions", txId, { status:scheduledLabel, depositedAt:"", deposited_at:"" });
  };

  // ─── CR-21: tabs, the "new transaction" type menu and the buy / sell form ───
  const [activeTxTab, setActiveTxTab] = useState("income");
  const [tradeFilters, setTradeFilters] = useState(EMPTY_TRADE_FILTERS);
  const [tradeDateSort, setTradeDateSort] = useState(""); // CR-22 AC8: newest first on every visit
  const [newTypeMenuOpen, setNewTypeMenuOpen] = useState(false);
  const newTypeMenuRef = useRef(null);
  useEffect(() => {
    if (!newTypeMenuOpen) return undefined;
    const close = (e) => { if (newTypeMenuRef.current && !newTypeMenuRef.current.contains(e.target)) setNewTypeMenuOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [newTypeMenuOpen]);
  // CR-25: the investment filter set on both tabs (from "View transactions") shows as one
  // chip; its ✕ removes it from both tabs.
  const tradeTabCount = filterTradesForPanel(db, portfolios, tradeFilters, tradeDateSort).length;
  const linkedInvestmentName = filterInvestment && String(tradeFilters.investmentId) === String(filterInvestment)
    ? (allInvestments.find((inv) => inv.id === filterInvestment)?.name || (db?.investments || []).find((inv) => inv.id === filterInvestment)?.name || "—")
    : "";
  // CR-27 part 3: the Income & Expenses filters, the Dashboard ids filter and the
  // investment from a link. The sort and the page size stay.
  const incomeFiltersOn = Boolean(filterIds || filterPortfolio || statusPicks.length || txSearch.trim() || filterInvestment || filterInvestmentMethod
    || filterSmartStatus || filterStartDate || filterEndDate);
  const clearIncomeFilters = () => {
    setFilterIds(null); setFilterPortfolio(""); setFilterStatus(""); setTxSearch(""); setFilterInvestment(""); setFilterInvestmentMethod("");
    setFilterSmartStatus(""); setFilterStartDate(""); setFilterEndDate(""); setCurrentPage(1);
  };
  const clearLinkedInvestment = () => {
    setFilterInvestment("");
    setFilterPortfolio("");
    setTradeFilters((prev) => ({ ...prev, investmentId:"", portfolioId:"" }));
  };
  // CR-33: a transaction saved here but left out by the filters of its tab
  useNewRecordCheck((kind, id) => (kind === "transactions" ? filtered.some((tx) => tx.id === id)
    : kind === "trades" ? filterTradesForPanel(db, portfolios, tradeFilters, tradeDateSort).some((x) => x.id === id) : undefined));
  const openNewTransaction = (kind) => {
    setNewTypeMenuOpen(false);
    const selectedInvestment = allInvestments.find((inv) => inv.id === filterInvestment);
    const preset = selectedInvestment && !isCashInvestment(selectedInvestment)
      ? { portfolioId:selectedInvestment.portfolioId || "", investmentId:selectedInvestment.id || "" }
      : { portfolioId:filterPortfolio || "", investmentId:"" };
    if (kind === TRADE_KINDS.BUY || kind === TRADE_KINDS.SELL) {
      // CR-33: the open tab stays, so closing the window goes back to it.
      windows.open({ type:"trade", mode:"create", kind, presetPortfolioId:preset.portfolioId, presetInvestmentId:preset.investmentId });
      return;
    }
    openTxForm({ mode:"create", prefill:{ type:kind, ...(selectedInvestment ? { portfolioId:selectedInvestment.portfolioId || "", investmentId:selectedInvestment.id || "" } : {}) } });
  };

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:"16px",gap:"10px" }}>
        <div style={{ display:"flex",alignItems:"center",gap:"8px" }}>
          <div>
          <h2 style={{ margin:0,fontSize:"1.4rem",fontWeight:700,color:T.textPrimary }}>{t.transactions}</h2>
          <div style={{ fontSize:"0.8rem",color:T.textMuted,marginTop:"2px" }}>{countPhrase(t.recordsCount, totalRecords)}</div>
          </div>
        </div>
        <div style={{ display:"flex", gap:"8px", flexWrap:"wrap" }}>
        <Btn icon={<Download size={15}/>} onClick={handleExportToExcel}>{t.exportToExcel}</Btn>
        {/* CR-21: "New transaction" asks for the type first. */}
        <div style={{ position:"relative" }} ref={newTypeMenuRef}>
          <Btn menuOpen={newTypeMenuOpen} icon={<Plus size={15}/>} onClick={() => setNewTypeMenuOpen((open) => !open)}>{t.addTransaction}</Btn>
          {newTypeMenuOpen && (
            <div role="menu" style={{ position:"absolute", top:"calc(100% + 6px)", [isRTL ? "left" : "right"]:0, zIndex:13000, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"10px", minWidth:"170px", boxShadow:"0 8px 28px rgba(0,0,0,0.15)", overflow:"hidden" }}>
              {[
                { key:"income", label:t.income, color:T.positive },
                { key:"expense", label:t.expense, color:T.negative },
                { key:TRADE_KINDS.BUY, label:t.buy, color:T.info },
                { key:TRADE_KINDS.SELL, label:t.sell, color:T.warning },
              ].map((option) => (
                <button key={option.key} type="button" role="menuitem" onClick={() => openNewTransaction(option.key)}
                  onMouseEnter={(e)=>{e.currentTarget.style.background=T.bgApp;}} onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}}
                  style={{ display:"block", width:"100%", padding:"9px 14px", background:"transparent", border:"none", color:option.color, fontSize:"0.8rem", fontWeight:600, cursor:"pointer", textAlign:isRTL?"right":"left" }}>
                  {option.label}
                </button>
              ))}
            </div>
          )}
        </div>
        </div>
      </div>

      {/* CR-21: two tabs. CR-25: each with its count after the filters. */}
      <div style={{ display:"flex", gap:"6px", marginBottom:"14px", borderBottom:`1px solid ${T.border}` }}>
        {[{ key:"income", label:t.incomeExpensesTab, count:totalRecords }, { key:"trades", label:t.buySellTab, count:tradeTabCount }].map((tab) => (
          <button key={tab.key} type="button" onClick={() => { if (tab.key !== activeTxTab) { setStatusPicks([]); setTradeFilters((prev) => ({ ...prev, kinds:[] })); } setActiveTxTab(tab.key); }}
            style={{ background:"none", border:"none", borderBottom:`2px solid ${activeTxTab === tab.key ? T.emerald : "transparent"}`, color:activeTxTab === tab.key ? T.textPrimary : T.textMuted, fontWeight:600, fontSize:"0.85rem", padding:"8px 12px", cursor:"pointer", marginBottom:"-1px" }}>
            {tab.label}
            <span style={{ marginInlineStart:"6px", fontSize:"0.7rem", padding:"1px 7px", borderRadius:"100px", background:T.bgApp, border:`1px solid ${T.border}`, color:T.textSecondary }}>{tab.count}</span>
          </button>
        ))}
      </div>
      {filterIds && (
        <div style={{ marginBottom:"12px" }}>
          <span style={{ display:"inline-flex", alignItems:"center", gap:"8px", padding:"4px 6px 4px 12px", borderRadius:"100px", border:`1px solid color-mix(in srgb, ${T.info} 35%, transparent)`, background:T.infoBg, color:T.textPrimary, fontSize:"0.78rem", fontWeight:600 }}>
            {fillMessage(t.dashboardLinkChip, { n: filterIds.length })}
            <button type="button" onClick={() => setFilterIds(null)} aria-label={t.clearFilters} data-icon-tooltip={t.clearFilters}
              style={{ display:"flex", background:"none", border:"none", cursor:"pointer", color:T.textMuted, padding:"2px" }}><X size={13}/></button>
          </span>
        </div>
      )}
      {linkedInvestmentName && (
        <div style={{ marginBottom:"12px" }}>
          <span style={{ display:"inline-flex", alignItems:"center", gap:"8px", padding:"4px 6px 4px 12px", borderRadius:"100px", border:`1px solid color-mix(in srgb, ${T.info} 35%, transparent)`, background:T.infoBg, color:T.textPrimary, fontSize:"0.78rem", fontWeight:600 }}>
            {fillMessage(t.investmentFilterChip, { name: linkedInvestmentName })}
            <button type="button" onClick={clearLinkedInvestment} aria-label={t.clearInvestmentFilter} data-icon-tooltip={t.clearInvestmentFilter}
              style={{ display:"flex", background:"none", border:"none", cursor:"pointer", color:T.textMuted, padding:"2px" }}><X size={13}/></button>
          </span>
        </div>
      )}
      {activeTxTab === "trades" ? <TradesPanel filters={tradeFilters} onFiltersChange={setTradeFilters} dateSort={tradeDateSort} onDateSortChange={setTradeDateSort} 
        onViewTrade={(trade) => windows.open({ type:"trade", mode:"view", kind:trade.kind, tradeId:trade.id })} onEditTrade={(trade) => windows.open({ type:"trade", mode:"edit", kind:trade.kind, tradeId:trade.id })}/> : (<>

      {/* Summary + filter */}
      <div style={{ display:"flex",gap:"12px",alignItems:"center",marginBottom:"12px",flexWrap:"wrap" }}>
        <div style={{ padding:"8px 16px",background:T.bgCard,border:`1px solid ${T.border}`,borderRadius:"8px",fontSize:"0.82rem",fontWeight:500 }}>
          <span style={{ color:T.textMuted,marginInlineEnd:"6px" }}>{t.totalIncome}:</span>
          <span style={{ color:T.positive }}>{fmtMoney(totalInc, { currency:headerCurrency, decimals:2, sign:"+" })}</span>
        </div>
        <div style={{ padding:"8px 16px",background:T.bgCard,border:`1px solid ${T.border}`,borderRadius:"8px",fontSize:"0.82rem",fontWeight:500 }}>
          <span style={{ color:T.textMuted,marginInlineEnd:"6px" }}>{t.totalExpenses}:</span>
          <span style={{ color:T.negative }}>{fmtMoney(totalExp, { currency:headerCurrency, decimals:2, sign:"-" })}</span>
        </div>
      </div>
      <MoreFiltersBar
        chips={<MultiChipRow label={t.txStatusGroup} picks={statusPicks} onChange={setStatusPicks} foldBack={false}
          options={Object.assign(statusFilterOptions.map((option) => ({ ...option, count:incomeChipCount(option.value) })), { allLabel:t.allLabel, allCount:incomeChipCount("") })}/>}
        search={<IconSearchBox value={txSearch} onChange={setTxSearch} label={t.searchByInvestment}/>}
        fields={[
          {
            key:"portfolio", label:t.portfolio, active:Boolean(filterPortfolio), valueText:portfolios.find((p) => p.id === filterPortfolio)?.name || filterPortfolio,
            onRemove:() => onPortfolioFilterChange(""),
            control:<SearchableSingleSelect options={portfolios.map((p)=>({ value:p.id, label:p.name }))} value={filterPortfolio} onChange={onPortfolioFilterChange}
              placeholder={t.allLabel} searchPlaceholder={t.allPortfolios} font={font} minWidth="0" variant="lightFilter" isRTL={isRTL}/>,
          },
          {
            key:"investment", label:t.investment, active:Boolean(filterInvestment), valueText:visible(db?.investments || []).find((inv) => inv.id === filterInvestment)?.name || filterInvestment,
            onRemove:() => setFilterInvestment(""),
            control:<SearchableSingleSelect options={investmentsForFilter.map(i=>({ value:i.id, label:i.name }))} value={filterInvestment} onChange={setFilterInvestment}
              placeholder={t.allLabel} searchPlaceholder={t.filterByInvestment} font={font} minWidth="0" variant="lightFilter" isRTL={isRTL}/>,
          },
          {
            key:"method", label:t.investmentMethod, active:Boolean(filterInvestmentMethod), valueText:filterInvestmentMethod, onRemove:() => setFilterInvestmentMethod(""),
            control:<select value={filterInvestmentMethod} onChange={(e)=>setFilterInvestmentMethod(e.target.value)} aria-label={t.investmentMethod} style={panelSelectCss(isRTL, isMobileList)}>
              <option value="">{t.allLabel}</option>
              {investmentMethodOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>,
          },
          {
            // CR-28 item 8: single-select, AND with the buttons.
            key:"smart", label:t.smartStatusLabel, active:Boolean(filterSmartStatus), valueText:smartStatusOptions.find((o) => o.value === filterSmartStatus)?.label || filterSmartStatus,
            onRemove:() => setFilterSmartStatus(""),
            control:<SearchableSingleSelect options={smartStatusOptions} value={filterSmartStatus} onChange={setFilterSmartStatus} placeholder={t.smartStatusAll}
              searchPlaceholder={t.smartStatusSearchPlaceholder} font={font} minWidth="0" variant="lightFilter" isRTL={isRTL} markWhenSet/>,
          },
          {
            // CR-34: named after the date it filters by (see contextDateValue).
            key:"dates", wide:true, label:filterStatus === "collected" ? t.collectedDateRange : filterStatus === "deposited" ? t.depositedDateRange : t.dueDateRange, active:Boolean(filterStartDate || filterEndDate), valueText:dateRangeText(filterStartDate, filterEndDate),
            onRemove:() => { setFilterStartDate(""); setFilterEndDate(""); },
            control:<DateRangeFilter startDate={filterStartDate} endDate={filterEndDate} onChange={(start, end) => { setFilterStartDate(start); setFilterEndDate(end); }}/>,
          },
        ]}
        onClearPanel={() => { setFilterPortfolio(""); setFilterInvestment(""); setFilterInvestmentMethod(""); setFilterSmartStatus(""); setFilterStartDate(""); setFilterEndDate(""); setCurrentPage(1); }}
        showClear={incomeFiltersOn}
        onClearAll={clearIncomeFilters}
      />

      <Card style={{ position:"relative" }}>
        {sorted.length===0
          ? <div style={{ padding:"32px" }}><EmptyState text={t.noRecords}/></div>
          : isMobileList ? (
            <div>
              {paginatedTransactions.map((tx, i) => {
                const txRowId = tx?.id ?? `tx-card-${i}`;
                const inv = visible(db?.investments||[]).find((item) => item.id === tx.investmentId);
                const st = transactionStoredStatus(tx, t);
                const smartCell = transactionSmartCell(tx, t);
                // CR-34: the due date is written once, beside the category.
                const steps = transactionDateSteps(tx, t).filter((s) => s.key !== "due");
                const dueText = formatDateDisplay(shownDueDate(tx)) || "—";
                return (
                  <div key={txRowId} style={{ padding:"12px 14px", borderBottom:i < paginatedTransactions.length - 1 ? `1px solid ${T.border}` : "none", display:"flex", flexDirection:"column", gap:"6px" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>
                      <div style={{ minWidth:0 }}>
                        <div dir="auto" style={{ fontWeight:600, color:T.textPrimary, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{inv?.name || tx.category || "—"}</div>
                        <div style={{ fontSize:"12px", color:T.textSecondary }}>{tx.category || "—"} · {isSaleProfitTransaction(tx) ? <span className="n">{dueText}</span> : t.dueShort.split(/(\{d\})/).map((part, k) => (part === "{d}" ? <span key={k} className="n">{dueText}</span> : part))}</div>
                      </div>
                      <div style={{ fontWeight:700, color:tx.type==="income"?T.positive:T.negative, whiteSpace:"nowrap" }}>
                        {fmtMoney(tx.amount,{currency:portfolioCurrency(db, tx.portfolioId), sign:tx.type==="income"?"+":"-"})}
                      </div>
                    </div>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>
                      <span style={{ display:"inline-flex", alignItems:"center", gap:"6px", flexWrap:"wrap" }}>
                        {smartCell && <StatusChip st={smartCell}/>}
                        <StatusChip st={st}/>
                      </span>
                      <div style={{ display:"flex", alignItems:"center", gap:"6px", position:"relative" }}>
                        <Btn size="sm" variant="secondary" onClick={() => openView(tx)}>{t.txDetails}</Btn>
                        <button type="button" aria-label={t.moreActions} aria-haspopup="menu" aria-expanded={openMenu?.id===txRowId} onClick={(e)=>setOpenMenu(openMenu?.id===txRowId ? null : { id: txRowId, anchorEl: e.currentTarget })}
                          style={{ width:"32px", height:"32px", border:`1px solid ${T.borderStrong}`, borderRadius:"8px", background:T.bgCard, color:T.textSecondary, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer" }}><MoreVertical size={14}/></button>
                        {openMenu?.id===txRowId && <TxActionMenu tx={tx} anchorEl={openMenu?.anchorEl} onClose={()=>setOpenMenu(null)} onMarkScheduled={markTransactionScheduled} onView={openView}/>}
                      </div>
                    </div>
                    {steps.length > 0 && <div style={{ fontSize:"12px", color:T.textSecondary }}>{steps.map((s) => s.text).join(" · ")}</div>}
                  </div>
                );
              })}
            </div>
          ) : (
            <EndColumnScroll isRTL={isRTL} style={UNDER_CARD_FRAME}>
            <table style={{ width:"100%",minWidth:"1040px",borderCollapse:"collapse",fontSize:"0.85rem" }}>
              <thead>
                <tr style={{ background:T.bgApp }}>
                  {[
                    { label:t.dueDate, sortKey:"dueDate" },
                    { label:t.category },
                    { label:t.portfolio },
                    { label:t.investment },
                    { label:t.amount },
                    { label:t.transactionType },
                    { label:t.status, sortKey:"remainingTime" },
                    { label:t.smartStatusLabel },
                    { label:t.depositedDate, sortKey:"depositedAt" },
                    { label:t.collectedDate, sortKey:"collectedAt" },
                    { label:"" },
                  ].map((h,i,heads)=>(
                    <th key={i} className={i === heads.length - 1 ? "stuck-end" : undefined} style={{ ...(i === heads.length - 1 ? stuckEnd : {}),padding:"10px 8px",paddingInlineStart:i ? "8px" : "12px",textAlign:isRTL?"right":"left",fontSize:"0.7rem",fontWeight:600,color:T.textMuted,borderBottom:`1px solid ${T.border}`,whiteSpace:"nowrap" }}>
                      {h.sortKey ? (
                        <button type="button" onClick={() => toggleSort(h.sortKey)} aria-sort={sortConfig.key === h.sortKey ? (sortConfig.direction === "asc" ? "ascending" : "descending") : undefined}
                          onMouseEnter={(e) => { e.currentTarget.style.color = T.textPrimary; e.currentTarget.style.textDecoration = "underline"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = "inherit"; e.currentTarget.style.textDecoration = "none"; }}
                          style={{ background:"none", border:"none", padding:0, color:"inherit", font:"inherit", fontWeight:600, cursor:"pointer" }}>
                          {h.label}{sortIndicator(h.sortKey)}
                        </button>
                      ) : h.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paginatedTransactions.map((tx,i)=>{
                  const txRowId = tx?.id ?? `tx-row-${i}`;
                  const ptf = portfolios.find(p=>p.id===tx.portfolioId);
                  const inv = visible(db?.investments||[]).find(inv=>inv.id===tx.investmentId);
                  const txSmartStatus = getTransactionsSmartStatus(tx);
                  return (
                    <tr key={txRowId} style={{ borderBottom:i<paginatedTransactions.length-1?`1px solid ${T.border}`:"none",background:T.bgCard,transition:"background 0.12s" }}
                      onMouseEnter={e=>e.currentTarget.style.background=T.bgApp}
                      onMouseLeave={e=>e.currentTarget.style.background=T.bgCard}
                    >
                      {/* CR-32: narrow gaps and dates on one line, so the row and its buttons fit a 1440 screen. */}
                      <td style={{ padding:"11px 8px",paddingInlineStart:"12px",fontSize:"0.78rem",color:T.textSecondary,textAlign:isRTL?"right":"left",whiteSpace:"nowrap" }}>{formatDateDisplay(shownDueDate(tx)) || "—"}</td>
                      <td style={{ padding:"11px 8px",fontWeight:500,color:T.textPrimary,textAlign:isRTL?"right":"left" }}>{tx.category||"—"}</td>
                      <td style={{ padding:"11px 8px",color:T.textSecondary,textAlign:isRTL?"right":"left" }}><div style={{ width:"max-content",maxWidth:"150px" }}>{ptf?.name||"—"}</div></td>
                      <td style={{ padding:"11px 8px",color:T.textSecondary,textAlign:isRTL?"right":"left" }}><div style={{ width:"max-content",maxWidth:"150px" }}>{inv?.name||"—"}</div></td>
                      <td style={{ padding:"11px 8px",fontWeight:600,color:tx.type==="income"?T.positive:T.negative,textAlign:isRTL?"right":"left" }}>
                        {fmtMoney(tx.amount,{currency:portfolioCurrency(db, tx.portfolioId), sign:tx.type==="income"?"+":"-"})}
                      </td>
                      <td style={{ padding:"11px 8px",textAlign:isRTL?"right":"left" }}><Chip color={tx.type==="income"?T.positive:T.negative}>{tx.type==="income"?t.income:t.expense}</Chip></td>
                      <td style={{ padding:"11px 8px",textAlign:isRTL?"right":"left" }}>
                        {(() => {
                          const st = transactionStoredStatus(tx, t);
                          // BA: a cancelled row's tooltip says "Cancelled" only, with no date.
                          const dateTip = isCancelledTransaction(tx) ? t.txCancelledNote : transactionDateSteps(tx, t).map((s) => s.text).join("\n");
                          return (
                            <StatusChip st={st} tabIndex={0} data-app-tooltip={dateTip || undefined} aria-label={dateTip ? `${st.label}. ${dateTip.replace(/\n/g, ". ")}` : undefined} style={{ cursor:"default" }}/>
                          );
                        })()}
                      </td>
                      <td style={{ padding:"11px 8px",textAlign:isRTL?"right":"left" }}>
                        {(() => {
                          const smartCell = transactionSmartCell(tx, t);
                          return smartCell ? <StatusChip st={smartCell}/> : <span style={{ color:T.textMuted }}>—</span>;
                        })()}
                      </td>
                      <td style={{ padding:"11px 8px",fontSize:"0.78rem",color:T.textSecondary,textAlign:isRTL?"right":"left",whiteSpace:"nowrap" }}>{formatDateDisplay(tx.depositedAt || tx.deposited_at) || "—"}</td>
                      <td style={{ padding:"11px 8px",fontSize:"0.78rem",color:T.textSecondary,textAlign:isRTL?"right":"left",whiteSpace:"nowrap" }}>{formatDateDisplay(tx.collectedAt || tx.collected_at) || "—"}</td>
                      <td className="stuck-end" style={{ ...stuckEnd,padding:"11px 6px",...(openMenu?.id===txRowId ? { zIndex:20 } : {}) }} onClick={e=>e.stopPropagation()}>
                        <div style={{ display:"flex",gap:"3px",justifyContent:"flex-end" }}>
                          <button data-icon-tooltip={t.viewDetails} onClick={()=>openView(tx)} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"5px",display:"flex" }} onMouseEnter={e=>e.currentTarget.style.color=T.info} onMouseLeave={e=>e.currentTarget.style.color=T.textMuted}><Eye size={13}/></button>
                          <button
                            aria-label={t.moreActions}
                            data-icon-tooltip={t.moreActions} aria-haspopup="menu" aria-expanded={openMenu?.id===txRowId}
                            onClick={(e)=>setOpenMenu(openMenu?.id===txRowId ? null : { id: txRowId, anchorEl: e.currentTarget })}
                            style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"4px",borderRadius:"5px",display:"flex",position:"relative" }}
                            onMouseEnter={e=>{e.currentTarget.style.background=T.bgApp; e.currentTarget.style.color=T.warning;}} onMouseLeave={e=>{e.currentTarget.style.background="none"; e.currentTarget.style.color=T.textMuted;}}>
                            <MoreVertical size={13}/>
                          </button>
                          {openMenu?.id===txRowId && <TxActionMenu tx={tx} anchorEl={openMenu?.anchorEl} onClose={()=>setOpenMenu(null)} onMarkScheduled={markTransactionScheduled} onView={openView}/>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </EndColumnScroll>
          )
        }
        <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",gap:"12px",flexWrap:"wrap",padding:"14px 16px",borderTop:`1px solid ${T.border}` }}>
          <div style={{ display:"flex",alignItems:"center",gap:"10px",flexWrap:"wrap" }}>
            <label style={{ fontSize:"0.8rem",color:T.textMuted }}>{t.pageSize}</label>
            <select
              value={pageSize}
              onChange={(e)=>setPageSize(e.target.value===PAGE_SIZE_ALL?PAGE_SIZE_ALL:Number(e.target.value))}
              style={{ border:`1px solid ${T.border}`,borderRadius:"8px",padding:"6px 8px",fontSize:"0.8rem",background:T.bgCard,color:T.textPrimary }}
            >
              {[20,50,100].map((size)=><option key={size} value={size}>{size}</option>)}
              <option value={PAGE_SIZE_ALL}>{t.allRecords}</option>
            </select>
            <span style={{ fontSize:"0.8rem",color:T.textMuted }}>{t.pageLabel} {safePage} / {totalPages}</span>
          </div>
          <div style={{ display:"flex",alignItems:"center",gap:"8px",flexWrap:"wrap" }}>
            <button
              onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
              disabled={safePage <= 1 || pageSize === PAGE_SIZE_ALL}
              style={{ border:`1px solid ${T.border}`,borderRadius:"8px",padding:"6px 10px",fontSize:"0.8rem",background:T.bgCard,color:T.textPrimary,cursor:(safePage <= 1 || pageSize === PAGE_SIZE_ALL)?"not-allowed":"pointer",opacity:(safePage <= 1 || pageSize === PAGE_SIZE_ALL)?0.5:1 }}
            >
              {t.previous}
            </button>
            <button
              onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
              disabled={safePage >= totalPages || pageSize === PAGE_SIZE_ALL}
              style={{ border:`1px solid ${T.border}`,borderRadius:"8px",padding:"6px 10px",fontSize:"0.8rem",background:T.bgCard,color:T.textPrimary,cursor:(safePage >= totalPages || pageSize === PAGE_SIZE_ALL)?"not-allowed":"pointer",opacity:(safePage >= totalPages || pageSize === PAGE_SIZE_ALL)?0.5:1 }}
            >
              {t.next}
            </button>
            <label style={{ fontSize:"0.8rem",color:T.textMuted }}>{t.goToPage}</label>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={goToPageInput}
              onChange={(e)=>setGoToPageInput(e.target.value)}
              onKeyDown={(e)=>{
                if (e.key !== "Enter") return;
                const nextPage = Number(goToPageInput);
                if (Number.isFinite(nextPage)) setCurrentPage(Math.min(totalPages, Math.max(1, nextPage)));
              }}
              style={{ width:"84px",border:`1px solid ${T.border}`,borderRadius:"8px",padding:"6px 8px",fontSize:"0.8rem",background:T.bgCard,color:T.textPrimary }}
              disabled={pageSize === PAGE_SIZE_ALL}
            />
          </div>
        </div>
        <CardFrame/>
      </Card>
      </>)}

    </div>
  );
}

// CR-32: a wide table that scrolls sideways keeps its last column (the row buttons) in view.
// The cells of that column take `stuckEnd`; its edge line shows only while something is
// hidden behind it.
// One pixel past the edge: at a zoom like 150% a thin line of the column behind it showed.
const stuckEnd = { position:"sticky", insetInlineEnd:"-1px", zIndex:1, backgroundColor:"inherit", backgroundImage:"var(--stuck-edge, none)" };
function EndColumnScroll({ isRTL, style, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => {
      const hidden = el.scrollWidth - el.clientWidth - Math.abs(el.scrollLeft) > 1;
      el.style.setProperty("--stuck-edge", hidden ? `linear-gradient(to ${isRTL ? "left" : "right"}, var(--line-strong) 1px, transparent 1px)` : "none");
      el.style.setProperty("--stuck-fade", hidden ? `linear-gradient(to ${isRTL ? "right" : "left"}, var(--stuck-shadow), transparent)` : "none");
    };
    check();
    el.addEventListener("scroll", check, { passive:true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => { el.removeEventListener("scroll", check); observer?.disconnect(); };
  }, [isRTL]);
  return <div ref={ref} className="overflow-x-auto" style={style}>{children}</div>;
}

// CR-34: the round corners of a card with such a table. Cutting the table itself round showed
// letters of the hidden columns past the pinned one at a zoom like 125% or 150%, so the table
// stays square, reaches one pixel under the card's border (UNDER_CARD_FRAME), and this frame is
// drawn over both: the border again, and the page colour outside its corners.
const UNDER_CARD_FRAME = { marginInlineEnd:"-1px" };
const CardFrame = () => <div aria-hidden="true" data-card-frame style={{ position:"absolute", inset:"-1px", zIndex:3, border:`1px solid ${T.border}`, borderRadius:"12px", boxShadow:"0 0 0 6px var(--bg)", clipPath:"inset(0 -1px)", pointerEvents:"none" }}/>;

function TxActionMenu({ tx, onClose, anchorEl, onMarkScheduled, onView }) {
  const { patchItem, archiveItem, unarchiveItem, hardDeleteItem, t, db, isRTL } = useApp();
  const ref = useRef(null);
  const [position, setPosition] = useState({ top:0, left:0, openUp:false });
  const txId = tx?.id;

  useEffect(() => {
    const updatePosition = () => {
      if (!anchorEl || !ref.current) return;
      const anchorRect = anchorEl.getBoundingClientRect();
      const menuRect = ref.current.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const viewportWidth = window.innerWidth;
      const gap = 6;
      const openUp = anchorRect.bottom + gap + menuRect.height > viewportHeight - 10;
      const preferredTop = openUp
        ? anchorRect.top - menuRect.height - gap
        : anchorRect.bottom + gap;
      const top = Math.max(10, Math.min(preferredTop, viewportHeight - menuRect.height - 10));
      const left = Math.max(10, Math.min(anchorRect.right - menuRect.width, viewportWidth - menuRect.width - 10));
      setPosition({ top, left, openUp });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchorEl]);

  useEffect(() => {
    // The menu's own button closes it by its click; closing here too made that click open it again.
    const h = e => { if(ref.current&&!ref.current.contains(e.target)&&!anchorEl?.contains(e.target)) onClose(); };
    const onKey = e => { if (e.key === "Escape") { e.preventDefault(); onClose(); anchorEl?.focus?.(); } }; // CR-33: as in the portfolio menu
    document.addEventListener("mousedown",h); document.addEventListener("keydown",onKey);
    return ()=>{ document.removeEventListener("mousedown",h); document.removeEventListener("keydown",onKey); };
  }, [onClose, anchorEl]);
  const statuses = db?.settings?.transactionStatuses || CORE_TX_STATUSES;
  const normalizedStatus = String(tx?.status || "").trim().toLowerCase();
  const transactionActions = getTransactionActionAvailability(tx);
  const todayDate = todayIso();
  const actions = [
    // CR-26 item 6.4: "View" is the first item for every transaction.
    { label:t.view, icon:<Eye size={13}/>, color:T.textPrimary, show:Boolean(onView), action:()=>{ onClose(); onView?.(tx); } },
    {
      label: t.markDeposited || "Mark as Deposited",
      icon: <Wallet size={13}/>,
      color: T.info,
      show: transactionActions.canMarkDeposited,
      action: () => {
        if (!txId) return onClose();
        patchItem("transactions", txId, { status:"Deposited", deposited_at:todayDate, depositedAt:todayDate, ...keepShownDueDate(tx) });
        onClose();
      },
    },
    {
      label: t.markCollected,
      icon: <CheckCircle2 size={13}/>,
      color: T.positive,
      show: transactionActions.canMarkCollected,
      action: () => {
        if (!txId) return onClose();
        patchItem("transactions", txId, buildCollectedTransactionPatch(tx, todayDate));
        onClose();
      },
    },
    // CR-04: deposited-but-not-collected only; the confirm, the date clearing and the
    // missing-due-date form live in TransactionsTab (markTransactionScheduled).
    { label:t.markScheduled, icon:<RefreshCw size={13}/>, color:T.warning, show:Boolean(onMarkScheduled) && canMarkTransactionScheduled(tx), action:()=>{ onClose(); if (txId) onMarkScheduled(tx); } },
    { label:tx.is_hidden ? t.unarchive : t.archive, icon:tx.is_hidden ? <Eye size={13}/> : <EyeOff size={13}/>, color:T.warning, show:!isSaleProfitTransaction(tx), action:()=>{ if (!txId) return onClose(); tx.is_hidden ? unarchiveItem("transactions",txId) : archiveItem("transactions",txId); onClose(); } },
    { label:t.deleteItem, icon:<Trash2 size={13}/>, color:T.negative, show:!isSaleProfitTransaction(tx), action:()=>{ if (!txId) return onClose(); if(window.confirm(t.deleteTransactionConfirm || t.deleteCascadeWarning)) hardDeleteItem("transactions",txId); onClose(); } },
    { label:t.saleProfitLocked, icon:<Lock size={13}/>, color:T.textMuted, show:isSaleProfitTransaction(tx), action:()=>onClose() },
  ].filter(a=>a.show);
  return (
    <div
      ref={ref}
      role="menu"
      style={{
        position:"fixed",
        left:`${position.left}px`,
        top:`${position.top}px`,
        zIndex:12000,
        background:T.bgCard,
        border:`1px solid ${T.border}`,
        borderRadius:"10px",
        minWidth:"170px",
        boxShadow:"0 8px 28px rgba(0,0,0,0.15)",
        overflow:"hidden",
      }}
      data-open-direction={position.openUp ? "up" : "down"}
    >
      {actions.map(a=>(
        <button key={a.label} type="button" role="menuitem" onClick={a.action} style={{ display:"flex",alignItems:"center",gap:"8px",width:"100%",padding:"9px 14px",background:"none",border:"none",color:a.color,fontSize:"0.78rem",fontWeight:500,cursor:"pointer",textAlign:isRTL?"right":"left" }}
          onMouseEnter={e=>e.currentTarget.style.background=T.bgApp}
          onMouseLeave={e=>e.currentTarget.style.background="none"}
        >{a.icon}{a.label}</button>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// SETTINGS TAB — Lookup Categories
// ═══════════════════════════════════════════════════════════════════════════════
// ─── CR-09: usage checks before deleting a Settings value ───────────────────────
// Always run on the full data (rawDb): every country, archived records included.
// Values are compared without case or extra spaces, so "Active" and "active" count as the same.
const sameSettingValue = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// The transaction statuses the app logic depends on (see CR-03). They can never be deleted.
const CORE_TRANSACTION_STATUSES = CORE_TX_STATUSES;

// For each Settings list: which record fields use its values.
const SETTING_USAGE_FIELDS = {
  countries:             { portfolios: ["country"] },
  portfolioTypes:        { portfolios: ["type"], investments: ["investmentType"] },
  investmentTargets:     { portfolios: ["target"], investments: ["target"] },
  riskLevels:            { portfolios: ["risk"], investments: ["risk"] },
  fundingSources:        { investments: ["funding[].source"], trades: ["funding[].source"] }, // CR-21
  investmentMethods:     { investments: ["investmentMethod"] },
  investmentStatuses:    { portfolios: ["status"], investments: ["status"] },
  transactionStatuses:   { transactions: ["status"] },
  transactionCategories: { transactions: ["category"] },
  currencies:            { portfolios: ["currency"] },
};

function countSettingUsage(fullDb, key, value) {
  const usage = SETTING_USAGE_FIELDS[key];
  if (!usage || !fullDb) return 0;
  let count = 0;
  Object.entries(usage).forEach(([collection, fields]) => {
    (fullDb[collection] || []).forEach((record) => {
      const used = fields.some((field) => {
        if (field === "funding[].source") {
          return (record?.funding || []).some((row) => sameSettingValue(row?.source, value)) || sameSettingValue(record?.source, value);
        }
        return sameSettingValue(record?.[field], value);
      });
      if (used) count += 1;
    });
  });
  return count;
}

// CR-25: role and user-status names on the Users page, in the current language.
const roleLabel = (role, t) => ({ Owner: t.roleOwner, Supervisor: t.roleSupervisor, Admin: t.roleAdmin, Member: t.roleMember }[normalizeRole(role)] || role);
const userStatusLabel = (status, t) => ({ active: t.active, paused: t.paused, blocked: t.userBlocked, deleted: t.userDeleted }[String(status || "").toLowerCase()] || status);

// CR-25: sync and backup errors are kept as English text (they may reach the console);
// they are translated when shown. The technical detail from the server stays as it is.
function translateSyncError(message, t) {
  if (!message || typeof message !== "string") return message;
  const detail = (text) => (text === "Unknown error" ? t.unknownError : text);
  if (message === "Session expired or connection failed. Please log in again.") return t.sessionExpired;
  if (message === "Failed to access Google Drive.") return t.failedDrive;
  let match = message.match(/^Sync failed: your latest changes could not be saved \(([\s\S]*)\)\. Nothing was reloaded\.$/);
  if (match) return fillMessage(t.syncNotSavedReload, { detail: detail(match[1]) });
  match = message.match(/^Sync failed: your latest changes are not saved yet \(([\s\S]*)\)\. They will be uploaded on the next Sync\.$/);
  if (match) return fillMessage(t.syncNotSavedYet, { detail: detail(match[1]) });
  const prefixes = [["Safety backup before the data update failed", "safetyBackupFailed"], ["Auto backup failed", "autoBackupFailed"], ["Backup failed", "backupFailed"], ["Restore failed", "restoreFailed"],
    ["Preview cancel failed", "previewCancelFailed"], ["Preview failed", "previewFailed"], ["Backup list failed", "backupListFailed"], ["Sync failed", "syncFailed"]];
  for (const [prefix, key] of prefixes) {
    if (message.startsWith(`${prefix}: `)) return `${t[key]}: ${detail(message.slice(prefix.length + 2))}`;
  }
  return message;
}

// CR-25: Settings lists that get up/down arrows.
const REORDERABLE_SETTINGS = new Set(["portfolioTypes", "investmentTargets", "riskLevels", "fundingSources", "investmentMethods", "transactionCategories"]);

const fillMessage = (template, values) =>
  Object.entries(values).reduce((text, [name, val]) => text.split(`{${name}}`).join(String(val)), String(template || ""));

// CR-32: the icon beside each group name in the Settings menu (the design's own drawings).
const SETTINGS_GROUP_ICONS = {
  lists: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M6 4h7M6 8h7M6 12h7"/><circle cx="3" cy="4" r=".9" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="3" cy="12" r=".9" fill="currentColor" stroke="none"/></svg>,
  core: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round"><path d="M8 2l6 3-6 3-6-3 6-3z"/><path d="M2 8l6 3 6-3"/><path d="M2 11l6 3 6-3"/></svg>,
  display: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><rect x="2" y="3" width="12" height="8.5" rx="1.6"/><path d="M6 14h4M8 11.5V14"/></svg>,
  data: <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/></svg>,
};

// CR-34: every year is counted by due date; the user adds only the years counted by deposit
// date. Only those show, folded after a few, so the list stays short with any number of years.
// Each press saves at once; "Done" only closes the picker.
function IncomeBasisPanel() {
  const { db, rawDb, updateDb, t } = useApp();
  const phone = useIsMobile(760);
  const [picking, setPicking] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const data = rawDb || db;
  const years = depositYearsOf(data);
  const incomeYears = pickableIncomeYears(portfolioIncomeTransactions(visible(data?.transactions || [])));
  // A picked year stays in the list after its incomes are gone, until the user removes it.
  const choices = [...new Set([...incomeYears, ...years])].sort((a, b) => b - a);
  const limit = phone ? 3 : 6;
  const folded = years.length > limit && !showAll;
  const toggle = (year) => updateDb((prev) => {
    const now = depositYearsOf(prev);
    return { ...prev, settings:{ ...prev.settings, incomeDepositYears:normalizeDepositYears(now.includes(year) ? now.filter((y) => y !== year) : [...now, year]) } };
  });
  const [ruleBefore, ruleAfter = ""] = t.ibRule.split("{b}");
  const pill = { display:"inline-flex", alignItems:"center", gap:"6px", height:phone ? "40px" : "34px", boxSizing:"border-box", borderRadius:"999px", fontSize:"13px", fontWeight:700, fontFamily:"inherit" };
  const noYears = !incomeYears.length;
  return (
    <div style={{ maxWidth:"640px" }}>
      <p style={{ display:"flex", alignItems:"flex-start", gap:"10px", margin:"14px 0 0", padding:"12px 14px", borderRadius:"10px", background:T.positiveBg, fontSize:"14px", lineHeight:1.7, color:T.textPrimary }}>
        <Calendar size={18} color={T.positive} aria-hidden="true" style={{ flex:"none", marginTop:"3px" }}/>
        <span>{ruleBefore}<b>{t.ibRuleBasis}</b>{ruleAfter}</span>
      </p>
      <div role="group" aria-labelledby="ib-years" style={{ marginTop:"18px" }}>
        <div id="ib-years" style={{ fontSize:"14px", fontWeight:700, color:T.textPrimary, marginBottom:"10px" }}>{t.ibYears}</div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:"8px" }}>
          {(folded ? years.slice(0, limit) : years).map((year) => (
            <span key={year} style={{ ...pill, gap:0, border:`1px solid ${T.borderStrong}`, background:T.surface2, color:T.textPrimary, paddingInlineStart:"13px" }}>
              <span className="n">{year}</span>
              <button type="button" onClick={() => toggle(year)} aria-label={fillTemplate(t.ibRemove, { y: year })} data-icon-tooltip={fillTemplate(t.ibRemove, { y: year })}
                onMouseEnter={(e) => { e.currentTarget.style.color = T.negative; }} onMouseLeave={(e) => { e.currentTarget.style.color = T.textMuted; }}
                style={{ width:phone ? "38px" : "32px", height:phone ? "38px" : "32px", display:"grid", placeItems:"center", border:"none", borderRadius:"50%", background:"none", color:T.textMuted, cursor:"pointer", padding:0 }}><X size={13} aria-hidden="true"/></button>
            </span>
          ))}
          {years.length > limit && (
            <button type="button" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}
              style={{ ...pill, border:"none", background:"none", color:T.textMuted, padding:"0 6px", textDecoration:"underline", textUnderlineOffset:"3px", cursor:"pointer" }}>
              {folded ? countPhrase(t.ibMore, years.length - limit) : t.showLess}
            </button>
          )}
          <button type="button" aria-expanded={picking} disabled={noYears} onClick={() => setPicking((v) => !v)}
            style={{ ...pill, border:`1px dashed ${T.positive}`, background:"none", color:T.positive, padding:"0 13px", cursor:noYears ? "default" : "pointer", opacity:noYears ? 0.5 : 1 }}>
            <Plus size={14} aria-hidden="true"/>{t.ibAdd}
          </button>
        </div>
        {noYears && <div style={{ fontSize:"12.5px", color:T.textMuted, lineHeight:1.7, marginTop:"8px" }}>{t.ibNone}</div>}
        {picking && !noYears && (
          <div role="group" aria-label={t.ibAdd} style={{ marginTop:"8px", maxWidth:"380px", boxSizing:"border-box", padding:"12px", border:`1px solid ${T.border}`, borderRadius:"12px", background:T.bgCard, boxShadow:"0 12px 32px rgba(15,23,42,0.16)" }}>
            <p style={{ margin:"0 0 10px", fontSize:"12px", color:T.textMuted }}>{t.ibPick}</p>
            <div style={{ display:"grid", gridTemplateColumns:`repeat(${phone ? 4 : 5}, minmax(0, 1fr))`, gap:"6px", maxHeight:phone ? "262px" : "216px", overflowY:"auto" }}>
              {choices.map((year) => {
                const on = years.includes(year);
                return (
                  <button key={year} type="button" className="n" aria-pressed={on} onClick={() => toggle(year)}
                    style={{ height:phone ? "44px" : "36px", borderRadius:"8px", border:`1px solid ${on ? T.positive : T.border}`, background:on ? T.positiveBg : T.bgCard, color:on ? T.positive : T.textPrimary, fontSize:"13px", fontWeight:on ? 800 : 600, fontFamily:"inherit", cursor:"pointer" }}>{year}</button>
                );
              })}
            </div>
            <div style={{ display:"flex", justifyContent:"flex-end", marginTop:"10px" }}><Btn variant="secondary" onClick={() => setPicking(false)}>{t.stDone}</Btn></div>
          </div>
        )}
      </div>
      <div style={{ marginTop:"16px", paddingTop:"12px", borderTop:`1px solid ${T.border}`, fontSize:"12.5px", color:T.textMuted, lineHeight:1.7 }}>
        {t.ibExample.split(/(\{[ab]\})/).map((part, i) => (part === "{a}" || part === "{b}" ? <bdi key={i}>{formatDate(part === "{a}" ? "2025-12-28" : "2026-01-05")}</bdi> : part))}
      </div>
    </div>
  );
}

function SettingsTab() {
  const {
    db, rawDb, updateDb, t, isRTL, font, backupFiles, lastBackupAt, backupBusy, triggerBackup, restoreBackup, fetchBackups,
    selectedCountry, setSelectedCountry, previewState, enterBackupPreview,
  } = useApp();
  const isMobileView = useIsMobile(760);
  const isMobileHeader = useIsMobile();
  const [newItems, setNewItems] = useState({});
  const [addErrors, setAddErrors] = useState({});
  const [editingItems, setEditingItems] = useState({});
  const [currencyError, setCurrencyError] = useState("");
  const [editingCurrency, setEditingCurrency] = useState(null);
  const [restoreCandidate, setRestoreCandidate] = useState(null);
  // CR-26: a section list on the side; on mobile the list first, then the section with Back.
  const [activeSection, setActiveSection] = useState(() => (typeof window !== "undefined" && window.innerWidth <= 760 ? "" : "portfolioTypes"));
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(""), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const listSections = [
    { key:"portfolioTypes",        label:t.portfolioTypes,        desc:t.sdPortfolioTypes },
    { key:"investmentTargets",     label:t.investmentTargets,     desc:t.sdInvestmentTargets },
    { key:"riskLevels",            label:t.riskLevels,            desc:t.sdRiskLevels },
    { key:"fundingSources",        label:t.fundingSources,        desc:t.sdFundingSources },
    { key:"investmentMethods",     label:t.investmentMethods,     desc:t.sdInvestmentMethods },
    { key:"investmentStatuses",    label:t.investmentStatuses,    desc:t.sdInvestmentStatuses },
    { key:"transactionStatuses",   label:t.transactionStatuses,   desc:t.sdTransactionStatuses },
    { key:"transactionCategories", label:t.transactionCategories, desc:t.sdTransactionCategories },
  ];
  const otherSections = {
    countries:{ label:t.countries, desc:t.sdCountries },
    currencies:{ label:t.currencies, desc:t.sdCurrencies },
    backup:{ label:t.backupTitle, desc:t.sdBackup },
    dates:{ label:t.dcTitle, icon:<Calendar size={18} color={T.textSecondary} aria-hidden="true"/> }, // CR-32
    incomeBasis:{ label:t.ibTitle, desc:t.ibDesc }, // CR-34
  };
  const navGroups = [
    { key:"lists", label:t.sgLists, items:listSections.map((s) => ({ key:s.key, label:s.label, count:(db?.settings?.[s.key] || []).length })) },
    { key:"core", label:t.sgCore, items:[
      { key:"countries", label:t.countries, count:(db?.settings?.countries || []).length },
      { key:"currencies", label:t.currencies, count:(db?.settings?.currencies || []).length },
    ] },
    { key:"display", label:t.sgDisplay, items:[{ key:"dates", wide:true, label:t.dcTitle }, { key:"incomeBasis", label:t.ibTitle }] },
    { key:"data", label:t.sgData, items:[{ key:"backup", label:t.backupTitle, count:backupFiles.length }] },
  ];
  const usedText = (count) => fillMessage(t.sUsedIn, { c: countPhrase(t.countRecords, count) });

  // CR-26 item 9.5: an empty or repeated name shows under the field instead of doing nothing.
  const addItem = (key) => {
    const val = (newItems[key]||"").trim();
    if (!val) { setAddErrors((p) => ({ ...p, [key]: t.sErrEmpty })); return; }
    if ((db.settings[key]||[]).some((item) => sameSettingValue(item, val))) { setAddErrors((p) => ({ ...p, [key]: fillMessage(t.sErrExists, { value: val }) })); return; }
    updateDb(prev=>({
      ...prev,
      settings:{
        ...prev.settings,
        [key]:[...(prev.settings[key]||[]),val],
        ...(key === "countries" && !prev.settings.defaultCountry ? { defaultCountry: val } : {}),
        ...(key === "countries" ? {
          countryBaseCurrencies: {
            ...(prev.settings.countryBaseCurrencies || {}),
            [val]: prev.settings.baseCurrency || "USD",
          },
        } : {}),
      },
    }));
    if (key === "countries" && !selectedCountry?.name) setSelectedCountry(val);
    setNewItems(p=>({...p,[key]:""}));
    setAddErrors((p) => ({ ...p, [key]: "" }));
    setToast(fillMessage(t.sToastAdded, { value: val }));
  };

  // CR-09 / CR-21 / CR-25: the same rules as before decide when a value can't be deleted;
  // CR-26 shows the reason on the dimmed button instead of an alert.
  const listDeleteBlock = (key, value) => {
    if (key === "transactionStatuses" && CORE_TRANSACTION_STATUSES.some((core) => sameSettingValue(core, value))) return t.sLockCore;
    if (key === "fundingSources" && isInvestmentReturnSource(value)) return t.sLockFixed;
    const usedBy = countSettingUsage(rawDb, key, value);
    return usedBy > 0 ? usedText(usedBy) : "";
  };
  const askDelete = (kind, key, value) => setConfirmDelete({ kind, key, value });
  const runDelete = () => {
    const item = confirmDelete;
    setConfirmDelete(null);
    if (!item) return;
    if (item.kind === "item") {
      if (listDeleteBlock(item.key, item.value)) return;
      updateDb(prev=>({ ...prev, settings:{ ...prev.settings, [item.key]:(prev.settings[item.key] || []).filter((v)=>v!==item.value) } }));
    } else if (item.kind === "currency") {
      if (currencyDeleteBlock(item.value)) return;
      updateDb((prev) => {
        const list = (prev.settings.currencies || []).filter((c) => c !== item.value);
        const rates = { ...(prev.settings.currencyRates || {}) };
        delete rates[item.value];
        return { ...prev, settings: { ...prev.settings, currencies: list, currencyRates: rates } };
      });
      setCurrencyError("");
    } else if (item.kind === "country") {
      if (countryDeleteBlock(item.value)) return;
      const countries = (db?.settings?.countries || []).filter((c) => c !== item.value);
      const fallback = countries[0] || "";
      updateDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          countries:(prev.settings.countries || []).filter((c) => c !== item.value),
          countryBaseCurrencies: Object.fromEntries(Object.entries(prev.settings.countryBaseCurrencies || {}).filter(([country]) => country !== item.value)),
          defaultCountry: prev.settings.defaultCountry === item.value ? fallback : prev.settings.defaultCountry,
        },
      }));
      if (selectedCountry?.name === item.value && fallback) setSelectedCountry(fallback);
    }
    setToast(fillMessage(t.sToastDeleted, { value: item.value }));
  };

  // CR-25: up/down arrows reorder a Settings list (reports follow the new order). Only the
  // order changes: no record and no name. The two status lists keep their order (the first
  // investment status is the default for records without one).
  const moveItem = (key, idx, step) => {
    updateDb((prev) => {
      const list = [...(prev.settings?.[key] || [])];
      const to = idx + step;
      if (idx < 0 || to < 0 || idx >= list.length || to >= list.length) return prev;
      [list[idx], list[to]] = [list[to], list[idx]];
      return { ...prev, settings: { ...prev.settings, [key]: list } };
    });
  };

  const startEditItem = (key, idx, value) => {
    setEditingItems((prev) => ({ ...prev, [`${key}-${idx}`]: value }));
  };
  const cancelEditItem = (editKey) => setEditingItems((prev) => { const out = { ...prev }; delete out[editKey]; return out; });

  const saveEditItem = (key, idx) => {
    const editKey = `${key}-${idx}`;
    const nextVal = (editingItems[editKey] || "").trim();
    if (!nextVal) return;
    if ((db?.settings?.[key] || []).some((item, i) => i !== idx && item === nextVal)) return;
    // CR-21: "Investment Return" can't be renamed, and no other source can take its name.
    if (key === "fundingSources" && (isInvestmentReturnSource((db?.settings?.[key] || [])[idx]) || isInvestmentReturnSource(nextVal))) return;
    updateDb((prev) => {
      const list = [...(prev.settings[key] || [])];
      list[idx] = nextVal;
      return { ...prev, settings: { ...prev.settings, [key]: list } };
    });
    cancelEditItem(editKey);
    setToast(fillMessage(t.sToastSaved, { value: nextVal }));
  };

  const baseCurrency = db?.settings?.baseCurrency || "USD";
  const currencyRates = db?.settings?.currencyRates || {};
  const countryBaseCurrencies = db?.settings?.countryBaseCurrencies || {};
  const getCountryBaseCurrency = (country) => countryBaseCurrencies[country] || baseCurrency;
  const setBaseCurrency = (value) => {
    updateDb((prev) => ({ ...prev, settings: { ...prev.settings, baseCurrency: value } }));
  };
  const setCurrencyRate = (currency, value) => {
    updateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        currencyRates: { ...(prev.settings.currencyRates || {}), [currency]: Number(value) || 0 },
      },
    }));
  };
  const setCountryBaseCurrency = (country, currency) => {
    updateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        countryBaseCurrencies: { ...(prev.settings.countryBaseCurrencies || {}), [country]: currency },
      },
    }));
  };

  const renameCurrency = (idx) => {
    if (!editingCurrency || editingCurrency.index !== idx) return;
    const nextName = (editingCurrency.value || "").trim();
    if (!nextName) return;
    const current = (db?.settings?.currencies || [])[idx];
    if (!current) return;
    if ((db?.settings?.currencies || []).some((c, i) => i !== idx && c === nextName)) {
      setCurrencyError(fillMessage(t.sErrExists, { value: nextName }));
      return;
    }
    updateDb((prev) => {
      const list = [...(prev.settings.currencies || [])];
      list[idx] = nextName;
      const rates = { ...(prev.settings.currencyRates || {}) };
      const existingRate = rates[current] ?? 0;
      delete rates[current];
      rates[nextName] = existingRate;
      const countryBaseCurrencies = Object.fromEntries(
        Object.entries(prev.settings.countryBaseCurrencies || {}).map(([country, currency]) => [country, currency === current ? nextName : currency])
      );
      // CR-09: every record holding the old code moves to the new one (all countries,
      // archived portfolios included), like a country rename.
      const portfolios = (prev.portfolios || []).map((p) => (p.currency === current ? { ...p, currency: nextName } : p));
      return {
        ...prev,
        portfolios,
        settings: {
          ...prev.settings,
          currencies: list,
          baseCurrency: prev.settings.baseCurrency === current ? nextName : prev.settings.baseCurrency,
          countryBaseCurrencies,
          currencyRates: rates,
        },
      };
    });
    setEditingCurrency(null);
    setCurrencyError("");
    setToast(fillMessage(t.sToastSaved, { value: nextName }));
  };

  // CR-09: the base currency, a country's base currency, or a currency any portfolio uses
  // (any country, archived included) can't be deleted.
  const currencyDeleteBlock = (currency) => {
    if (currency === baseCurrency) return t.sLockBaseCurrency;
    const usedByCountry = Object.entries(countryBaseCurrencies).find(([, mapped]) => mapped === currency)?.[0];
    if (usedByCountry) return fillMessage(t.sLockCountryCurrency, { country: usedByCountry });
    const usedByPortfolios = countSettingUsage(rawDb, "currencies", currency);
    return usedByPortfolios > 0 ? usedText(usedByPortfolios) : "";
  };

  const setDefaultCountry = (country) => {
    updateDb((prev) => ({ ...prev, settings: { ...prev.settings, defaultCountry: country } }));
    setSelectedCountry(country);
  };

  const renameCountry = (idx) => {
    const editKey = `countries-${idx}`;
    const nextName = (editingItems[editKey] || "").trim();
    if (!nextName) return;
    const current = (db?.settings?.countries || [])[idx];
    if (!current) return;
    if ((db?.settings?.countries || []).some((c, i) => i !== idx && c === nextName)) return;
    updateDb((prev) => {
      const countries = [...(prev.settings.countries || [])];
      countries[idx] = nextName;
      const countryBaseCurrencies = { ...(prev.settings.countryBaseCurrencies || {}) };
      countryBaseCurrencies[nextName] = countryBaseCurrencies[current] || prev.settings.baseCurrency || "USD";
      delete countryBaseCurrencies[current];
      return {
        ...prev,
        settings: {
          ...prev.settings,
          countries,
          countryBaseCurrencies,
          defaultCountry: prev.settings.defaultCountry === current ? nextName : prev.settings.defaultCountry,
        },
        portfolios: (prev.portfolios || []).map((p) => p.country === current ? { ...p, country: nextName } : p),
      };
    });
    if (selectedCountry?.name === current) setSelectedCountry(nextName);
    cancelEditItem(editKey);
    setToast(fillMessage(t.sToastSaved, { value: nextName }));
  };

  // CR-09 / CR-26 item 9.7: the default country waits until another one is the default; a
  // country with portfolios (any, archived included) can't be deleted.
  const countryDeleteBlock = (country) => {
    if (country === (db?.settings?.defaultCountry || "")) return t.sLockDefaultCountry;
    const portfoliosInCountry = countSettingUsage(rawDb, "countries", country);
    return portfoliosInCountry > 0 ? usedText(portfoliosInCountry) : "";
  };

  const handleManualBackup = async () => {
    await triggerBackup({ isAuto: false });
    await fetchBackups();
  };

  const confirmRestore = async () => {
    if (!restoreCandidate) return;
    const ok = await restoreBackup(restoreCandidate);
    if (ok) {
      setRestoreCandidate(null);
      setToast(t.backupRestoreSuccess);
    }
  };

  const shownDate = lastBackupAt ? formatDateTimeDisplay(lastBackupAt) : t.backupNoDate;

  // ── View ──
  const iconBtn = (disabled) => ({ width:"30px", height:"30px", border:`1px solid ${T.border}`, borderRadius:"8px", background:T.bgCard, color:T.textSecondary, display:"flex", alignItems:"center", justifyContent:"center", cursor:disabled ? "not-allowed" : "pointer", opacity:disabled ? 0.4 : 1, flex:"none", padding:0 });
  const inputStyle = { height:"36px", padding:"0 10px", background:T.bgInput, border:`1px solid ${T.borderStrong}`, borderRadius:"6px", color:T.textPrimary, fontSize:"13px", outline:"none", fontFamily:font, minWidth:0, boxSizing:"border-box" };
  const rowStyle = { display:"flex", alignItems:"center", gap:"8px", padding:"10px 4px", borderTop:`1px solid ${T.border}`, flexWrap:"wrap" };
  const deleteButton = (block, label, onClick) => (
    <button type="button" disabled={Boolean(block)} onClick={block ? undefined : onClick} aria-label={block ? `${label} · ${block}` : label} data-app-tooltip={block ? fillMessage(t.sCantDelete, { why: block }) : label}
      style={{ ...iconBtn(Boolean(block)), color:T.negative }}><Trash2 size={14}/></button>
  );
  const editButtons = (isEditing, onSave, onCancel, onStart, startDisabled, label) => (isEditing ? (
    <>
      <button type="button" onClick={onSave} aria-label={t.save} data-icon-tooltip={t.save} style={{ ...iconBtn(false), color:T.positive }}><Check size={14}/></button>
      <button type="button" onClick={onCancel} aria-label={t.cancel} data-icon-tooltip={t.cancel} style={iconBtn(false)}><X size={14}/></button>
    </>
  ) : (
    <button type="button" disabled={startDisabled} onClick={startDisabled ? undefined : onStart} aria-label={`${t.edit} ${label}`} data-app-tooltip={startDisabled ? t.sLockFixed : t.edit} style={iconBtn(startDisabled)}><Edit3 size={14}/></button>
  ));
  const addRow = (key, label) => (
    <div style={{ marginTop:"12px" }}>
      <div style={{ display:"flex", gap:"8px" }}>
        <input value={newItems[key]||""} onChange={(e) => { setNewItems((p) => ({ ...p, [key]:e.target.value })); setAddErrors((p) => ({ ...p, [key]:"" })); }}
          onKeyDown={(e) => e.key === "Enter" && addItem(key)} placeholder={key === "countries" ? t.sMarketExample : fillMessage(t.addItemPlaceholder, { label })} dir="auto"
          aria-invalid={Boolean(addErrors[key])} aria-describedby={addErrors[key] ? `add-err-${key}` : undefined}
          style={{ ...inputStyle, flex:1, textAlign:isRTL ? "right" : "left", borderColor:addErrors[key] ? T.negative : T.borderStrong }}/>
        <Btn onClick={() => addItem(key)} icon={<Plus size={14}/>}>{t.sAdd}</Btn>
      </div>
      {addErrors[key] && <div id={`add-err-${key}`} role="alert" style={{ marginTop:"6px", fontSize:"12px", color:T.negative }}>{addErrors[key]}</div>}
    </div>
  );

  const renderList = (key, label) => {
    const list = db?.settings?.[key] || [];
    const ordered = REORDERABLE_SETTINGS.has(key);
    return (
      <>
        {ordered && <div style={{ fontSize:"12px", color:T.textSecondary, marginBottom:"6px" }}>{t.sOrderHint}</div>}
        {list.length === 0 && <div style={{ padding:"12px 4px", fontSize:"13px", color:T.textSecondary }}>{t.noItemsYet}</div>}
        {list.map((item, i) => {
          const editKey = `${key}-${i}`;
          const isEditing = Object.prototype.hasOwnProperty.call(editingItems, editKey);
          const isCore = key === "transactionStatuses" && CORE_TRANSACTION_STATUSES.some((core) => sameSettingValue(core, item));
          const isFixed = key === "fundingSources" && isInvestmentReturnSource(item);
          const usedBy = countSettingUsage(rawDb, key, item);
          const note = [isFixed ? t.sLockFixed : isCore ? t.sLockCore : "", usedBy > 0 ? usedText(usedBy) : t.sNotUsed].filter(Boolean).join(" · ");
          const block = listDeleteBlock(key, item);
          return (
            <div key={`${item}-${i}`} style={rowStyle}>
              <div style={{ flex:"1 1 160px", minWidth:0 }}>
                {isEditing ? (
                  <input value={editingItems[editKey]} onChange={(e) => setEditingItems((prev) => ({ ...prev, [editKey]:e.target.value }))}
                    onKeyDown={(e) => { if (e.key === "Enter") saveEditItem(key, i); if (e.key === "Escape") cancelEditItem(editKey); }} dir="auto" aria-label={`${t.edit} ${item}`}
                    style={{ ...inputStyle, width:"100%", textAlign:isRTL ? "right" : "left" }} autoFocus/>
                ) : (
                  <>
                    {/* CR-32: the name reads in its own direction but starts on the page's side, like the
                        line under it, so the side comes from the page's language, not from the name. */}
                    <div dir="auto" style={{ fontSize:"14px", fontWeight:600, color:T.textPrimary, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{item}</div>
                    <div style={{ fontSize:"12px", color:T.textSecondary }}>{note}</div>
                  </>
                )}
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:"6px" }}>
                {ordered && !isEditing && [[-1, t.moveUp, <ChevronUp size={14}/>], [1, t.moveDown, <ChevronDown size={14}/>]].map(([step, moveLabel, icon]) => {
                  const blocked = step < 0 ? i === 0 : i === list.length - 1;
                  return (
                    <button key={step} type="button" onClick={() => !blocked && moveItem(key, i, step)} disabled={blocked} aria-label={`${moveLabel}: ${item}`} data-icon-tooltip={blocked ? undefined : moveLabel} style={iconBtn(blocked)}>{icon}</button>
                  );
                })}
                {editButtons(isEditing, () => saveEditItem(key, i), () => cancelEditItem(editKey), () => startEditItem(key, i, item), isFixed, item)}
                {!isEditing && deleteButton(block, `${t.delete} ${item}`, () => askDelete("item", key, item))}
              </div>
            </div>
          );
        })}
        {addRow(key, label)}
      </>
    );
  };

  const renderCountries = () => (
    <>
      {(db?.settings?.countries || []).map((country, i) => {
        const editKey = `countries-${i}`;
        const isEditing = Object.prototype.hasOwnProperty.call(editingItems, editKey);
        const isDefault = country === (db?.settings?.defaultCountry || "");
        const usedBy = countSettingUsage(rawDb, "countries", country);
        return (
          <div key={`${country}-${i}`} style={rowStyle}>
            <div style={{ flex:"1 1 160px", minWidth:0 }}>
              {isEditing ? (
                <input value={editingItems[editKey]} onChange={(e) => setEditingItems((prev) => ({ ...prev, [editKey]:e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") renameCountry(i); if (e.key === "Escape") cancelEditItem(editKey); }} dir="auto" style={{ ...inputStyle, width:"100%", textAlign:isRTL ? "right" : "left" }} autoFocus/>
              ) : (
                <>
                  <div style={{ display:"flex", alignItems:"center", gap:"6px", flexWrap:"wrap" }}>
                    <span dir="auto" style={{ fontSize:"14px", fontWeight:600, color:T.textPrimary, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{country}</span>
                    {isDefault && <span style={{ fontSize:"11px", fontWeight:700, padding:"1px 8px", borderRadius:"999px", background:T.positiveBg, color:T.positive }}>{t.defaultBadge}</span>}
                  </div>
                  <div style={{ fontSize:"12px", color:T.textSecondary }}>{usedBy > 0 ? usedText(usedBy) : t.sNotUsed}</div>
                </>
              )}
            </div>
            <label style={{ display:"flex", alignItems:"center", gap:"6px", fontSize:"12px", color:T.textSecondary, fontWeight:600 }}>
              {t.countryBaseCurrency}
              <select value={getCountryBaseCurrency(country)} onChange={(e) => setCountryBaseCurrency(country, e.target.value)} style={{ ...inputStyle, height:"32px", width:"88px" }}>
                {(db?.settings?.currencies || []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            {!isDefault && <Btn size="sm" variant="secondary" onClick={() => setDefaultCountry(country)}>{t.setAsDefault}</Btn>}
            <div style={{ display:"flex", alignItems:"center", gap:"6px" }}>
              {editButtons(isEditing, () => renameCountry(i), () => cancelEditItem(editKey), () => startEditItem("countries", i, country), false, country)}
              {!isEditing && deleteButton(countryDeleteBlock(country), `${t.delete} ${country}`, () => askDelete("country", "countries", country))}
            </div>
          </div>
        );
      })}
      {addRow("countries", t.countries)}
    </>
  );

  const renderCurrencies = () => (
    <>
      <label style={{ display:"flex", flexDirection:"column", gap:"4px", fontSize:"12px", fontWeight:600, color:T.textSecondary, marginBottom:"10px", maxWidth:"280px" }}>
        {t.sAppBaseCurrency}
        <select value={baseCurrency} onChange={(e) => setBaseCurrency(e.target.value)} style={inputStyle}>
          {(db?.settings?.currencies || []).map((c) => <option key={c} value={c}>{fillMessage(t.baseCurrencyOption, { code:c })}</option>)}
        </select>
      </label>
      {(db?.settings?.currencies || []).map((currency, i) => {
        const isBase = currency === baseCurrency;
        const isEditing = editingCurrency?.index === i;
        return (
          <div key={`${currency}-${i}`} style={rowStyle}>
            <div style={{ flex:"1 1 120px", minWidth:0, display:"flex", alignItems:"center", gap:"6px" }}>
              {isEditing ? (
                <input value={editingCurrency.value} onChange={(e) => setEditingCurrency({ index:i, value:e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") renameCurrency(i); if (e.key === "Escape") setEditingCurrency(null); }} style={{ ...inputStyle, width:"110px" }} autoFocus/>
              ) : <span className="n" style={{ fontSize:"14px", fontWeight:600, color:T.textPrimary }}>{currency}</span>}
              {isBase && <span style={{ fontSize:"11px", fontWeight:700, padding:"1px 8px", borderRadius:"999px", background:T.positiveBg, color:T.positive }}>{t.baseBadge}</span>}
            </div>
            <label style={{ display:"flex", alignItems:"center", gap:"6px", fontSize:"12px", color:T.textSecondary, fontWeight:600 }}>
              <span className="n">1 USD =</span>
              <input type="number" min="0" step="0.0001" value={currencyRates[currency] ?? ""} onChange={(e) => setCurrencyRate(currency, e.target.value)} className="n" style={{ ...inputStyle, height:"32px", width:"110px" }}/>
            </label>
            <div style={{ display:"flex", alignItems:"center", gap:"6px" }}>
              {editButtons(isEditing, () => renameCurrency(i), () => { setEditingCurrency(null); setCurrencyError(""); }, () => { setEditingCurrency({ index:i, value:currency }); setCurrencyError(""); }, false, currency)}
              {!isEditing && deleteButton(currencyDeleteBlock(currency), `${t.delete} ${currency}`, () => askDelete("currency", "currencies", currency))}
            </div>
            {isEditing && currencyError && <div role="alert" style={{ flexBasis:"100%", fontSize:"12px", color:T.negative }}>{currencyError}</div>}
          </div>
        );
      })}
      {addRow("currencies", t.currencies)}
    </>
  );

  const renderBackup = () => (
    <>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:"10px", flexWrap:"wrap", padding:"12px", borderRadius:"12px", background:T.surface2, marginBottom:"8px" }}>
        <div>
          <div style={{ fontSize:"12px", color:T.textSecondary }}>{t.backupInfo}</div>
          <div className="n" style={{ fontSize:"15px", fontWeight:700, color:T.textPrimary, textAlign:isRTL ? "right" : "left" }}>{shownDate}</div>
        </div>
        <Btn onClick={handleManualBackup} disabled={backupBusy || previewState.active} icon={<RefreshCw size={14}/>}>{t.backupNow}</Btn>
      </div>
      {backupFiles.length === 0 && <div style={{ padding:"12px 4px", fontSize:"13px", color:T.textSecondary }}>{t.backupNoItems}</div>}
      {backupFiles.map((backup) => (
        <div key={backup.id} style={rowStyle}>
          <div style={{ flex:"1 1 180px", minWidth:0 }}>
            <div style={{ fontSize:"13px", fontWeight:600, color:T.textPrimary, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }} dir="ltr">{backup.name}</div>
            <div className="n" style={{ fontSize:"12px", color:T.textSecondary, textAlign:isRTL ? "right" : "left" }}>{formatDateTimeDisplay(backup.createdTime)}</div>
          </div>
          <div style={{ display:"flex", gap:"6px" }}>
            <Btn size="sm" variant="secondary" onClick={() => enterBackupPreview(backup)} icon={<Eye size={13}/>}>{t.backupPreview}</Btn>
            <Btn size="sm" variant="secondary" onClick={() => setRestoreCandidate(backup)} icon={<RotateCcw size={13}/>}>{t.restoreBackupAction}</Btn>
          </div>
        </div>
      ))}
      <div style={{ display:"flex", alignItems:"center", gap:"8px", marginTop:"12px", fontSize:"12px", color:T.textSecondary }}>
        <CheckCircle2 size={14} color={T.positive} aria-hidden="true"/>
        <span>{t.dataStorage}: <strong style={{ color:T.textPrimary }} dir="ltr">{DB_RELATIVE_PATH}</strong> {t.onYourGoogleDrive}</span>
      </div>
    </>
  );

  // CR-32: the calendar type and the date format. A choice applies at once to every date in
  // the app; it only changes how dates are shown and read, never what is saved.
  const renderDates = () => {
    const prefs = getDatePrefs();
    const saveDates = (patch) => updateDb((prev) => ({ ...prev, settings:{ ...prev.settings, ...patch } }));
    const row = (first) => ({ display:"grid", gridTemplateColumns:isMobileView ? "minmax(0, 1fr)" : "180px minmax(0, 1fr)", gap:isMobileView ? "8px" : "16px", padding:"14px 0", borderTop:first ? "none" : `1px solid ${T.border}` });
    const head = (id, title, hint) => (
      <div>
        <div id={id} style={{ fontSize:"14px", fontWeight:700, color:T.textPrimary }}>{title}</div>
        <div style={{ fontSize:"12px", color:T.textSecondary }}>{hint}</div>
      </div>
    );
    return (
      <div style={{ maxWidth:"720px" }}>
        <div style={row(true)}>
          {head("dc-type", t.dcType, t.dcTypeHint)}
          <div><SegControl label={t.dcType} size={36} options={["gregorian", "hijri"].map((key) => ({ key, label:t.dcTypes[key] }))} value={prefs.calendar} onChange={(calendarType) => saveDates({ calendarType })}/></div>
        </div>
        <div style={row(false)}>
          {head("dc-format", t.dcFormat, t.dcFormatHint)}
          <div>
            <div role="radiogroup" aria-labelledby="dc-format" style={{ display:"grid", gap:"8px" }}>
              {dateFormatsFor(prefs.lang).map((format) => {
                const on = prefs.format === format;
                return (
                  <label key={format} style={{ display:"flex", alignItems:"center", gap:"10px", padding:"10px 12px", borderRadius:"10px", border:`1px solid ${on ? T.positive : T.border}`, background:on ? T.positiveBg : T.bgCard, cursor:"pointer" }}>
                    <input type="radio" name="dc-format" checked={on} onChange={() => saveDates({ dateFormat:format })}
                      style={{ appearance:"none", WebkitAppearance:"none", flex:"none", width:"16px", height:"16px", margin:0, borderRadius:"50%", border:`1.5px solid ${on ? T.positive : T.borderStrong}`, background:on ? `radial-gradient(circle, ${T.positive} 0 4px, transparent 4.5px)` : "transparent", cursor:"pointer" }}/>
                    <span style={{ flex:1, minWidth:0, fontSize:"13.5px", fontWeight:600, color:T.textPrimary }}>
                      {t.dcFormats[format]}{" "}
                      {format === DEFAULT_DATE_FORMAT && <span style={{ marginInlineStart:"6px", fontSize:"11px", fontWeight:700, color:T.positive }}>{t.dcDefault}</span>}
                    </span>
                    <span style={{ fontSize:"13.5px", fontWeight:700, color:T.textPrimary, textAlign:"end" }}>{formatDate(todayIso(), { ...prefs, format })}</span>
                  </label>
                );
              })}
            </div>
            <div style={{ marginTop:"12px", padding:"10px 12px", borderRadius:"10px", background:T.surface2, display:"grid", gap:"3px", fontSize:"13px", color:T.textInk2 }}>
              <strong>{t.dcPreview}</strong>
              <span>{t.dcPreviewDue}: {formatDate("2026-06-12")}</span>
              <span>{t.dcPreviewEdited}: {formatDateWithTime(todayIso(), "15:41")}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const listMeta = listSections.find((s) => s.key === activeSection);
  const current = listMeta || (otherSections[activeSection] ? { key:activeSection, ...otherSections[activeSection] } : null);
  const panelBody = !current ? null
    : listMeta ? renderList(listMeta.key, listMeta.label)
    : activeSection === "countries" ? renderCountries()
    : activeSection === "currencies" ? renderCurrencies()
    : activeSection === "dates" ? renderDates()
    : activeSection === "incomeBasis" ? <IncomeBasisPanel/>
    : renderBackup();

  const navCard = (
    <nav aria-label={t.sSections} style={{ background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"10px", alignSelf:"start" }}>
      {navGroups.map((group, groupIdx) => (
        <section key={group.key} aria-labelledby={`set-group-${group.key}`} style={groupIdx ? { marginTop:"12px", paddingTop:"12px", borderTop:`1px solid ${T.border}` } : undefined}>
          {/* CR-32: a group's name is a heading with an icon, not a row to press. */}
          <h3 id={`set-group-${group.key}`} style={{ margin:"0 0 4px", display:"flex", alignItems:"center", gap:"9px", padding:"2px 4px", fontSize:isMobileView ? "16.5px" : "15px", fontWeight:800, color:T.textPrimary, cursor:"default" }}>
            <span aria-hidden="true" style={{ flex:"none", width:"26px", height:"26px", borderRadius:"8px", background:T.positiveBg, color:T.positive, display:"grid", placeItems:"center" }}>{SETTINGS_GROUP_ICONS[group.key]}</span>
            {group.label}
          </h3>
          <ul aria-labelledby={`set-group-${group.key}`} style={{ listStyle:"none", margin:0, marginInlineStart:"16px", padding:0, paddingInlineStart:"8px", borderInlineStart:`2px solid ${T.border}` }}>
          {group.items.map((item) => {
            const on = activeSection === item.key;
            return (
              <li key={item.key}>
                <button type="button" aria-current={on ? "page" : undefined} onClick={() => { setActiveSection(item.key); setEditingCurrency(null); setCurrencyError(""); }}
                  style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px", width:"100%", minHeight:isMobileView ? "46px" : "38px", padding:"0 10px", border:"none", borderRadius:"9px", background:on ? T.positiveBg : "transparent", color:on ? T.positive : T.textInk2, fontSize:isMobileView ? "15px" : "13.5px", fontWeight:on ? 600 : 500, cursor:"pointer", textAlign:"start", fontFamily:"inherit" }}>
                  <span style={{ minWidth:0 }}>{item.label}</span>
                  <span style={{ flex:"none", display:"flex", alignItems:"center", gap:"6px" }}>
                    {item.count != null && <span className="n" style={{ fontSize:"12px", fontWeight:600, color:on ? T.positive : T.textSecondary }}>{item.count}</span>}
                    {isMobileView && (isRTL ? <ChevronLeft size={14} color={T.textMuted} aria-hidden="true"/> : <ChevronRight size={14} color={T.textMuted} aria-hidden="true"/>)}
                  </span>
                </button>
              </li>
            );
          })}
          </ul>
        </section>
      ))}
    </nav>
  );

  const panel = current && (
    <section aria-label={current.label} style={{ background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0 }}>
      {isMobileView && (
        <button type="button" onClick={() => setActiveSection("")} style={{ display:"inline-flex", alignItems:"center", gap:"4px", border:"none", background:"none", color:T.positive, fontSize:"13px", fontWeight:700, cursor:"pointer", padding:0, marginBottom:"8px", fontFamily:"inherit" }}>
          {isRTL ? <ChevronRight size={15}/> : <ChevronLeft size={15}/>}{t.settingsTitle}
        </button>
      )}
      <h2 style={{ margin:0, fontSize:"18px", fontWeight:700, color:T.textPrimary, display:"flex", alignItems:"center", gap:"8px" }}>{current.icon}{current.label}</h2>
      {current.desc && <div style={{ fontSize:"13px", color:T.textSecondary, marginBottom:"10px" }}>{current.desc}</div>}
      {panelBody}
    </section>
  );

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      {!isMobileHeader && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.settingsTitle}</h1>}
      <div style={{ fontSize:"13px", color:T.textSecondary, marginBottom:"16px" }}>{t.settingsDesc}</div>

      {isMobileView
        ? (current ? panel : navCard)
        : (
          <div style={{ display:"grid", gridTemplateColumns:"240px minmax(0, 1fr)", gap:"16px", alignItems:"start" }}>
            {navCard}
            {panel}
          </div>
        )}

      {confirmDelete && (
        <Modal title={fillMessage(t.settingsDeleteConfirm, { value: confirmDelete.value })} onClose={() => setConfirmDelete(null)} maxWidth="440px" closeOnEsc>
          <p style={{ margin:"0 0 16px", fontSize:"14px", color:T.textInk2 }}>{t.sDeleteBody}</p>
          <div style={{ display:"flex", justifyContent:"flex-end", gap:"8px" }}>
            <Btn variant="secondary" onClick={() => setConfirmDelete(null)}>{t.cancel}</Btn>
            <Btn variant="danger" onClick={runDelete}>{t.delete}</Btn>
          </div>
        </Modal>
      )}

      {restoreCandidate && (
        <Modal title={t.sRestoreTitle} onClose={() => setRestoreCandidate(null)} maxWidth="440px" closeOnEsc>
          <p style={{ margin:"0 0 6px", fontSize:"14px", color:T.textInk2 }}>{t.backupRestoreConfirm}</p>
          <p className="n" style={{ margin:"0 0 16px", fontSize:"12px", color:T.textSecondary, textAlign:isRTL ? "right" : "left" }}>{restoreCandidate.name} · {formatDateTimeDisplay(restoreCandidate.createdTime)}</p>
          <div style={{ display:"flex",justifyContent:"flex-end",gap:"8px" }}>
            <Btn variant="secondary" onClick={() => setRestoreCandidate(null)}>{t.cancel}</Btn>
            <Btn onClick={confirmRestore}>{t.restoreBackupAction}</Btn>
          </div>
        </Modal>
      )}

      {toast && (
        <div role="status" style={{ position:"fixed", bottom:"20px", insetInlineStart:"50%", transform:isRTL ? "translateX(50%)" : "translateX(-50%)", zIndex:400, maxWidth:"min(520px, calc(100vw - 32px))", display:"flex", alignItems:"center", gap:"12px", padding:"10px 14px", borderRadius:"10px", background:T.textPrimary, color:T.bgCard, boxShadow:"0 12px 32px rgba(15,23,42,.25)", fontSize:"13px", fontWeight:600 }}>
          <span dir="auto" style={{ flex:1, minWidth:0, textAlign:isRTL ? "right" : "left" }}>{toast}</span>
          <button type="button" onClick={() => setToast("")} aria-label={t.closeNotice} style={{ background:"none", border:"none", color:"inherit", cursor:"pointer", display:"flex", padding:"2px" }}><X size={14}/></button>
        </div>
      )}
    </div>
  );
}

function SearchableSingleSelect({ options, value, onChange, placeholder, searchPlaceholder, font, minWidth = "220px", variant = "dark", isRTL = false, markWhenSet = false }) {
  const { t: tr } = useApp();
  const big = useContext(PanelPhoneContext);
  const noMatchesText = tr?.noMatches || "No matches";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef(null);

  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = options.filter((opt) => String(opt.label ?? opt.value ?? "").toLowerCase().includes(normalizedQuery));
  const selected = options.find((opt) => (opt.value ?? opt) === value);

  const palette = (variant === "light" || variant === "lightFilter")
    ? {
      buttonBg: T.bgCard,
      buttonColor: T.textPrimary,
      buttonBorder: "1px solid color-mix(in srgb, var(--muted) 46%, transparent)",
      panelBg: T.bgCard,
      panelBorder: "1px solid color-mix(in srgb, var(--muted) 30%, transparent)",
      inputColor: T.textPrimary,
      muted: T.textSecondary,
      optionColor: T.textSecondary,
      selectedOptionColor: T.textPrimary,
      shadow: "0 8px 24px rgba(15,23,42,0.12)",
      divider: "1px solid color-mix(in srgb, var(--muted) 18%, transparent)",
      optionHoverBg: "color-mix(in srgb, var(--muted) 12%, transparent)",
    }
    : {
      buttonBg: "#111c33",
      buttonColor: "#e2e8f0",
      buttonBorder: "1px solid color-mix(in srgb, var(--muted) 32%, transparent)",
      panelBg: "#0b1220",
      panelBorder: "1px solid color-mix(in srgb, var(--muted) 30%, transparent)",
      inputColor: "#e2e8f0",
      muted: "#94a3b8",
      optionColor: "#cbd5e1",
      selectedOptionColor: "#f8fafc",
      shadow: "0 8px 30px rgba(2,6,23,0.6)",
      divider: "1px solid color-mix(in srgb, var(--muted) 18%, transparent)",
      optionHoverBg: "color-mix(in srgb, var(--muted) 14%, transparent)",
    };

  return (
    <div ref={ref} style={{ position:"relative", minWidth }}>
      <button type="button" onClick={()=>setOpen((v)=>!v)} style={{ width:"100%", display:"flex", alignItems:"center", justifyContent:"space-between", gap:"8px", padding:"9px 10px", border:markWhenSet && value ? `1px solid ${T.positive}` : palette.buttonBorder, borderRadius:"8px", background:palette.buttonBg, color:palette.buttonColor, fontFamily:font, fontSize:big ? "16px" : "0.8rem", cursor:"pointer", minHeight:big ? "40px" : "38px" }}>
        <span style={{ whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", textAlign:isRTL?"right":"left", flex:1 }}>{selected?.chip ? <StatusChip st={selected.chip} style={{ minHeight:"20px", padding:"0 8px" }}/> : (selected?.label || placeholder)}</span>
        <ChevronDown size={14} style={{ transform:open?"rotate(180deg)":"rotate(0deg)", transition:"transform 0.2s" }} />
      </button>
      {open && (
        <div style={{ position:"absolute", top:"calc(100% + 6px)", left:0, right:0, border:palette.panelBorder, borderRadius:"10px", background:palette.panelBg, zIndex:30, padding:"10px", boxShadow:palette.shadow }}>
          <div style={{ display:"flex", alignItems:"center", gap:"6px", border:"1px solid color-mix(in srgb, var(--muted) 25%, transparent)", borderRadius:"8px", padding:"6px 8px", marginBottom:"8px", color:palette.muted }}>
            <Search size={14} />
            <input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder={searchPlaceholder} style={{ flex:1, border:"none", outline:"none", background:"transparent", color:palette.inputColor, fontSize:big ? "16px" : "0.78rem", fontFamily:font, textAlign:isRTL?"right":"left" }} />
          </div>
          <div style={{ maxHeight:"200px", overflowY:"auto", borderTop:palette.divider, marginTop:"6px", paddingTop:"6px" }}>
            <button type="button" onClick={()=>{onChange(""); setOpen(false); setQuery("");}} style={{ width:"100%", textAlign:isRTL?"right":"left", border:"none", background:"transparent", color:palette.buttonColor, fontSize:"0.78rem", padding:"6px 4px", cursor:"pointer", borderRadius:"6px" }} onMouseEnter={(e)=>{e.currentTarget.style.background=palette.optionHoverBg;}} onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}}>{placeholder}</button>
            {filtered.map((opt) => {
              const optionValue = opt.value ?? opt;
              const optionLabel = opt.label ?? opt;
              return (
                <button
                  key={optionValue}
                  type="button"
                  onClick={()=>{onChange(optionValue); setOpen(false); setQuery("");}}
                  style={{ width:"100%", textAlign:isRTL?"right":"left", border:"none", background:"transparent", color:optionValue===value?palette.selectedOptionColor:palette.optionColor, fontSize:"0.78rem", padding:"6px 4px", cursor:"pointer", fontWeight:optionValue===value?700:500, borderRadius:"6px" }}
                  onMouseEnter={(e)=>{e.currentTarget.style.background=palette.optionHoverBg;}}
                  onMouseLeave={(e)=>{e.currentTarget.style.background="transparent";}}
                >
                  {opt.chip ? <StatusChip st={opt.chip}/> : optionLabel}
                </button>
              );
            })}
            {!filtered.length && <div style={{ color:"#64748b", fontSize:"0.75rem", padding:"8px 4px" }}>{noMatchesText}</div>}
          </div>
        </div>
      )}
    </div>
  );
}


function StatisticsTab() {
  const { db, t, isRTL, font, selectedCountry } = useApp();
  const [selectedYears, setSelectedYears] = useState(() => [String(new Date().getFullYear())]);
  const [selectedInvestmentStatus, setSelectedInvestmentStatus] = useState("");
  const [selectedPortfolioId, setSelectedPortfolioId] = useState("");
  const [selectedInvestmentId, setSelectedInvestmentId] = useState("");
  const [selectedInvestmentMethod, setSelectedInvestmentMethod] = useState("");
  const [filterTarget, setFilterTarget] = useState("");
  // CR-26: each card shows a chart or a table; the funding source opens in place.
  const [statsView, setStatsView] = useState({});
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [openStatsFunding, setOpenStatsFunding] = useState("");
  const [showAllStatsFunding, setShowAllStatsFunding] = useState(false);
  const moreFiltersRef = useRef(null);
  const isMobileView = useIsMobile(760);
  // CR-29 item 15: with more than 5 years, older years are picked from a searchable list.
  const [olderYearsOpen, setOlderYearsOpen] = useState(false);
  const [yearSearch, setYearSearch] = useState("");
  const olderYearsRef = useRef(null);
  const olderYearsButtonRef = useRef(null);
  const closeOlderYears = (focusButton = false) => { setOlderYearsOpen(false); setYearSearch(""); if (focusButton) olderYearsButtonRef.current?.focus(); };
  useEffect(() => {
    if (!olderYearsOpen) return undefined;
    const onDown = (e) => { if (olderYearsRef.current && !olderYearsRef.current.contains(e.target)) closeOlderYears(); };
    const onKey = (e) => { if (e.key === "Escape") closeOlderYears(true); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [olderYearsOpen]);
  useEffect(() => {
    if (!moreFiltersOpen) return undefined;
    const onDown = (e) => { if (moreFiltersRef.current && !moreFiltersRef.current.contains(e.target)) setMoreFiltersOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setMoreFiltersOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [moreFiltersOpen]);

  const investments = visible(db?.investments || []);
  const transactions = visible(db?.transactions || []);
  const priceHistory = db?.priceHistory || [];
  const portfolios = visible(db?.portfolios || []);
  const primaryCurrency = selectedCountry?.baseCurrency || baseCurrencyCode(db);
  const investmentStatuses = db?.settings?.investmentStatuses?.length ? db.settings.investmentStatuses : ["Active", "Paused", "Closed"];
  const investmentMethodOpts = (db?.settings?.investmentMethods || []).map((method) => ({ value:method, label:method }));

  const portfolioByIdForFilters = new Map((db?.portfolios||[]).map((p)=>[p.id,p]));
  const filteredInvestments = investments.filter((inv) => {
    // QA S2: statuses compare without case ("active" = "Active"), like the Dashboard's isActiveInvestment.
    if (selectedInvestmentStatus && String(inv.status || "Active").trim().toLowerCase() !== String(selectedInvestmentStatus).trim().toLowerCase()) return false;
    if (selectedPortfolioId && inv.portfolioId !== selectedPortfolioId) return false;
    if (selectedInvestmentId && inv.id !== selectedInvestmentId) return false;
    if (selectedInvestmentMethod && (inv.investmentMethod || "") !== selectedInvestmentMethod) return false;
    const portfolioTarget = portfolioByIdForFilters.get(inv.portfolioId)?.target || "";
    if (filterTarget && portfolioTarget !== filterTarget) return false;
    return true;
  });
  const filteredInvestmentIds = new Set(filteredInvestments.map((inv) => inv.id));
  const filteredTransactions = transactions.filter((tx) => filteredInvestmentIds.has(tx.investmentId));

  // CR-10: risk columns come from the Settings list, in its order, plus "Unspecified"
  // for a value that isn't in the list, so nothing drops out and columns add up to the total.
  const riskLevels = db?.settings?.riskLevels?.length ? db.settings.riskLevels : INITIAL_SCHEMA.settings.riskLevels;
  const UNSPECIFIED_RISK = "__unspecified__";
  const riskColumns = [...riskLevels, UNSPECIFIED_RISK];
  const riskHeaderLabels = [...riskLevels, t.unspecifiedRisk];
  const toRiskBucket = (risk) => riskLevels.find((level) => sameSettingValue(level, risk)) || UNSPECIFIED_RISK;
  const emptyRiskRow = () => Object.fromEntries(riskColumns.map((column) => [column, 0]));
  const riskValues = (row) => riskColumns.map((column) => row?.[column] || 0);
  const sumNumbers = (values) => values.reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  const columnTotals = (rows) => riskColumns.map((_, idx) => rows.reduce((sum, row) => sum + (typeof row.values[idx + 1] === "number" ? row.values[idx + 1] : 0), 0));

  const invById = new Map(filteredInvestments.map((i) => [i.id, i]));
  const currentYear = new Date().getFullYear();
  const lifecycleYears = filteredInvestments.flatMap((inv) => {
    const startYear = new Date(inv.startDate || inv.purchaseDate || inv.created_at || Date.now()).getFullYear();
    if (!Number.isFinite(startYear)) return [];
    const endYearRaw = inv.endDate ? new Date(inv.endDate).getFullYear() : currentYear;
    const endYear = Number.isFinite(endYearRaw) ? endYearRaw : currentYear;
    const maxYear = Math.max(startYear, endYear);
    const years = [];
    for (let y = startYear; y <= maxYear; y += 1) years.push(y);
    return years;
  });
  // CR-34: the income basis gives every income its one year and month on this page. An expense
  // is listed under the year of its due date.
  const depositYears = depositYearsOf(db);
  const countYear = (tx) => (tx.type === "income" ? incomeCountYear(tx, depositYears) : yearOfDate(shownDueDate(tx) || tx.created_at));
  const yearlyRows = [...new Set([
    currentYear,
    ...lifecycleYears,
    ...filteredTransactions.map((tx) => yearOfDate(shownDueDate(tx) || tx.created_at)),
    // The years incomes are counted in are always listed too.
    ...filteredTransactions.map(countYear),
    ...priceHistory
      .filter((entry) => filteredInvestmentIds.has(entry.investmentId))
      .map((entry) => new Date(entry.timestamp || entry.created_at || Date.now()).getFullYear()),
  ])]
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => b - a);
  const visibleYears = selectedYears.length ? yearlyRows.filter((y) => selectedYears.includes(String(y))) : yearlyRows;

  const capitalByRisk = emptyRiskRow();
  filteredInvestments.forEach((inv) => {
    if (isCashInvestment(inv)) return; // CR-21: cash has no risk level
    const bucket = toRiskBucket(inv.risk);
    capitalByRisk[bucket] += toBaseAmount(db, costBasis(inv), portfolioCurrency(db, inv.portfolioId), primaryCurrency);
  });

  const incomeByYearRisk = {};
  const lossByYearRisk = {};
  const incomeByYearStatus = {};
  // CR-03: columns come from the status list (now with Deposited and Collected). A transaction
  // is matched to its column without case, so "Collected" lands in a "collected" column.
  const statuses = db?.settings?.transactionStatuses?.length ? db.settings.transactionStatuses : CORE_TX_STATUSES;
  // CR-03 (BA): columns are the shared status groups, so "مودع", "deposited" and
  // "Deposited" all add up under one Deposited column with its UI-language label.
  const statusGroups = transactionStatusGroups(statuses, t);
  const statusColumnFor = (status) => statusGroupKey(status);

  // Profits by risk level, by status and by month all use the income basis, so the three
  // agree for any year.
  filteredTransactions.forEach((tx) => {
    const year = countYear(tx);
    if (!year) return;
    const inv = invById.get(tx.investmentId);
    const risk = toRiskBucket(inv?.risk);
    incomeByYearRisk[year] = incomeByYearRisk[year] || emptyRiskRow();
    incomeByYearStatus[year] = incomeByYearStatus[year] || Object.fromEntries(statusGroups.map((group)=>[group.key,0]));

    if (tx.type === "income" && !isCancelledTransaction(tx)) {
      incomeByYearRisk[year][risk] += toBaseAmount(db, parseFloat(tx.amount) || 0, portfolioCurrency(db, tx.portfolioId), primaryCurrency);
      const statusColumn = statusColumnFor(tx.status);
      if (incomeByYearStatus[year][statusColumn] === undefined) incomeByYearStatus[year][statusColumn] = 0;
      incomeByYearStatus[year][statusColumn] += toBaseAmount(db, parseFloat(tx.amount) || 0, portfolioCurrency(db, tx.portfolioId), primaryCurrency);
    }
  });

  // CR-29 part 2 (the Prince, BA rules): the price gain or loss of a year, sales left out.
  // Current year: exactly the Dashboard's set (active, cash excluded) at the effective
  // price, so "invested" is the Amount invested and the gain is the Dashboard's value delta.
  // Past years: the investments held that year (cash excluded) at the last price recorded
  // in that year, else the current price. The price-by-risk cards use the same numbers.
  const investedByYear = {};
  const valueByYear = {};
  const heldCountByYear = {};
  visibleYears.forEach((year) => {
    if (year > currentYear) return;
    lossByYearRisk[year] = lossByYearRisk[year] || emptyRiskRow();
    investedByYear[year] = 0;
    valueByYear[year] = 0;
    heldCountByYear[year] = 0;
    filteredInvestments.forEach((inv) => {
      if (isCashInvestment(inv)) return;
      let perUnit;
      if (year === currentYear) {
        if (!isActiveInvestment(inv)) return;
        perUnit = effectiveCurrentPrice(db, inv);
      } else {
        const investmentStart = new Date(inv.startDate || inv.purchaseDate || inv.created_at || Date.now()).getFullYear();
        const investmentEndRaw = inv.endDate ? new Date(inv.endDate).getFullYear() : currentYear;
        const investmentEnd = Number.isFinite(investmentEndRaw) ? investmentEndRaw : currentYear;
        if (!Number.isFinite(investmentStart) || year < investmentStart || year > investmentEnd) return;
        const latest = priceHistory
          .filter((entry) => entry.investmentId === inv.id && new Date(entry.timestamp || entry.created_at || Date.now()).getFullYear() === year)
          .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0))[0];
        const recorded = Number(latest?.currentPrice);
        perUnit = latest && Number.isFinite(recorded) ? recorded : effectiveCurrentPrice(db, inv);
      }
      const currency = portfolioCurrency(db, inv.portfolioId);
      const invested = toBaseAmount(db, costBasis(inv), currency, primaryCurrency);
      const value = toBaseAmount(db, (parseFloat(inv.quantity) || 0) * (Number(perUnit) || 0), currency, primaryCurrency);
      if (!Number.isFinite(invested) || !Number.isFinite(value)) return;
      investedByYear[year] += invested;
      valueByYear[year] += value;
      heldCountByYear[year] += 1;
      lossByYearRisk[year][toRiskBucket(inv?.risk)] += value - invested;
    });
  });

  const capitalRows = [
    { key:"capital", values:[t.totalCapitalLabel, ...riskValues(capitalByRisk), sumNumbers(riskValues(capitalByRisk))] },
  ];

  const riskProfitRows = visibleYears.map((year) => {
    const values = riskValues(incomeByYearRisk[year]);
    return { key:`risk-profit-${year}`, values:[String(year), ...values, sumNumbers(values)] };
  });
  const riskProfitTotals = columnTotals(riskProfitRows);
  riskProfitRows.push({ key:"risk-profit-total", isTotal:true, values:[t.totalLabel, ...riskProfitTotals, sumNumbers(riskProfitTotals)] });

  const statusVisibleYears = selectedYears.length
    ? Object.keys(incomeByYearStatus).map(Number).filter((y) => selectedYears.includes(String(y))).sort((a, b) => b - a)
    : Object.keys(incomeByYearStatus).map(Number).sort((a, b) => b - a);
  const statusRows = statusVisibleYears.map((year) => {
    const byStatus = incomeByYearStatus[year] || {};
    const values = statusGroups.map((group) => byStatus[group.key] || 0);
    return { key:`status-${year}`, values:[String(year), ...values, values.reduce((sum, n) => sum + n, 0)] };
  });
  const statusTotals = statusGroups.map((group, idx) => statusRows.reduce((sum, row) => sum + (row.values[idx + 1] || 0), 0));
  statusRows.push({ key:"status-total", isTotal:true, values:[t.totalLabel, ...statusTotals, statusTotals.reduce((sum, n) => sum + n, 0)] });

  const lossRows = visibleYears.map((year) => {
    if (year > currentYear) {
      return { key:`loss-${year}`, values:[String(year), ...riskColumns.map(() => "—"), "—"] };
    }
    const values = riskValues(lossByYearRisk[year]);
    return { key:`loss-${year}`, values:[String(year), ...values, sumNumbers(values)] };
  });
  const lossTotals = columnTotals(lossRows);
  // CR-29 part 2 item 6 (BA): the Total row that would add the YEARS shows a dash, since each
  // year is measured from the purchase price. Totals across risk levels within a year stay.
  lossRows.push({ key:"loss-total", isTotal:true, noYearSum:true, values:[t.totalLabel, ...lossTotals.map(() => "—"), "—"] });

  const portfolioById = new Map(portfolios.map((portfolio) => [portfolio.id, portfolio]));
  const allocationByType = {};

  filteredInvestments.forEach((inv) => {
    const portfolio = portfolioById.get(inv.portfolioId);
    if (!portfolio) return;
    const typeKey = portfolio.type || t.unassignedType;
    const value = toBaseAmount(db, curVal(inv, db), portfolio.currency || "USD", primaryCurrency);
    if (value <= 0) return;
    allocationByType[typeKey] = (allocationByType[typeKey] || 0) + value;
  });

  const allocationData = Object.entries(allocationByType)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const allocationTotal = allocationData.reduce((sum, row) => sum + row.value, 0);
  const allocationChartData = allocationData.map((row, idx) => ({
    ...row,
    pct: allocationTotal ? (row.value / allocationTotal) * 100 : 0,
    color: T.chart[idx % T.chart.length],
  }));

  const fundingSourceUniverse = [...new Set([...(db?.settings?.fundingSources || []), ...filteredInvestments.flatMap((inv) => (inv.funding || []).map((f) => f.source).filter(Boolean))])];
  const fundingRows = fundingSourceUniverse.map((source) => {
    const breakdown = [];
    let total = 0;
    filteredInvestments.forEach((inv) => {
      const amount = (inv.funding || []).filter((f) => f.source === source).reduce((sum, f) => sum + toBaseAmount(db, parseFloat(f.amount) || 0, portfolioCurrency(db, inv.portfolioId), primaryCurrency), 0);
      if (amount > 0) {
        breakdown.push({ investment:inv.name || t.unassignedInvestment, amount });
        total += amount;
      }
    });
    return { source, total, breakdown };
  }).filter((row) => row.total > 0).sort((a,b)=>b.total-a.total);

  // ── CR-26 Statistics view. Every number below comes from the calculations above, unchanged,
  // except the monthly chart's cancelled rule (BA, part ثانيًا item 7). ──
  const isMobileHeader = useIsMobile();
  // CR-28 (the Prince): on a computer the funding card shows the top 5 sources (chart and
  // table) so it stays close in height to the two cards beside it; "Show all" opens the
  // rest. The table's Total row always counts every source. The phone shows them all.
  const statsPhone = useIsMobile(760);
  const STATS_FUNDING_TOP = 5;
  const fundingCut = !statsPhone && !showAllStatsFunding;
  const fundingHasMore = !statsPhone && fundingRows.length > STATS_FUNDING_TOP;
  // CR-10: risk colours run from green (lowest level) to red (highest); Unspecified is grey.
  const RISK_SCALE = ["#16a34a", "#65a30d", "#ca8a04", "#ea580c", "#dc2626", "#9f1239"];
  const riskChartColor = (index) => {
    if (riskColumns[index] === UNSPECIFIED_RISK) return "var(--muted)";
    const last = Math.max(riskLevels.length - 1, 1);
    return RISK_SCALE[Math.round((index / last) * (RISK_SCALE.length - 1))];
  };
  const isZeroAmount = (v) => formatMoneyNumber(v, 2) === formatMoneyNumber(0, 2);
  // CR-30 part 2: money text and the money axis show "****" while amounts are hidden.
  const amountsHidden = useContext(MoneyMaskContext);
  const plain = (v) => (amountsHidden ? MONEY_MASK : `${(Number(v) || 0) < 0 && !isZeroAmount(v) ? MINUS : ""}${formatMoneyNumber(v, 2)}`);
  const signedNum = (v) => { if (amountsHidden) return MONEY_MASK; const n = Number(v) || 0; return `${isZeroAmount(n) ? "" : (n > 0 ? "+" : MINUS)}${formatMoneyNumber(n, 2)}`; };
  const iso = (s) => `⁦${s}⁩`;
  const curText = amountsHidden ? "" : currencySymbol(primaryCurrency);
  const toBase = (tx) => toBaseAmount(db, parseFloat(tx.amount) || 0, portfolioCurrency(db, tx.portfolioId), primaryCurrency);

  // The period: the chosen years, or every year when none is chosen ("All years").
  const yearSet = new Set(selectedYears.map(Number));
  const inPeriod = (tx) => !selectedYears.length || yearSet.has(countYear(tx));
  const periodText = selectedYears.length ? [...selectedYears].sort().join(isRTL ? "، " : ", ") : t.allYears;
  const periodSub = fillTemplate(t.stPeriod, { p: periodText });

  // KPI 1 (BA): the Dashboard's active principal, cash left out (CR-21), under this page's filters.
  const statsActivePrincipal = filteredInvestments
    .filter((inv) => isActiveInvestment(inv) && !isCashInvestment(inv))
    .reduce((sum, inv) => sum + toBaseAmount(db, costBasis(inv), portfolioCurrency(db, inv.portfolioId), primaryCurrency), 0);
  // KPI 2 (BA): the year-income card's rules on the chosen years. Expected = every income not
  // cancelled; realized = the deposited or collected ones of the same rows.
  const periodIncomes = portfolioIncomeTransactions(filteredTransactions).filter(inPeriod);
  const periodRealized = periodIncomes.filter(isRealizedIncomeTransaction).reduce((sum, tx) => sum + toBase(tx), 0);
  const periodExpected = periodIncomes.reduce((sum, tx) => sum + toBase(tx), 0);
  // CR-34: the years on screen counted by deposit date, and the due years that income came from.
  const markedYears = depositYears.filter((year) => visibleYears.includes(year));
  const movedIncomeYears = movedDueYears(periodIncomes, visibleYears, depositYears);
  const periodAchievedPct = periodExpected > 0 ? (periodRealized / periodExpected) * 100 : 0;
  // KPI 3 (BA): the loss-analysis table's total for the chosen years, unchanged.
  const periodPriceChange = sumNumbers(lossTotals);
  // CR-29 part 2: the "Did we gain or lose" card, one column per chosen year (oldest first),
  // never added together. Income = deposited + collected income counted in that year.
  // A year after this one has no prices yet: its amount and price gain show "—", and the
  // net is its income (CR-34). With no income either, the whole year is empty.
  const gainLossYears = [...visibleYears].sort((a, b) => a - b);
  const gainLossCols = gainLossYears.map((year) => {
    const invested = investedByYear[year] || 0;
    const price = (valueByYear[year] || 0) - invested;
    const income = filteredTransactions
      .filter((tx) => isRealizedIncomeTransaction(tx) && countYear(tx) === year)
      .reduce((sum, tx) => sum + toBase(tx), 0);
    const empty = !heldCountByYear[year] && isZeroAmount(income);
    return { year, invested, price, income, net:price + income, empty, noPrices:year > currentYear };
  });
  const gainLossAllEmpty = !gainLossCols.length || gainLossCols.every((col) => col.empty);
  const signedColor = (v) => (isZeroAmount(v) ? T.textPrimary : v > 0 ? T.positive : T.negative);

  // Monthly profits: the old monthly figure, split into realized (collected/deposited) and
  // expected (the rest). CR-26 (BA): cancelled in any spelling is left out.
  const monthLabels = isRTL
    ? ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
    : ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const monthShort = isRTL ? monthLabels : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const selectedMonthlyYearSet = new Set(selectedYears.length ? selectedYears.map(Number).filter(Number.isFinite) : yearlyRows);
  const monthRealized = Array(12).fill(0);
  const monthExpected = Array(12).fill(0);
  filteredTransactions.forEach((tx) => {
    if (tx.type !== "income" || isCancelledTransaction(tx)) return;
    if (!selectedMonthlyYearSet.has(countYear(tx))) return;
    const month = Number(incomeCountDate(tx, depositYears).slice(5, 7)) - 1;
    const amount = toBase(tx);
    if (isRealizedIncomeTransaction(tx)) monthRealized[month] += amount;
    else monthExpected[month] += amount;
  });
  const monthTotals = monthRealized.map((r, i) => r + monthExpected[i]);
  const monthGrandTotal = sumNumbers(monthTotals);
  const monthMax = Math.max(...monthTotals, 1);
  const rawStep = monthMax / 4;
  const stepPow = 10 ** Math.floor(Math.log10(rawStep));
  const monthStep = ([1, 2, 2.5, 5, 10].find((m) => m * stepPow >= rawStep) || 10) * stepPow;
  const monthTop = monthStep * 4;
  const CHART_H = 200;

  // Bar rows: largest share gets the full width; rows with nothing are left out.
  const barRows = (rows) => {
    const total = rows.reduce((sum, r) => sum + r.value, 0);
    const max = Math.max(...rows.map((r) => r.value), 1);
    return rows.filter((r) => r.value > 0).map((r) => ({ ...r, pct: total ? (r.value / total) * 100 : 0, w: `${((r.value / max) * 100).toFixed(2)}%` }));
  };
  const riskProfitBars = barRows(riskColumns.map((_, i) => ({ name:riskHeaderLabels[i], dot:riskChartColor(i), value:riskProfitTotals[i] || 0 })));
  const scheduledGroupKey = statusGroupKey("scheduled");
  // CR-32: each status in its own colour (Scheduled stays striped, as expected money).
  const STATUS_BAR_COLORS = { scheduled:"var(--st-sched)", deposited:"color-mix(in srgb, var(--pos) 45%, var(--surface))", collected:"var(--pos)" };
  const statusBars = barRows(statusGroups.map((group, i) => ({ name:group.label, value:statusTotals[i] || 0, striped:group.key === scheduledGroupKey, color:STATUS_BAR_COLORS[group.key] })));
  const capitalValues = riskValues(capitalByRisk);
  const capitalTotal = sumNumbers(capitalValues);
  const capitalBars = barRows(riskColumns.map((_, i) => ({ name:riskHeaderLabels[i], dot:riskChartColor(i), value:capitalValues[i] || 0 })));
  const allocationBars = barRows(allocationData.map((row) => ({ name:row.name, value:row.value })));
  // CR-29 part 2 item 13 (BA): with several years the chart shows the latest chosen year
  // (up to this one) only, since years don't add up; with one year it is that year.
  const priceChartYear = [...visibleYears].filter((y) => y <= currentYear).sort((a, b) => b - a)[0];
  const priceChartValues = riskValues(lossByYearRisk[priceChartYear] || emptyRiskRow());
  const priceChartManyYears = visibleYears.length > 1;
  const priceMax = Math.max(...priceChartValues.map((v) => Math.abs(v || 0)), 1);
  const fundingTotal = fundingRows.reduce((sum, row) => sum + row.total, 0);
  const fundingBars = barRows(fundingRows.map((row) => ({ name:row.source, value:row.total, breakdown:row.breakdown })));

  // CR-32: the name column is never narrower than its longest word, so a word ("Medium",
  // "Scheduled") does not break in the middle; the bar gives up its width first. The rows share
  // the list's columns (subgrid), so the bars still line up. A very long word ends in "…".
  const barList = (columns) => ({ marginTop:"10px", display:"grid", columnGap:"10px", gridTemplateColumns:columns });
  const barRowGrid = { display:"grid", gridColumn:"1 / -1", gridTemplateColumns:"subgrid", alignItems:"center" };
  const barCols = "minmax(min-content, 1.1fr) minmax(24px, 1.6fr) max-content max-content";
  const barNameCss = { minWidth:0, maxWidth:isMobileView ? "130px" : "260px", overflow:"hidden", textOverflow:"ellipsis", textAlign:isRTL ? "right" : "left" };
  const emptyChart = <div style={{ padding:"28px 0", textAlign:"center", color:T.textSecondary, fontSize:"13px" }}>{t.noAllocation}</div>;
  const nameCell = (name, dot) => (
    <span style={{ display:"flex", alignItems:"center", gap:"6px", fontWeight:600 }}>
      {dot && <span style={{ width:"8px", height:"8px", borderRadius:"999px", background:dot, flex:"none" }}/>}
      <span dir="auto" style={barNameCss}>{name}</span>
    </span>
  );
  const barTrack = (w, striped, color) => (
    <span style={{ height:"10px", borderRadius:"4px", background:"var(--track)", overflow:"hidden", display:"flex" }}>
      <span className={striped ? "st-exp" : undefined} style={{ display:"block", height:"100%", width:w, borderRadius:"4px", ...(color ? { "--bar":color } : {}), background:"var(--bar)" }}/>
    </span>
  );
  const renderBars = (rows) => (rows.length ? (
    <div style={barList(barCols)}>
      {rows.map((b) => (
        <div key={b.name} data-app-tooltip={`${b.name} · ${plain(b.value)} ${curText} · ${fmtPct(b.pct)}`} style={{ ...barRowGrid, padding:"8px 4px", borderTop:`1px solid ${T.border}`, fontSize:"13px" }}>
          {nameCell(b.name, b.dot)}
          {barTrack(b.w, b.striped, b.color)}
          <span className="n" style={{ fontWeight:700, textAlign:"end" }}>{fmtPct(b.pct)}</span>
          <span className="n" style={{ fontSize:"12px", color:T.textSecondary, textAlign:"end" }}>{plain(b.value)}</span>
        </div>
      ))}
    </div>
  ) : emptyChart);

  // Tables: the first column is a label, the rest are numbers (end-aligned, tabular).
  const numCell = (v, color) => ({ v, num:true, color });
  const shareCell = (part, whole) => numCell(fmtPct(whole ? (part / whole) * 100 : 0));
  const renderTable = (head, rows) => (
    <div style={{ overflowX:"auto", marginTop:"10px" }}>
      <table style={{ width:"100%", borderCollapse:"collapse", fontSize:"13px" }}>
        <thead>
          <tr>{head.map((h, i) => <th key={i} style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary, padding:"8px 10px", borderBottom:`1px solid ${T.borderStrong}`, whiteSpace:"nowrap", textAlign:i ? "end" : "start" }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} style={{ background:row.total ? T.surface2 : "transparent", fontWeight:row.total ? 700 : 400 }}>
              {row.cells.map((c, ci) => (
                <td key={ci} className={c.num ? "n" : undefined} dir={c.num ? undefined : "auto"} data-app-tooltip={c.tip || undefined} tabIndex={c.tip ? 0 : undefined} aria-label={c.tip ? `${c.v} ${c.tip}` : undefined} style={{ padding:"8px 10px", borderBottom:`1px solid ${T.border}`, textAlign:c.num ? "end" : "start", color:c.color || T.textPrimary }}>{c.v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const fromMatrix = (rows, signed = false) => rows.map((row) => ({
    total:row.isTotal,
    cells:row.values.map((v, i) => {
      if (i === 0) return { v };
      if (row.noYearSum) return { ...numCell(v, T.textMuted), tip:t.yearsNotAdded };
      if (typeof v !== "number") return numCell(v);
      return signed ? numCell(signedNum(v), v > 0 ? T.positive : v < 0 ? T.negative : undefined) : numCell(plain(v));
    }),
  }));

  const monthlyChart = (
    <div>
      <div style={{ display:"flex", gap:"16px", fontSize:"12px", color:T.textInk2, marginTop:"10px" }}>
        <span style={{ display:"inline-flex", alignItems:"center", gap:"6px" }}><span style={{ width:"12px", height:"12px", borderRadius:"3px", background:"var(--bar)" }}/>{t.stRealized}</span>
        <span style={{ display:"inline-flex", alignItems:"center", gap:"6px" }}><span className="st-exp" style={{ width:"12px", height:"12px", borderRadius:"3px" }}/>{t.stExpected}</span>
      </div>
      <div style={{ position:"relative", height:`${CHART_H}px`, marginTop:"10px", paddingInlineStart:"52px" }}>
        {/* CR-32 item 7: the row has no height, so its line sits exactly on the value. */}
        {[0, 1, 2, 3, 4].map((g) => (
          <div key={g} style={{ position:"absolute", insetInline:0, height:0, bottom:`${((g * monthStep) / monthTop) * CHART_H}px`, display:"flex", alignItems:"center", gap:"6px", pointerEvents:"none" }}>
            <span className="n" style={{ width:"46px", fontSize:"11px", color:T.textSecondary, textAlign:"end" }}>{amountsHidden ? MONEY_MASK : (g * monthStep).toLocaleString("en-US")}</span>
            <span style={{ flex:1, borderTop:`1px solid ${T.border}` }}/>
          </div>
        ))}
        <div style={{ position:"relative", height:"100%", display:"flex", alignItems:"flex-end", gap:isMobileView ? "3px" : "6px" }}>
          {monthLabels.map((full, i) => {
            const r = monthRealized[i];
            const e = monthExpected[i];
            return (
              <div key={full} className="st-mc" tabIndex={0} aria-label={`${full}: ${t.stRealized} ${plain(r)} · ${t.stExpected} ${plain(e)}`}
                data-app-tooltip={`${full}\n${t.stRealized}: \u2066${plain(r)}\u2069\n${t.stExpected}: \u2066${plain(e)}\u2069\n${t.totalLabel}: \u2066${plain(r + e)}\u2069`}
                style={{ flex:1, height:"100%", display:"flex", flexDirection:"column", justifyContent:"flex-end", alignItems:"center", minWidth:0 }}>
                <div style={{ width:"min(100%, 36px)", display:"flex", flexDirection:"column" }}>
                  <div className={e ? "st-exp" : undefined} style={{ height:`${(e / monthTop) * CHART_H}px`, borderRadius:"4px 4px 0 0" }}/>
                  <div style={{ height:`${(r / monthTop) * CHART_H}px`, background:"var(--bar)", borderRadius:e ? 0 : "4px 4px 0 0", boxSizing:"border-box", borderTop:e && (r / monthTop) * CHART_H > 4 ? "2px solid var(--surface)" : undefined }}/>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div style={{ display:"flex", gap:isMobileView ? "3px" : "6px", paddingInlineStart:"52px", marginTop:"6px" }}>
        {monthShort.map((m, i) => <span key={m} className={isMobileView ? "n" : undefined} style={{ flex:1, minWidth:0, textAlign:"center", fontSize:"11px", color:T.textSecondary, overflow:"hidden" }}>{isMobileView ? i + 1 : m}</span>)}
      </div>
    </div>
  );

  const priceChart = (
    <div style={barList("minmax(min-content, 1fr) minmax(40px, 2fr) max-content")}>
      {riskColumns.map((column, i) => {
        const v = priceChartValues[i] || 0;
        if (column === UNSPECIFIED_RISK && !v) return null;
        return (
          <div key={column} data-app-tooltip={`${riskHeaderLabels[i]} · ${signedNum(v)} ${curText}`} style={{ ...barRowGrid, padding:"8px 4px", borderTop:`1px solid ${T.border}`, fontSize:"13px" }}>
            {nameCell(riskHeaderLabels[i], riskChartColor(i))}
            <span style={{ direction:"ltr", display:"flex", height:"10px" }}>
              <span style={{ flex:1, display:"flex", justifyContent:"flex-end", borderRight:`1px solid ${T.borderStrong}` }}><span style={{ width:v < 0 ? `${(-v / priceMax) * 100}%` : "0%", background:"var(--bar-neg)", borderRadius:"4px 0 0 4px" }}/></span>
              <span style={{ flex:1, display:"flex" }}><span style={{ width:v > 0 ? `${(v / priceMax) * 100}%` : "0%", background:"var(--bar)", borderRadius:"0 4px 4px 0" }}/></span>
            </span>
            <span className="n" style={{ fontWeight:700, textAlign:"end", color:v > 0 ? T.positive : v < 0 ? T.negative : T.textSecondary }}>{signedNum(v)}</span>
          </div>
        );
      })}
      <div style={{ gridColumn:"1 / -1", display:"flex", justifyContent:"space-between", direction:"ltr", fontSize:"11px", color:T.textSecondary, marginTop:"6px", padding:"0 4px" }}><span>{t.stLoss}</span><span>{t.stGain}</span></div>
    </div>
  );

  // BA (part ثانيًا item 4): a funding source opens its investments in place.
  const fundingChart = (fundingBars.length ? (
    <div style={barList(barCols)}>
      {(fundingCut ? fundingBars.slice(0, STATS_FUNDING_TOP) : fundingBars).map((f) => {
        const open = openStatsFunding === f.name;
        return (
          <div key={f.name} style={{ ...barRowGrid, borderTop:`1px solid ${T.border}` }}>
            <button type="button" className="dash-row" onClick={() => setOpenStatsFunding(open ? "" : f.name)} aria-expanded={open}
              data-app-tooltip={`${f.name} · ${plain(f.value)} ${curText} · ${fmtPct(f.pct)}`}
              style={{ ...barRowGrid, width:"100%", padding:"7px 4px", border:"none", background:"transparent", color:"inherit", textAlign:"start", cursor:"pointer", borderRadius:"6px", fontSize:"13px", fontFamily:"inherit" }}>
              <span style={{ fontWeight:600, display:"flex", gap:"4px", alignItems:"baseline" }}>
                <span dir="auto" style={barNameCss}>{f.name}</span>
                <span aria-hidden="true" style={{ color:T.textSecondary, fontWeight:400 }}>{open ? "▴" : "▾"}</span>
              </span>
              {barTrack(f.w)}
              <span className="n" style={{ fontWeight:700, textAlign:"end" }}>{fmtPct(f.pct)}</span>
              <span className="n" style={{ fontSize:"12px", color:T.textSecondary, textAlign:"end" }}>{plain(f.value)}</span>
            </button>
            {open && (
              <div style={{ gridColumn:"1 / -1", minWidth:0, margin:"0 4px 8px", padding:"6px 10px", borderRadius:"8px", background:T.surface2, display:"flex", flexDirection:"column", gap:"4px" }}>
                {(f.breakdown || []).map((item, idx) => (
                  <div key={`${item.investment}-${idx}`} style={{ display:"flex", justifyContent:"space-between", gap:"8px", fontSize:"12px", color:T.textInk2 }}>
                    <span dir="auto" style={{ minWidth:0, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{item.investment}</span>
                    <span className="n">{plain(item.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  ) : <div style={{ padding:"28px 0", textAlign:"center", color:T.textSecondary, fontSize:"13px" }}>{t.noFunding}</div>);

  const totalRowLabel = { v:t.totalLabel };
  const sections = [
    {
      id:"monthly", title:t.stMonthlyProfits,
      sub:`${periodSub} · ${fillTemplate(t.stPeriodTotal, { v: iso(plain(monthGrandTotal)) })}`,
      chart:monthlyChart,
      table:renderTable([t.month, t.stRealized, t.stExpected, t.totalLabel], [
        ...monthLabels.map((m, i) => ({ cells:[{ v:m }, numCell(plain(monthRealized[i])), numCell(plain(monthExpected[i])), numCell(plain(monthTotals[i]))] })),
        { total:true, cells:[totalRowLabel, numCell(plain(sumNumbers(monthRealized))), numCell(plain(sumNumbers(monthExpected))), numCell(plain(monthGrandTotal))] },
      ]),
    },
    {
      id:"incRisk", title:t.stProfitsByRisk, sub:periodSub,
      chart:renderBars(riskProfitBars),
      table:renderTable([t.yearLabel, ...riskHeaderLabels, t.totalLabel], fromMatrix(riskProfitRows)),
    },
    {
      id:"incStatus", title:t.stProfitsByStatus, sub:periodSub,
      chart:renderBars(statusBars),
      table:renderTable([t.yearLabel, ...statusGroups.map((group) => group.label), t.totalLabel], fromMatrix(statusRows)),
    },
    {
      id:"capital", title:t.stCapitalByRisk, sub:t.stCapitalSub,
      chart:renderBars(capitalBars),
      table:renderTable([t.stRisk, t.stCapital, t.stShare], [
        ...riskColumns.map((_, i) => ({ cells:[{ v:riskHeaderLabels[i] }, numCell(plain(capitalValues[i] || 0)), shareCell(capitalValues[i] || 0, capitalTotal)] })),
        { total:true, cells:[totalRowLabel, numCell(plain(capitalTotal)), numCell(fmtPct(capitalTotal ? 100 : 0))] },
      ]),
    },
    {
      id:"allocation", title:t.assetAllocation, sub:t.stAllocationSub,
      chart:renderBars(allocationBars),
      table:renderTable([t.stType, t.stValue, t.stShare], [
        ...allocationData.map((row) => ({ cells:[{ v:row.name }, numCell(plain(row.value)), shareCell(row.value, allocationTotal)] })),
        { total:true, cells:[totalRowLabel, numCell(plain(allocationTotal)), numCell(fmtPct(allocationTotal ? 100 : 0))] },
      ]),
    },
    {
      id:"price", title:t.stPriceByRisk, chartTitle:priceChartManyYears && priceChartYear ? `${t.stPriceByRisk} · ${priceChartYear}` : null,
      chartSub:priceChartManyYears && priceChartYear ? `${t.latestChosenYear} · ${periodSub}` : null,
      sub:gainLossYears.length === 1 ? `${periodSub} · ${fillTemplate(t.stPeriodNet, { v: iso(signedNum(periodPriceChange)) })}` : periodSub,
      chart:priceChart,
      table:renderTable([t.yearLabel, ...riskHeaderLabels, t.totalLabel], fromMatrix(lossRows, true)),
    },
    {
      id:"funding", title:t.stFundingTitle, sub:fillTemplate(t.stFundingSub, { n: fundingRows.length }),
      chart:fundingChart,
      footer:fundingHasMore ? (
        <button type="button" aria-expanded={showAllStatsFunding} onClick={() => setShowAllStatsFunding((v) => !v)}
          style={{ background:"none", border:"none", padding:0, cursor:"pointer", color:T.positive, fontSize:"13px", fontWeight:600, fontFamily:"inherit" }}>
          {showAllStatsFunding ? `${t.showLess} ▴` : `${fillTemplate(t.showAllSources, { n: fundingRows.length })} ▾`}
        </button>
      ) : null,
      table:renderTable([t.stSource, t.amount, t.stShare, t.stInvestments], [
        ...(fundingCut ? fundingRows.slice(0, STATS_FUNDING_TOP) : fundingRows).map((row) => ({ cells:[{ v:row.source }, numCell(plain(row.total)), shareCell(row.total, fundingTotal), numCell(String(row.breakdown?.length || 0))] })),
        { total:true, cells:[totalRowLabel, numCell(plain(fundingTotal)), numCell(fmtPct(fundingTotal ? 100 : 0)), numCell(String(fundingRows.reduce((sum, row) => sum + (row.breakdown?.length || 0), 0)))] },
      ]),
    },
  ];
  // CR-28 (the Prince): the cards sit side by side in fixed rows, each row holding cards of
  // the same kind so their heights are close; cards in a row stretch to the same height, so
  // there are no gaps. A card that wraps alone fills its line. On the phone: one column.
  const STATS_ROWS = [["monthly"], ["incRisk", "capital", "price"], ["incStatus", "allocation", "funding"]];
  const sectionById = Object.fromEntries(sections.map((sec) => [sec.id, sec]));

  // Filters: years as buttons; the rest inside "More filters", each active one as a chip.
  const filterDefs = [
    { key:"status", label:t.investmentStatuses, value:selectedInvestmentStatus, set:setSelectedInvestmentStatus, options:investmentStatuses.map((status) => ({ value:status, label:status })) },
    {
      key:"portfolio", label:t.portfolio, value:selectedPortfolioId,
      set:(next) => {
        setSelectedPortfolioId(next);
        if (next && selectedInvestmentId) {
          const selected = investments.find((inv) => inv.id === selectedInvestmentId);
          if (selected && selected.portfolioId !== next) setSelectedInvestmentId("");
        }
      },
      options:portfolios.map((portfolio) => ({ value:portfolio.id, label:portfolio.name })),
    },
    { key:"investment", label:t.investment, value:selectedInvestmentId, set:setSelectedInvestmentId, options:investments.filter((inv) => !selectedPortfolioId || inv.portfolioId === selectedPortfolioId).map((inv) => ({ value:inv.id, label:inv.name })) },
    { key:"method", label:t.investmentMethod, value:selectedInvestmentMethod, set:setSelectedInvestmentMethod, options:investmentMethodOpts },
    { key:"target", label:t.investmentTargets, value:filterTarget, set:setFilterTarget, options:(db?.settings?.investmentTargets || []).map((v) => ({ value:v, label:v })) },
  ];
  const activeFilters = filterDefs.filter((f) => f.value);
  // CR-27 part 3: the default is the current year with no other filter.
  const currentYearText = String(new Date().getFullYear());
  const yearsChanged = !(selectedYears.length === 1 && selectedYears[0] === currentYearText);
  const clearAllFilters = () => { filterDefs.forEach((f) => { if (f.value) f.set(""); }); setSelectedYears([currentYearText]); setMoreFiltersOpen(false); closeOlderYears(); };
  const yearsPhrase = (n, two, few, many) => fillTemplate(n === 2 ? two : n <= 10 ? few : many, { n });
  const recentYears = yearlyRows.slice(0, 5);
  const olderYears = yearlyRows.slice(5);
  const olderPicked = olderYears.filter((y) => selectedYears.includes(String(y)));
  // Digits only, up to 4; Arabic and Persian digits read as Western ones.
  const cleanYearSearch = (v) => String(v || "").replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6F0)).replace(/\D/g, "").slice(0, 4);
  const olderShown = olderYears.filter((y) => String(y).includes(yearSearch));
  const olderLabel = !olderPicked.length ? t.olderYears : olderPicked.length === 1 ? String(olderPicked[0]) : yearsPhrase(olderPicked.length, t.yearsCountTwo, t.yearsCountFew, t.yearsCountMany);
  const toggleYear = (year) => setSelectedYears((prev) => (prev.includes(year) ? prev.filter((y) => y !== year) : [...prev, year]));
  const yearChipStyle = (on) => ({ height:"32px", padding:"0 12px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : T.textPrimary, fontSize:"13px", fontWeight:600, cursor:"pointer", fontFamily:"inherit" });

  const kpis = [
    { key:"principal", label:t.totalActivePrincipal, value:fmtMoney(statsActivePrincipal, { currency:primaryCurrency }), sub:t.stCashExcluded, color:T.textPrimary },
    {
      key:"income", label:`${t.stIncomeInPeriod} · ${periodText}`, value:fmtMoney(periodRealized, { currency:primaryCurrency }),
      // QA S1: the expected amount keeps the currency symbol / icon (CR-19), so it is a <Money>.
      // CR-29 item 12.1: "Realized" on one line and "Expected" on the next.
      sub:(() => { const [before, rest = ""] = String(t.stIncomeExpectedLine).split("{e}"); return <><span style={{ display:"block" }}>{fillTemplate(t.stIncomeRealizedLine, { p: fmtPct(periodAchievedPct) })}</span><span style={{ display:"block" }}>{before}{fmtMoney(periodExpected, { currency:primaryCurrency })}{rest}</span></>; })(), color:T.textPrimary,
    },
  ];

  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      {!isMobileHeader && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.statistics}</h1>}
      <div style={{ fontSize:"13px", color:T.textSecondary, lineHeight:1.7 }}>
        {t.stAmountsIn} <CurrencyMark currency={primaryCurrency}/>
        {markedYears.length > 0 && (() => {
          const names = markedYears.length <= MAX_NAMED_YEARS ? joinYears(markedYears, t) : countPhrase(t.ibStatsYears, markedYears.length);
          const [before, after = ""] = fillTemplate(t.ibStats, { y: names }).split("{m}");
          return <> · {before}<DepositBasisMark years={markedYears}/>{after}</>;
        })()}
      </div>
      <MovedIncomeLine years={movedIncomeYears} year={visibleYears.length === 1 ? visibleYears[0] : undefined}/>

      <div ref={moreFiltersRef} style={{ position:"relative", display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center", marginTop:"16px", padding:"10px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px" }}>
        <span style={{ fontSize:"13px", fontWeight:600, color:T.textSecondary }}>{t.yearLabel}</span>
        <button type="button" aria-pressed={!selectedYears.length} onClick={() => setSelectedYears([])} style={yearChipStyle(!selectedYears.length)}>{t.allYears}</button>
        {recentYears.map((year) => {
          const on = selectedYears.includes(String(year));
          return <button key={year} type="button" aria-pressed={on} onClick={() => toggleYear(String(year))} className="n" style={yearChipStyle(on)}>{year}</button>;
        })}
        {olderYears.length > 0 && (
          <div ref={olderYearsRef} style={{ position:"relative" }}>
            <button ref={olderYearsButtonRef} type="button" aria-haspopup="true" aria-expanded={olderYearsOpen} onClick={() => (olderYearsOpen ? closeOlderYears() : setOlderYearsOpen(true))}
              className={olderPicked.length === 1 ? "n" : undefined} style={{ ...yearChipStyle(olderPicked.length > 0), display:"inline-flex", alignItems:"center", gap:"6px" }}>
              {olderLabel}<span aria-hidden="true" style={{ fontSize:"10px" }}>▾</span>
            </button>
            {olderYearsOpen && (
              <div role="group" aria-label={t.pickYears} style={{ position:"absolute", top:"calc(100% + 6px)", insetInlineStart:0, zIndex:11, width:"180px", boxSizing:"border-box", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px", boxShadow:"0 12px 32px rgba(15,23,42,0.16)", padding:"8px" }}>
                <div style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary, padding:"2px 4px 6px" }}>{t.pickYears}</div>
                <input type="text" inputMode="numeric" autoFocus value={yearSearch} onChange={(e) => setYearSearch(cleanYearSearch(e.target.value))} placeholder={t.searchYear} aria-label={t.searchYear}
                  style={{ width:"100%", boxSizing:"border-box", height:"32px", border:`1px solid ${T.borderStrong}`, borderRadius:"6px", padding:"0 8px", fontSize:"13px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit" }}/>
                <div style={{ maxHeight:"260px", overflowY:"auto", marginTop:"6px" }}>
                  {olderShown.length ? olderShown.map((year) => {
                    const on = selectedYears.includes(String(year));
                    return (
                      <label key={year} style={{ display:"flex", alignItems:"center", gap:"8px", minHeight:statsPhone ? "40px" : "34px", padding:"0 4px", borderRadius:"6px", cursor:"pointer", fontSize:"13px", color:T.textPrimary }}>
                        <input type="checkbox" checked={on} onChange={() => toggleYear(String(year))} style={{ width:"16px", height:"16px", margin:0, accentColor:T.textPrimary }}/>
                        <span className="n">{year}</span>
                      </label>
                    );
                  }) : <div style={{ padding:"10px 4px", fontSize:"13px", color:T.textMuted }}>{t.noMatchingYear}</div>}
                </div>
              </div>
            )}
          </div>
        )}
        <span aria-hidden="true" style={{ width:"1px", height:"24px", background:T.borderStrong, margin:"0 4px" }}/>
        <button type="button" onClick={() => setMoreFiltersOpen((v) => !v)} aria-expanded={moreFiltersOpen} aria-label={activeFilters.length ? `${t.stMoreFilters}${t.listSep}${fillTemplate(t.activeFiltersCount, { n: activeFilters.length })}` : undefined}
          style={{ height:"32px", padding:"0 12px", borderRadius:"8px", border:`1px solid ${T.borderStrong}`, background:T.bgCard, color:T.textPrimary, fontSize:"13px", fontWeight:600, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"6px", fontFamily:"inherit" }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
          {t.stMoreFilters}
          {activeFilters.length > 0 && <span className="n" style={{ minWidth:"18px", height:"18px", padding:"0 5px", boxSizing:"border-box", borderRadius:"999px", background:T.primary, color:"#fff", fontSize:"11px", display:"inline-flex", alignItems:"center", justifyContent:"center" }}>{activeFilters.length}</span>}
        </button>
        {activeFilters.map((f) => {
          const shown = f.options.find((o) => String(o.value) === String(f.value))?.label || f.value;
          return (
            <button key={f.key} type="button" onClick={() => f.set("")} aria-label={fillTemplate(t.stRemoveFilter, { f: f.label })}
              style={{ height:"28px", padding:"0 10px", borderRadius:"999px", border:`1px solid ${T.borderStrong}`, background:T.surface2, color:T.textInk2, fontSize:"12px", fontWeight:600, cursor:"pointer", fontFamily:"inherit", maxWidth:"100%", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
              {f.label}: <span dir="auto">{shown}</span> ✕
            </button>
          );
        })}
        {(activeFilters.length > 0 || yearsChanged) && (
          <button type="button" onClick={clearAllFilters} style={{ height:"28px", padding:"0 8px", border:"none", background:"transparent", color:T.positive, fontSize:"12px", fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{t.clearFilters}</button>
        )}
        {moreFiltersOpen && (
          <div role="dialog" aria-label={t.stMoreFilters} style={{ position:"absolute", top:"calc(100% + 6px)", insetInlineStart:0, zIndex:10, width:"min(640px, 100%)", boxSizing:"border-box", background:isMobileView ? "var(--surface-2)" : T.bgCard, border:"1px solid var(--line-strong)", borderRadius:"12px", boxShadow:"var(--menu-shadow)", padding:"14px" }}>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(180px, 1fr))", gap:"10px" }}>
              {filterDefs.map((f) => (
                <label key={f.key} style={{ display:"flex", flexDirection:"column", gap:"4px", fontSize:"12px", fontWeight:600, color:T.textSecondary }}>
                  {f.label}
                  <select value={f.value} onChange={(e) => f.set(e.target.value)} style={{ height:"36px", border:`1px solid ${T.borderStrong}`, borderRadius:"6px", padding:"0 8px", fontSize:"13px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit", minWidth:0 }}>
                    <option value="">{t.allLabel}</option>
                    {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div style={{ display:"flex", gap:"8px", marginTop:"12px" }}>
              <Btn onClick={() => setMoreFiltersOpen(false)}>{t.stDone}</Btn>
              <Btn variant="secondary" onClick={clearAllFilters}>{t.clearFilters}</Btn>
            </div>
          </div>
        )}
      </div>

      {/* CR-29 item 16: two tiles and the gain-or-loss card in one row; on the phone the card takes its own line. */}
      <div style={{ display:"flex", flexWrap:"wrap", gap:"12px", alignItems:"stretch", marginTop:"16px" }}>
        {kpis.map((k) => (
          <div key={k.key} style={{ flex:`1 1 ${statsPhone ? "140px" : "170px"}`, background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0, boxSizing:"border-box" }}>
            <div style={{ fontSize:"13px", color:T.textSecondary }}>{k.label}</div>
            <div style={{ fontSize:"24px", fontWeight:700, color:k.color }}>{k.value}</div>
            <div style={{ fontSize:"12px", color:T.textSecondary }}>{k.sub}</div>
          </div>
        ))}
        {renderGainLossCard()}
      </div>

      {STATS_ROWS.map((ids) => (
        <div key={ids.join("-")} style={{ display:"flex", flexWrap:"wrap", gap:"12px", alignItems:"stretch", marginTop:"12px" }}>
          {ids.map((id) => sectionById[id]).filter(Boolean).map((sec) => renderSection(sec))}
        </div>
      ))}
    </div>
  );
  function renderGainLossCard() {
    const one = gainLossYears.length === 1;
    const many = gainLossYears.length > 1;
    const title = one ? <>{t.gainLossTitle} · <span className="n">{gainLossYears[0]}</span></> : yearsPhrase(gainLossYears.length, t.gainLossTitleTwo, t.gainLossTitleFew, t.gainLossTitleMany);
    const cols = [
      { key:"invested", label:t.gainLossInvested, value:(r) => (r.noPrices ? "—" : plain(r.invested)), color:(r) => (r.noPrices ? T.textMuted : T.textPrimary) },
      { key:"price", label:t.gainLossPrice, value:(r) => (r.noPrices ? "—" : signedNum(r.price)), color:(r) => (r.noPrices ? T.textMuted : signedColor(r.price)) },
      { key:"income", label:t.gainLossIncome, value:(r) => (isZeroAmount(r.income) || amountsHidden ? plain(r.income) : `+${formatMoneyNumber(r.income, 2)}`), color:(r) => (isZeroAmount(r.income) ? T.textPrimary : T.positive) },
      { key:"net", label:t.gainLossNet, value:(r) => signedNum(r.net), color:(r) => signedColor(r.net), net:true },
    ];
    // The cell keeps the page direction; only the number is LTR, so it sits right under its label.
    const cell = { textAlign:"start", paddingInlineEnd:"14px", paddingTop:"4px", paddingBottom:"4px", paddingInlineStart:0 };
    const head = { ...cell, fontSize:"12px", fontWeight:600, color:T.textMuted, verticalAlign:"bottom", borderBottom:`1px solid ${T.border}` };
    return (
      <section aria-label={typeof title === "string" ? title : t.gainLossTitle} style={{ flex:statsPhone ? "1 1 280px" : "3 1 520px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"14px 16px", minWidth:0, boxSizing:"border-box" }}>
        <div style={{ display:"flex", flexWrap:"wrap", alignItems:"baseline", columnGap:"8px", rowGap:"2px" }}>
          <h2 style={{ margin:0, fontSize:"14px", fontWeight:700, color:T.textPrimary }}>{title}</h2>
          <div style={{ fontSize:"12px", color:T.textMuted, display:"flex", alignItems:"center", gap:"4px", flexWrap:"wrap" }}>
            {many && <span>{t.gainLossEachYear}</span>}<span>{t.stAmountsIn}</span><CurrencyMark currency={primaryCurrency}/><span>· {t.stCashExcluded}</span>
          </div>
        </div>
        {gainLossAllEmpty ? (
          <div style={{ padding:"10px 0 4px", fontSize:"14px", color:T.textMuted }}>{t.gainLossNoData}</div>
        ) : (
          <>
            {/* CR-34 (the Prince): on the phone one block per year, newest first, two figures a line. */}
            {statsPhone ? (
              <div style={{ marginTop:"8px" }}>
                {[...gainLossCols].reverse().map((r, i) => (
                  <div key={r.year} style={{ paddingTop:i ? "8px" : 0, marginTop:i ? "8px" : 0, borderTop:i ? `1px solid ${T.border}` : "none" }}>
                    {many && <div style={{ fontSize:"12px", fontWeight:600, color:r.empty ? T.textMuted : T.textSecondary, marginBottom:"4px" }}><span className="n" style={{ direction:"ltr", unicodeBidi:"isolate" }}>{r.year}</span>{depositYears.includes(r.year) && <span style={{ color:T.textMuted }}> · <DepositBasisMark years={[r.year]}/></span>}</div>}
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", gap:"8px 12px" }}>
                      {cols.map((c) => (
                        <div key={c.key} style={{ minWidth:0, textAlign:"start" }}>
                          <div style={{ fontSize:"11px", color:T.textMuted }}>{c.label}</div>
                          <div style={{ fontSize:"14px", fontWeight:c.net ? 700 : 600, color:r.empty ? T.textMuted : c.color(r), overflowWrap:"anywhere" }}>
                            <span className="n" style={{ direction:"ltr", unicodeBidi:"isolate" }}>{r.empty ? "—" : c.value(r)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (<>
            {/* QA B1: a number is never cut; the table scrolls sideways if it does not fit. */}
            <div style={{ overflowX:"auto", marginTop:"8px" }}>
            <table style={{ width:"100%", tableLayout:"fixed", borderCollapse:"collapse" }}>
              {many && <colgroup><col style={{ width:markedYears.length ? "104px" : "64px" }}/>{cols.map((c) => <col key={c.key}/>)}</colgroup>}
              <thead>
                <tr>
                  {many && <th scope="col" style={head}>{t.yearLabel}</th>}
                  {cols.map((c) => <th key={c.key} scope="col" style={head}>{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {gainLossCols.map((r) => (
                  <tr key={r.year}>
                    {many && <th scope="row" style={{ ...cell, fontSize:"13px", fontWeight:600, verticalAlign:"top", color:r.empty ? T.textMuted : T.textSecondary }}><span className="n" style={{ direction:"ltr", unicodeBidi:"isolate" }}>{r.year}</span>{depositYears.includes(r.year) && <span style={{ display:"block", fontSize:"11px", fontWeight:500, color:T.textMuted, whiteSpace:"nowrap" }}><DepositBasisMark years={[r.year]}/></span>}</th>}
                    {cols.map((c) => (
                      <td key={c.key} style={{ ...cell, verticalAlign:"top", fontSize:"15px", fontWeight:c.net ? 700 : 600, color:r.empty ? T.textMuted : c.color(r), whiteSpace:"nowrap" }}>
                        <span className="n" style={{ direction:"ltr", unicodeBidi:"isolate" }}>{r.empty ? "—" : c.value(r)}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            </>)}
            <div style={{ marginTop:"6px", fontSize:"11px", color:T.textMuted }}>{one ? t.gainLossNoteOne : t.gainLossNoteMany}</div>
          </>
        )}
      </section>
    );
  }
  function renderSection(sec) {
          const view = statsView[sec.id] || "chart";
          return (
            <section key={sec.id} aria-label={sec.title}
              style={{ flex:"1 1 340px", display:"flex", flexDirection:"column", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", padding:"16px", minWidth:0, boxSizing:"border-box" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>
                <div style={{ minWidth:0 }}>
                  <h2 style={{ margin:0, fontSize:"16px", fontWeight:600, color:T.textPrimary }}>{view === "chart" && sec.chartTitle ? sec.chartTitle : sec.title}</h2>
                  <div style={{ fontSize:"12px", color:T.textSecondary }}>{view === "chart" && sec.chartSub ? sec.chartSub : sec.sub}</div>
                </div>
                <div role="group" aria-label={t.stViewAs} style={{ display:"flex", gap:"2px", padding:"2px", borderRadius:"8px", background:T.bgApp, flex:"none" }}>
                  {[["chart", t.stChart], ["table", t.stTable]].map(([k, label]) => {
                    const on = view === k;
                    return (
                      <button key={k} type="button" aria-pressed={on} onClick={() => setStatsView((prev) => ({ ...prev, [sec.id]: k }))}
                        style={{ height:"28px", padding:"0 10px", border:"none", borderRadius:"6px", fontSize:"12px", fontWeight:600, cursor:"pointer", fontFamily:"inherit", background:on ? T.bgCard : "transparent", color:on ? T.textPrimary : T.textSecondary, boxShadow:on ? "0 1px 2px rgba(15,23,42,.12)" : "none" }}>{label}</button>
                    );
                  })}
                </div>
              </div>
              {view === "chart" ? sec.chart : sec.table}
              {sec.footer && <div style={{ marginTop:"auto", paddingTop:"10px", borderTop:`1px solid ${T.border}` }}>{sec.footer}</div>}
            </section>
          );
  }
}

// CR-24: the Users page while emergency mode is on: no user list, only the switch to turn it off.
function EmergencyUsersPanel() {
  const { disableEmergencyMode, t, isRTL, font } = useApp();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const turnOff = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await disableEmergencyMode();
    if (!ok) { setFailed(true); setBusy(false); }
  };
  return (
    <div dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.usersPermissions}</h1>
      <div style={{ fontSize:"13px", color:T.textSecondary }}>{t.usersPermissionsDesc}</div>
      <div style={{ marginTop:"16px", background:T.bgCard, border:`1px solid ${T.warning}`, borderRadius:"16px", padding:"32px 20px", textAlign:"center" }}>
        <AlertCircle size={36} color={T.warning} aria-hidden="true" style={{ display:"inline-block" }}/>
        <div role="status" style={{ fontSize:"16px", fontWeight:700, marginTop:"8px", color:T.textPrimary }}>{t.emergencyUsersUnavailable}</div>
        {failed && <div role="alert" style={{ fontSize:"13px", color:T.negative, marginTop:"8px" }}>{t.emergencyTurnOffFailed}</div>}
        <div style={{ marginTop:"16px" }}><Btn onClick={turnOff} disabled={busy}>{t.emergencyTurnOff}</Btn></div>
        <div style={{ fontSize:"12px", color:T.textSecondary, margin:"8px auto 0", maxWidth:"420px" }}>{t.emergencyTurnOffHint}</div>
      </div>
    </div>
  );
}

function UserManagementTab() {
  const { usersConfig, updateUserEntry, deleteUserEntry, restoreUserEntry, rolePermissions, currentRole, user, isRTL, font, t } = useApp();
  const users = usersConfig?.users || [];
  const isMobileView = useIsMobile(760);
  const isMobileHeader = useIsMobile();
  // CR-16 part 2: the signed-in user acts only on users with a lower role, never on their own row.
  // The context spreads the auth state, so the signed-in user is `user` (there is no `auth` key).
  const myEmail = String(user?.email || "").toLowerCase();
  const actor = { email: myEmail, role: currentRole };
  const canActOn = (entry) => !isOwnerEntry(entry) && canActOnUser(actor, entry);
  const [updatingEmail, setUpdatingEmail] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  // CR-26: delete and restore go through a designed confirm; every action ends in a message.
  const [dialog, setDialog] = useState(null);
  const [toast, setToast] = useState(null);
  const pageSize = 50;

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // CR-16: everything below comes from the single permissions table (src/lib/permissions.js).
  const canDelete = rolePermissions.deleteUser;
  const canAssignRole = rolePermissions.assignableRoles.length > 0;
  const canBlock = rolePermissions.block;
  const canUnblock = rolePermissions.unblock;
  const canRestore = rolePermissions.restoreUser;

  const statusOf = (entry) => String(entry?.status || (entry?.blocked ? "blocked" : "active")).toLowerCase();
  const formatName = (entry) => {
    if (entry?.name) return entry.name;
    const emailPrefix = String(entry?.email || "").split("@")[0] || "user";
    return emailPrefix.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  };

  // CR-16 part 2: the picker always shows the current role, even when it can't be given
  // (then it is listed first, and picking it changes nothing).
  const getRoleOptions = (entry) => {
    const current = normalizeRole(entry?.role);
    const assignable = canActOn(entry) ? [...rolePermissions.assignableRoles] : [];
    return assignable.includes(current) ? assignable : [current, ...assignable];
  };

  // Runs one server action. The table only changes when the server saved it (the functions
  // reload the list on success); a failure shows the error and leaves the table as it was.
  const runAction = async (entry, action, successText) => {
    setUpdatingEmail(entry.email);
    let ok = false;
    try {
      ok = await action();
    } catch (error) {
      console.log("[RBAC] user action error:", error);
      ok = false;
    } finally {
      setUpdatingEmail(null);
    }
    setToast(ok ? { kind:"ok", text:successText } : { kind:"error", text:t.uActionFailed });
    return ok;
  };

  const handleToggleBlock = (entry) => {
    const status = statusOf(entry);
    if (!canActOn(entry) || isDeletedEntry(entry)) return;
    if (status === "blocked" ? !canUnblock : !canBlock) return;
    const nextStatus = status === "blocked" ? "active" : "blocked";
    const name = formatName(entry);
    runAction(entry, () => updateUserEntry(entry.email, { status: nextStatus, blocked: nextStatus === "blocked" }),
      fillMessage(nextStatus === "blocked" ? t.uToastBlocked : t.uToastUnblocked, { name }));
  };

  const handleRoleChange = (entry, role) => {
    if (!canActOn(entry) || isDeletedEntry(entry)) return;
    if (!rolePermissions.assignableRoles.includes(role) || role === normalizeRole(entry.role)) return;
    runAction(entry, () => updateUserEntry(entry.email, { role }), fillMessage(t.uToastRole, { name: formatName(entry), role: roleLabel(role, t) }));
  };

  const confirmDelete = async () => {
    const entry = dialog?.entry;
    setDialog(null);
    if (!entry || !canDelete || !canActOn(entry) || isDeletedEntry(entry)) return;
    await runAction(entry, () => deleteUserEntry(entry.email), fillMessage(t.uToastDeleted, { name: formatName(entry) }));
  };

  // CR-16 part 4: a deleted user can only be restored (Owner), never blocked or re-roled.
  const confirmRestore = async () => {
    const entry = dialog?.entry;
    const role = dialog?.role || "Member";
    setDialog(null);
    if (!entry || !canRestore || !isDeletedEntry(entry) || !canActOn(entry)) return;
    if (!rolePermissions.assignableRoles.includes(role)) return;
    await runAction(entry, () => restoreUserEntry(entry.email, role), fillMessage(t.uToastRestored, { name: formatName(entry), role: roleLabel(role, t) }));
  };

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const filteredUsers = users.filter((entry) => {
    if (statusFilter !== "all" && statusOf(entry) !== statusFilter) return false;
    if (!normalizedSearch) return true;
    const email = String(entry?.email || "").toLowerCase();
    const fullName = formatName(entry).toLowerCase();
    return email.includes(normalizedSearch) || fullName.includes(normalizedSearch);
  });
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedUsers = filteredUsers.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setCurrentPage(1);
  }, [normalizedSearch, statusFilter]);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  // CR-26 (BA): status filters with counts that match what each one shows.
  const statusChips = [
    { key:"all", label:t.allLabel, count:users.length },
    ...["active", "paused", "blocked", "deleted"].map((key) => ({ key, label:userStatusLabel(key, t), count:users.filter((entry) => statusOf(entry) === key).length })),
  ];
  const chipStyle = (on) => ({ height:"32px", padding:"0 12px", borderRadius:"999px", border:`1px solid ${on ? T.textPrimary : T.borderStrong}`, background:on ? T.textPrimary : T.bgCard, color:on ? T.bgCard : T.textPrimary, fontSize:"13px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", fontFamily:"inherit" });
  const statusTone = { active:[T.positive, T.positiveBg], paused:[T.warning, T.warningBg], blocked:[T.negative, T.negativeBg], deleted:[T.textSecondary, T.bgApp] };
  const AVATAR_TONES = ["var(--teal)", "var(--info)", "var(--pos)", "var(--warn)", "var(--neg)", "var(--muted)"];
  const avatarTone = (email) => AVATAR_TONES[[...String(email || "")].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_TONES.length];
  const smallBtn = { height:"32px", padding:"0 12px", border:`1px solid ${T.borderStrong}`, borderRadius:"8px", background:T.bgCard, color:T.textPrimary, fontSize:"12px", fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", fontFamily:"inherit" };
  const selectStyle = { height:"32px", minWidth:"120px", border:`1px solid ${T.borderStrong}`, borderRadius:"6px", padding:"0 8px", fontSize:"13px", background:T.bgCard, color:T.textPrimary, fontFamily:"inherit" };

  // The parts of one user, shared by the table row and the mobile card.
  const describe = (entry) => {
    const status = statusOf(entry);
    const blocked = status === "blocked";
    const deleted = status === "deleted";
    const isMe = String(entry.email || "").toLowerCase() === myEmail;
    // CR-16 part 2 / CR-26 item 8.4: the Owner rows, your own row and rows with your role or
    // higher are locked, with the reason instead of the buttons.
    const locked = !canActOn(entry);
    const lockWhy = isMe ? t.uLockSelf : isOwnerEntry(entry) ? roleLabel("Owner", t) : t.uLockRank;
    const isUpdating = updatingEmail === entry.email;
    const name = formatName(entry);
    const [stColor, stBg] = statusTone[status] || [T.textSecondary, T.bgApp];
    const canRowBlock = !locked && !deleted && (blocked ? canUnblock : canBlock);
    const canRowRole = !locked && !deleted && canAssignRole;
    return {
      key:entry.email,
      who:(
        <div style={{ display:"flex", alignItems:"center", gap:"10px", minWidth:0 }}>
          <span aria-hidden="true" style={{ width:"32px", height:"32px", borderRadius:"999px", background:tint(avatarTone(entry.email), 18), color:avatarTone(entry.email), display:"flex", alignItems:"center", justifyContent:"center", fontSize:"13px", fontWeight:700, flex:"none" }}>{name.trim().charAt(0).toUpperCase()}</span>
          <span style={{ minWidth:0 }}>
            <span dir="auto" style={{ display:"block", fontWeight:600, color:T.textPrimary, overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left" }}>{name} {isMe && <span style={{ fontSize:"12px", fontWeight:600, color:T.textSecondary }}>{t.uYou}</span>}</span>
            <span className="n" style={{ display:"block", fontSize:"12px", color:T.textSecondary, textAlign:isRTL ? "right" : "left", whiteSpace:"normal", overflowWrap:"anywhere" }}>{entry.email}</span>
          </span>
        </div>
      ),
      last:<span className="n" style={{ color:T.textInk2 }}>{entry.lastLogin ? formatDateTimeDisplay(loginMoment(entry.lastLogin)) : t.uNever}</span>,
      role:canRowRole ? (
        <select value={normalizeRole(entry.role)} onChange={(e) => handleRoleChange(entry, e.target.value)} disabled={isUpdating}
          aria-label={fillMessage(t.uRoleOf, { name })} style={selectStyle}>
          {getRoleOptions(entry).map((role) => <option key={role} value={role}>{roleLabel(role, t)}</option>)}
        </select>
      ) : <span style={{ fontWeight:600, color:T.textPrimary }}>{roleLabel(entry.role || "Member", t)}</span>,
      status:(
        <span style={{ display:"inline-flex", alignItems:"center", gap:"6px", fontSize:"12px", fontWeight:600, padding:"3px 10px", borderRadius:"999px", background:stBg, color:stColor, whiteSpace:"nowrap" }}>
          <span style={{ width:"6px", height:"6px", borderRadius:"999px", background:"currentColor" }}/>{userStatusLabel(status, t)}
        </span>
      ),
      actions:locked ? (
        <span data-app-tooltip={lockWhy} style={{ display:"inline-flex", alignItems:"center", gap:"6px", fontSize:"12px", color:T.textSecondary }}><Lock size={14} aria-hidden="true"/>{lockWhy}</span>
      ) : deleted ? (
        canRestore
          ? <button type="button" disabled={isUpdating} onClick={() => setDialog({ kind:"restore", entry, role:"Member" })} style={{ ...smallBtn, border:"none", background:T.primary, color:"#fff", fontWeight:700 }}>{t.restoreUser}</button>
          : <span style={{ color:T.textSecondary }}>—</span>
      ) : (
        <div style={{ display:"flex", gap:"6px", alignItems:"center" }}>
          {canRowBlock && <button type="button" disabled={isUpdating} onClick={() => handleToggleBlock(entry)} style={smallBtn}>{blocked ? t.unblock : t.block}</button>}
          {canDelete && (
            <button type="button" disabled={isUpdating} onClick={() => setDialog({ kind:"delete", entry })} aria-label={fillMessage(t.uDeleteAria, { name })} data-icon-tooltip={fillMessage(t.uDeleteAria, { name })}
              style={{ ...smallBtn, width:"32px", padding:0, color:T.negative, display:"flex", alignItems:"center", justifyContent:"center" }}><Trash2 size={15}/></button>
          )}
          {!canRowBlock && !canDelete && <span style={{ color:T.textSecondary }}>—</span>}
        </div>
      ),
    };
  };
  const rows = paginatedUsers.map(describe);
  const th = { textAlign:"start", padding:"10px 14px", color:T.textSecondary, fontWeight:600, fontSize:"12px", borderBottom:`1px solid ${T.borderStrong}`, whiteSpace:"nowrap" };
  const td = { padding:"10px 14px", borderBottom:`1px solid ${T.border}`, verticalAlign:"middle" };
  const dialogName = dialog ? formatName(dialog.entry) : "";

  return (
    <div dir={isRTL ? "rtl" : "ltr"} style={{ fontFamily:font, color:T.textPrimary, minWidth:0 }}>
      {!isMobileHeader && <h1 style={{ margin:0, fontSize:"24px", fontWeight:700, color:T.textPrimary }}>{t.usersPermissions}</h1>}
      <div style={{ fontSize:"13px", color:T.textSecondary }}>{t.usersPermissionsDesc}</div>

      <div style={{ display:"flex", flexWrap:"wrap", gap:"8px", alignItems:"center", marginTop:"16px", padding:"10px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"12px" }}>
        <label style={{ flex:"0 1 280px", minWidth:0, display:"flex", alignItems:"center", gap:"8px", height:"36px", padding:"0 10px", border:`1px solid ${T.borderStrong}`, borderRadius:"6px", color:T.textSecondary, boxSizing:"border-box" }}>
          <Search size={15} aria-hidden="true"/>
          <input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder={t.searchUsersPlaceholder} aria-label={t.searchUsersPlaceholder}
            style={{ border:"none", outline:"none", flex:1, minWidth:0, fontSize:"13px", background:"transparent", color:T.textPrimary, fontFamily:"inherit" }}/>
        </label>
        <div style={{ display:"flex", gap:"8px", overflowX:"auto", maxWidth:"100%" }}>
          {statusChips.map((chip) => (
            <button key={chip.key} type="button" aria-pressed={statusFilter === chip.key} onClick={() => setStatusFilter(chip.key)} style={chipStyle(statusFilter === chip.key)}>
              {chip.label} <span className="n">{chip.count}</span>
            </button>
          ))}
        </div>
        {/* CR-27 part 3 */}
        <ClearFiltersButton show={Boolean(searchTerm.trim()) || statusFilter !== "all"} onClick={() => { setSearchTerm(""); setStatusFilter("all"); setCurrentPage(1); }}/>
      </div>

      <div style={{ marginTop:"12px", background:T.bgCard, border:`1px solid ${T.border}`, borderRadius:"16px", overflow:"hidden" }}>
        {isMobileView ? (
          <div>
            {rows.map((r) => (
              <div key={r.key} style={{ padding:"12px 14px", borderBottom:`1px solid ${T.border}`, display:"flex", flexDirection:"column", gap:"8px" }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:"8px" }}>{r.who}{r.status}</div>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px", fontSize:"12px", color:T.textSecondary }}>
                  <span>{t.usersLastLogin}: {r.last}</span>
                </div>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px", flexWrap:"wrap" }}>{r.role}{r.actions}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:"13px" }}>
              <thead>
                <tr>
                  <th style={th}>{t.uUser}</th>
                  <th style={th}>{t.usersLastLogin}</th>
                  <th style={th}>{t.usersRole}</th>
                  <th style={th}>{t.usersStatus}</th>
                  <th style={th}>{t.usersActions}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="dash-row">
                    <td style={td}>{r.who}</td>
                    <td style={td}>{r.last}</td>
                    <td style={td}>{r.role}</td>
                    <td style={td}>{r.status}</td>
                    <td style={td}>{r.actions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length === 0 && <div style={{ padding:"28px", textAlign:"center", fontSize:"14px", fontWeight:600, color:T.textPrimary }}>{t.uEmpty}</div>}
        <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"space-between", alignItems:"center", gap:"8px", padding:"10px 14px", fontSize:"12px", color:T.textSecondary }}>
          <span>{fillMessage(t.uShowing, { n: filteredUsers.length, total: users.length })}</span>
          <span style={{ display:"flex", alignItems:"center", gap:"8px" }}>
            <Btn size="sm" variant="secondary" disabled={safePage <= 1} onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}>{t.previous}</Btn>
            <span className="n">{safePage} / {totalPages}</span>
            <Btn size="sm" variant="secondary" disabled={safePage >= totalPages} onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}>{t.next}</Btn>
          </span>
        </div>
      </div>
      <p style={{ margin:"10px 0 0", fontSize:"12px", color:T.textSecondary }}>{t.uRule}</p>

      {dialog?.kind === "delete" && (
        <Modal title={fillMessage(t.uDeleteTitle, { name: dialogName })} onClose={() => setDialog(null)} maxWidth="460px" closeOnEsc>
          <p style={{ margin:"0 0 16px", fontSize:"14px", color:T.textInk2 }}>{t.uDeleteBody}</p>
          <div style={{ display:"flex", gap:"8px", justifyContent:"flex-end" }}>
            <Btn variant="secondary" onClick={() => setDialog(null)}>{t.cancel}</Btn>
            <Btn variant="danger" onClick={confirmDelete}>{t.delete}</Btn>
          </div>
        </Modal>
      )}
      {dialog?.kind === "restore" && (
        <Modal title={fillMessage(t.uRestoreTitle, { name: dialogName })} onClose={() => setDialog(null)} maxWidth="460px" closeOnEsc>
          <p style={{ margin:"0 0 12px", fontSize:"14px", color:T.textInk2 }}>{t.uRestoreBody}</p>
          <label style={{ display:"flex", flexDirection:"column", gap:"4px", fontSize:"12px", fontWeight:600, color:T.textSecondary, marginBottom:"16px" }}>
            {t.uRestoreAs}
            {/* CR-16 part 4: the roles the Owner can give; Owner itself is never offered. */}
            <select value={dialog.role} onChange={(e) => setDialog((prev) => ({ ...prev, role:e.target.value }))} style={{ ...selectStyle, height:"36px" }}>
              {rolePermissions.assignableRoles.filter((role) => role !== "Owner").map((role) => <option key={role} value={role}>{roleLabel(role, t)}</option>)}
            </select>
          </label>
          <div style={{ display:"flex", gap:"8px", justifyContent:"flex-end" }}>
            <Btn variant="secondary" onClick={() => setDialog(null)}>{t.cancel}</Btn>
            <Btn onClick={confirmRestore}>{t.restoreUser}</Btn>
          </div>
        </Modal>
      )}
      {toast && (
        <div role={toast.kind === "error" ? "alert" : "status"} style={{ position:"fixed", bottom:"20px", insetInlineStart:"50%", transform:isRTL ? "translateX(50%)" : "translateX(-50%)", zIndex:400, maxWidth:"min(520px, calc(100vw - 32px))", display:"flex", alignItems:"center", gap:"12px", padding:"10px 14px", borderRadius:"10px", background:toast.kind === "error" ? T.negativeBg : T.textPrimary, color:toast.kind === "error" ? T.negative : T.bgCard, border:toast.kind === "error" ? `1px solid ${T.negative}` : "none", boxShadow:"0 12px 32px rgba(15,23,42,.25)", fontSize:"13px", fontWeight:600 }}>
          <span style={{ flex:1, minWidth:0 }}>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label={t.closeNotice} style={{ background:"none", border:"none", color:"inherit", cursor:"pointer", display:"flex", padding:"2px" }}><X size={14}/></button>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN APP SHELL
// ═══════════════════════════════════════════════════════════════════════════════
function MainApp() {
  const { syncError, t, isRTL, font, currentRole, previewState, cancelBackupPreview, applyBackupPreview, statusMigrationNotice, dismissStatusMigrationNotice, emergencyActive, hideAmounts } = useApp();
  const [sessionNotice, setSessionNotice] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const postLoginTarget = sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
    if (postLoginTarget) return postLoginTarget;
    const path = window.location.pathname;
    if (path === "/planning-unit/dashboard") return "planningDashboard";
    if (path === "/planning-unit/analysis") return "stockAnalysis";
    return localStorage.getItem(TAB_STORAGE_KEY) || "dashboard";
  });
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_STATUS_STORAGE_KEY) !== "collapsed");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [txNavigationFilter, setTxNavigationFilter] = useState(null);
  const [smartBackVisible, setSmartBackVisible] = useState(false);
  const smartBackTabRef = useRef("investments"); // CR-33: the investment window can open over another page
  const [investmentNavigationFilter, setInvestmentNavigationFilter] = useState(null);
  const [planFocusId, setPlanFocusId] = useState("");
  const [showPortfolioBackInInvestments, setShowPortfolioBackInInvestments] = useState(false);
  const mainRef = useRef(null);
  const isMobile = useIsMobile();

  useEffect(() => {
    document.title = RUNTIME_ENV && RUNTIME_ENV !== "production"
      ? `Investaty - ${RUNTIME_ENV}`
      : "Investaty";
  }, []);

  useEffect(() => {
    const postLoginTarget = sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
    if (!postLoginTarget) return;
    setActiveTab(postLoginTarget);
    sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
  }, []);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STATUS_STORAGE_KEY, sidebarOpen ? "expanded" : "collapsed");
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem(TAB_STORAGE_KEY, activeTab);
    // CR-31 item 11: every page keeps the address at "/" (old /planning-unit/... links still open the right page above)
    if (window.location.pathname !== "/") window.history.replaceState({}, "", "/");
  }, [activeTab]);

  useEffect(() => {
    if (localStorage.getItem(SESSION_EXPIRED_NOTICE_KEY) === "1") {
      setSessionNotice(true);
      localStorage.removeItem(SESSION_EXPIRED_NOTICE_KEY);
      const timer = setTimeout(() => setSessionNotice(false), 4500);
      return () => clearTimeout(timer);
    }
  }, []);

  const canManageUsers = roleCanManageUsers(currentRole);

  useEffect(() => {
    if (!canManageUsers && activeTab === "users") setActiveTab("dashboard");
  }, [canManageUsers, activeTab]);

  useEffect(() => {
    if (activeTab !== "investments") {
      setInvestmentNavigationFilter(null);
      setShowPortfolioBackInInvestments(false);
      sessionStorage.removeItem("investments_from_portfolio_link_v1");
    }
    if (activeTab !== "transactions") {
      setTxNavigationFilter(null);
      setSmartBackVisible(false);
    }
  }, [activeTab]);

  const goToInvestmentsForPortfolio = (portfolio, options = {}) => {
    setInvestmentNavigationFilter({ portfolioId: portfolio.id, status: options.status || "", fromPortfolioLink:true, stamp: Date.now() });
    sessionStorage.setItem("investments_from_portfolio_link_v1", "1");
    setShowPortfolioBackInInvestments(true);
    setActiveTab("investments");
  };

  // Opens Transactions from a link, with a "Back" button to the same place in that page.
  const openTransactionsWithBack = (filter, backTab) => {
    localStorage.setItem("investments_scroll_top", String(mainRef.current?.scrollTop || 0));
    smartBackTabRef.current = backTab;
    setTxNavigationFilter(filter);
    setSmartBackVisible(true);
    setActiveTab("transactions");
    // The link can be low in its page: start at the top, where the button is.
    requestAnimationFrame(() => { if (mainRef.current) mainRef.current.scrollTop = 0; });
  };

  const goToTransactionsForInvestment = (inv) => {
    openTransactionsWithBack({ investmentId: inv.id, portfolioId: inv.portfolioId, stamp: Date.now() }, activeTab === "transactions" ? "investments" : activeTab);
  };

  const goToTransactionsFromDashboardCashFlow = (filter) => {
    openTransactionsWithBack({
      investmentId: filter?.investmentId || "",
      investmentName: filter?.investmentName || "",
      portfolioId: filter?.portfolioId || "",
      // CR-26 item 3.3: "All scheduled transactions (N)" opens exactly those N rows, by time left.
      ...(Array.isArray(filter?.ids) ? { ids: filter.ids } : {}),
      ...(filter?.sortBy ? { sortBy: filter.sortBy, sortDirection: filter.sortDirection } : {}),
      stamp: Date.now(),
    }, "dashboard"); // CR-34
  };

  const handleSmartBack = () => {
    setActiveTab(smartBackTabRef.current);
    const saved = Number(localStorage.getItem("investments_scroll_top") || "0");
    requestAnimationFrame(() => {
      if (mainRef.current) mainRef.current.scrollTop = saved;
    });
    setSmartBackVisible(false);
  };

  const handlePortfolioBackFromInvestments = () => {
    setActiveTab("portfolios");
    setShowPortfolioBackInInvestments(false);
    sessionStorage.removeItem("investments_from_portfolio_link_v1");
  };

  const tabs = {
    dashboard:    <Dashboard onNavigateTransactionsByStatus={(filter) => openTransactionsWithBack(filter, "dashboard")} onNavigateTransactionsByInvestment={goToTransactionsFromDashboardCashFlow} onOpenPortfolios={() => setActiveTab("portfolios")} onViewPortfolioInvestments={goToInvestmentsForPortfolio} />,
    planningDashboard: <PlanningUnitDashboard onOpenPlan={(id) => { setPlanFocusId(id || ""); setActiveTab("stockAnalysis"); }} />,
    portfolios:   <PortfoliosTab onViewInvestments={goToInvestmentsForPortfolio} onOpenTradingPlans={() => setActiveTab("stockAnalysis")} />,
    investments:  <InvestmentsTab onViewTransactions={goToTransactionsForInvestment} navigationFilter={investmentNavigationFilter} showPortfolioBack={showPortfolioBackInInvestments || sessionStorage.getItem("investments_from_portfolio_link_v1") === "1"} onPortfolioBack={handlePortfolioBackFromInvestments} />,
    transactions: <TransactionsTab showSmartBack={smartBackVisible} onSmartBack={handleSmartBack} navigationFilter={txNavigationFilter} />,
    stockAnalysis: <StockAnalysisTab focusId={planFocusId} onFocusDone={() => setPlanFocusId("")} />,
    statistics:   <StatisticsTab />,
    users:        canManageUsers ? (emergencyActive ? <EmergencyUsersPanel /> : <UserManagementTab />) : <Dashboard />,
    settings:     <SettingsTab />,
  };

  const desktopSidebarWidth = sidebarOpen ? 220 : 72;

  return (
    <MoneyMaskContext.Provider value={hideAmounts}>
    <WindowHost onViewTransactions={goToTransactionsForInvestment}>
    <div style={{
      display:"flex",
      flexDirection:isRTL?"row-reverse":"row",
      height:"100vh",
      background:T.bgApp,
      fontFamily:font,
      overflow:"hidden",
      border: previewState.active ? "4px solid #f97316" : "none",
      boxSizing:"border-box",
    }} dir={isRTL?"rtl":"ltr"}>
      <GlobalTooltipHost/>
      {previewState.active && (
        <div style={{
          position:"fixed",
          top:"10px",
          left:"50%",
          transform:"translateX(-50%)",
          zIndex:20000,
          display:"flex",
          alignItems:"center",
          gap:"8px",
          background:"rgba(15,23,42,0.95)",
          border:"1px solid rgba(249,115,22,0.7)",
          borderRadius:"999px",
          padding:"8px 12px",
          boxShadow:"0 10px 30px rgba(15,23,42,0.35)",
        }}>
          <span style={{ fontSize:"0.76rem", color:"#fed7aa", fontWeight:700, letterSpacing:"0.03em" }}>
            {t.backupPreviewBanner}: {previewState.backup?.name || t.backupPreviewActive}
          </span>
          <Btn size="sm" onClick={applyBackupPreview}>{t.backupPreviewApply}</Btn>
          <Btn size="sm" variant="secondary" onClick={cancelBackupPreview}>{t.backupPreviewCancel}</Btn>
        </div>
      )}
      <style>{`
        @keyframes modalIn { from{opacity:0;transform:scale(0.96)} to{opacity:1;transform:scale(1)} }
        @keyframes fadeUp { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:translateY(0)} }
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: var(--line-strong); border-radius: 10px; }
        html, body, #root { height: 100%; }
        body { margin: 0; overflow: hidden; }
        @media (max-width: 1100px) {
          .invest-exp-grid { grid-template-columns: repeat(2,minmax(0,1fr)) !important; }
        }
        @media (max-width: 760px) {
          .invest-exp-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>

      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} isOpen={sidebarOpen} setIsOpen={setSidebarOpen} isMobile={isMobile} mobileOpen={mobileSidebarOpen} setMobileOpen={setMobileSidebarOpen} />

      <main ref={mainRef} style={{
        flex:1,
        overflowY:"auto",
        height:"100vh",
        marginLeft:isMobile?0:(isRTL?0:`${desktopSidebarWidth}px`),
        marginRight:isMobile?0:(isRTL?`${desktopSidebarWidth}px`:0),
        padding:isMobile?"16px":"32px 36px",
        maxWidth:"100%",
        display:"flex",
        flexDirection:"column"
      }}>
        {emergencyActive && (
          <div role="status" style={{ position:"sticky",top:0,zIndex:50,marginBottom:"16px",padding:"10px 16px",background:"#fef3c7",border:"1px solid color-mix(in srgb, var(--warn) 60%, transparent)",borderRadius:"8px",color:"#92400e",fontSize:"0.8rem",fontWeight:600,display:"flex",alignItems:"center",gap:"8px" }}>
            <AlertCircle size={15} style={{ flexShrink:0 }}/>{t.emergencyBanner}
          </div>
        )}
        {isMobile && (
          <MobileHeader title={({ dashboard:t.dashboard, portfolios:t.portfolios, investments:t.investments, transactions:t.transactions, planningDashboard:t.planningUnit, stockAnalysis:t.stockAnalysis, statistics:t.statistics, users:t.usersPermissions, settings:t.settings })[activeTab] || "Investaty"} onOpenMenu={() => setMobileSidebarOpen(true)}/>
        )}
        {activeTab === "transactions" && smartBackVisible && (
          <div style={{ marginBottom:"12px" }}>
            <button onClick={handleSmartBack} style={{ background:"none",border:`1px solid ${T.border}`,borderRadius:"8px",cursor:"pointer",padding:"6px",display:"inline-flex",alignItems:"center",gap:"4px",color:T.textSecondary }}><Undo2 size={15}/><span style={{ fontSize:"0.78rem",fontWeight:600 }}>{t.returnLabel}</span></button>
          </div>
        )}
        {sessionNotice && (
          <div style={{ marginBottom:"16px",padding:"10px 16px",background:"color-mix(in srgb, var(--warn) 12%, transparent)",border:"1px solid color-mix(in srgb, var(--warn) 35%, transparent)",borderRadius:"8px",color:T.warning,fontSize:"0.8rem",display:"flex",alignItems:"center",gap:"8px" }}>
            <AlertCircle size={14}/>{t.sessionExpiredSecurity}
          </div>
        )}
        {syncError && (
          <div style={{ marginBottom:"16px",padding:"10px 16px",background:"color-mix(in srgb, var(--neg) 8%, transparent)",border:"1px solid color-mix(in srgb, var(--neg) 20%, transparent)",borderRadius:"8px",color:T.negative,fontSize:"0.8rem",display:"flex",alignItems:"center",gap:"8px" }}>
            <AlertCircle size={14}/>{translateSyncError(syncError, t)}
          </div>
        )}
        {statusMigrationNotice && (
          <div role="status" style={{ marginBottom:"16px",padding:"12px 16px",background:"color-mix(in srgb, var(--info) 8%, transparent)",border:"1px solid color-mix(in srgb, var(--info) 30%, transparent)",borderRadius:"8px",color:T.textPrimary,fontSize:"0.8rem",display:"flex",alignItems:"flex-start",gap:"10px" }}>
            <AlertCircle size={15} style={{ color:T.info,flexShrink:0,marginTop:"2px" }}/>
            <div style={{ flex:1 }}>
              <div style={{ fontWeight:700,marginBottom:"4px" }}>{t.statusMigrationTitle}</div>
              <div style={{ color:T.textSecondary,marginBottom:"6px" }}>{t.statusMigrationIntro}</div>
              <ul style={{ margin:0,paddingInlineStart:"18px",color:T.textSecondary }}>
                {[
                  [statusMigrationNotice.noStatusToCollected, t.statusMigrationToCollected],
                  [statusMigrationNotice.noStatusToDeposited, t.statusMigrationToDeposited],
                  [statusMigrationNotice.noStatusToScheduled, t.statusMigrationToScheduled],
                ].filter(([count]) => count > 0).map(([count, label]) => (
                  <li key={label}>{fillMessage(label, { count })}</li>
                ))}
              </ul>
            </div>
            <button type="button" onClick={dismissStatusMigrationNotice} aria-label={t.close || "Close"} style={{ background:"none",border:"none",cursor:"pointer",color:T.textMuted,padding:"2px",display:"inline-flex" }}><X size={15}/></button>
          </div>
        )}
        <div style={{ flex:1 }}>{tabs[activeTab]}</div>
        <BrandingFooter text={t.footerBranding} />
      </main>
    </div>
    </WindowHost>
    </MoneyMaskContext.Provider>
  );
}

// CR-25: a one-line name cut with "…" at its own end (dir="auto", so an English name in
// the Arabic UI is cut at its end too). The full name shows in the app tooltip only while
// the name is cut.
function TruncatedName({ text, style, isRTL }) {
  const ref = useRef(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => setCut(el.scrollWidth > el.clientWidth + 1);
    check();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span ref={ref} dir="auto" data-app-tooltip={cut ? text : undefined}
      style={{ display:"block", minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", textAlign:isRTL ? "right" : "left", ...style }}>
      {text}
    </span>
  );
}

// CR-33: a name on two lines at most, then cut with "…" and the full name in the app tooltip.
// The cut is measured here: the browser's own line clamp hides the "…" of an English name
// that is aligned to the right.
const TWO_LINES = 2 * 1.5; // lines x line height, in font sizes
function TwoLineName({ text, style, isRTL }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let live = true;
    const check = () => {
      if (!live || !el.getClientRects().length) return;
      const limit = parseFloat(getComputedStyle(el).fontSize) * TWO_LINES + 1;
      const probe = el.cloneNode(false);
      probe.removeAttribute("data-app-tooltip");
      Object.assign(probe.style, { position:"absolute", visibility:"hidden", maxHeight:"none" });
      el.parentElement.appendChild(probe);
      const fits = (value) => { probe.textContent = value; return probe.offsetHeight <= limit; };
      let next = text;
      if (!fits(text)) {
        const letters = Array.from(String(text));
        let low = 0, high = letters.length;
        const short = (n) => `${letters.slice(0, n).join("").trimEnd()}…`;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (fits(short(middle))) low = middle; else high = middle - 1;
        }
        next = short(low);
      }
      probe.remove();
      setShown(next);
    };
    check();
    document.fonts?.ready?.then(check);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    return () => { live = false; observer?.disconnect(); };
  }, [text, style?.maxWidth]);
  return (
    <span ref={ref} dir="auto" data-app-tooltip={shown !== text ? text : undefined}
      style={{ display:"block", width:"max-content", maxHeight:`${TWO_LINES}em`, lineHeight:1.5, overflow:"hidden", overflowWrap:"anywhere", textAlign:isRTL ? "right" : "left", ...style }}>
      {shown}
    </span>
  );
}

function GlobalTooltipHost() {
  // CR-31 (item 10.2): no React state here. Every mouse move used to set state; now the box
  // is shown, filled and moved directly (once per animation frame), so it appears at once
  // and follows the mouse without lag, and stays inside the window.
  const boxRef = useRef(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const offsetX = 12;
    const offsetY = 18;
    let current = null;
    let pointer = { x:0, y:0 };
    let anchor = null; // set for a keyboard focus: the box sits under the element
    let frame = 0;
    // CR-32: a button that opens a menu loses its tooltip once the menu is open, so it never
    // covers the menu. It comes back only after the mouse has left the button.
    let muted = null;
    const menuIsOpen = (el) => el.matches('[aria-haspopup="menu"][aria-expanded="true"]');

    const resolveTooltipText = (el) => (el ? (el.getAttribute("data-app-tooltip") || el.getAttribute("data-icon-tooltip") || "") : "");
    const findTarget = (node) => node?.closest?.("[data-app-tooltip], [data-icon-tooltip]");

    const place = () => {
      frame = 0;
      if (!current) return;
      const w = box.offsetWidth, h = box.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight;
      let x, y;
      if (anchor) { x = anchor.x; y = anchor.y; }
      else {
        x = pointer.x + offsetX; y = pointer.y + offsetY;
        if (x + w > vw - 8) x = pointer.x - offsetX - w;
        if (y + h > vh - 8) y = pointer.y - offsetY / 2 - h;
      }
      x = Math.max(8, Math.min(x, vw - w - 8));
      y = Math.max(8, Math.min(y, vh - h - 8));
      box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    const hide = () => {
      current = null; anchor = null;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      box.style.display = "none";
    };
    const showFor = (target) => {
      if (menuIsOpen(target)) muted = target;
      if (muted === target) { hide(); return; }
      const text = resolveTooltipText(target);
      if (!text) { hide(); return; }
      current = target;
      if (box.dataset.text !== text) {
        box.dataset.text = text;
        // A tooltip of several lines (Statistics months) has its first line in bold.
        const [first, ...rest] = text.split("\n");
        box.textContent = "";
        if (rest.length) {
          const head = document.createElement("b");
          head.textContent = first;
          box.append(head, `\n${rest.join("\n")}`);
        } else box.textContent = text;
      }
      box.style.display = "block";
      place();
    };

    const over = (event) => {
      const target = findTarget(event.target);
      pointer = { x:event.clientX, y:event.clientY }; anchor = null;
      if (target !== muted) muted = null;
      if (!target) { if (current) hide(); return; }
      if (target !== current || box.style.display === "none") showFor(target);
    };
    const move = (event) => {
      if (!current) return;
      pointer = { x:event.clientX, y:event.clientY }; anchor = null;
      if (!current.contains(event.target)) { over(event); return; }
      schedule();
    };
    // A click can change the text (an on/off button): read it again.
    const click = () => { if (current) requestAnimationFrame(() => { if (current && current.isConnected) showFor(current); }); };
    // CR-26: a focused element with data-app-tooltip shows its tooltip under it (keyboard users).
    const focusIn = (event) => {
      const target = event.target?.closest?.("[data-app-tooltip]");
      if (!target) return;
      const rect = target.getBoundingClientRect();
      anchor = { x:rect.left, y:rect.bottom + 6 };
      showFor(target);
    };

    window.addEventListener("mouseover", over, true);
    window.addEventListener("mousemove", move, true);
    window.addEventListener("click", click, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("focusin", focusIn, true);
    window.addEventListener("focusout", hide, true);
    const escape = (event) => { if (event.key === "Escape" && current) hide(); };
    window.addEventListener("keydown", escape, true);
    document.documentElement.addEventListener("mouseleave", hide);
    return () => {
      window.removeEventListener("keydown", escape, true);
      document.documentElement.removeEventListener("mouseleave", hide);
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("mouseover", over, true);
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("focusin", focusIn, true);
      window.removeEventListener("focusout", hide, true);
    };
  }, []);

  return (
    <div ref={boxRef} role="tooltip" style={{
      display:"none",
      position:"fixed",
      left:0,
      top:0,
      zIndex:99999,
      maxWidth:"320px",
      background:"rgba(15,23,42,0.96)",
      color:"#f8fafc",
      border:"1px solid color-mix(in srgb, var(--muted) 35%, transparent)",
      borderRadius:"8px",
      padding:"6px 8px",
      fontSize:"0.72rem",
      lineHeight:1.25,
      boxShadow:"0 8px 28px rgba(2,6,23,0.38)",
      pointerEvents:"none",
      whiteSpace:"pre-line",
      wordBreak:"break-word",
      willChange:"transform",
    }}/>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// ROOT
// ═══════════════════════════════════════════════════════════════════════════════
export default function App() {
  return (
    <AppProvider>
      <AppContent/>
    </AppProvider>
  );
}

// CR-24: shown to the allowed account only, when Supabase is down at sign-in.
// Steps: "offer" → "confirm" → enable. The email-code step (a later phase) goes between
// "confirm" and enabling: add a "code" step here that calls enableEmergencyMode() once the
// code is right. Nothing else changes for that.
function EmergencyPage() {
  const { user, signOut, enableEmergencyMode, retryGatekeeper, t, isRTL, font, lang, setLang } = useApp();
  const [step, setStep] = useState("offer");
  const card = { position:"relative",zIndex:1,maxWidth:"460px",width:"100%",padding:"28px",borderRadius:"16px",background:"rgba(15,23,42,0.85)",border:"1px solid rgba(245,158,11,0.45)",boxShadow:"0 20px 50px rgba(0,0,0,0.35)",color:"#f8fafc" };
  const darkBtn = { padding:"11px 18px",borderRadius:"10px",border:"1px solid rgba(255,255,255,0.18)",background:"rgba(255,255,255,0.08)",color:"#fff",cursor:"pointer",fontSize:"0.88rem",fontFamily:font };
  const mainBtn = { ...darkBtn, border:"none", background:"#f59e0b", color:"#1f2937", fontWeight:700 };
  return (
    <div dir={isRTL?"rtl":"ltr"} style={{ minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",background:`linear-gradient(135deg, ${T.bgSidebar} 0%, #1e293b 50%, ${T.bgSidebar} 100%)`,fontFamily:font,padding:"20px",position:"relative" }}>
      <div style={{ position:"absolute",top:"20px",right:"20px",display:"flex",gap:"8px" }}>
        {["en","ar"].map(l => (
          <button key={l} onClick={()=>setLang(l)} style={{ padding:"6px 14px",borderRadius:"8px",cursor:"pointer",fontSize:"0.8rem",fontWeight:500,border:"none",background: lang===l ? T.emerald : "rgba(255,255,255,0.1)",color: lang===l ? "#fff" : "rgba(255,255,255,0.6)" }}>{l==="en"?"EN":<span lang="ar" style={{ fontFamily:T.fontAr }}>ع</span>}</button>
        ))}
      </div>
      <div style={card} role="alertdialog" aria-labelledby="emergency-title">
        <div style={{ display:"flex",alignItems:"center",gap:"10px",marginBottom:"12px",color:"#fbbf24" }}>
          <AlertCircle size={22}/>
          <h1 id="emergency-title" style={{ margin:0,fontSize:"1.2rem",fontWeight:700 }}>
            {step === "confirm" ? t.emergencyConfirmTitle : t.emergencyTitle}
          </h1>
        </div>
        <p style={{ margin:"0 0 18px",fontSize:"0.86rem",lineHeight:1.7,color:"rgba(255,255,255,0.8)" }}>
          {step === "confirm" ? t.emergencyConfirmBody : t.emergencyBody}
        </p>
        {step === "confirm" ? (
          <div style={{ display:"flex",gap:"10px",flexWrap:"wrap" }}>
            <button style={mainBtn} onClick={() => enableEmergencyMode()}>{t.emergencyConfirm}</button>
            <button style={darkBtn} onClick={() => setStep("offer")}>{t.emergencyBack}</button>
          </div>
        ) : (
          <div style={{ display:"flex",gap:"10px",flexWrap:"wrap" }}>
            <button style={mainBtn} onClick={() => setStep("confirm")}>{t.emergencyEnable}</button>
            <button style={darkBtn} onClick={retryGatekeeper}>{t.emergencyRetry}</button>
            <button style={{ ...darkBtn, color:"rgba(255,140,140,0.95)", borderColor:"rgba(239,68,68,0.35)" }} onClick={() => signOut("user clicked Sign out on the emergency page")}>{t.signOut}</button>
          </div>
        )}
        {user?.email && (
          <div style={{ marginTop:"16px",fontSize:"0.74rem",color:"rgba(255,255,255,0.45)" }}>
            {String(t.emergencySignedInAs || "").split("{email}").join(user.email)}
          </div>
        )}
      </div>
    </div>
  );
}

function AppContent() {
  const { user, token, dbLoading, db, t, usersConfigReady, userSyncDone, syncError, emergencyOffer, returningFromGoogle } = useApp();
  const [screen, setScreen] = useState("loading");
  // CR-26 item 12: the app opens when the loading screen has counted to 100.
  const [loaderDone, setLoaderDone] = useState(false);
  // CR-03: if loading the data failed (e.g. the safety backup before the migration), say why
  // instead of spinning forever.
  const loadFailedMessage = !dbLoading && !db && userSyncDone ? translateSyncError(syncError, t) : null;

  useEffect(() => {
    if (!user?.id || !token) {
      // CR-28 item 7: back from Google, the loading screen shows while the sign-in finishes.
      setScreen(returningFromGoogle ? "loading" : "login");
      return;
    }
    if (emergencyOffer) {
      setScreen("emergency");
      return;
    }
    if (!usersConfigReady || !userSyncDone || dbLoading || !db) {
      setLoaderDone(false);
      setScreen("loading");
      return;
    }
    setScreen(loaderDone ? "main" : "loading");
  }, [user?.id, token, usersConfigReady, userSyncDone, dbLoading, db, emergencyOffer, loaderDone, returningFromGoogle]);

  if (screen === "login") return <LoginPage/>;
  if (screen === "emergency") return <EmergencyPage/>;
  if (screen === "main") return <MainApp/>;
  return <LoadingScreen message={loadFailedMessage} failed={Boolean(loadFailedMessage)} onFinished={() => setLoaderDone(true)}/>;
}
