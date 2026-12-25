// CR-32: the user's calendar type and date format.
// Dates are always STORED as Gregorian "YYYY-MM-DD". Everything here is only for showing a
// date and for reading a date the user typed, so changing the choice never changes the data.

export const CALENDAR_TYPES = ["gregorian", "hijri"];
export const DATE_FORMATS = ["dayFirst", "yearFirst", "monthFirst", "long", "short"];
export const DEFAULT_CALENDAR = "gregorian";
export const DEFAULT_DATE_FORMAT = "dayFirst";

const MONTHS = {
  gregorian: {
    en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  },
  hijri: {
    en: ["Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Akhirah", "Rajab", "Shaban", "Ramadan", "Shawwal", "Dhu al-Qadah", "Dhu al-Hijjah"],
    short: ["Muh", "Saf", "Rab I", "Rab II", "Jum I", "Jum II", "Raj", "Sha", "Ram", "Shaw", "Dhu Q", "Dhu H"],
    ar: ["محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة", "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"],
  },
};

// ── Umm al-Qura ───────────────────────────────────────────────────────────────────
// Years 1300–1600 (1882-11-12 to 2174-11-25), three hex digits a year: bit 0 is Muharram,
// a set bit is a 30-day month. The table is in the app, so every browser shows the same day.
const HIJRI_FIRST_YEAR = 1300;
const HIJRI_LAST_YEAR = 1600;
const HIJRI_MONTH_BITS =
  "5552ab9372b657636cb55aaa95649e95d2ba5b53aab4ba9652e2ad56db5a752f25e8ad16a56ab56b4da9b92b25" +
  "64ba9b35a6d95d4da5d4aa955369752f46e96d46a953525d4bd9ba3b4b69b2aa554ada5d2da6d9eaae94d2ac56" +
  "4aea6d56ad55d4aa9352ba5b53a6b5ea9d52d29a554ad56daea6e4ed1da2aaa95a2da5b9bb27646c95552ab4db" +
  "aba5b4da9d52aa592d26d8ed2daad5aa5a4b4979372b6975d69d52c9592b25b4db9d55d2da5d4aa9554daad3aa" +
  "bd2bc4b89a9552d5adb6a6d4dc9d92aa69562ae56d36ab55aaa94d49d95d2ba5b55aad55a9a92e26e55dada6d4" +
  "6a5b27a4d4ad56db5a754f49e92d26a563566b5baab92b2568ba9b55aada5b4da9b52a9a536276575af26d46a9" +
  "5552ad4bd9ba574b69b52a9552da5d4daad96b2e95e2ac9692eaad56ad65d4ad1562bc5b53a6b5db2d64d29a55" +
  "4ad96daea6e8ed1da4d4aa6a2da5b9b72b686d16554ab95b2ba5b5da9d52ca694e46e95d4daad5aaaa4d49b937" +
  "4b6975d6ad52aa594b2ab55bad95d2dc5d92b25555ab55b4ba97a2745593aab4d69d65d2ba5b4aa954ad15d2dd" +
  "9da5b45a952d25b8b717656db6aacaa9652b15b2bb5b6daab94d46a8d52da9d55a755749f13e4aa965566b5baa" +
  "b94";

const DAY_MS = 86400000;
const toDayNumber = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
const HIJRI_START = toDayNumber(1882, 11, 12);
// The day number each Hijri month starts on; the last item is the day after the table ends.
const HIJRI_MONTH_STARTS = (() => {
  const starts = [HIJRI_START];
  for (let y = 0; y <= HIJRI_LAST_YEAR - HIJRI_FIRST_YEAR; y += 1) {
    const bits = parseInt(HIJRI_MONTH_BITS.slice(y * 3, y * 3 + 3), 16);
    for (let m = 0; m < 12; m += 1) starts.push(starts[starts.length - 1] + (bits & (1 << m) ? 30 : 29));
  }
  return starts;
})();

const pad = (n, len = 2) => String(n).padStart(len, "0");
const isoOf = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const isoFromDayNumber = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

