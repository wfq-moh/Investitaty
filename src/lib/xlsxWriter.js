// ═══════════════════════════════════════════════════════════════════════════════
// Minimal XLSX writer (CR-13) — no outside library.
//
// An .xlsx file is a zip of a few XML files. This writes exactly what the export
// needs: several sheets, a bold frozen header row with an autofilter, real numbers
// with 2 decimals, real dates, column widths that fit the content, an optional
// totals block under the data, and right-to-left sheets for Arabic.
// Text is written as inline strings in UTF-8, so Arabic opens correctly in Excel.
//
//   buildXlsx({ sheets: [{ name, rtl, columns:[{ header, type:"text"|"number"|"date" }],
//                          rows:[[...]], totals:[[...]] }] })  →  Uint8Array
// ═══════════════════════════════════════════════════════════════════════════════

const STYLE = { text: 0, header: 1, number: 2, date: 3, totalNumber: 4, totalText: 5 };

const xmlEscape = (value) =>
  String(value ?? "")
    // characters XML 1.0 can't hold
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function columnLetter(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// "2025-03-14" (or an ISO date-time) → Excel date serial; null when it isn't a date.
export function excelDateSerial(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!match) return null;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(utc)) return null;
  return (utc - Date.UTC(1899, 11, 30)) / 86400000;
}

const safeSheetName = (name, used) => {
  let base = String(name || "Sheet").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let candidate = base;
  let i = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${base.slice(0, 28)} ${i++}`;
  used.add(candidate.toLowerCase());
  return candidate;
};

function cellXml(ref, value, type, isTotal) {
  if (value === null || value === undefined || value === "") return "";
  if (type === "number" && typeof value === "number" && Number.isFinite(value)) {
    // Full precision, without binary float noise (106.66666666699999 -> 106.666666667);
    // the cell format still shows 2 decimals.
    return `<c r="${ref}" s="${isTotal ? STYLE.totalNumber : STYLE.number}"><v>${Number(value.toFixed(9))}</v></c>`;
  }
  if (type === "date") {
    const serial = excelDateSerial(value);
    if (serial !== null) return `<c r="${ref}" s="${STYLE.date}"><v>${serial}</v></c>`;
  }
  const style = isTotal ? STYLE.totalText : STYLE.text;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

const displayLength = (value, type) => {
  if (value === null || value === undefined) return 0;
  if (type === "number" && typeof value === "number") return value.toFixed(2).length + Math.floor(Math.abs(value)).toString().length / 3;
  if (type === "date") return 10;
  return String(value).length;
};

function sheetXml(sheet) {
  const columns = sheet.columns || [];
  const rows = sheet.rows || [];
  const totals = sheet.totals || [];
  const lastCol = columnLetter(Math.max(columns.length - 1, 0));
  const widths = columns.map((col, c) => {
    const longest = Math.max(
      String(col.header || "").length,
      ...rows.map((row) => displayLength(row[c], col.type)),
      ...totals.map((row) => displayLength(row[c], col.type)),
    );
    return Math.min(60, Math.max(8, Math.ceil(longest * 1.1) + 2));
  });

  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
  out.push(`<dimension ref="A1:${lastCol}${Math.max(1, rows.length + 1 + (totals.length ? totals.length + 1 : 0))}"/>`);
  out.push(`<sheetViews><sheetView workbookViewId="0"${sheet.rtl ? ' rightToLeft="1"' : ""}>`);
  out.push('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>');
  out.push("</sheetView></sheetViews>");
  out.push('<sheetFormatPr defaultRowHeight="15"/>');
  out.push(`<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`);
  out.push("<sheetData>");
  out.push(`<row r="1">${columns.map((col, c) => `<c r="${columnLetter(c)}1" t="inlineStr" s="${STYLE.header}"><is><t xml:space="preserve">${xmlEscape(col.header)}</t></is></c>`).join("")}</row>`);
  rows.forEach((row, r) => {
    const rowNumber = r + 2;
    out.push(`<row r="${rowNumber}">${columns.map((col, c) => cellXml(`${columnLetter(c)}${rowNumber}`, row[c], col.type, false)).join("")}</row>`);
  });
  // Totals sit under the data after one empty row, outside the filter range.
  totals.forEach((row, i) => {
    const rowNumber = rows.length + 3 + i;
    out.push(`<row r="${rowNumber}">${columns.map((col, c) => cellXml(`${columnLetter(c)}${rowNumber}`, row[c], col.type, true)).join("")}</row>`);
  });
  out.push("</sheetData>");
  out.push(`<autoFilter ref="A1:${lastCol}${Math.max(1, rows.length + 1)}"/>`);
  out.push("</worksheet>");
  return out.join("");
}

const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="6">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + "</cellXfs>"
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + "</styleSheet>";

// ─── Designed sheets (CR-37) ───────────────────────────────────────────────────
// A sheet with `lines` is laid out cell by cell instead of from columns and rows:
//   { name, rtl, widths:[characters], lines:[{ height?, cells:[{ v, s }] }],
//     freeze?: lines kept on screen, filter?: { from, to } (line numbers, with the header) }
// s = a name from the workbook's `styles`: { name: { size, bold, color, fill, line, format,
//     align:"start"|"center", valign } }, the first one being the plain cell. line = { side,
//     color, style }.
function designedStyles(styles, rtl) {
  const names = Object.keys(styles);
  const list = (start) => {
    const items = [...start];
    return { items, add: (xml) => { const at = items.indexOf(xml); return at >= 0 ? at : items.push(xml) - 1; } };
  };
  const fonts = list([]);
  const fills = list(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']);
  const borders = list(["<border><left/><right/><top/><bottom/><diagonal/></border>"]);
  const formats = [];
  const xfs = names.map((name) => {
    const { size = 11, bold, color = "0F172A", fill, line, format, align = "start", valign = "center" } = styles[name];
    const font = fonts.add(`<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="Arial"/><family val="2"/></font>`);
    const fillId = fill ? fills.add(`<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (which) => (line?.side === which ? `<${which} style="${line.style || "thin"}"><color rgb="FF${line.color}"/></${which}>` : `<${which}/>`);
    const border = borders.add(`<border><left/><right/>${side("top")}${side("bottom")}<diagonal/></border>`);
    if (format && !formats.includes(format)) formats.push(format);
    const horizontal = align === "center" ? "center" : rtl ? "right" : "left";
    return `<xf numFmtId="${format ? 164 + formats.indexOf(format) : 0}" fontId="${font}" fillId="${fillId}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">`
      + `<alignment horizontal="${horizontal}" vertical="${valign}"${format ? "" : ` readingOrder="${rtl ? 2 : 1}"`}/></xf>`;
  });
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + (formats.length ? `<numFmts count="${formats.length}">${formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xmlEscape(code)}"/>`).join("")}</numFmts>` : "")
    + `<fonts count="${fonts.items.length}">${fonts.items.join("")}</fonts>`
    + `<fills count="${fills.items.length}">${fills.items.join("")}</fills>`
    + `<borders count="${borders.items.length}">${borders.items.join("")}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + "</styleSheet>";
}

