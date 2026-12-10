import { strFromU8, unzipSync } from "fflate";

/**
 * A minimal reader for the first worksheet of an .xlsx file: cell values with their number
 * formats, nothing else (no formulas, no dates guessed from formats). Statement exports are plain
 * tables; anything this cannot read is reported as unreadable rather than guessed at.
 */

export interface SheetCell {
  /** Shared/inline strings as text; numbers as the raw stored text, e.g. "45982" or "73.8". */
  value: string;
  kind: "string" | "number";
  /** The cell's number format code, e.g. `[$₪] #,##0.00`; null for the General format. */
  numFmt: string | null;
}

/** Row number (1-based) → column letter → cell. Empty cells are absent. */
export type SheetRows = Map<number, Map<string, SheetCell>>;

export class UnreadableWorkbookError extends Error {}

const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };

function unescapeXml(text: string): string {
  return text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    if (e[0] !== "#") return XML_ENTITIES[e.toLowerCase()]!;
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}

// Element names may carry a namespace prefix ("x:c" in Cal's export, "c" in Excel's own files).
const P = "(?:[A-Za-z]\\w*:)?";
const textRuns = (xml: string) =>
  [...xml.matchAll(new RegExp(`<${P}t(?:\\s[^>]*)?>([\\s\\S]*?)</${P}t>`, "g"))].map((m) => unescapeXml(m[1]!)).join("");

// Built-in formats that matter here; every other built-in id is treated as "no format".
const BUILTIN_FORMATS: Record<string, string> = { "0": "General", "14": "d/m/yyyy" };

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

export function readFirstSheet(bytes: Uint8Array): { name: string; rows: SheetRows } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") });
  } catch {
    throw new UnreadableWorkbookError("Not an .xlsx file");
  }
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : null);

  const workbook = text("xl/workbook.xml");
  const rels = text("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new UnreadableWorkbookError("Not an .xlsx file");
  const sheetTag = new RegExp(`<${P}sheet\\s[^>]*>`).exec(workbook)?.[0];
  const relId = sheetTag && /\sr:id="([^"]*)"/.exec(sheetTag)?.[1];
  const target = relId && new RegExp(`<${P}Relationship\\s[^>]*Id="${relId}"[^>]*>`).exec(rels)?.[0];
  const targetPath = target && attribute(target, "Target");
  if (!sheetTag || !targetPath) throw new UnreadableWorkbookError("No worksheet");
  const sheetPath = targetPath.startsWith("/") ? targetPath.slice(1) : `xl/${targetPath}`;
  const sheet = text(sheetPath);
  if (!sheet) throw new UnreadableWorkbookError("No worksheet");

  const sharedXml = text("xl/sharedStrings.xml") ?? "";
  const shared = [...sharedXml.matchAll(new RegExp(`<${P}si>([\\s\\S]*?)</${P}si>`, "g"))].map((m) => textRuns(m[1]!));

  const stylesXml = text("xl/styles.xml") ?? "";
  const customFormats = new Map(
    [...stylesXml.matchAll(new RegExp(`<${P}numFmt\\s[^>]*>`, "g"))].map((m) => [
      attribute(m[0], "numFmtId")!,
      unescapeXml(attribute(m[0], "formatCode") ?? ""),
    ]),
  );
  const cellXfs = new RegExp(`<${P}cellXfs[^>]*>([\\s\\S]*?)</${P}cellXfs>`).exec(stylesXml)?.[1] ?? "";
  const styleFormats = [...cellXfs.matchAll(new RegExp(`<${P}xf\\s[^>]*>`, "g"))].map((m) => {
    const id = attribute(m[0], "numFmtId") ?? "0";
    const code = customFormats.get(id) ?? BUILTIN_FORMATS[id] ?? null;
    return code === "General" ? null : code;
  });

  const rows: SheetRows = new Map();
  const rowPattern = new RegExp(`<${P}row\\s([^>]*?)(?:/>|>([\\s\\S]*?)</${P}row>)`, "g");
  const cellPattern = new RegExp(`<${P}c\\s([^>]*?)(?:/>|>([\\s\\S]*?)</${P}c>)`, "g");
  const valuePattern = new RegExp(`<${P}v>([\\s\\S]*?)</${P}v>`);
  for (const row of sheet.matchAll(rowPattern)) {
    const rowNumber = Number(attribute(` ${row[1]}`, "r"));
    if (!Number.isInteger(rowNumber)) throw new UnreadableWorkbookError("Row without a number");
    const cells = new Map<string, SheetCell>();
    for (const cell of (row[2] ?? "").matchAll(cellPattern)) {
      const attrs = ` ${cell[1]}`;
      const ref = attribute(attrs, "r");
      const column = ref && /^([A-Z]+)\d+$/.exec(ref)?.[1];
      if (!column) throw new UnreadableWorkbookError("Cell without a reference");
      const type = attribute(attrs, "t") ?? "n";
      const style = attribute(attrs, "s");
      const raw = valuePattern.exec(cell[2] ?? "")?.[1];
      let value: string | undefined;
      let kind: SheetCell["kind"] = "string";
      if (type === "s") value = raw === undefined ? undefined : shared[Number(raw)];
      else if (type === "inlineStr") value = textRuns(cell[2] ?? "");
      else if (type === "str") value = raw === undefined ? undefined : unescapeXml(raw);
      else if (type === "n") {
        value = raw;
        kind = "number";
      } else throw new UnreadableWorkbookError(`Unsupported cell type ${type}`);
      if (value === undefined || value === "") continue;
      cells.set(column, { value, kind, numFmt: style === undefined ? null : (styleFormats[Number(style)] ?? null) });
    }
    if (cells.size > 0) rows.set(rowNumber, cells);
  }
  return { name: unescapeXml(attribute(sheetTag, "name") ?? ""), rows };
}
