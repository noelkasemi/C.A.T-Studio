import { getActiveClient } from "../clients/clientStore.js";
import type { Client } from "../clients/types.js";
import type { PlatformAdapter } from "./adapter.js";
import { KitAdapter } from "./kitAdapter.js";
import { MailchimpAdapter } from "./mailchimpAdapter.js";

/**
 * Picks the right adapter for a client based on its platform connection.
 * Kit is the default/fallback (matches every client's platformConnection
 * defaulting to Kit today, and Thrive's pre-OAuth MCP access living only
 * in KitAdapter's fallback path) — a client with no real connection yet
 * still gets a KitAdapter, which itself falls back to the MCP path.
 */
/** Which platform's sends this client actually has data from — Mailchimp only once its tokens exist, otherwise the Kit default (a client can be labelled "Mailchimp" without being connected). */
export function sendPlatformFor(client: Client): "Kit" | "Mailchimp" {
  return client.platformConnection.platform === "Mailchimp" && client.mailchimpTokens ? "Mailchimp" : "Kit";
}

export function getAdapterForClient(client: Client): PlatformAdapter {
  if (sendPlatformFor(client) === "Mailchimp") return new MailchimpAdapter(client);
  if (!client.kitTokens && !client.kitViaMcp) throw new Error(`${client.name} has not connected Kit yet — connect it in Clients.`);
  return new KitAdapter(client);
}

/** The adapter for whichever client is currently active — see Client.isActive. */
export async function getAdapterForActiveClient(): Promise<PlatformAdapter> {
  const client = await getActiveClient();
  return getAdapterForClient(client);
}