const filterRef = (sheet, mark = "") => {
  const { from, to } = sheet.filter;
  return `${mark}A${mark}${from}:${mark}${columnLetter(sheet.widths.length - 1)}${mark}${Math.max(from, to)}`;
};

function designedSheetXml(sheet, styleNames) {
  const cell = ({ v, s }, ref) => {
    const style = Math.max(0, styleNames.indexOf(s));
    if (v === null || v === undefined || v === "") return `<c r="${ref}" s="${style}"/>`;
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}" s="${style}"><v>${Number(v.toFixed(9))}</v></c>`;
    return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`;
  };
  const rows = sheet.lines.map(({ height, cells = [] }, r) =>
    `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells.map((item, c) => cell(item, `${columnLetter(c)}${r + 1}`)).join("")}</row>`);
  const top = sheet.freeze ? `A${sheet.freeze + 1}` : "";
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<dimension ref="A1:${columnLetter(sheet.widths.length - 1)}${Math.max(1, sheet.lines.length)}"/>`
    + `<sheetViews><sheetView showGridLines="0"${sheet.rtl ? ' rightToLeft="1"' : ""} workbookViewId="0">`
    + (top ? `<pane ySplit="${sheet.freeze}" topLeftCell="${top}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${top}" sqref="${top}"/>` : "")
    + "</sheetView></sheetViews>"
    + '<sheetFormatPr defaultRowHeight="22" customHeight="1"/>'
    + `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${rows.join("")}</sheetData>`
    + (sheet.filter ? `<autoFilter ref="${filterRef(sheet)}"/>` : "")
    + "</worksheet>";
}

export function buildXlsxFiles({ sheets, styles = null }) {
  const used = new Set();
  const named = (sheets || []).map((sheet) => ({ ...sheet, name: safeSheetName(sheet.name, used) }));
  const files = [];
  files.push(["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + named.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
    + "</Types>"]);
  files.push(["_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + "</Relationships>"]);
  files.push(["xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<bookViews><workbookView${named.some((s) => s.rtl && !s.lines) ? ' rightToLeft="1"' : ""}/></bookViews>`
    + `<sheets>${named.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>`
    + `<definedNames>${named.map((s, i) => {
      const lastCol = columnLetter(Math.max((s.columns || []).length - 1, 0));
      const quoted = `'${s.name.replace(/'/g, "''")}'`;
      if (s.lines) return s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEscape(`${quoted}!${filterRef(s, "$")}`)}</definedName>` : "";
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEscape(`${quoted}!$A$1:$${lastCol}$${Math.max(1, (s.rows || []).length + 1)}`)}</definedName>`;
    }).join("")}</definedNames>`
    + "</workbook>"]);
  files.push(["xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + named.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `<Relationship Id="rId${named.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + "</Relationships>"]);
  files.push(["xl/styles.xml", styles ? designedStyles(styles, named.some((s) => s.rtl)) : STYLES_XML]);
  named.forEach((sheet, i) => files.push([`xl/worksheets/sheet${i + 1}.xml`, sheet.lines ? designedSheetXml(sheet, Object.keys(styles || {})) : sheetXml(sheet)]));
  return files;
}

// ─── zip (stored, no compression) ───────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export function zipStored(entries) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xFF, (v >>> 8) & 0xFF];
  const u32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
  // A fixed DOS date (1980-01-01) keeps the output the same for the same data.
  const dosTime = 0;
  const dosDate = (0 << 9) | (1 << 5) | 1;
  entries.forEach(([name, content]) => {
    const nameBytes = encoder.encode(name);
    const data = typeof content === "string" ? encoder.encode(content) : content;
    const crc = crc32(data);
    const local = Uint8Array.from([
      ...u32(0x04034B50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dosTime), ...u16(dosDate),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0),
    ]);
    parts.push(local, nameBytes, data);
    central.push(Uint8Array.from([
      ...u32(0x02014B50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dosTime), ...u16(dosDate),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
    ]), nameBytes);
    offset += local.length + nameBytes.length + data.length;
  });
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = Uint8Array.from([
    ...u32(0x06054B50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ]);
  const all = [...parts, ...central, end];
  const total = all.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  all.forEach((part) => { out.set(part, pos); pos += part.length; });
  return out;
}

export const buildXlsx = (workbook) => zipStored(buildXlsxFiles(workbook));

export function downloadXlsx(workbook, fileName) {
  const bytes = buildXlsx(workbook);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
