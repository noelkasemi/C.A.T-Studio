import { Router } from "express";
import { buildAuthorizeUrl, exchangeCode } from "../google/googleOAuth.js";
import { getGoogleAccountEmail } from "../gsc/gscApiClient.js";
import { listGa4Properties, matchGa4Property } from "../ga4/ga4ApiClient.js";
import { getClient, saveGa4Connection, selectGa4Property, toPublicClient } from "../clients/clientStore.js";
import { GA4_OAUTH_CALLBACK_PATH, GA4_OAUTH_REDIRECT_URI, GA4_OAUTH_SCOPES } from "../ga4/oauthConfig.js";

export const ga4OAuthRouter = Router();
const cfg = { redirectUri: GA4_OAUTH_REDIRECT_URI, scopes: GA4_OAUTH_SCOPES };

/** Full-page redirect (same pattern as GSC). try/catch matters: requireEnv throws synchronously when the env vars are missing, and an async Express 4 handler that throws crashes the process. */
ga4OAuthRouter.get("/api/ga4/authorize", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
  const client = clientId ? await getClient(clientId) : undefined;
  if (!client) {
    res.status(400).send("Unknown client — save the client first, then connect Google Analytics.");
    return;
  }
  try {
    res.redirect(buildAuthorizeUrl(cfg, clientId));
  } catch (err) {
    console.error("[ga4-oauth-authorize]", err);
    res.status(500).send(`Could not start Google Analytics connect: ${err instanceof Error ? err.message : "Unknown error"}`);
  }
});

ga4OAuthRouter.get(GA4_OAUTH_CALLBACK_PATH, async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const clientId = typeof req.query.state === "string" ? req.query.state : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";
  if (oauthError) {
    res.redirect(`/?ga4ConnectError=${encodeURIComponent(oauthError)}`);
    return;
  }
  if (!code || !clientId) {
    res.status(400).send("Missing code or state from Google's OAuth redirect.");
    return;
  }
  const client = await getClient(clientId);
  if (!client) {
    res.status(400).send("That client no longer exists.");
    return;
  }

  try {
    const tokens = await exchangeCode(cfg, code);
    const [email, properties] = await Promise.all([getGoogleAccountEmail(tokens.accessToken), listGa4Properties(tokens.accessToken)]);
    // Auto-select only an exact website match; otherwise the profile shows the picker.
    await saveGa4Connection(clientId, tokens, email, properties, matchGa4Property(properties, client.website));
    res.redirect(`/?ga4Connected=${encodeURIComponent(clientId)}`);
  } catch (err) {
    console.error("[ga4-oauth-callback]", err);
    res.redirect(`/?ga4ConnectError=${encodeURIComponent(err instanceof Error ? err.message : "Unknown error")}`);
  }
});

ga4OAuthRouter.post("/api/clients/:id/ga4/property", async (req, res) => {
  const propertyId = typeof req.body?.propertyId === "string" ? req.body.propertyId : "";
  try {
    const client = await selectGa4Property(req.params.id, propertyId);
    res.json({ ok: true, client: toPublicClient(client) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Could not select property" });
  }
});
