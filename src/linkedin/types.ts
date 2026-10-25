export type Day = string; // ISO YYYY-MM-DD
export type OutreachDay = { sent: number; accepted: number };
export type Accepter = { name: string; url: string; title: string };
export type OutreachBatch = { weekStart: Day; sent: number; accepted: number; accepters: Accepter[] };
export type PersonDay = { impressions: number; engagements: number };
export type PersonPost = { url: string; publishedAt: Day | null; engagements?: number; impressions?: number; asOf: Day };
export type Discovery = { from: Day; to: Day; impressions: number; membersReached: number };
export type DemoRow = { category: string; value: string; pct: number };
export type DemoSnapshot = { asOf: Day; from: Day; to: Day; rows: DemoRow[] };
export type PersonData = {
  daily: Record<Day, PersonDay>;
  newFollowers: Record<Day, number>;
  followerTotals: Record<Day, number>;
  discovery: Discovery[];
  posts: Record<string, PersonPost>;
  demographics: DemoSnapshot[];
  outreachDaily: Record<Day, OutreachDay>;
  outreachBatches: Record<Day, OutreachBatch>;
};
export type PageDay = { impressionsTotal: number; impressionsOrganic: number; uniqueImpressions: number; clicks: number; reactions: number; comments: number; reposts: number; engagementRate: number | null };
export type PagePost = { link: string; title: string; type: string; postedBy: string; createdAt: Day | null; audience: string; impressions: number | null; views: number | null; clicks: number | null; ctr: number | null; likes: number | null; comments: number | null; reposts: number | null; follows: number | null; engagementRate: number | null; contentType: string };
/** `newFollowers` / `followerTotals` come from the page's followers export and are absent in data saved before it was supported. */
export type PageData = { daily: Record<Day, PageDay>; posts: Record<string, PagePost>; newFollowers?: Record<Day, number>; followerTotals?: Record<Day, number> };
export type Person = { id: string; name: string; aliases: string[] };
export type ParsedKind = "waalaxy" | "profile" | "page" | "pageFollowers" | "weekly";
export type ImportRecord = { id: string; at: string; fileName: string; kind: ParsedKind; personId?: string; added: number; updated: number; unchanged: number };
export type ClientLinkedin = { people: Person[]; persons: Record<string, PersonData>; page: PageData; imports: ImportRecord[] };
export type LinkedinStore = Record<string, ClientLinkedin>;

export type WeekBatch = { label: string; weekStart: Day | null; suggested: Day | null; flags: string[]; sent: number; accepted: number; accepters: Accepter[] };
export type ParsedUpload =
  | { kind: "waalaxy"; outreachDaily: Record<Day, OutreachDay> }
  | { kind: "profile"; nameHint: string | null; from: Day; to: Day; daily: Record<Day, PersonDay>; newFollowers: Record<Day, number>; followerTotal: { date: Day; total: number } | null; discovery: Discovery | null; posts: PersonPost[]; demographics: DemoRow[] }
  | { kind: "page"; daily: Record<Day, PageDay>; posts: PagePost[] }
  | { kind: "pageFollowers"; newFollowers: Record<Day, number>; followerTotal: { date: Day; total: number } | null }
  | { kind: "weekly"; batches: WeekBatch[]; warnings: string[] };
