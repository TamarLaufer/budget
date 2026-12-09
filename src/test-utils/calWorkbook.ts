import { strToU8, zipSync } from "fflate";

/**
 * Builds an .xlsx shaped like Cal's "פירוט חיובים לכרטיס" export: the same rows, columns, header
 * texts, `x:` namespace prefix, shared strings and number formats as a real export, but with
 * invented TEST data. Never contains real transactions.
 */

export interface CalTestRow {
  /** Excel date serial (days since 1899-12-30), e.g. 46327 = 2026-11-01; a string to write it verbatim, e.g. "46327.0". */
  serial: number | string;
  merchant: string;
  amount: string;
  charge?: string;
  type?: string;
  sector?: string;
  note?: string;
  /** Override the amount cells' number format (default: shekels). */
  amountFormat?: "shekel" | "dollar";
}

export interface CalTestWorkbook {
  rows: CalTestRow[];
  cardLast4?: string;
  billing?: string;
  /** Header texts override; defaults are Cal's. */
  headers?: string[];
  chargedTotal?: string;
  processingTotal?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const sum = (values: (string | undefined)[]) =>
  (values.reduce((total, v) => total + (v ? Math.round(Number(v) * 100) : 0), 0) / 100).toFixed(2);

export function serial(dateOnly: string): number {
  return Math.round((Date.parse(`${dateOnly}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

export function buildCalWorkbook(spec: CalTestWorkbook): Uint8Array {
  const strings: string[] = [];
  const s = (text: string) => {
    let i = strings.indexOf(text);
    if (i < 0) i = strings.push(text) - 1;
    return i;
  };
  const charged = spec.chargedTotal ?? sum(spec.rows.map((r) => r.charge));
  const processing = spec.processingTotal ?? sum(spec.rows.filter((r) => r.charge === undefined).map((r) => r.amount));
  const headers = spec.headers ?? ["תאריך\nעסקה", "שם בית עסק", "סכום\nעסקה", "סכום\nחיוב", "סוג\nעסקה", "ענף", "הערות"];

  const text = (ref: string, value: string, style = 1) => `<x:c r="${ref}" s="${style}" t="s"><x:v>${s(value)}</x:v></x:c>`;
  const num = (ref: string, value: string | number, style: number) => `<x:c r="${ref}" s="${style}"><x:v>${value}</x:v></x:c>`;
  const rowXml = (r: number, cells: string) => `<x:row r="${r}" spans="1:7">${cells}</x:row>`;

  const xml: string[] = [
    rowXml(1, text("A1", `פירוט עסקאות לחשבון TEST ###-###### לכרטיס ויזה זהב עסקי המסתיים ב-${spec.cardLast4 ?? "0000"}`) + `<x:c r="B1" s="1" t="s" />`),
    rowXml(2, `<x:c r="A2" s="1" t="s" />`),
    rowXml(3, text("A3", `עסקאות לחיוב ב-${spec.billing ?? "10/12/2026"}: ${Number(charged).toLocaleString("en-US", { minimumFractionDigits: 2 })} ₪`)),
    rowXml(4, text("A4", `עסקאות בתהליך קליטה ${processing} ₪`)),
    rowXml(5, headers.map((h, i) => text(`${"ABCDEFG"[i]}5`, h)).join("")),
  ];
  spec.rows.forEach((row, i) => {
    const r = 6 + i;
    const money = row.amountFormat === "dollar" ? 4 : 3;
    xml.push(
      rowXml(
        r,
        [
          num(`A${r}`, row.serial, 2),
          text(`B${r}`, row.merchant),
          num(`C${r}`, row.amount, money),
          row.charge === undefined ? "" : num(`D${r}`, row.charge, money),
          text(`E${r}`, row.type ?? (row.charge === undefined ? "רכישה רגילה" : "רגילה")),
          row.sector ? text(`F${r}`, row.sector) : "",
          row.note ?? (row.charge === undefined ? "עסקה בקליטה" : "") ? text(`G${r}`, row.note ?? "עסקה בקליטה") : "",
        ].join(""),
      ),
    );
  });
  xml.push(rowXml(7 + spec.rows.length, text(`A${7 + spec.rows.length}`, "את המידע המלא ניתן לראות באתר. TEST disclaimer text, long enough to be a paragraph.")));

  const ns = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const files = {
    "[Content_Types].xml": "<?xml version=\"1.0\"?><Types/>",
    "xl/workbook.xml": `<?xml version="1.0" encoding="utf-8"?><x:workbook ${ns}><x:sheets><x:sheet name="TEST 000-000000" sheetId="2" r:id="rId2" /></x:sheets></x:workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml" Id="rId2" /></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="utf-8"?><x:styleSheet ${ns}><x:numFmts><x:numFmt numFmtId="164" formatCode="[$-1010000]d/m/yy;@" /><x:numFmt numFmtId="165" formatCode="[$₪] #,##0.00" /><x:numFmt numFmtId="166" formatCode="[$$-409]#,##0.00" /></x:numFmts><x:cellXfs count="5"><x:xf numFmtId="0" /><x:xf numFmtId="0" /><x:xf numFmtId="164" applyNumberFormat="1" /><x:xf numFmtId="165" applyNumberFormat="1" /><x:xf numFmtId="166" applyNumberFormat="1" /></x:cellXfs></x:styleSheet>`,
    "xl/sharedStrings.xml": `<?xml version="1.0" encoding="utf-8"?><x:sst ${ns}>${strings.map((t) => `<x:si><x:t>${esc(t)}</x:t></x:si>`).join("")}</x:sst>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="utf-8"?><x:worksheet ${ns}><x:sheetData>${xml.join("")}</x:sheetData></x:worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
}