// "YYYY-MM-DD" (or a longer ISO text) → { y, m, d }, null when it is not a real day.
export function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return m >= 1 && m <= 12 && d >= 1 && d <= gregorianMonthLength(y, m) ? { y, m, d } : null;
}
// Day 0 of the next month; setUTCFullYear keeps years below 100 as they are.
function gregorianMonthLength(y, m) {
  const x = new Date(0);
  x.setUTCFullYear(y, m, 0);
  return x.getUTCDate();
}

// Gregorian ISO → Hijri { y, m, d }, null outside the table.
export function isoToHijri(value) {
  const g = parseIsoDate(value);
  if (!g) return null;
  const day = toDayNumber(g.y, g.m, g.d);
  const last = HIJRI_MONTH_STARTS.length - 1;
  if (g.y < 100 || day < HIJRI_START || day >= HIJRI_MONTH_STARTS[last]) return null;
  let lo = 0;
  let hi = last - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (HIJRI_MONTH_STARTS[mid] <= day) lo = mid; else hi = mid - 1;
  }
  return { y:HIJRI_FIRST_YEAR + Math.floor(lo / 12), m:(lo % 12) + 1, d:day - HIJRI_MONTH_STARTS[lo] + 1 };
}
// The days in a month; 0 for a month outside the calendar.
export function monthLength(calendar, y, m) {
  if (!(m >= 1 && m <= 12)) return 0;
  if (calendar !== "hijri") return gregorianMonthLength(y, m);
  if (!(y >= HIJRI_FIRST_YEAR && y <= HIJRI_LAST_YEAR)) return 0;
  const i = (y - HIJRI_FIRST_YEAR) * 12 + m - 1;
  return HIJRI_MONTH_STARTS[i + 1] - HIJRI_MONTH_STARTS[i];
}
// { y, m, d } of a calendar → Gregorian ISO, null when that day does not exist.
export function partsToIso(calendar, { y, m, d }) {
  if (![y, m, d].every(Number.isInteger) || d < 1 || d > monthLength(calendar, y, m)) return null;
  if (calendar !== "hijri") return isoOf(y, m, d);
  return isoFromDayNumber(HIJRI_MONTH_STARTS[(y - HIJRI_FIRST_YEAR) * 12 + m - 1] + d - 1);
}

// ── The choice ────────────────────────────────────────────────────────────────────
// Missing or unknown values (old data, old backups) use the default. Arabic has no short
// month names, so "short" reads as "long" there and comes back in English.
export const normalizeDatePrefs = ({ calendar, format, lang } = {}) => {
  const f = DATE_FORMATS.includes(format) ? format : DEFAULT_DATE_FORMAT;
  return {
    calendar:CALENDAR_TYPES.includes(calendar) ? calendar : DEFAULT_CALENDAR,
    format:lang === "ar" && f === "short" ? "long" : f,
    lang:lang === "ar" ? "ar" : "en",
  };
};
export const dateFormatsFor = (lang) => (lang === "ar" ? DATE_FORMATS.filter((f) => f !== "short") : DATE_FORMATS);

// The choice every shown date follows. The app sets it while it renders, before its pages.
let current = normalizeDatePrefs();
export const setDatePrefs = (prefs) => { current = normalizeDatePrefs(prefs); };
export const getDatePrefs = () => current;

// ── Showing ───────────────────────────────────────────────────────────────────────
// A date keeps its own direction inside any sentence (Unicode isolates): numbers and English
// month names run left to right, Arabic month names right to left.
// It also stays on one line (CR-32 item 15): its spaces and the hyphen of "al-" never break.
const oneLine = (text) => text.replace(/ /g, "\u00A0").replace(/-/g, "-\u2060");
const isolate = (text, rtl) => `${rtl ? "\u2067" : "\u2066"}${text}\u2069`;

export const monthName = (calendar, m, lang, short = false) => MONTHS[calendar === "hijri" ? "hijri" : "gregorian"][lang === "ar" ? "ar" : short ? "short" : "en"][m - 1];

