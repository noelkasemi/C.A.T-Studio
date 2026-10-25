import * as XLSX from "xlsx";
import { parseWaalaxy } from "./waalaxy.js";
import { parseProfileSheets } from "./profileExport.js";
import { parsePageFollowerSheets, parsePageSheets } from "./pageExport.js";
import { parseWeeklyTables, type TableDef } from "./weeklyTracker.js";
import { todayIso } from "./dates.js";
import type { ParsedKind, ParsedUpload } from "./types.js";

export const EXPECTED_KINDS: Array<{ kind: ParsedKind; label: string }> = [
  { kind: "waalaxy", label: "Waalaxy invitations CSV (columns Date, Accepted, Sent)" },
  { kind: "profile", label: "LinkedIn profile analytics export (AggregateAnalytics_….xlsx)" },
  { kind: "page", label: "LinkedIn page content export (…_content_….xls)" },
  { kind: "pageFollowers", label: "LinkedIn page followers export (…_followers_….xls)" },
  { kind: "weekly", label: "Weekly connections tracker (.xlsx export of the Google Sheet with one 'Week of …' table per week)" },
];

export class UnrecognizedFileError extends Error {
  constructor() {
    super(`This file isn't one the tracker knows. Expected one of: ${EXPECTED_KINDS.map((k) => k.label).join("; ")}.`);
    this.name = "UnrecognizedFileError";
  }
}

const dec = (c: unknown): string => (typeof c === "string" ? c : Buffer.from(c as Uint8Array).toString("utf8"));

/** Excel tables that belong to the weekly tracker (they have an Accepted column): name + range, read from the .xlsx zip (SheetJS doesn't expose them). */
export function readTableDefs(files: Record<string, { content?: unknown }> | undefined): TableDef[] {
  const out: TableDef[] = [];
  for (const [path, f] of Object.entries(files ?? {})) {
    if (!/^xl\/tables\/table\d+\.xml$/.test(path) || f.content === undefined) continue;
    const xml = dec(f.content);
    // Real sheets vary the other headers ("Column 1", "Link"…), but every weekly table has an "Accepted" column.
    if (![...xml.matchAll(/tableColumn [^>]*name="([^"]+)"/g)].some((m) => m[1].trim().toLowerCase() === "accepted")) continue;
    const name = /\sname="([^"]+)"/.exec(xml)?.[1];
    const ref = /\sref="([^"]+)"/.exec(xml)?.[1];
    if (name && ref) out.push({ name, ref });
  }
  return out;
}

export function parseUpload(buf: Buffer, fileName: string, today = todayIso()): ParsedUpload {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "buffer", bookFiles: true });
  } catch {
    throw new UnrecognizedFileError();
  }
  const sheets: Record<string, string[][]> = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, raw: false, defval: "" });
  }

  const first = sheets[wb.SheetNames[0]] ?? [];
  const waalaxy = parseWaalaxy(first);
  if (waalaxy) return { kind: "waalaxy", ...waalaxy };

  const profile = parseProfileSheets(sheets, fileName);
  if (profile) return profile;

  const pageFollowers = parsePageFollowerSheets(sheets);
  if (pageFollowers) return pageFollowers;

  const page = parsePageSheets(sheets);
  if (page) return page;

  const tables = readTableDefs((wb as unknown as { files?: Record<string, { content?: unknown }> }).files);
  if (tables.length > 0) {
    // Raw values (numbers stay numbers) from the first sheet, which holds the tracker tables.
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
    return { kind: "weekly", ...parseWeeklyTables(tables, rows, today) };
  }
  throw new UnrecognizedFileError();
}
