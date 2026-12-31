// CR-36 (part 9): reading a typed number. Arabic digits, "٫" and "٬" are accepted, and a
// comma only where it separates thousands. Any other comma is refused, never guessed:
// "0,5" used to be saved as 5.
const latinDigits = (text) => text
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
  .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
const clean = (text) => latinDigits(String(text ?? "").replace(/[\s\u200e\u200f\u061c\u2066-\u2069]/g, ""))
  .replace(/\u066b/g, ".").replace(/[\u066c\u060c]/g, ",").replace(/\u2212/g, "-");

// The characters a number field takes; anything else is not typed at all, as before.
export const isNumberText = (text) => /^-?[\d.,]*$/.test(clean(text));

/** { ok, value }: value is a plain number as text ("" when empty). ok false = refused. */
export function readNumberText(text) {
  const s = clean(text);
  if (!s) return { ok: true, value: "" };
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return { ok: true, value: s.replace(/\.$/, "") };
  if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s)) return { ok: true, value: s.replace(/,/g, "").replace(/\.$/, "") };
  return { ok: false, value: "" };
}