// The bare text, for a field the user types in. "" when the value is not a real day.
export function dateText(value, prefs = current) {
  const p = normalizeDatePrefs(prefs);
  const hijri = p.calendar === "hijri" ? isoToHijri(value) : null;
  const x = hijri || parseIsoDate(value);
  if (!x) return "";
  const y = pad(x.y, 4);
  if (p.format === "yearFirst") return `${y}-${pad(x.m)}-${pad(x.d)}`;
  if (p.format === "monthFirst") return `${pad(x.m)}/${pad(x.d)}/${y}`;
  if (p.format === "dayFirst") return `${pad(x.d)}/${pad(x.m)}/${y}`;
  return `${x.d} ${monthName(hijri ? "hijri" : "gregorian", x.m, p.lang, p.format === "short")} ${y}`;
}
const isRtlDate = (p) => p.lang === "ar" && p.format === "long";

// A stored date in the chosen format; a text that is not a date is shown as it is.
export function formatDate(value, prefs = current) {
  if (!value) return "";
  const p = normalizeDatePrefs(prefs);
  const text = dateText(value, p);
  return text ? isolate(oneLine(text), isRtlDate(p)) : String(value);
}
// A date and "HH:mm", as "25/12/2026 15:41".
export function formatDateWithTime(value, time, prefs = current) {
  const p = normalizeDatePrefs(prefs);
  const text = dateText(value, p);
  return text ? isolate(`${oneLine(text)} ${time}`, isRtlDate(p)) : `${value} ${time}`;
}

// ── Reading a typed date ──────────────────────────────────────────────────────────
const latinDigits = (s) => s
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
  .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
// A shown date can be copied into a field: drop its direction and one-line marks.
const typedText = (text) => latinDigits(String(text ?? "")).replace(/[\u200E\u200F\u2060\u2066-\u2069]/g, "").replace(/\u00A0/g, " ").trim();
const nameKey = (s) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[^a-z\u0621-\u064A]/g, "").replace(/^ذي/, "ذو"); // "ذي الحجة" is accepted too
const findMonth = (calendar, name) => {
  const key = nameKey(name);
  if (!key) return 0;
  const lists = MONTHS[calendar];
  for (const list of [lists.en, lists.short, lists.ar]) {
    const i = list.findIndex((x) => nameKey(x) === key);
    if (i >= 0) return i + 1;
  }
  return 0;
};

// The days a date can be typed or picked in. It catches a date typed in the other calendar:
// 26/12/1447 read as Gregorian, or 12/06/2026 read as Hijri. Stored dates are not touched.
export const FIRST_DAY = "1900-01-01";
export const LAST_DAY = "2100-12-31";

// What the user typed, read in the chosen calendar and format → Gregorian ISO, or null.
// A four-digit first number is always the year. A month name (full or short, either
// language) works in every format, and the name formats also take numbers, day first.
export function parseTypedDate(text, prefs = current) {
  const p = normalizeDatePrefs(prefs);
  const s = typedText(text);
  if (!s) return null;
  const read = () => {
    const num = /^(\d{1,4})\s*[\/\-.\s]\s*(\d{1,2})\s*[\/\-.\s]\s*(\d{1,4})$/.exec(s);
    if (num) {
      const [a, b, c] = [num[1], num[2], num[3]];
      if (a.length === 4 && c.length <= 2) return { y:+a, m:+b, d:+c };
      if (c.length !== 4 || a.length > 2) return null;
      return p.format === "monthFirst" ? { y:+c, m:+a, d:+b } : { y:+c, m:+b, d:+a };
    }
    const dayName = /^(\d{1,2})[\s\-\/.]*(\D+?)[\s\-\/.,،]*(\d{4})$/.exec(s); // 12 June 2026
    const nameDay = /^(\D+?)\s*(\d{1,2})[\s,،]+(\d{4})$/.exec(s); // June 12, 2026
    if (dayName) return { d:+dayName[1], m:findMonth(p.calendar, dayName[2]), y:+dayName[3] };
    if (nameDay) return { d:+nameDay[2], m:findMonth(p.calendar, nameDay[1]), y:+nameDay[3] };
    return null;
  };
  const parts = read();
  const iso = parts && partsToIso(p.calendar, parts);
  return iso && iso >= FIRST_DAY && iso <= LAST_DAY ? iso : null;
}

