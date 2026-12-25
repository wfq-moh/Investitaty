// CR-32: the one date field of the app, with the app's own calendar (design model A) instead
// of the browser's. It shows, reads and opens in the user's calendar type and date format,
// and always gives back a Gregorian "YYYY-MM-DD" ("YYYY-MM-DDTHH:mm" with withTime).
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  getDatePrefs, dateText, dateTimeText, parseTypedDate, parseTypedDateTime, dateExample, datePlaceholder,
  monthName, monthLength, monthPage, partsToIso, isoToParts, addDaysIso, addMonthsIso, weekdayOf, CALENDAR_YEARS, FIRST_DAY, LAST_DAY,
} from "./lib/dates";
import { todayIso } from "./lib/transactionStatus";
import "./DateField.css";

const TEXTS = {
  ar: {
    days:["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"],
    today:"اليوم", clear:"مسح", now:"الآن", done:"تم", time:"الساعة", minute:"الدقيقة", h24:"نظام 24 ساعة",
    open:"فتح التقويم", calendar:"التقويم", prevMonth:"الشهر السابق", nextMonth:"الشهر التالي", prevYear:"السنة السابقة", nextYear:"السنة التالية",
    prevYears:"السنوات السابقة", nextYears:"السنوات التالية", pickMonth:"اختيار الشهر", pickYear:"اختيار السنة", more:"زيادة", less:"إنقاص",
    invalid:"تاريخ غير صحيح. اكتبه بالشكل", after:"يجب ألا يكون التاريخ بعد", before:"يجب ألا يكون التاريخ قبل",
  },
  en: {
    days:["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
    today:"Today", clear:"Clear", now:"Now", done:"Done", time:"Time", minute:"Minute", h24:"24-hour",
    open:"Open the calendar", calendar:"Calendar", prevMonth:"Previous month", nextMonth:"Next month", prevYear:"Previous year", nextYear:"Next year",
    prevYears:"Previous years", nextYears:"Next years", pickMonth:"Choose the month", pickYear:"Choose the year", more:"Increase", less:"Decrease",
    invalid:"Not a valid date. Type it as", after:"The date can't be after", before:"The date can't be before",
  },
};

const PATHS = { left:"M10 3.5L5.5 8l4.5 4.5", right:"M6 3.5L10.5 8 6 12.5", up:"M3 7.5L6 4.5l3 3", down:"M3 4.5L6 7.5l3-3" };
function Glyph({ name }) {
  const small = name === "up" || name === "down";
  const size = small ? 12 : 16;
  return <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" stroke="currentColor" strokeWidth={small ? 1.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]}/></svg>;
}
const pad = (n) => String(n).padStart(2, "0");
const nowTime = () => { const now = new Date(); return `${pad(now.getHours())}:${pad(now.getMinutes())}`; };
const hasArabic = (s) => /[\u0621-\u064A]/.test(s);

// Fields that hold a typed text which is not a date. A form asks before it saves: the first
// such field takes the focus and nothing is saved.
const badFields = new Map();
export function focusBadDate(group = "form") {
  for (const field of badFields.values()) {
    if (field.group === group) { field.input.current?.focus(); return true; }
  }
  return false;
}

function usePhone() {
  const query = "(max-width: 767px)";
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setPhone(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return phone;
}

function TimeBox({ value, max, label, tx, onChange }) {
  const [draft, setDraft] = useState(null);
  const step = (by) => { setDraft(null); onChange((value + by + max + 1) % (max + 1)); };
  const type = (e) => {
    const text = e.target.value.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/\D/g, "").slice(-2);
    setDraft(text);
    if (text !== "" && Number(text) <= max) onChange(Number(text));
  };
  return (
    <span className="dp-spin">
      <button type="button" tabIndex={-1} aria-label={`${tx.more} ${label}`} onClick={() => step(1)}><Glyph name="up"/></button>
      <input value={draft ?? pad(value)} onChange={type} inputMode="numeric" aria-label={label} onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") { e.preventDefault(); step(1); }
          if (e.key === "ArrowDown") { e.preventDefault(); step(-1); }
        }}/>
      <button type="button" tabIndex={-1} aria-label={`${tx.less} ${label}`} onClick={() => step(-1)}><Glyph name="down"/></button>
    </span>
  );
}

