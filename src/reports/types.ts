export type Format = "int" | "pct" | "position" | "seconds";
export type SectionId = "summary" | "traffic" | "search" | "newsletter" | "linkedin";

/** One headline number with its month-over-month (`prior`) and year-over-year (`yoy`) baselines. null = unknown, never zero-filled. */
export type Metric = {
  key: string; label: string; value: number | null; prior: number | null; yoy: number | null; format: Format;
  /** A count gained over the period (new followers), shown in the tile's small badge in place of the comparison chips. */
  gain?: number | null;
};

export type Callout = { id: string; section: SectionId; tone: "up" | "down" | "flat"; text: string; score: number };

export type Section = {
  id: SectionId;
  title: string;
  available: boolean;
  /** Plain-language reason when unavailable ("GA4 connection expired", "No LinkedIn data for this period"…). */
  reason?: string;
  /** The period's end is still inside the source's reporting lag, so the latest days may be incomplete. */
  partial?: boolean;
  metrics: Metric[];
  /** Section-specific tables and series (channels, pages, queries, sends, people…). */
  [extra: string]: unknown;
};

export type Report = {
  /** The period key: "2026-09", "2026-Q3", "last90" or "custom:START_END". (Named `month` for historical reasons.) */
  month: string;
  /** Human label of the period, e.g. "September 2026" or "Q3 2026 (Jul – Sep)". */
  monthLabel: string;
  /** The period isn't over: comparisons against complete periods would mislead, so no call-outs are generated. */
  monthToDate: boolean;
  kind: "month" | "quarter" | "last90" | "custom";
  /** First and last day covered. */
  range: { start: string; end: string };
  /** Labels of the two comparison periods, e.g. "August 2026" and "September 2025", or date ranges for rolling and custom periods. */
  compare: { priorLabel: string; yoyLabel: string; priorRange?: string; yoyRange?: string };
  client: { id: string; name: string; website: string | null };
  brand: { accent: string; logoUrl: string | null };
  generatedAt: string;
  sections: Section[];
  callouts: Callout[];
  highlights: Callout[];
};