// ── A date with a time ("YYYY-MM-DDTHH:mm"), for the price history ─────────────────
export const dateTimeText = (value, prefs = current) => {
  const text = dateText(value, prefs);
  return text ? `${text} ${String(value).slice(11, 16) || "00:00"}` : "";
};
// "12/06/2026 15:41" → "2026-06-12T15:41", null when the date or the time is missing or wrong.
export function parseTypedDateTime(text, prefs = current) {
  const match = /^(.*\S)\s+(\d{1,2}):(\d{2})$/.exec(typedText(text));
  if (!match || +match[2] > 23 || +match[3] > 59) return null;
  const iso = parseTypedDate(match[1], prefs);
  return iso ? `${iso}T${pad(+match[2])}:${match[3]}` : null;
}

// ── What a field asks for ─────────────────────────────────────────────────────────
const EXAMPLE_DAY = "2026-06-12";
export const dateExample = (withTime = false, prefs = current) => (withTime ? dateTimeText(`${EXAMPLE_DAY}T15:41`, prefs) : dateText(EXAMPLE_DAY, prefs));
export function datePlaceholder(withTime = false, prefs = current) {
  const p = normalizeDatePrefs(prefs);
  const shape = {
    ar:{ dayFirst:"يوم / شهر / سنة", yearFirst:"سنة - شهر - يوم", monthFirst:"شهر / يوم / سنة" },
    en:{ dayFirst:"DD/MM/YYYY", yearFirst:"YYYY-MM-DD", monthFirst:"MM/DD/YYYY" },
  }[p.lang][p.format];
  return `${shape || dateText(EXAMPLE_DAY, p)}${withTime ? (p.lang === "ar" ? " ساعة:دقيقة" : " HH:MM") : ""}`;
}

// ── The calendar's pages ──────────────────────────────────────────────────────────
export const CALENDAR_YEARS = { gregorian:[1900, 2100], hijri:[isoToHijri(FIRST_DAY).y, isoToHijri(LAST_DAY).y] };
// { y, m, d } of a stored day in a calendar, null when that calendar does not reach it.
export const isoToParts = (calendar, value) => (calendar === "hijri" ? isoToHijri(value) : parseIsoDate(value));
export function addDaysIso(value, days) {
  const x = parseIsoDate(value);
  return x ? isoFromDayNumber(toDayNumber(x.y, x.m, x.d) + days) : null;
}
export const weekdayOf = (value) => {
  const x = parseIsoDate(value);
  return x ? (((toDayNumber(x.y, x.m, x.d) + 4) % 7) + 7) % 7 : 0; // 0 = Sunday
};
// The same day some months away, on the last day when that month is shorter.
export function addMonthsIso(calendar, value, months) {
  const x = isoToParts(calendar, value);
  if (!x) return null;
  const at = x.y * 12 + x.m - 1 + months;
  const y = Math.floor(at / 12), m = (at % 12) + 1;
  return partsToIso(calendar, { y, m, d:Math.min(x.d, monthLength(calendar, y, m)) });
}
// The days a month page shows: whole weeks from Sunday, with the days around the month.
export function monthPage(calendar, y, m) {
  const first = partsToIso(calendar, { y, m, d:1 });
  if (!first) return [];
  const lead = weekdayOf(first);
  const cells = Math.ceil((lead + monthLength(calendar, y, m)) / 7) * 7;
  return Array.from({ length:cells }, (_, i) => {
    const iso = addDaysIso(first, i - lead);
    const x = isoToParts(calendar, iso);
    return x ? { iso, d:x.d, out:x.m !== m } : null;
  });
}
