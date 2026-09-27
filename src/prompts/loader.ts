import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");

export const SUGGEST_FIELDS = [
  "subject",
  "preview",
  "featured-headline",
  "filler-title",
  "description",
  "filler-description",
  "filler-selection",
  "body-optimize",
] as const;

export type SuggestField = (typeof SUGGEST_FIELDS)[number];

export function isSuggestField(value: unknown): value is SuggestField {
  return typeof value === "string" && (SUGGEST_FIELDS as readonly string[]).includes(value);
}

export async function loadPromptTemplate(field: SuggestField): Promise<string> {
  return readFile(path.join(PROMPTS_DIR, `${field}.md`), "utf8");
}

let bannedLanguageCache: string | undefined;

/** Loaded once per process and appended to every filled prompt at the route level. */
export async function loadBannedLanguage(): Promise<string> {
  if (bannedLanguageCache === undefined) {
    bannedLanguageCache = await readFile(path.join(PROMPTS_DIR, "_shared", "banned-language.md"), "utf8");
  }
  return bannedLanguageCache;
}

/** Fills {{placeholder}} tokens; throws if the template references a value we weren't given. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (!(key in values)) {
      throw new Error(`Missing value for placeholder {{${key}}}`);
    }
    return values[key];
  });
}
