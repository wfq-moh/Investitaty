// CR-36 (part 9): the one number field of the app. It takes Arabic digits and thousands commas,
// and gives the form a plain number as text. A comma that doesn't separate thousands is never
// guessed: the text stays as typed, and the form gets it marked as refused (see REFUSED), so
// nothing worked out from it is right by accident. The message shows on leaving the field and
// on save, not while typing: "1," may be the start of "1,250".
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { isNumberText, readNumberText } from "./lib/numberText";
import { getDatePrefs } from "./lib/dates";

const TEXTS = { ar:"استخدم النقطة للكسر، مثل \u20660.5\u2069", en:"Use a point for decimals, like 0.5" };

// What the form holds while the text is refused: parseFloat and Number read it as not a number.
const REFUSED = "?";
export const isRefusedNumber = (value) => typeof value === "string" && value.startsWith(REFUSED);
export const typedNumberText = (value) => (isRefusedNumber(value) ? value.slice(REFUSED.length) : String(value ?? ""));

const fields = new Map();
const onScreen = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
// A form asks before it saves: every refused number shows its message, the first one takes the
// focus, and nothing is saved.
export function focusBadNumber(group = "form") {
  const bad = [...fields.values()].filter((field) => field.group === group && field.refused() && onScreen(field.input.current));
  bad.forEach((field) => field.show());
  bad[0]?.input.current.focus();
  return bad.length > 0;
}

// The same number, however it is written ("1.50" and 1.5), so typing goes on undisturbed.
const sameNumber = (a, b) => a === b || (a !== "" && b !== "" && Number(a) === Number(b)) || (a === "" && Number(b) === 0 && b !== "");

// onChange gets { target: { value } } like an input. keepValue: for a field that saves on every
// key: a refused text is not passed on, and the saved value stays.
export default function NumberField({ value, onChange, isRTL, group = "form", keepValue = false, invalid = false, style = {}, describedBy, onFocus, onBlur, ...rest }) {
  const errId = useId();
  const inputRef = useRef(null);
  const fieldKey = useRef({});
  const caret = useRef(null);
  const [draft, setDraft] = useState(null); // { text, value }: the text while it is being typed
  const [shown, setShown] = useState(false);
  const [, redraw] = useState(0);
  const lang = getDatePrefs().lang;

  const given = String(value ?? "");
  const live = draft && (draft.held ? sameNumber(draft.given, given) : sameNumber(draft.value, given)) ? draft : null;
  const text = live ? live.text : typedNumberText(value);
  const refused = live ? isRefusedNumber(live.value) : isRefusedNumber(value);
  const refusedRef = useRef(refused);
  refusedRef.current = refused;
  const error = refused && shown;
  // A field styled with "border" alone gets the whole border: React clears a borderColor taken
  // off again, and the frame would lose the colour it had.
  const redFrame = style.border && !style.borderColor ? { border:"1px solid var(--neg)" } : { borderColor:"var(--neg)" };

  useEffect(() => {
    fields.set(fieldKey.current, { group, input:inputRef, refused:() => refusedRef.current, show:() => setShown(true) });
    return () => { fields.delete(fieldKey.current); };
  }, [group]);
  // A key that isn't part of a number is not typed, and the caret stays where it was.
  useLayoutEffect(() => {
    if (caret.current === null) return;
    inputRef.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const type = (e) => {
    const typed = e.target.value;
    if (!isNumberText(typed)) {
      caret.current = Math.max(0, (e.target.selectionStart ?? typed.length) - (typed.length - text.length));
      redraw((n) => n + 1);
      return;
    }
    const read = readNumberText(typed);
    const next = read.ok ? read.value : REFUSED + typed;
    const held = !read.ok && keepValue;
    setShown(false);
    setDraft({ text:typed, value:next, held, given });
    if (!held) onChange?.({ target:{ value:next } });
  };
  return (
    <div style={{ width:"100%", minWidth:0, maxWidth:style.maxWidth }}>
      <input {...rest} ref={inputRef} type="text" inputMode="decimal" autoComplete="off" dir="ltr" value={text} onChange={type}
        aria-invalid={invalid || error || undefined} aria-describedby={error ? errId : describedBy}
        style={{ textAlign:isRTL ? "right" : "left", ...style, ...(error ? redFrame : {}) }}
        onFocus={onFocus} onBlur={(e) => { if (refused) setShown(true); else setDraft(null); onBlur?.(e); }}/>
      {error && <div id={errId} role="alert" style={{ marginTop:"4px", fontSize:"12px", lineHeight:1.5, fontWeight:500, color:"var(--neg)" }}>{TEXTS[lang] || TEXTS.en}</div>}
    </div>
  );
}
