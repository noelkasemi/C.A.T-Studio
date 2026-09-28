import { randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Client, GscIndexInspectionCache, KitTokens, MailchimpTokens, PublicClient } from "./types.js";

export type ClientFormInput = {
  name: string;
  website: string;
  guidelinesContent: string;
  platform: string;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENTS_PATH = path.join(__dirname, "..", "..", "data", "clients.json");

const THRIVE_GUIDELINES = `Thrive Retirement Insights — content standards

Kit account facts
- Email template: "Monterey 2 - Thrive Retire Template" (id 4773726)
- Brand blue: #00548b | CTA black: #1e1e1e | light card bg: #fafafa / #e3e3e3
- Cadence: biweekly, Saturdays, 13:00 UTC (summer) / 14:00 UTC (winter)
- Blog source for new content: https://www.thriveretire.com/blog

Two wireframes in play
1. Old (proven, 21 sends of data): featured article (2-col image+text) -> 3
   equal-weight full article blocks -> CTA buried at the bottom.
2. New (untested draft, broadcast id 25943220 in Kit): featured article
   (stacked image-on-top layout) -> single dominant "Schedule a Call" CTA
   directly under it -> 3 filler articles as small cards -> advisor
   photos/LinkedIn -> disclaimer (white bg for contrast) -> footer.
   Has zero real send data as of the last review; don't treat it as
   "winning" until it has actually been sent and compared.

What we learned analyzing 21 past broadcasts
- 3 recurring performance crashes: early-mid Jan, mid-May-mid-June, August.
  Same content structure both in and out of these windows, this is
  audience-receptivity/seasonality, not a content or CTA problem. Don't let
  analysis "learn" bad patterns from data inside these windows.
- Winning subject lines: specific + named concept + mild loss-aversion
  ("Retirement Red Zone", "7 Behavioral Biases", "Costly Mistakes").
  Losing subject lines: soft/lifestyle framing, generic listicle titles
  with no stakes ("3 Withdrawal Strategies").
- Link-click data is a better signal for "is this article good" than
  nothing at all: high-engagement sends show clicks spread evenly across
  all links; low ones concentrate narrowly on the one clearly relevant
  link.

Article anatomy (required structure for every Thrive blog post)
H1 title, byline placement, Last Updated date -> KEY TAKEAWAYS box (3-5
real-conclusion bullets, no links inside it) -> intro (2-3 short
paragraphs, opens on the reader's actual decision or the conventional-
wisdom tension) -> a data-dense stat block placed in the first half -> a
commercially intentional Thrive Assessment mention placed BEFORE the
first H2, not at the end -> question-style H2 sections, each opening with
a 1-2 sentence direct answer before the supporting explanation, each
section self-contained with no "see above/below" dependencies -> a named
mistakes/pitfalls section -> a "why the conventional rule of thumb falls
short here" reframe section -> FAQ (H2, 5-10 real questions, no links
inside it) -> soft CTA -> disclosure paragraph.

Compliance
Newsletters are reviewed by compliance before sending. Bold/attention-
driving subject lines and hooks are fine to draft, don't self-censor for
SEC Marketing Rule concerns; that review happens downstream, not here.

Filler-article tracking
A Google Sheet ("Blog optimizations and blogs used for newsletters 2026")
logs which blog was used as filler each month. Cross-reference this
against Kit's historical link click data to find good-but-not-recently-
used candidates.`;

function newId(): string {
  return randomUUID();
}

async function readAll(): Promise<Client[]> {
  try {
    const raw = await readFile(CLIENTS_PATH, "utf-8");
    return JSON.parse(raw) as Client[];
  } catch {
    return [];
  }
}

async function writeAll(clients: Client[]): Promise<void> {
  await mkdir(path.dirname(CLIENTS_PATH), { recursive: true });
  await writeFile(CLIENTS_PATH, JSON.stringify(clients, null, 2), "utf-8");
}

function makeThriveClient(): Client {
  const now = new Date().toISOString();
  return {
    id: newId(),
    name: "Thrive Retirement Specialists",
    createdAt: now,
    website: "https://www.thriveretire.com",
    guidelines: [{ id: newId(), content: THRIVE_GUIDELINES, createdAt: now }],
    platformConnection: { platform: "Kit", status: "not_connected" },
    // Thrive is the only client today, so it starts active. Its existing
    // Kit access keeps working via the old MCP-connector path (see
    // src/platform/kitAdapter.ts) until it actually completes a real Kit
    // OAuth login — the two credential systems are unrelated and this app
    // has no way to convert one into the other.
    isActive: true,
  };
}

/** Ensures the Thrive record exists (migration seed), then returns every client. */
export async function listClients(): Promise<Client[]> {
  const clients = await readAll();
  if (clients.length === 0) {
    const seeded = [makeThriveClient()];
    await writeAll(seeded);
    return seeded;
  }
  return clients;
}

/** Strips OAuth tokens before a client is ever sent to the browser. */
export function toPublicClient(client: Client): PublicClient {
  const { kitTokens: _kitTokens, mailchimpTokens: _mailchimpTokens, ...publicClient } = client;
  return publicClient;
}

export async function getClient(id: string): Promise<Client | undefined> {
  const clients = await listClients();
  return clients.find((c) => c.id === id);
}

/** The client Compose/Dashboard/Analyze/SEO currently operate against (see Client.isActive). Falls back to the first client if none is flagged active. */
export async function getActiveClient(): Promise<Client> {
  const clients = await listClients();
  const active = clients.find((c) => c.isActive);
  if (active) return active;
  if (clients.length === 0) throw new Error("No clients exist");
  return clients[0];
}

export async function setActiveClient(id: string): Promise<Client> {
  const clients = await listClients();
  const target = clients.find((c) => c.id === id);
  if (!target) throw new Error("Client not found");
  clients.forEach((c) => {
    c.isActive = c.id === id;
  });
  await writeAll(clients);
  return target;
}

/** The Thrive record, guaranteed to exist after the migration seed above. Existing single-client routes use this until the platform adapter layer (step 3) lets them resolve a client explicitly. */
export async function getThriveClient(): Promise<Client> {
  const clients = await listClients();
  const thrive = clients.find((c) => c.name === "Thrive Retirement Specialists");
  if (!thrive) throw new Error("Thrive client record missing after seed");
  return thrive;
}

/** Creates a new client and commits every field from the Add-client form in one shot. */
export async function saveNewClient(input: ClientFormInput): Promise<Client> {
  const clients = await listClients();
  const now = new Date().toISOString();
  const client: Client = {
    id: newId(),
    name: input.name,
    createdAt: now,
    website: input.website.trim() || undefined,
    guidelines: input.guidelinesContent.trim()
      ? [{ id: newId(), content: input.guidelinesContent, createdAt: now }]
      : [],
    platformConnection: { platform: input.platform, status: "not_connected" },
  };
  clients.push(client);
  await writeAll(clients);
  return client;
}

/**
 * Commits every field of the edit form for an existing client in one Save.
 * Guidelines versioning still happens under the hood: a new snapshot is
 * appended only when the text actually changed, so re-saving an unedited
 * client doesn't pile up identical history entries.
 */
export async function saveExistingClient(id: string, input: ClientFormInput): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === id);
  if (!client) throw new Error("Client not found");

  client.name = input.name;
  client.website = input.website.trim() || undefined;
  // Switching to a different platform invalidates whatever connection was
  // there before; picking the same platform again leaves its connected
  // status/account/tokens alone rather than silently disconnecting on every save.
  if (input.platform !== client.platformConnection.platform) {
    client.platformConnection = { platform: input.platform, status: "not_connected" };
    delete client.kitTokens;
    delete client.mailchimpTokens;
  } else {
    client.platformConnection = { ...client.platformConnection, platform: input.platform };
  }

  const latest = client.guidelines[client.guidelines.length - 1];
  if (input.guidelinesContent.trim() && input.guidelinesContent !== latest?.content) {
    client.guidelines.push({ id: newId(), content: input.guidelinesContent, createdAt: new Date().toISOString() });
  }

  await writeAll(clients);
  return client;
}

