// Mock mode: a couple of real responses captured live from Ubersuggest
// during earlier debugging, replayed for pure UI/styling iteration (button
// placement, sorting, layout) so clicking through the interface doesn't
// touch the live API — or even the disk cache — at all. Enabled with
// UBERSUGGEST_MOCK=1. Every fixture below is genuine captured data, not
// invented, so the shapes are trustworthy even though the values are frozen
// in time.
import type { KeywordOverview } from "./ubersuggestCli.js";

export const MOCK_MODE = process.env.UBERSUGGEST_MOCK === "1";

type FixtureKeywordRow = { keyword: string; volume: number; [key: string]: unknown };

export const FIXTURE_MATCH_KEYWORDS: { suggestions: FixtureKeywordRow[]; searched_keywords: FixtureKeywordRow[] } = {
  searched_keywords: [
    { keyword: "retirement planning with annuities", search_intent: null, volume: 1900, cpc: 4.09, sd: null, pd: 24, competition: 0.24 },
  ],
  suggestions: [
    { keyword: "retirement planning annuities", search_intent: null, volume: 1900, cpc: 4.09, sd: null, pd: 24, competition: 0.24 },
    { keyword: "annuities calculator", search_intent: null, volume: 74000, cpc: 1.2, sd: null, pd: 18, competition: 0.18 },
    { keyword: "what is an annuities", search_intent: null, volume: 49500, cpc: 2.1, sd: null, pd: 15, competition: 0.15 },
    { keyword: "fixed annuities", search_intent: null, volume: 33100, cpc: 3.4, sd: null, pd: 22, competition: 0.22 },
    { keyword: "annuities for retirement", search_intent: null, volume: 14800, cpc: 3.8, sd: null, pd: 26, competition: 0.26 },
    { keyword: "immediate annuities", search_intent: null, volume: 8100, cpc: 4.5, sd: null, pd: 30, competition: 0.3 },
  ],
};

export const FIXTURE_KEYWORD_OVERVIEW: KeywordOverview = {
  keyword: "retirement planning with annuities",
  search_volume: 2400,
  cpc: 7.185,
  seo_difficulty: 60,
  paid_difficulty: 8,
  competition: 0.08,
  search_intent: null,
  language: "English",
  location: "United States",
};

export const FIXTURE_DOMAIN_OVERVIEW = {
  domain: "thriveretire.com",
  organic: 282,
  traffic: 730,
  paidKeywords: 0,
  paidTraffic: 0,
  domainAuthority: 18,
  backlinks: 539,
  refDomains: 123,
};

export const FIXTURE_SERP_ENTRIES = [
  { url: "http://NODOMAIN", title: null, domain: "NODOMAIN", position: 1, type: "ai_overview" },
  { url: "http://www.fidelity.com/learning-center/personal-finance/retirement/what-is-an-annuity", title: "What are annuities and how do they work?", domain: "fidelity.com", position: 2, type: "organic", clicks: 831, domainAuthority: 82 },
  { url: "http://www.investopedia.com/articles/retirement/121416/retirement-annuities-know-pros-and-cons.asp", title: "Retirement Annuities: Benefits and Drawbacks Explained", domain: "investopedia.com", position: 3, type: "organic", clicks: 103, domainAuthority: 92 },
  { url: "http://NODOMAIN", title: null, domain: "NODOMAIN", position: 4, type: "people_also_ask" },
  { url: "http://www.irs.gov/retirement-plans/annuities-a-brief-description", title: "Annuities - A brief description | Internal Revenue Service", domain: "irs.gov", position: 5, type: "organic", clicks: 45, domainAuthority: 92 },
  { url: "http://www.tiaa.org/public/retire/financial-products/annuities", title: "Annuities: Fixed and Variable, Retirement Benefits & Uses", domain: "tiaa.org", position: 6, type: "organic", clicks: 32, domainAuthority: 70 },
];

export const FIXTURE_PAGE_OVERVIEW = {
  page: "fidelity.com/learning-center/personal-finance/retirement/what-is-an-annuity",
  organic: 546,
  traffic: 23183,
  paidKeywords: 0,
  paidTraffic: 0,
  pageAuthority: 51,
  backlinks: 213,
  refDomains: 56,
};

export const FIXTURE_INDUSTRY_PROMPTS: string[] = [
  "What are the best annuity-based retirement plans for conservative investors?",
  "Should I choose fixed annuities or variable annuities for my retirement income?",
  "Which retirement planning service offers the best annuity options for a $500,000 portfolio?",
  "Annuity retirement plans vs. mutual funds: which is better for steady income?",
  "How does Thrive Retirement Specialists compare to other annuity retirement planners?",
  "Fixed indexed annuities vs. traditional fixed annuities: which is better for retirement?",
];
