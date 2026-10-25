import { randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Client, Ga4Tokens, GscIndexInspectionCache, GscTokens, KitTokens, MailchimpTokens, PublicClient } from "./types.js";

export type ClientFormInput = {
  name: string;
  website: string;
  guidelinesContent: string;
  platform: string;
  /** Undefined leaves the saved article guidelines untouched (callers like the platform switcher don't send it). */
  articleGuidelinesContent?: string;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENTS_PATH = path.join(__dirname, "..", "..", "data", "clients.json");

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

/** Returns every client. An empty list is a valid first-run state — the UI's "add client" flow handles seeding the first one. */
export async function listClients(): Promise<Client[]> {
  return readAll();
}

/** Strips OAuth tokens before a client is ever sent to the browser. */
export function toPublicClient(client: Client): PublicClient {
  const { kitTokens: _kitTokens, mailchimpTokens: _mailchimpTokens, gscTokens: _gscTokens, ga4Tokens: _ga4Tokens, ...publicClient } = client;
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

  if (input.articleGuidelinesContent !== undefined) applyArticleGuidelines(client, input.articleGuidelinesContent);

  await writeAll(clients);
  return client;
}

/** Appends a new article-guidelines version only when the text changed (same rule as brand guidelines). Clearing the text is saved too, so a client can go back to the default rules. */
function applyArticleGuidelines(client: Client, content: string): void {
  const history = (client.articleGuidelines ??= []);
  const latest = history[history.length - 1];
  if (content.trim() === (latest?.content ?? "").trim()) return;
  history.push({ id: newId(), content: content.trim(), createdAt: new Date().toISOString() });
}

/** The client's current article guidelines text; empty string means "use the default rules". */
export function latestArticleGuidelines(client: Pick<Client, "articleGuidelines">): string {
  return client.articleGuidelines?.at(-1)?.content?.trim() ?? "";
}

export async function saveArticleGuidelines(id: string, content: string): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === id);
  if (!client) throw new Error("Client not found");
  applyArticleGuidelines(client, content);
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
  client.platformConnection = { platform: "Kit", status: "connected", accountName, method: tokens.apiKey ? "api-key" : "oauth" };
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

/**
 * Called once, after the GSC OAuth callback exchanges a code for tokens. Unlike
 * saveKitConnection/saveMailchimpConnection, this never touches platformConnection —
 * GSC is an independent data source, not a newsletter-sending platform.
 */
export async function saveGscConnection(
  clientId: string,
  tokens: GscTokens,
  accountEmail: string,
  sites: string[],
  matchedSite: string | null,
): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.gscTokens = tokens;
  client.gscConnection = { status: "connected", accountEmail, sites, matchedSite };
  await writeAll(clients);
  return client;
}

/** Google rejected the refresh token — keep the site list/match so a reconnect restores everything, but drop the dead tokens. */
export async function markGscExpired(clientId: string): Promise<void> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  delete client.gscTokens;
  client.gscConnection = { ...(client.gscConnection ?? {}), status: "expired" };
  await writeAll(clients);
}

/** Called by the refresh flow after silently renewing an expired GSC access token. */
export async function updateGscTokens(clientId: string, tokens: GscTokens): Promise<void> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.gscTokens = tokens;
  await writeAll(clients);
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

/** Clears this client's Kit tokens and resets platformConnection to not_connected — the platform label is also cleared so either Kit or Mailchimp can be picked fresh afterward. */
export async function disconnectKit(clientId: string): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  delete client.kitTokens;
  client.platformConnection = { platform: "", status: "not_connected" };
  await writeAll(clients);
  return client;
}

/** Clears this client's Mailchimp token and resets platformConnection to not_connected — same reasoning as disconnectKit. */
export async function disconnectMailchimp(clientId: string): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  delete client.mailchimpTokens;
  client.platformConnection = { platform: "", status: "not_connected" };
  await writeAll(clients);
  return client;
}

/** Clears this client's GSC tokens and connection — independent of platformConnection, since GSC isn't a newsletter-sending platform. */
export async function disconnectGsc(clientId: string): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  delete client.gscTokens;
  client.gscConnection = { status: "not_connected" };
  await writeAll(clients);
  return client;
}

async function mutateClient(clientId: string, fn: (c: Client) => void): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  fn(client);
  await writeAll(clients);
  return client;
}

/** Called once, after the GA4 OAuth callback. Independent of platformConnection, like GSC. */
export function saveGa4Connection(
  clientId: string,
  tokens: Ga4Tokens,
  accountEmail: string,
  matched: { id: string; name: string } | null,
): Promise<Client> {
  return mutateClient(clientId, (c) => {
    c.ga4Tokens = tokens;
    c.ga4Connection = { status: "connected", accountEmail, selectedPropertyId: matched?.id ?? null, propertyName: matched?.name };
  });
}

/** Called by the refresh flow after silently renewing an expired GA4 access token. */
export async function updateGa4Tokens(clientId: string, tokens: Ga4Tokens): Promise<void> {
  await mutateClient(clientId, (c) => {
    c.ga4Tokens = tokens;
  });
}

/** Google rejected the refresh token — keep the property list/selection so a reconnect restores everything, but drop the dead tokens. */
export async function markGa4Expired(clientId: string): Promise<void> {
  await mutateClient(clientId, (c) => {
    delete c.ga4Tokens;
    c.ga4Connection = { ...(c.ga4Connection ?? {}), status: "expired" };
  });
}

export function disconnectGa4(clientId: string): Promise<Client> {
  return mutateClient(clientId, (c) => {
    delete c.ga4Tokens;
    c.ga4Connection = { status: "not_connected" };
  });
}
