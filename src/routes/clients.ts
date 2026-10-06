import { Router } from "express";
import {
  listClients,
  getClient,
  deleteClient,
  saveNewClient,
  saveExistingClient,
  setActiveClient,
  toPublicClient,
  disconnectKit,
  disconnectMailchimp,
  disconnectGsc,
  disconnectGa4,
  type ClientFormInput,
} from "../clients/clientStore.js";
import type { Client } from "../clients/types.js";

export const clientsRouter = Router();

function parseFormInput(body: unknown): ClientFormInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return { error: "Client name is required" };

  const website = typeof b.website === "string" ? b.website.trim() : "";
  const guidelinesContent = typeof b.guidelinesContent === "string" ? b.guidelinesContent : "";
  const platform = typeof b.platform === "string" ? b.platform : "";

  const articleGuidelinesContent = typeof b.articleGuidelinesContent === "string" ? b.articleGuidelinesContent : undefined;

  return { name, website, guidelinesContent, platform, articleGuidelinesContent };
}

clientsRouter.get("/api/clients", async (_req, res) => {
  const clients = await listClients();
  res.json({ ok: true, clients: clients.map(toPublicClient) });
});

clientsRouter.get("/api/clients/:id", async (req, res) => {
  const client = await getClient(req.params.id);
  if (!client) return res.status(404).json({ ok: false, error: "Client not found" });
  res.json({ ok: true, client: toPublicClient(client) });
});

clientsRouter.post("/api/clients", async (req, res) => {
  const input = parseFormInput(req.body);
  if ("error" in input) return res.status(400).json({ ok: false, error: input.error });
  const client = await saveNewClient(input);
  res.json({ ok: true, client: toPublicClient(client) });
});

clientsRouter.put("/api/clients/:id", async (req, res) => {
  const input = parseFormInput(req.body);
  if ("error" in input) return res.status(400).json({ ok: false, error: input.error });
  try {
    const client = await saveExistingClient(req.params.id, input);
    res.json({ ok: true, client: toPublicClient(client) });
  } catch (err) {
    res.status(404).json({ ok: false, error: err instanceof Error ? err.message : "Not found" });
  }
});

clientsRouter.delete("/api/clients/:id", async (req, res) => {
  await deleteClient(req.params.id);
  res.json({ ok: true });
});

const DISCONNECT_HANDLERS: Record<string, (clientId: string) => Promise<Client>> = {
  kit: disconnectKit,
  mailchimp: disconnectMailchimp,
  gsc: disconnectGsc,
  ga4: disconnectGa4,
};

/** Disconnects one platform from a client — clears its tokens/connection state so it can be reconnected (or a different platform picked) without deleting the client itself. */
clientsRouter.post("/api/clients/:id/disconnect", async (req, res) => {
  const platform = typeof req.body?.platform === "string" ? req.body.platform : "";
  const handler = DISCONNECT_HANDLERS[platform];
  if (!handler) return res.status(400).json({ ok: false, error: "platform must be one of: kit, mailchimp, gsc, ga4" });
  try {
    const client = await handler(req.params.id);
    res.json({ ok: true, client: toPublicClient(client) });
  } catch (err) {
    res.status(404).json({ ok: false, error: err instanceof Error ? err.message : "Not found" });
  }
});

/** Flips which client Compose/Dashboard/Analyze/SEO currently operate against. */
clientsRouter.post("/api/clients/:id/activate", async (req, res) => {
  try {
    const client = await setActiveClient(req.params.id);
    res.json({ ok: true, client: toPublicClient(client) });
  } catch (err) {
    res.status(404).json({ ok: false, error: err instanceof Error ? err.message : "Not found" });
  }
});
