import Papa from "papaparse";

export type SheetRow = Record<string, string>;

/**
 * Fetches the "Blog optimizations and blogs used for newsletters 2026" sheet
 * fresh (no caching) and parses it with a real CSV parser — several blog
 * titles contain commas, so naive split(",") would corrupt rows.
 */
export async function fetchParsedSheetRows(): Promise<SheetRow[]> {
  const url = process.env.SHEET_CSV_URL;
  if (!url) {
    throw new Error(
      "SHEET_CSV_URL is not set. Publish the 'Blog optimizations and blogs used for newsletters 2026' " +
        "Google Sheet to the web as CSV (File > Share > Publish to web > CSV) and set SHEET_CSV_URL in .env.",
    );
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch sheet CSV: ${res.status} ${res.statusText}`);
  const csvText = await res.text();

  const parsed = Papa.parse<SheetRow>(csvText, { header: true, skipEmptyLines: true });
  if (parsed.errors.length) {
    throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
  }

  return parsed.data.filter((row) => (row["Blog"] ?? "").trim() !== "");
}

export function formatSheetRows(rows: SheetRow[]): string {
  if (rows.length === 0) return "(no sheet rows)";
  const monthCols = Object.keys(rows[0]).filter((c) => c !== "Blog" && c !== "Optimized for SEO?");
  return rows
    .map((row) => {
      const months = monthCols.map((m) => `${m}=${row[m]?.trim() || "FALSE"}`).join(", ");
      return `- Blog: ${row["Blog"]} | SEO: ${row["Optimized for SEO?"] ?? ""} | ${months}`;
    })
    .join("\n");
}