export async function deleteClient(id: string): Promise<void> {
  const clients = await listClients();
  await writeAll(clients.filter((c) => c.id !== id));
}

/** Called once, after the OAuth callback exchanges a code for tokens — flips the connection to "connected" and records the Kit account name shown in the UI. */
export async function saveKitConnection(clientId: string, tokens: KitTokens, accountName: string): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.kitTokens = tokens;
  client.platformConnection = { platform: "Kit", status: "connected", accountName };
  await writeAll(clients);
  return client;
}

/** Called by the refresh flow after silently renewing an expired access token. */
export async function updateKitTokens(clientId: string, tokens: KitTokens): Promise<void> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.kitTokens = tokens;
  await writeAll(clients);
}

/** Called once, after the Mailchimp OAuth callback exchanges a code for a token and looks up the account's datacenter. */
export async function saveMailchimpConnection(
  clientId: string,
  tokens: MailchimpTokens,
  accountName: string,
): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.mailchimpTokens = tokens;
  client.platformConnection = { platform: "Mailchimp", status: "connected", accountName };
  await writeAll(clients);
  return client;
}

/** Merges fresh inspection results into the client's cache — callers pass only the URLs they just (re-)inspected; existing entries for other URLs are preserved. */
export async function updateGscIndexInspectionCache(
  clientId: string,
  freshResults: GscIndexInspectionCache["results"],
): Promise<void> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.gscIndexInspectionCache = {
    results: { ...client.gscIndexInspectionCache?.results, ...freshResults },
  };
  await writeAll(clients);
}
