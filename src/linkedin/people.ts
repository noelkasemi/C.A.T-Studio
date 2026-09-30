import type { Person } from "./types.js";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const tokens = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);

export function seedPeople(clientName: string): Person[] {
  const n = clientName.toLowerCase();
  const mk = (name: string, aliases: string[]): Person => ({ id: slug(name), name, aliases });
  if (n.includes("thrive")) return [mk("Tony", ["Tony", "Anthony Watson"]), mk("Mike", ["Mike", "Michael Nemick"])];
  if (n.includes("troncoso")) return [mk("John", ["John", "John Troncoso"])];
  return [];
}

export function matchPerson(people: Person[], nameHint: string | null): Person | null {
  if (!nameHint) return null;
  const hint = tokens(nameHint);
  const hits = people.filter((p) => p.aliases.some((a) => [...tokens(a)].every((t) => hint.has(t))));
  return hits.length === 1 ? hits[0] : null;
}
