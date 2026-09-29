import { Router } from "express";
import { buildGscAuthorizeUrl, exchangeCodeForTokens } from "../gsc/gscOAuth.js";
import { getGoogleAccountEmail, listGscSites, matchGscSite } from "../gsc/gscApiClient.js";
import { getClient, saveGscConnection } from "../clients/clientStore.js";
import { GSC_OAUTH_CALLBACK_PATH } from "../gsc/oauthConfig.js";

export const gscOAuthRouter = Router();

/**
 * Clicking "Google Search Console" on a client's profile navigates here (full page redirect,
 * not fetch) — same pattern as Kit/Mailchimp. Wrapped in try/catch deliberately: this route
 * throws synchronously (via requireEnv) when GSC_OAUTH_CLIENT_ID/SECRET aren't set yet, and an
 * async Express 4 handler that throws produces an unhandled promise rejection rather than a
 * caught error — which crashes the whole dev server process, not just this one request.
 */
gscOAuthRouter.get("/api/gsc/authorize", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
  const client = clientId ? await getClient(clientId) : undefined;
  if (!client) {
    res.status(400).send("Unknown client — save the client first, then connect Google Search Console.");
    return;
  }
  try {
    res.redirect(buildGscAuthorizeUrl(clientId));
  } catch (err) {
    console.error("[gsc-oauth-authorize]", err);
    const message = err instanceof Error ? err.message : "Unknown error";
    res.status(500).send(`Could not start Google Search Console connect: ${message}`);
  }
});

gscOAuthRouter.get(GSC_OAUTH_CALLBACK_PATH, async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const clientId = typeof req.query.state === "string" ? req.query.state : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";

  if (oauthError) {
    res.redirect(`/?gscConnectError=${encodeURIComponent(oauthError)}`);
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
    const tokens = await exchangeCodeForTokens(code);
    const [accountEmail, sites] = await Promise.all([
      getGoogleAccountEmail(tokens.accessToken),
      listGscSites(tokens.accessToken),
    ]);
    // One Google login can see many different clients' properties (this app's own use case:
    // one agency email with access to every client's Search Console) — matching against this
    // client's own `website` field is what keeps their data from leaking into each other.
    const matchedSite = matchGscSite(sites, client.website);
    await saveGscConnection(clientId, tokens, accountEmail, sites, matchedSite);
    res.redirect(`/?gscConnected=${encodeURIComponent(clientId)}`);
  } catch (err) {
    console.error("[gsc-oauth-callback]", err);
    const message = err instanceof Error ? err.message : "Unknown error";
    res.redirect(`/?gscConnectError=${encodeURIComponent(message)}`);
  }
});