// min / max: ISO days outside them can't be picked or typed. clearable: optional fields and
// filters. rangeOther: the other end of a from–to pair, to colour the days between.
export default function DateField({ value = "", onChange, label, id, withTime = false, min = "", max = "", clearable = false, invalid = false, disabled = false, rangeOther, group = "form", describedBy }) {
  const prefs = getDatePrefs();
  const tx = TEXTS[prefs.lang];
  const rtl = prefs.lang === "ar";
  const phone = usePhone();
  const errId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(null); // the text while it is being typed
  const [bad, setBad] = useState(false);
  const [mode, setMode] = useState("days"); // days | months | years
  const [cursor, setCursor] = useState(""); // the day the page is on, and the keyboard moves
  const [yearBase, setYearBase] = useState(0);
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const popRef = useRef(null);
  const moveFocus = useRef(false);
  const fieldKey = useRef({});
  const touchY = useRef(null);

  const day = String(value || "").slice(0, 10);
  const time = String(value || "").slice(11, 16);
  const shown = value ? (withTime ? dateTimeText(value, prefs) : dateText(value, prefs)) || String(value) : "";
  const text = draft ?? shown;
  const today = todayIso();
  const blocked = (iso) => iso < FIRST_DAY || iso > LAST_DAY || Boolean((min && iso < min) || (max && iso > max));
  // A day the Hijri table does not reach opens in the Gregorian calendar, as it is shown.
  const calendar = isoToParts(prefs.calendar, cursor || day || today) ? prefs.calendar : "gregorian";
  const page = isoToParts(calendar, cursor || day || today) || isoToParts("gregorian", today);

  const markBad = (on) => {
    setBad(on);
    if (on) badFields.set(fieldKey.current, { group, input:inputRef }); else badFields.delete(fieldKey.current);
  };
  useEffect(() => () => { badFields.delete(fieldKey.current); }, []);
  // The form changed the value (reset, clear filters): the typed text is out of date.
  useEffect(() => { setDraft(null); markBad(false); }, [value]);

  const parse = (s) => (withTime ? parseTypedDateTime(s, prefs) : parseTypedDate(s, prefs));
  const read = (s) => {
    const next = parse(s);
    return next && !blocked(next.slice(0, 10)) ? next : null;
  };
  // Why the typed text is not taken: a real date past the field's limit names the limit.
  const problem = () => {
    const typed = parse(draft || "")?.slice(0, 10);
    if (typed && max && typed > max) return [tx.after, dateText(max, prefs)];
    if (typed && min && typed < min) return [tx.before, dateText(min, prefs)];
    return [tx.invalid, dateExample(withTime, prefs)];
  };
  // Takes the typed text; false when it is not a date (it stays in the field, in red).
  const commit = () => {
    if (draft === null) return !bad;
    if (!draft.trim()) { markBad(false); setDraft(null); if (value) onChange(""); return true; }
    const next = read(draft);
    if (!next) { markBad(true); return false; }
    markBad(false);
    setDraft(null);
    if (next !== value) onChange(next);
    return true;
  };
  // The other end of the range moved and the typed date fits now: take it.
  useEffect(() => { if (bad && draft && read(draft)) commit(); }, [min, max]);
  const openCalendar = (intoDays = false) => {
    if (disabled) return;
    if (!open) {
      setCursor(day && isoToParts("gregorian", day) ? day : (blocked(today) ? (min && today < min ? min : max) : today));
      setMode("days");
      setOpen(true);
    }
    moveFocus.current = intoDays;
  };
  const close = (backToField) => { setOpen(false); if (backToField) inputRef.current?.focus(); };
  const take = (next) => { markBad(false); setDraft(null); if (next !== value) onChange(next); };
  const pickDay = (iso) => {
    if (blocked(iso)) return;
    setCursor(iso);
    if (withTime) { take(`${iso}T${time || nowTime()}`); return; }
    take(iso);
    close(true);
  };
  const setClock = (h, m) => take(`${day || (blocked(today) ? cursor : today)}T${pad(h)}:${pad(m)}`);
  // Keeps the keyboard inside the calendar when the button it was on goes away.
  const keepFocus = () => { moveFocus.current = Boolean(popRef.current?.contains(document.activeElement)); };
  const go = (iso) => { if (iso) { keepFocus(); setCursor(iso); } };
  const show = (next) => { keepFocus(); if (next === "years") setYearBase(Math.floor(page.y / 12) * 12); setMode(next); };
  const goTo = (y, m) => go(partsToIso(calendar, { y, m, d:Math.min(page.d, monthLength(calendar, y, m)) }));

  // Escape closes the calendar only, before any window behind it hears the key; a click
  // outside closes it too.
  const closeRef = useRef(null);
  closeRef.current = { close, commit };
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current.close(true);
    };
    const onDown = (e) => {
      if (boxRef.current?.contains(e.target) || popRef.current?.contains(e.target) || e.target.classList?.contains("dp-dim")) return;
      closeRef.current.commit();
      closeRef.current.close(false);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("mousedown", onDown, true); };
  }, [open]);

  // Under the field from its start edge; above it when there is no room; always on screen.
  useLayoutEffect(() => {
    if (!open || phone) return undefined;
    const place = () => {
      const pop = popRef.current, box = boxRef.current?.getBoundingClientRect();
      if (!pop || !box) return;
      const end = boxRef.current.parentElement.getBoundingClientRect().bottom; // under the error text, if any
      const w = pop.offsetWidth, h = pop.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
      const below = end + 6, above = box.top - 6 - h;
      const top = below + h <= vh - 8 || above < 8 ? below : above;
      pop.style.top = `${Math.round(Math.max(8, Math.min(top, vh - h - 8)))}px`;
      pop.style.left = `${Math.round(Math.max(8, Math.min(rtl ? box.right - w : box.left, vw - w - 8)))}px`;
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  });
  useLayoutEffect(() => {
    if (!open || !moveFocus.current) return;
    moveFocus.current = false;
    popRef.current?.querySelector('[data-at="1"]')?.focus();
  }, [open, mode, cursor, yearBase]);

  const onFieldKey = (e) => {
    if (e.key === "Enter" && (open || draft !== null)) { e.preventDefault(); if (commit()) close(false); }
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (draft !== null && !commit()) return;
      if (open) popRef.current?.querySelector('[data-at="1"]')?.focus(); else openCalendar(true);
    } else if (e.key === "Tab" && open && !e.shiftKey && draft === null) {
      const first = popRef.current?.querySelector("button:not(:disabled)");
      if (first) { e.preventDefault(); first.focus(); }
    }
  };
  const onDayKey = (e) => {
    const side = rtl ? -1 : 1;
    const wd = weekdayOf(cursor);
    const next = {
      ArrowRight:() => addDaysIso(cursor, side), ArrowLeft:() => addDaysIso(cursor, -side),
      ArrowDown:() => addDaysIso(cursor, 7), ArrowUp:() => addDaysIso(cursor, -7),
      Home:() => addDaysIso(cursor, -wd), End:() => addDaysIso(cursor, 6 - wd),
      PageUp:() => addMonthsIso(calendar, cursor, -1), PageDown:() => addMonthsIso(calendar, cursor, 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    const iso = next();
    if (iso && isoToParts(calendar, iso)) { moveFocus.current = true; setCursor(iso); }
  };
  // Tab goes round the header, the days and the footer, then back to the field.
  const onPopKey = (e) => {
    e.stopPropagation();
    if (e.key !== "Tab") return;
    const stops = [...popRef.current.querySelectorAll("button:not(:disabled), input")].filter((el) => el.tabIndex >= 0);
    const at = stops.indexOf(document.activeElement);
    if ((e.shiftKey && at <= 0) || (!e.shiftKey && at === stops.length - 1)) { e.preventDefault(); inputRef.current?.focus(); }
  };

  const yearLimits = CALENDAR_YEARS[calendar];
  const shift = mode === "years" ? 12 : mode === "months" ? 12 : 1;
  const [prevName, nextName] = mode === "years" ? [tx.prevYears, tx.nextYears] : mode === "months" ? [tx.prevYear, tx.nextYear] : [tx.prevMonth, tx.nextMonth];
  const turn = (dir) => (mode === "years" ? () => { keepFocus(); setYearBase((b) => b + dir * 12); } : () => go(addMonthsIso(calendar, cursor, dir * shift)));
  const canTurn = (dir) => (mode === "years" ? (dir < 0 ? yearBase > yearLimits[0] : yearBase + 12 <= yearLimits[1]) : Boolean(addMonthsIso(calendar, cursor || today, dir * shift)));
  const nowParts = isoToParts(calendar, today);
  const [h, m] = (time || nowTime()).split(":").map(Number);
  const [from, to] = rangeOther && day ? [day, rangeOther].sort() : ["", ""];
  const longDay = (iso) => dateText(iso, { ...prefs, calendar, format:"long" });

  const popover = open && createPortal(
    <div className="dp-wrap" onClick={(e) => e.stopPropagation()}>
      {phone && <div className="dp-dim" onMouseDown={(e) => e.preventDefault()} onClick={() => { commit(); close(false); }}/>}
      <div ref={popRef} role="dialog" aria-label={label ? `${tx.calendar} · ${label}` : tx.calendar} data-date-pop="1" dir={rtl ? "rtl" : "ltr"} className={phone ? "dp sheet" : "dp"}
        style={{ fontFamily:boxRef.current ? getComputedStyle(boxRef.current).fontFamily : undefined }}
        onMouseDown={(e) => { if (e.target.tagName !== "INPUT") e.preventDefault(); }}
        onKeyDown={onPopKey}
        onBlur={(e) => { const next = e.relatedTarget; if (next && !popRef.current?.contains(next) && !boxRef.current?.contains(next)) close(false); }}>
        {phone && (
          <div style={{ touchAction:"none" }} onTouchStart={(e) => { touchY.current = e.touches[0].clientY; }}
            onTouchEnd={(e) => { if (touchY.current != null && e.changedTouches[0].clientY - touchY.current > 50) close(false); touchY.current = null; }}>
            <div className="dp-grab"/>
            {label && <div className="dp-name">{label}</div>}
          </div>
        )}
        <div className="dp-head">
          <button type="button" className="dp-nav" aria-label={prevName} disabled={!canTurn(-1)} onClick={turn(-1)}><Glyph name="left"/></button>
          <div className="dp-titles">
            {mode === "years"
              ? <button type="button" className="dp-ttl" aria-label={tx.pickYear} aria-expanded="true" onClick={() => show("days")}><span className="n">{yearBase} – {yearBase + 11}</span><Glyph name="up"/></button>
              : <>
                  <button type="button" className="dp-ttl" aria-label={`${tx.pickMonth}: ${monthName(calendar, page.m, prefs.lang)}`} aria-expanded={mode === "months"} onClick={() => show(mode === "months" ? "days" : "months")}>{monthName(calendar, page.m, prefs.lang)}<Glyph name={mode === "months" ? "up" : "down"}/></button>
                  <button type="button" className="dp-ttl" aria-label={`${tx.pickYear}: ${page.y}`} aria-expanded="false" onClick={() => show("years")}><span className="n">{page.y}</span><Glyph name="down"/></button>
                </>}
          </div>
          <button type="button" className="dp-nav" aria-label={nextName} disabled={!canTurn(1)} onClick={turn(1)}><Glyph name="right"/></button>
        </div>
        {mode === "days" && (
          <>
            <div className="dp-week" aria-hidden="true">{tx.days.map((d) => <span key={d}>{d}</span>)}</div>
            <div className={from ? "dp-days range" : "dp-days"} role="group" aria-label={`${monthName(calendar, page.m, prefs.lang)} ${page.y}`} onKeyDown={onDayKey}>
              {monthPage(calendar, page.y, page.m).map((x, i) => {
                if (!x) return <span key={i}/>;
                const cls = ["dp-day", x.out && "out", x.iso === today && "today", from && x.iso > from && x.iso < to && "in", rangeOther === x.iso && x.iso !== day && "end", x.iso === day && "sel"].filter(Boolean).join(" ");
                const at = x.iso === cursor;
                return <button key={x.iso} type="button" className={cls} data-iso={x.iso} data-at={at ? "1" : undefined} tabIndex={at ? 0 : -1} aria-label={longDay(x.iso)} aria-pressed={x.iso === day} aria-current={x.iso === today ? "date" : undefined} aria-disabled={blocked(x.iso) || undefined} onClick={() => pickDay(x.iso)}><span className="n">{x.d}</span></button>;
              })}
            </div>
          </>
        )}
        {mode === "months" && (
          <div className="dp-grid" role="group" aria-label={tx.pickMonth}>
            {Array.from({ length:12 }, (_, i) => i + 1).map((mm) => (
              <button key={mm} type="button" data-at={mm === page.m ? "1" : undefined} aria-pressed={mm === page.m} className={[mm === page.m && "sel", nowParts?.y === page.y && nowParts.m === mm && "now"].filter(Boolean).join(" ")}
                onClick={() => { goTo(page.y, mm); show("days"); }}>{monthName(calendar, mm, prefs.lang)}</button>
            ))}
          </div>
        )}
        {mode === "years" && (
          <div className="dp-grid" role="group" aria-label={tx.pickYear}>
            {Array.from({ length:12 }, (_, i) => yearBase + i).map((yy, i) => {
              const inView = page.y >= yearBase && page.y < yearBase + 12;
              return <button key={yy} type="button" data-at={(inView ? yy === page.y : i === 0) ? "1" : undefined} aria-pressed={yy === page.y} disabled={yy < yearLimits[0] || yy > yearLimits[1]} className={[yy === page.y && "sel", nowParts?.y === yy && "now"].filter(Boolean).join(" ")}
                onClick={() => { goTo(yy, page.m); show("months"); }}><span className="n">{yy}</span></button>;
            })}
          </div>
        )}
        {withTime && (
          <div className="dp-time">
            <b>{tx.time}</b>
            <span className="dp-clock">
              <TimeBox value={h} max={23} label={tx.time} tx={tx} onChange={(v) => setClock(v, m)}/>
              <b>:</b>
              <TimeBox value={m} max={59} label={tx.minute} tx={tx} onChange={(v) => setClock(h, v)}/>
            </span>
            <small>{tx.h24}</small>
          </div>
        )}
        <div className="dp-foot">
          {withTime
            ? <button type="button" className="dp-link" disabled={blocked(today)} onClick={() => { setMode("days"); setCursor(today); take(`${today}T${nowTime()}`); }}>{tx.now}</button>
            : <button type="button" className="dp-link" disabled={blocked(today)} onClick={() => pickDay(today)}>{tx.today}</button>}
          {withTime
            ? <button type="button" className="dp-link solid" onClick={() => close(true)}>{tx.done}</button>
            : clearable && <button type="button" className="dp-link quiet" onClick={() => { take(""); close(true); }}>{tx.clear}</button>}
        </div>
      </div>
    </div>, document.body);

  return (
    <div className="df">
      <div ref={boxRef} className={["df-box", open && "open", (bad || invalid) && "err", disabled && "off"].filter(Boolean).join(" ")}
        onClick={(e) => { if (e.target !== inputRef.current) inputRef.current?.focus(); if (open && e.target.closest("button")) close(true); else openCalendar(); }}>
        {/* No touch keyboard on the phone, so it does not cover the calendar. */}
        <input ref={inputRef} id={id} type="text" autoComplete="off" spellCheck={false} inputMode={phone ? "none" : undefined} disabled={disabled}
          value={text} placeholder={datePlaceholder(withTime, prefs)} dir={(text ? hasArabic(text) : rtl) ? "rtl" : "ltr"} style={{ textAlign:rtl ? "right" : "left" }}
          aria-label={id ? undefined : label} aria-haspopup="dialog" aria-expanded={open} aria-invalid={bad || invalid || undefined} aria-describedby={[bad && errId, describedBy].filter(Boolean).join(" ") || undefined}
          onChange={(e) => { const next = e.target.value; setDraft(next); if (bad) markBad(false); const iso = read(next); if (iso) { setMode("days"); setCursor(iso.slice(0, 10)); } }}
          onKeyDown={onFieldKey}
          onBlur={(e) => { if (popRef.current?.contains(e.relatedTarget)) return; commit(); setOpen(false); }}/>
        <button type="button" tabIndex={-1} aria-label={tx.open} disabled={disabled}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
        </button>
      </div>
      {bad && (([words, date]) => <div id={errId} role="alert" className="df-err">{words} <bdi style={{ whiteSpace:"nowrap" }}>{date}</bdi></div>)(problem())}
      {popover}
    </div>
  );
}
