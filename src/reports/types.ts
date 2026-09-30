export type Format = "int" | "pct" | "position" | "seconds";
export type SectionId = "summary" | "traffic" | "search" | "newsletter" | "linkedin";

/** One headline number with its month-over-month (`prior`) and year-over-year (`yoy`) baselines. null = unknown, never zero-filled. */
export type Metric = { key: string; label: string; value: number | null; prior: number | null; yoy: number | null; format: Format };

export type Callout = { id: string; section: SectionId; tone: "up" | "down" | "flat"; text: string; score: number };

export type Section = {
  id: SectionId;
  title: string;
  available: boolean;
  /** Plain-language reason when unavailable ("GA4 connection expired", "No LinkedIn data for this month"…). */
  reason?: string;
  /** The month's end is still inside the source's reporting lag, so the latest days may be incomplete. */
  partial?: boolean;
  metrics: Metric[];
  /** Section-specific tables and series (channels, pages, queries, sends, people…). */
  [extra: string]: unknown;
};

export type Report = {
  month: string;
  monthLabel: string;
  /** The month isn't over: comparisons against complete months would mislead, so no call-outs are generated. */
  monthToDate: boolean;
  /** Labels of the two comparison periods, e.g. "August 2026" and "September 2025". */
  compare: { priorLabel: string; yoyLabel: string };
  client: { id: string; name: string; website: string | null };
  brand: { accent: string; logoUrl: string | null };
  generatedAt: string;
  sections: Section[];
  callouts: Callout[];
  highlights: Callout[];
};
